import { Portal } from "@/components/portal";
import { initial, semesters } from "@/lib/catalog";
import {
  client,
  getCurrentSessionUser,
  getSupabasePublishableKey,
  getSupabaseUrl,
  isSupabaseConfigured,
  result,
} from "@/lib/server";

export const dynamic = "force-dynamic";

export default async function Page({
  params,
}: {
  params: Promise<{ slug?: string[] }>;
}) {
  const hasCatalog = !!(getSupabaseUrl() && getSupabasePublishableKey());
  let departments = initial;
  let terms = semesters;

  if (hasCatalog) {
    try {
      const db = client();
      const [depRes, semRes] = await Promise.all([
        db.from("departments").select("code,name,id").order("created_at"),
        db.from("semesters").select("id").order("id"),
      ]);
      departments = result(depRes);
      terms = result(semRes).map((s) => s.id);
    } catch (err) {
      console.error("[catalog] fallback to default catalog", (err as Error).message);
    }
  }

  const { user: currentUser, hasRefreshCookie } = await getCurrentSessionUser();
  const signed = !!currentUser;

  return (
    <Portal
      terms={terms}
      path={(await params).slug || []}
      departments={departments}
      signed={signed}
      currentUser={currentUser}
      hasRefreshCookie={hasRefreshCookie}
      available={isSupabaseConfigured()}
    />
  );
}
