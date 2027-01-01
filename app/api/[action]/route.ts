import { z } from "zod";
import {
  authenticate,
  check,
  configured,
  Denied,
  factor,
  identity,
  limit,
  result,
  type Input,
} from "@/lib/server";
import { accessible, library } from "@/lib/library";
import { manage, requireAdmin } from "@/lib/admin";
import { read } from "@/lib/pdf";
import { order, webhook, confirmPayment } from "@/lib/payment";
export const runtime = "nodejs";
export const maxDuration = 60;
async function handle(req: Request, action: string) {
  check(configured, "Server configuration required.", 503);
  check(
    Number(req.headers.get("content-length") || 0) <=
      (action === "admin" ? 4100000 : 65536),
    "Request too large.",
    413,
  );
  if (action === "webhook") return webhook(req);
  const bearer = req.headers.get("authorization")?.startsWith("Bearer ");
  const origin = req.headers.get("origin");
  check(
    (bearer && !origin) ||
      origin ===
        (process.env.SITE_URL ||
          (process.env.NODE_ENV === "development"
            ? "http://localhost:3000"
            : "")),
  );
  const auth = [
    "login",
    "logout",
    "register",
    "verify",
    "reset",
    "forgot",
  ].includes(action);
  if (auth)
    await limit(
      "auth:" +
        (process.env.VERCEL
          ? req.headers.get("x-vercel-forwarded-for")
          : "local"),
      30,
    );
  const form = req.headers.get("content-type")?.includes("application/json")
    ? null
    : await req.formData();
  const b: Input = form
    ? (Object.fromEntries(
        [...form].filter(([, v]) => typeof v === "string"),
      ) as Input)
    : await req.json();
  if (auth) return authenticate(action, b, req);
  const ctx = await identity(req);
  const { db, profile, mfa } = ctx;
  await limit(
    profile.id + ":" + action,
    action === "factor" || action === "order" ? 6 : action === "read" ? 40 : 80,
  );
  if (action === "workspace" && !profile.approved) return { profile };
  check(profile.approved);
  if (action === "factor") return factor(ctx, b.code, b.id);
  if (profile.admin && !mfa && action === "workspace")
    return { profile, challenge: true };
  check(!profile.admin || mfa);
  if (action === "workspace") {
    const data =
      b.page === "admin"
        ? await manage(ctx, { table: b.table, offset: b.offset })
        : b.page === "reader"
          ? {}
          : await library(ctx, b);
    return { profile, ...data };
  }
  if (action === "admin") {
    requireAdmin(profile, mfa);
    check(b.operation);
    return manage(ctx, b, form?.get("file") as File);
  }
  if (action === "bookmark") {
    const item = await accessible(ctx, b.id);
    const row = { user_id: profile.id, material_id: item.id };
    result(
      await (
        z.boolean().parse(b.on)
          ? db
              .from("bookmarks")
              .upsert(row, { onConflict: "user_id,material_id" })
          : db.from("bookmarks").delete().match(row)
      ).select("id"),
    );
    return { ok: true };
  }
  if (action === "read" || action === "download")
    return read(ctx, b, action === "download");
  if (action === "order") return order(ctx, b);
  if (action === "confirm") return confirmPayment(ctx, b);
  throw new Denied("Not found", 404);
}
export async function POST(
  req: Request,
  { params }: { params: Promise<{ action: string }> },
) {
  const headers = { "Cache-Control": "private,no-store" };
  try {
    const r = await handle(req, (await params).action);
    return r instanceof Response ? r : Response.json(r, { headers });
  } catch (e) {
    const status =
      e instanceof Denied ? e.status : e instanceof z.ZodError ? 400 : 500;
    return Response.json(
      {
        error:
          e instanceof Denied
            ? e.message
            : status === 400
              ? "Check your input and try again."
              : "Unable to complete this operation.",
      },
      { status, headers },
    );
  }
}
