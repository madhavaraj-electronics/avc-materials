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
    "Invalid payment signature.",
    403,
  );
}

export function paymentsConfigured() {
  return (
    process.env.PAYMENTS_ENABLED === "true" &&
    !!process.env.RAZORPAY_KEY_ID &&
    !!process.env.RAZORPAY_KEY_SECRET &&
    !!process.env.RAZORPAY_WEBHOOK_SECRET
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
    "Online payments are not active yet. Configure Razorpay credentials to enable paid downloads.",
    503,
  );
  return { key, secret, webhook };
}

export async function order({ db, profile }: Context, b: Input) {
  const { key, secret } = credentials();
  const materialId = b.material ? z.uuid().parse(b.material) : null;
  const planId = b.plan ? z.uuid().parse(b.plan) : null;
  check(materialId || planId, "Choose a material or plan to purchase.", 400);

  let amountPaise = 0;
  let description = "";
  let resolvedMaterialId: string | null = null;
  let resolvedPlanId: string | null = null;

  if (materialId) {
    const material = result(
      await db
        .from("materials")
        .select("id, title, published, download_price_paise")
        .eq("id", materialId)
        .eq("published", true)
        .single(),
    );
    check(
      Number(material.download_price_paise) > 0,
      "This material does not have a download price configured.",
      400,
    );
    amountPaise = Number(material.download_price_paise);
    description = material.title;
    resolvedMaterialId = material.id;
  } else if (planId) {
    const plan = result(
      await db
        .from("access_plans")
        .select()
        .eq("id", planId)
        .eq("active", true)
        .single(),
    );
    amountPaise = Number(plan.price_paise);
    description = plan.name;
    resolvedPlanId = plan.id;
    resolvedMaterialId = plan.material_id || null;
  }

  const id = crypto.randomUUID();
  const r = await fetch("https://api.razorpay.com/v1/orders", {
    method: "POST",
    headers: {
      Authorization:
        "Basic " + Buffer.from(key + ":" + secret).toString("base64"),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      amount: amountPaise,
      currency: "INR",
      receipt: id,
      notes: {
        material_id: resolvedMaterialId || "",
        plan_id: resolvedPlanId || "",
        user_id: profile.id,
      },
    }),
  });
  check(r.ok, "Unable to create payment order with Razorpay.", 502);
  const remote = await r.json();
  check(
    remote.amount === amountPaise && remote.currency === "INR" && remote.id,
    "Payment order mismatch.",
    502,
  );

  result(
    await db
      .from("orders")
      .insert({
        id,
        user_id: profile.id,
        plan_id: resolvedPlanId,
        material_id: resolvedMaterialId,
        provider_order: remote.id,
        amount_paise: amountPaise,
      })
      .select("id"),
  );

  return {
    order: remote.id,
    amount: remote.amount,
    currency: "INR",
    key,
    name: "AVC Study Materials",
    description,
    prefill: {
      name: profile.full_name,
      email: profile.email,
    },
  };
}

export async function confirmPayment({ db, profile }: Context, b: Input) {
  const { key, secret } = credentials();
  const row = result(
    await db
      .from("orders")
      .select()
      .eq("provider_order", z.string().min(4).max(120).parse(b.order))
      .eq("user_id", profile.id)
      .single(),
  );
  verify(
    row.provider_order + "|" + z.string().min(4).max(120).parse(b.payment),
    z.string().min(1).parse(b.signature),
    secret,
  );

  if (row.status === "paid") return { status: "paid", verified: true };

  // Server-to-server verification against Razorpay API so we never trust the client alone.
  const verifyRes = await fetch(
    `https://api.razorpay.com/v1/payments/${encodeURIComponent(b.payment)}`,
    {
      headers: {
        Authorization:
          "Basic " + Buffer.from(key + ":" + secret).toString("base64"),
      },
    },
  );
  if (verifyRes.ok) {
    const payment = await verifyRes.json();
    if (
      payment.order_id === row.provider_order &&
      payment.currency === "INR" &&
      payment.amount === row.amount_paise &&
      payment.status === "captured"
    ) {
      result(
        await db.rpc("settle", {
          provider_id: row.provider_order,
          payment_id: payment.id,
          amount: payment.amount,
          state: "captured",
        }),
      );
      return { status: "paid", verified: true };
    }
  }

  return { status: row.status, verified: row.status === "paid" };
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
