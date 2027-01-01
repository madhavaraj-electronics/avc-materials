import { z } from "zod";
import {
  authenticate,
  check,
  Denied,
  factor,
  identity,
  isOriginAllowed,
  isSupabaseConfigured,
  limit,
  profileUpdateSchema,
  result,
  type Input,
} from "@/lib/server";
import { accessible, library } from "@/lib/library";
import {
  adminDashboard,
  adminSettings,
  adminStudentDetail,
  manage,
  requireAdmin,
} from "@/lib/admin";
import { downloadRights, read } from "@/lib/pdf";
import { order, webhook, confirmPayment } from "@/lib/payment";

export const runtime = "nodejs";
export const maxDuration = 60;

async function handle(req: Request, action: string) {
  check(
    isSupabaseConfigured(),
    "Supabase server credentials are not configured yet. Add SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, and SUPABASE_SECRET_KEY in Settings → Secrets (or .env.local).",
    503,
  );
  check(
    Number(req.headers.get("content-length") || 0) <=
      (action === "admin" ? 4100000 : 65536),
    "Request too large.",
    413,
  );
  if (action === "webhook") return webhook(req);

  check(isOriginAllowed(req), "Origin not allowed.", 403);

  const auth = [
    "login",
    "admin-login",
    "logout",
    "register",
    "verify",
    "reset",
    "forgot",
  ].includes(action);

  if (auth) {
    const ip =
      req.headers.get("x-vercel-forwarded-for") ||
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      "local";
    await limit("auth:" + ip, 30);
  }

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
    action === "factor" || action === "order"
      ? 10
      : action === "read"
        ? 60
        : 100,
  );

  check(!profile.suspended, "Your account has been suspended. Contact an administrator.", 403);

  if (action === "factor") return factor(ctx, b.code, b.id, req);

  // Admin MFA challenge gate for all admin workspace and mutation endpoints.
  if (profile.admin && !mfa && action === "workspace" && b.page === "admin") {
    return { profile, challenge: true };
  }
  if (action === "admin" || (action === "workspace" && b.page === "admin")) {
    requireAdmin(profile, mfa);
  }

  if (action === "workspace") {
    if (b.page === "admin") {
      if (b.section === "dashboard" || b.table === "dashboard") {
        return { profile, ...(await adminDashboard(ctx)) };
      }
      if (b.section === "settings" || b.table === "settings") {
        return { profile, ...(await adminSettings(ctx)) };
      }
      if (b.section === "student-detail" && b.studentId) {
        return { profile, ...(await adminStudentDetail(ctx, b.studentId)) };
      }
      return { profile, ...(await manage(ctx, { table: b.table, offset: b.offset, q: b.q })) };
    }
    const data = b.page === "reader" ? {} : await library(ctx, b);
    return { profile, ...data };
  }

  if (action === "profile-update") {
    const parsed = profileUpdateSchema.safeParse(b);
    check(
      parsed.success,
      parsed.error?.issues[0]?.message || "Check your profile details.",
      400,
    );
    const update: Record<string, string | number | null> = {
      full_name: parsed.data.full_name,
      register_number: parsed.data.register_number ?? null,
      department_id: parsed.data.department_id ?? null,
      semester: parsed.data.semester ?? null,
      admission_year: parsed.data.admission_year ?? null,
    };
    const updated = result(
      await db
        .from("profiles")
        .update(update)
        .eq("id", profile.id)
        .select(
          "id,full_name,email,register_number,department_id,semester,admission_year,approved,suspended,admin",
        )
        .single(),
    );
    return { ok: true, profile: updated };
  }

  if (action === "admin") {
    requireAdmin(profile, mfa);
    check(b.operation, "Missing admin operation.", 400);
    if (b.operation === "save-settings") {
      return adminSettings(ctx, b);
    }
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

  if (action === "download-check") {
    const item = await accessible(ctx, b.id);
    return { id: item.id, title: item.title, ...(await downloadRights(ctx, item.id)) };
  }

  if (action === "read" || action === "download") {
    return read(ctx, b, action === "download");
  }
  if (action === "order") return order(ctx, b);
  if (action === "confirm") return confirmPayment(ctx, b);

  throw new Denied("Not found", 404);
}

export async function GET(
  req: Request,
  { params }: { params: Promise<{ action: string }> },
) {
  const headers = { "Cache-Control": "private,no-store" };
  const { action } = await params;
  if (action !== "session") {
    return Response.json({ error: "Not found" }, { status: 404, headers });
  }
  if (!isSupabaseConfigured()) {
    return Response.json({ user: null, configured: false }, { status: 200, headers });
  }
  try {
    const ctx = await identity(req);
    return Response.json(
      {
        configured: true,
        user: {
          id: ctx.profile.id,
          full_name: ctx.profile.full_name,
          email: ctx.profile.email,
          admin: !!ctx.profile.admin,
          suspended: !!ctx.profile.suspended,
          semester: ctx.profile.semester ?? null,
          department_id: ctx.profile.department_id ?? null,
        },
      },
      { status: 200, headers },
    );
  } catch {
    return Response.json({ configured: true, user: null }, { status: 200, headers });
  }
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ action: string }> },
) {
  const headers = { "Cache-Control": "private,no-store" };
  const { action } = await params;
  const nativeAuth = ["register", "login", "admin-login", "verify", "forgot", "reset"].includes(action)
    && (req.headers.get("content-type") || "").startsWith("application/x-www-form-urlencoded")
    && (req.headers.get("accept") || "").includes("text/html");
  try {
    const r = await handle(req, action);
    if (nativeAuth && !(r instanceof Response)) {
      const response = r as { redirect?: string; next?: string };
      const target = response.redirect || (response.next === "verify" || response.next === "reset"
        ? `/${response.next}?notice=${response.next}` : "/login");
      // Native form submission must never put passwords or account details in the URL.
      return new Response(null, { status: 303, headers: { ...headers, Location: target } });
    }
    return r instanceof Response ? r : Response.json(r, { headers });
  } catch (e) {
    const status =
      e instanceof Denied ? e.status : e instanceof z.ZodError ? 400 : 500;
    if (nativeAuth) {
      const page = action === "admin-login" ? "/admin/login" : "/" + action;
      const reason = status === 503 ? "config" : status === 429 ? "rate_limit" : status === 400 ? "invalid_input" : status === 403 && !isOriginAllowed(req) ? "origin" : "auth_failed";
      return new Response(null, { status: 303, headers: { ...headers, Location: `${page}?error=${reason}` } });
    }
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
