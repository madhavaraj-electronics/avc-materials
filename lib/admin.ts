import { z } from "zod";
import { check, result, type Context, type Input } from "./server";
import { forms } from "./forms";
import { upload } from "./pdf";
import { paymentsConfigured } from "./payment";

export function requireAdmin(
  profile: { approved: boolean; admin: boolean; suspended?: boolean },
  mfa: boolean,
) {
  check(profile.approved && !profile.suspended && profile.admin && mfa);
}

export async function adminDashboard(ctx: Context) {
  requireAdmin(ctx.profile, ctx.mfa);
  const stats = result(await ctx.db.rpc("admin_stats"));
  return {
    stats,
    paymentsActive: paymentsConfigured(),
    supabaseConfigured: true,
  };
}

export async function adminSettings(ctx: Context, b?: Input) {
  requireAdmin(ctx.profile, ctx.mfa);
  const { db, profile } = ctx;
  if (b?.operation === "save-settings") {
    const allowed = z
      .object({
        portal_name: z.string().trim().min(2).max(80).default("AVC Engineering"),
        portal_subtitle: z
          .string()
          .trim()
          .min(2)
          .max(120)
          .default("Study Materials Portal"),
        support_email: z
          .string()
          .trim()
          .max(254)
          .optional()
          .transform((v) => v || ""),
        footer_note: z
          .string()
          .trim()
          .max(160)
          .default("Independent student resource • Unofficial"),
      })
      .parse(b);
    result(
      await db
        .from("site_settings")
        .upsert({
          key: "portal",
          value: allowed,
          updated_at: new Date().toISOString(),
        })
        .select("key"),
    );
    result(
      await db
        .from("admin_audit_logs")
        .insert({
          user_id: profile.id,
          action: "updated site_settings",
          target: "portal",
        })
        .select("id"),
    );
    return { ok: true, settings: allowed };
  }
  const { data } = await db
    .from("site_settings")
    .select("value")
    .eq("key", "portal")
    .maybeSingle();
  return {
    settings: data?.value || {
      portal_name: "AVC Engineering",
      portal_subtitle: "Study Materials Portal",
      support_email: "",
      footer_note: "Independent student resource • Unofficial",
    },
    paymentsActive: paymentsConfigured(),
    announcements: result(
      await db
        .from("announcements")
        .select()
        .order("created_at", { ascending: false })
        .limit(25),
    ),
  };
}

export async function adminStudentDetail(ctx: Context, studentId: string) {
  requireAdmin(ctx.profile, ctx.mfa);
  const id = z.uuid().parse(studentId);
  const { db } = ctx;
  const student = result(
    await db
      .from("profiles")
      .select(
        "id,full_name,email,register_number,department_id,semester,admission_year,approved,suspended,admin,created_at",
      )
      .eq("id", id)
      .single(),
  );
  const [orders, entitlements, downloads, views] = await Promise.all([
    db
      .from("orders")
      .select(
        "id,amount_paise,status,provider_order,created_at,access_plans(name),materials(title)",
      )
      .eq("user_id", id)
      .order("created_at", { ascending: false })
      .limit(50),
    db
      .from("entitlements")
      .select("id,expires_at,can_download,created_at,access_plans(name),materials(title)")
      .eq("user_id", id)
      .order("created_at", { ascending: false })
      .limit(50),
    db
      .from("access_logs")
      .select("id,page,action,created_at,materials(title)")
      .eq("user_id", id)
      .eq("action", "download")
      .order("created_at", { ascending: false })
      .limit(50),
    db
      .from("access_logs")
      .select("id,page,action,created_at,materials(title)")
      .eq("user_id", id)
      .eq("action", "read")
      .order("created_at", { ascending: false })
      .limit(50),
  ]);
  return {
    student,
    orders: result(orders),
    entitlements: result(entitlements),
    downloads: result(downloads),
    views: result(views),
  };
}

