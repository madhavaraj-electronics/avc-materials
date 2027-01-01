import { z } from "zod";
import { check, result, type Context, type Input } from "./server";
import { forms } from "./forms";
import { upload } from "./pdf";
export function requireAdmin(
  profile: { approved: boolean; admin: boolean },
  mfa: boolean,
) {
  check(profile.approved && profile.admin && mfa);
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
    const rows = result(
      await base
        .select(
          table === "materials" ? "*,material_files(pages,size_bytes)" : "*",
        )
        .order(table === "semesters" ? "id" : "created_at", {
          ascending: table === "semesters",
        })
        .range(offset, offset + 24),
    );
    const options: Record<string, unknown> = {};
    for (const type of new Set(Object.values(fields))) {
      const ref = type.replace("?", "");
      if (Object.hasOwn(forms, ref))
        options[ref] = result(
          await db
            .from(ref)
            .select(
              (
                {
                  profiles: "id,register_number,full_name",
                  materials: "id,title",
                  semesters: "id",
                  subjects: "id,code,name,regulation",
                } as Record<string, string>
              )[ref] || "id,name",
            )
            .order("id"),
        );
    }
    return { rows, options };
  }
  check(Object.keys(fields).length);
  const id = b.id ? key.parse(b.id) : null;
  const operation = z.enum(["save", "delete", "upload"]).parse(b.operation);
  if (["semesters", "profiles"].includes(table))
    check(id && operation === "save");
  if (table === "profiles")
    check(
      id !== profile.id &&
        !result(await base.select("admin").eq("id", id).single()).admin,
    );
  const audit = async (action: string, target = String(id || "new")) =>
    result(
      await db
        .from("admin_audit_logs")
        .insert({ user_id: profile.id, action: action + " " + table, target })
        .select("id"),
    );
  await audit("attempt " + operation);
  const bucket = db.storage.from("materials");
  if (operation === "upload") {
    check(table === "materials" && file && typeof id === "string");
    await upload(db, id, file);
  } else if (operation === "delete") {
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
    if (old?.data) result(await bucket.remove([old.data.path]));
  } else {
    const values: Record<string, unknown> = {};
    for (const [name, type] of Object.entries(fields)) {
      const v = b[name]?.trim();
      if (!v && type.endsWith("?")) {
        values[name] = null;
        continue;
      }
      const t = type.replace("?", "");
      values[name] =
        t === "checkbox"
          ? v === "on"
          : t === "number" || t === "semesters"
            ? z.coerce.number().int().positive().parse(v)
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
    if (table === "materials") {
      if (values.unit)
        check(
          Number(values.unit) <=
            result(
              await db
                .from("subjects")
                .select("units")
                .eq("id", values.subject_id)
                .single(),
            ).units,
          "Unit exceeds subject count.",
        );
      if (values.published && !values.video)
        check(
          id &&
            result(
              await db
                .from("material_files")
                .select("id")
                .eq("material_id", id),
            ).length,
          "Save a draft, upload a PDF, then publish.",
        );
    }
    if (table === "entitlements") {
      check(!id);
      const plan = result(
        await db
          .from("access_plans")
          .select()
          .eq("id", values.plan_id)
          .single(),
      );
      if (plan.days)
        values.expires_at = new Date(
          Date.now() + 86400000 * plan.days,
        ).toISOString();
    }
    if (table === "access_plans" && id) {
      const current = result(await base.select().eq("id", id).single());
      for (const k of [
        "days",
        "material_id",
        "subject_id",
        "semester",
        "download",
      ])
        check(
          current[k] === values[k],
          "Create a new plan to change its scope.",
        );
    }
    const changed = result(
      await (id ? base.update(values).eq("id", id) : base.insert(values))
        .select("id")
        .single(),
    );
    await audit("saved", changed.id);
    return { ok: true };
  }
  await audit(operation);
  return { ok: true };
}
