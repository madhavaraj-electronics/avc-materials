import { z } from "zod";
import { result, check, type Context, type Input } from "./server";
export async function library({ db, profile }: Context, b: Input) {
  const filters = z
    .object({
      department: z.uuid().optional(),
      semester: z.coerce.number().int().min(1).max(8).optional(),
      unit: z.coerce.number().int().positive().optional(),
      category: z.uuid().optional(),
      subject: z.uuid().optional(),
      q: z.string().max(90).optional(),
      offset: z.coerce.number().int().nonnegative().default(0),
      sort: z.string().optional(),
    })
    .parse(Object.fromEntries(Object.entries(b).filter(([, v]) => v !== "")));
  const uid = profile.id;
  const page = b.page;
  if (page === "profile" || page === "settings") return {};
  if (page === "payments")
    return {
      orders: result(
        await db
          .from("orders")
          .select(
            "*,access_plans(name),payment_transactions(status,created_at)",
          )
          .eq("user_id", uid)
          .order("created_at", { ascending: false }),
      ),
    };
  const notices = async () =>
    result(
      await db
        .from("announcements")
        .select()
        .order("created_at", { ascending: false })
        .range(
          filters.offset,
          filters.offset + (page === "dashboard" ? 2 : 12),
        ),
    );
  if (page === "announcements") return { notices: await notices() };
  const search = async (extra: object) =>
    result(await db.rpc("library", { uid, filters: { ...filters, ...extra } }));
  if (page === "materials" || page === "bookmarks")
    return {
      items: await search({ mode: page === "bookmarks" ? "saved" : "all" }),
      categories: result(
        await db.from("material_categories").select().order("name"),
      ),
    };
  if (page === "dashboard" || page === "departments" || page === "subjects") {
    const department =
      page === "dashboard" ? profile.department_id : filters.department;
    const semester = page === "dashboard" ? profile.semester : filters.semester;
    let query = db
      .from("subject_offerings")
      .select(
        "subjects!inner(*),departments!inner(active),semesters!inner(active)",
      )
      .eq("departments.active", true)
      .eq("semesters.active", true);
    if (department) query = query.eq("department_id", department);
    if (semester) query = query.eq("semester", semester);
    if (filters.subject) query = query.eq("subject_id", filters.subject);
    const subjects = [
      ...new Map(
        result(await query).map((r) => [
          Reflect.get(r.subjects, "id"),
          r.subjects,
        ]),
      ).values(),
    ];
    return {
      subjects,
      ...(page === "dashboard"
        ? {
            notices: await notices(),
            recent: (await search({ mode: "recent" })).slice(0, 4),
            saved: (await search({ mode: "saved" })).slice(0, 4),
            items: (await search({ department, semester })).slice(0, 5),
          }
        : {}),
    };
  }
  throw new Error("Unknown page");
}
export async function accessible(ctx: Context, id: string) {
  const rows = result(
    await ctx.db.rpc("library", {
      uid: ctx.profile.id,
      filters: { id: z.uuid().parse(id), offset: 0 },
    }),
  );
  check(rows.length);
  return rows[0];
}
