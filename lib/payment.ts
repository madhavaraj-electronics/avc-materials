import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { check, client, result, type Context, type Input } from "./server";
export function verify(raw: string, signature: string, secret: string) {
  check(
    secret &&
      /^[0-9a-f]{64}$/.test(signature) &&
      timingSafeEqual(
        Buffer.from(signature, "hex"),
        createHmac("sha256", secret).update(raw).digest(),
      ),
  );
}
function credentials() {
  const {
    PAYMENTS_ENABLED,
    RAZORPAY_KEY_ID: key,
    RAZORPAY_KEY_SECRET: secret,
    RAZORPAY_WEBHOOK_SECRET: webhook,
  } = process.env;
  check(
    PAYMENTS_ENABLED === "true" && key && secret && webhook,
    "Payments are disabled.",
    503,
  );
  return { key, secret, webhook };
}
export async function order({ db, profile }: Context, b: Input) {
  const { key, secret } = credentials();
  const plan = result(
    await db
      .from("access_plans")
      .select()
      .eq("id", z.uuid().parse(b.plan))
      .eq("active", true)
      .single(),
  );
  const id = crypto.randomUUID();
  const r = await fetch("https://api.razorpay.com/v1/orders", {
    method: "POST",
    headers: {
      Authorization:
        "Basic " + Buffer.from(key + ":" + secret).toString("base64"),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      amount: plan.price_paise,
      currency: "INR",
      receipt: id,
    }),
  });
  check(r.ok);
  const remote = await r.json();
  check(
    remote.amount === plan.price_paise &&
      remote.currency === "INR" &&
      remote.id,
  );
  result(
    await db
      .from("orders")
      .insert({
        id,
        user_id: profile.id,
        plan_id: plan.id,
        provider_order: remote.id,
        amount_paise: plan.price_paise,
      })
      .select("id"),
  );
  return { order: remote.id, amount: remote.amount, key };
}
export async function confirmPayment({ db, profile }: Context, b: Input) {
  const row = result(
    await db
      .from("orders")
      .select()
      .eq("provider_order", b.order)
      .eq("user_id", profile.id)
      .single(),
  );
  verify(
    row.provider_order + "|" + b.payment,
    b.signature,
    credentials().secret,
  );
  return { status: row.status };
}
export async function webhook(req: Request) {
  const raw = await req.text();
  verify(
    raw,
    req.headers.get("x-razorpay-signature") || "",
    credentials().webhook,
  );
  const e = JSON.parse(raw);
  if (["payment.captured", "payment.failed"].includes(e.event)) {
    const p = e.payload.payment.entity;
    check(
      p.currency === "INR" &&
        e.event === "payment." + p.status &&
        p.order_id &&
        p.id &&
        Number.isSafeInteger(p.amount),
    );
    result(
      await client(true).rpc("settle", {
        provider_id: p.order_id,
        payment_id: p.id,
        amount: p.amount,
        state: p.status,
      }),
    );
  }
  return { ok: true };
}