export async function manage(ctx: Context, b: Input, file?: File) {
  const { db, profile } = ctx;
  requireAdmin(profile, ctx.mfa);
  const table = z.enum(Object.keys(forms)).parse(b.table);
  const fields = forms[table];
  const base = db.from(table);
  const key = table === "semesters" ? z.coerce.number().int() : z.uuid();

  if (!b.operation) {
    const offset = z.coerce
      .number()
      .int()
      .min(0)
      .parse(b.offset || 0);
    const search = (b.q || "").trim().toLowerCase();

    const selectStr =
      table === "materials"
        ? "*,material_files(pages,size_bytes),subjects(id,name,code,regulation),material_categories(id,name)"
        : table === "profiles"
          ? "id,full_name,email,register_number,department_id,semester,admission_year,approved,suspended,admin,created_at"
          : table === "orders"
            ? "*,profiles(full_name,email),access_plans(name),materials(title),payment_transactions(provider_payment,status,created_at)"
            : table === "entitlements"
              ? "*,profiles(full_name,email),access_plans(name),materials(title)"
              : table === "access_logs"
                ? "*,profiles(full_name,email),materials(title)"
                : table === "admin_audit_logs"
                  ? "*,profiles(full_name,email)"
                  : table === "subject_offerings"
                    ? "*,departments(code,name),subjects(code,name,regulation)"
                    : "*";

    let query = base
      .select(selectStr)
      .order(table === "semesters" ? "id" : "created_at", {
        ascending: table === "semesters",
      })
      .range(offset, offset + 24);

    const safeSearch = search.replace(/[^a-z0-9 @._-]/gi, "");
    if (safeSearch && table === "profiles") {
      query = query.or(
        `full_name.ilike.%${safeSearch}%,email.ilike.%${safeSearch}%,register_number.ilike.%${safeSearch}%`,
      );
    } else if (safeSearch && table === "materials") {
      query = query.ilike("title", `%${safeSearch}%`);
    } else if (safeSearch && table === "subjects") {
      query = query.or(
        `name.ilike.%${safeSearch}%,code.ilike.%${safeSearch}%`,
      );
    }

    const rows = result(await query) as unknown as Record<string, unknown>[];

    // Attach real view & download counts per material in admin view.
    if (table === "materials" && rows.length) {
      const ids = rows.map((r) => String(r.id));
      const { data: logs } = await db
        .from("access_logs")
        .select("material_id, action")
        .in("material_id", ids);
      const counts = new Map<string, { views: number; downloads: number }>();
      for (const l of logs || []) {
        if (!l.material_id) continue;
        const entry = counts.get(l.material_id) || { views: 0, downloads: 0 };
        if (l.action === "download") entry.downloads++;
        else entry.views++;
        counts.set(l.material_id, entry);
      }
      for (const r of rows) {
        const c = counts.get(String(r.id)) || { views: 0, downloads: 0 };
        r.view_count = c.views;
        r.download_count = c.downloads;
      }
    }

    const options: Record<string, unknown> = {};
    for (const type of new Set(Object.values(fields))) {
      const ref = type.replace("?", "");
      if (Object.hasOwn(forms, ref)) {
        options[ref] = result(
          await db
            .from(ref)
            .select(
              (
                {
                  profiles: "id,register_number,full_name,email",
                  materials: "id,title",
                  semesters: "id",
                  subjects: "id,code,name,regulation",
                } as Record<string, string>
              )[ref] || "id,name",
            )
            .order("id"),
        );
      }
    }
    return { rows, options };
  }

  check(Object.keys(fields).length);
  const id = b.id ? key.parse(b.id) : null;
  const operation = z
    .enum(["save", "delete", "upload", "toggle-publish", "toggle-suspend"])
    .parse(b.operation);

  if (["semesters", "profiles"].includes(table)) {
    check(id && (operation === "save" || operation === "toggle-suspend"));
  }
  if (table === "profiles") {
    check(
      id !== profile.id &&
        !result(await base.select("admin").eq("id", id).single()).admin,
      "Cannot modify another administrator or your own account here.",
      403,
    );
  }

  const audit = async (action: string, target = String(id || "new")) =>
    result(
      await db
        .from("admin_audit_logs")
        .insert({ user_id: profile.id, action: action + " " + table, target })
        .select("id"),
    );

  const bucket = db.storage.from("materials");

  if (operation === "toggle-suspend") {
    check(table === "profiles" && id);
    const current = result(await base.select("suspended").eq("id", id).single());
    result(
      await base
        .update({ suspended: !current.suspended })
        .eq("id", id)
        .select("id")
        .single(),
    );
    await audit(!current.suspended ? "suspended" : "reactivated");
    return { ok: true, suspended: !current.suspended };
  }

  if (operation === "toggle-publish") {
    check(table === "materials" && id);
    const current = result(
      await base.select("published, video").eq("id", id).single(),
    );
    const nextPub = !current.published;
    if (nextPub && !current.video) {
      check(
        result(
          await db.from("material_files").select("id").eq("material_id", id),
        ).length,
        "Upload a PDF file before publishing this material.",
      );
    }
    result(
      await base
        .update({ published: nextPub, updated_at: new Date().toISOString() })
        .eq("id", id)
        .select("id")
        .single(),
    );
    await audit(nextPub ? "published" : "unpublished");
    return { ok: true, published: nextPub };
  }

  await audit("attempt " + operation);

  if (operation === "upload") {
    check(table === "materials" && file && typeof id === "string");
    const info = await upload(db, id, file);
    await audit("uploaded pdf", id);
    return { ok: true, ...info };
  }

  if (operation === "delete") {
    check(id);
    const old =
      table === "materials"
        ? await db
            .from("material_files")
            .select("path")
            .eq("material_id", id)
            .maybeSingle()
        : null;
    check(!old?.error);
    result(await base.delete().eq("id", id).select("id").single());
    if (old?.data) await bucket.remove([old.data.path]).catch(() => {});
    await audit("deleted");
    return { ok: true };
  }

  // Save (create / update)
  const values: Record<string, unknown> = {};
  for (const [name, type] of Object.entries(fields)) {
    const raw = b[name];
    const v = typeof raw === "string" ? raw.trim() : "";
    if (type === "checkbox") {
      values[name] = v === "on" || v === "true" || v === "1";
      continue;
    }
    if (!v && type.endsWith("?")) {
      values[name] = name === "download_price_paise" ? 0 : null;
      continue;
    }
    const t = type.replace("?", "");
    values[name] =
      t === "number" || t === "semesters"
        ? name === "download_price_paise"
          ? z.coerce.number().int().min(0).parse(v)
          : z.coerce.number().int().positive().parse(v)
        : t === "url"
          ? z
              .url({ protocol: /^https$/ })
              .max(1000)
              .parse(v)
          : Object.hasOwn(forms, t)
            ? z.uuid().parse(v)
            : t.includes("|")
              ? z.enum(t.split("|")).parse(v)
              : z
                  .string()
                  .min(1)
                  .max(t === "textarea" ? 4000 : 160)
                  .parse(v);
  }

  if (table === "profiles") {
    if (typeof values.register_number === "string") {
      const reg = values.register_number.toUpperCase();
      check(
        /^[A-Z0-9-]{4,32}$/.test(reg),
        "Register number must be 4–32 letters, numbers, or hyphens.",
        400,
      );
      values.register_number = reg;
    }
    if (values.full_name === null) {
      delete values.full_name;
    }
  }

  if (table === "materials") {
    values.updated_at = new Date().toISOString();
    if (values.unit) {
      check(
        Number(values.unit) <=
          result(
            await db
              .from("subjects")
              .select("units")
              .eq("id", values.subject_id)
              .single(),
          ).units,
        "Unit number exceeds this subject's unit count.",
      );
    }
    if (values.video) {
      values.access = "free";
      values.download_price_paise = 0;
    }
    if (values.published && !values.video) {
      check(
        id &&
          result(
            await db.from("material_files").select("id").eq("material_id", id),
          ).length,
        "Save as draft first, upload a PDF, then publish.",
      );
    }
  }

  if (table === "entitlements") {
    check(!id);
    check(
      values.plan_id || values.material_id,
      "Select either an access plan or a specific PDF material.",
      400,
    );
    values.can_download = true;
    if (values.plan_id) {
      const plan = result(
        await db
          .from("access_plans")
          .select()
          .eq("id", values.plan_id)
          .single(),
      );
      if (plan.days) {
        values.expires_at = new Date(
          Date.now() + 86400000 * plan.days,
        ).toISOString();
      }
    }
  }

  if (table === "access_plans" && id) {
    const current = result(await base.select().eq("id", id).single());
    for (const k of [
      "days",
      "material_id",
      "subject_id",
      "semester",
      "download",
    ]) {
      check(
        current[k] === values[k],
        "Create a new plan to change its scope.",
      );
    }
  }

  const changed = result(
    await (id ? base.update(values).eq("id", id) : base.insert(values))
      .select("id")
      .single(),
  );
  await audit(id ? "updated" : "created", String(changed.id));
  return { ok: true, id: changed.id };
}
