import { cookies } from "next/headers";
import { Portal } from "@/components/portal";
import { initial, semesters } from "@/lib/catalog";
import { client, configured, result } from "@/lib/server";
export default async function Page({
  params,
}: {
  params: Promise<{ slug?: string[] }>;
}) {
  const db = configured ? client() : null;
  const departments = db
    ? result(
        await db.from("departments").select("code,name,id").order("created_at"),
      )
    : initial;
  const terms = db
    ? result(await db.from("semesters").select("id").order("id")).map(
        (s) => s.id,
      )
    : semesters;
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
