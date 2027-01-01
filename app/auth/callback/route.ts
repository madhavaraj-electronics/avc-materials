import { NextResponse } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import {
  client,
  ensureProfile,
  getRequestOrigin,
  isSupabaseConfigured,
  safeNextPath,
  setSessionCookies,
} from "@/lib/server";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const next = safeNextPath(url.searchParams.get("next"), "/");
  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type") as EmailOtpType | null;

  const baseOrigin = getRequestOrigin(req) || url.origin;

  if (!isSupabaseConfigured()) {
    return NextResponse.redirect(
      new URL("/login?error=config", baseOrigin),
    );
  }

  try {
    const auth = client().auth;
    if (code) {
      const { data, error } = await auth.exchangeCodeForSession(code);
      if (error || !data.session || !data.user) {
        console.error("[auth:callback] exchangeCodeForSession failed", {
          code: error?.code,
          message: error?.message,
        });
        return NextResponse.redirect(
          new URL("/login?error=verification_failed", baseOrigin),
        );
      }
      await ensureProfile(client(true), data.user);
      await setSessionCookies(
        data.session.access_token,
        data.session.expires_in,
        data.session.refresh_token,
        req,
      );
      return NextResponse.redirect(new URL(next, baseOrigin));
    }

    if (tokenHash && type) {
      const { data, error } = await auth.verifyOtp({
        token_hash: tokenHash,
        type,
      });
      if (error || !data.user) {
        console.error("[auth:callback] verifyOtp failed", {
          code: error?.code,
          message: error?.message,
        });
        return NextResponse.redirect(
          new URL("/login?error=verification_failed", baseOrigin),
        );
      }
      await ensureProfile(client(true), data.user);
      if (data.session) {
        await setSessionCookies(
          data.session.access_token,
          data.session.expires_in,
          data.session.refresh_token,
          req,
        );
        return NextResponse.redirect(new URL(next, baseOrigin));
      }
      return NextResponse.redirect(
        new URL("/login?verified=1", baseOrigin),
      );
    }

    return NextResponse.redirect(new URL("/login?error=missing_code", baseOrigin));
  } catch (err) {
    console.error("[auth:callback] unexpected error", (err as Error).message);
    return NextResponse.redirect(
      new URL("/login?error=verification_failed", baseOrigin),
    );
  }
}
