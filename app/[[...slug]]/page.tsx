import { cookies } from "next/headers";
import { Portal } from "@/components/portal";
import { initial, semesters } from "@/lib/catalog";
import { client, configured, catalogConfigured, result } from "@/lib/server";
export default async function Page({
  params,
}: {
  params: Promise<{ slug?: string[] }>;
}) {
  const db = catalogConfigured ? client() : null;
  const catalog = db
    ? await Promise.all([
        db.from("departments").select("code,name,id").order("created_at"),
        db.from("semesters").select("id").order("id"),
      ])
    : null;
  const departments = catalog ? result(catalog[0]) : initial;
  const terms = catalog ? result(catalog[1]).map((s) => s.id) : semesters;
  return (
    <Portal
      terms={terms}
      path={(await params).slug || []}
      departments={departments}
      signed={(await cookies()).has("portal")}
      available={configured}
    />
  );
}
