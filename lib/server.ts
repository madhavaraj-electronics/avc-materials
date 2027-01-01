import { createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { z } from "zod";
import { createHash } from "node:crypto";
export const catalogConfigured = !!(
  process.env.SUPABASE_URL && process.env.SUPABASE_PUBLISHABLE_KEY
);
export const configured = catalogConfigured && !!process.env.SUPABASE_SECRET_KEY;
export function client(privileged = false) {
  return createClient(
    process.env.SUPABASE_URL!,
    privileged
      ? process.env.SUPABASE_SECRET_KEY!
      : process.env.SUPABASE_PUBLISHABLE_KEY!,
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    },
  );
}
export class Denied extends Error {
  constructor(
    message = "Access denied",
    public status = 403,
  ) {
    super(message);
  }
}
export function check(
  ok: unknown,
  message?: string,
  status?: number,
): asserts ok {
  if (!ok) throw new Denied(message, status);
}
export function result<T>(r: { data: T; error: unknown }): NonNullable<T> {
  if (r.error || r.data == null)
    throw new Denied(
      "Unable to complete request. Check the details and try again.",
      400,
    );
  return r.data;
}
export async function limit(key: string, max: number) {
  check(
    result(
      await client(true).rpc("throttle", {
        k: createHash("sha256").update(key).digest("hex"),
        maximum: max,
      }),
    ),
    "Too many requests. Try again in a minute.",
    429,
  );
}
export async function identity(req: Request) {
  const token =
    req.headers.get("Authorization")?.match(/^Bearer (.+)$/)?.[1] ||
    (await cookies()).get("portal")?.value;
  check(token, "Please log in.", 401);
  const db = client(true);
  const {
    data: { user },
  } = await db.auth.getUser(token);
  check(user?.email_confirmed_at, "Session expired. Please log in again.", 401);
  const claims = JSON.parse(
    Buffer.from(token.split(".")[1], "base64url").toString(),
  );
  check(
    claims.exp > Date.now() / 1000 &&
      result(
        await db.rpc("live_session", { sid: claims.session_id, uid: user.id }),
      ),
    "Session expired.",
    401,
  );
  const profile = result(
    await db.from("profiles").select().eq("id", user.id).single(),
  );
  return { profile, user, token, mfa: claims.aal === "aal2", db };
}
export type Context = Awaited<ReturnType<typeof identity>>;
export type Input = Record<string, string>;
async function session(token: string, ttl: number) {
  (await cookies()).set("portal", token, {
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    httpOnly: true,
    path: "/",
    maxAge: ttl,
  });
  return { redirect: "/dashboard" };
}
export async function authenticate(action: string, b: Input, req: Request) {
  const auth = client().auth;
  if (action === "logout") {
    const cookie = await cookies();
    const token = cookie.get("portal")?.value;
    cookie.delete("portal");
    if (token) await client(true).auth.admin.signOut(token, "local");
    return { redirect: "/" };
  }
  const email = z.email().max(254).parse(b.email).toLowerCase();
  await limit("email:" + email, 6);
  const options = { captchaToken: b["cf-turnstile-response"] };
  const password = () => z.string().min(10).max(128).parse(b.password);
  if (action === "register") {
    const data = z
      .object({
        full_name: z.string().trim().min(2).max(100),
        register_number: z
          .string()
          .trim()
          .regex(/^[A-Za-z0-9-]{4,32}$/),
        department_id: z.uuid(),
        semester: z.coerce.number().int().min(1).max(8),
        admission_year: z.coerce
          .number()
          .int()
          .min(1900)
          .max(new Date().getFullYear()),
      })
      .parse(b);
    await auth.signUp({
      email,
      password: password(),
      options: { ...options, data },
    });
    return {
      message:
        "If registration was accepted, check your email for the verification code. Contact an administrator if it does not arrive.",
      next: "verify",
    };
  }
  if (action === "forgot") {
    await auth.resetPasswordForEmail(email, options);
    return {
      next: "reset",
      message: "If eligible, you will receive a recovery code by email.",
    };
  }
  if (action === "reset" || action === "verify") {
    const { error } = await auth.verifyOtp({
      email,
      token: z
        .string()
        .regex(/^\d{6,10}$/)
        .parse(b.code),
      type: action === "reset" ? "recovery" : "signup",
      options,
    });
    check(!error, "Invalid or expired code.");
    if (action === "reset")
      check(
        !(await auth.updateUser({ password: password() })).error,
        "Password change failed. Request another code.",
      );
    await auth.signOut();
    return { redirect: "/login" };
  }
  const { data } = await auth.signInWithPassword({
    email,
    password: password(),
    options,
  });
  check(
    data.session,
    "Unable to sign in. Check your details and email verification.",
  );
  return session(data.session.access_token, data.session.expires_in);
}
export async function factor(
  { token, user, profile }: Context,
  code: string,
  factorId: string,
) {
  check(profile.admin);
  const request = async (path: string, body: object) => {
    const r = await fetch(
      process.env.SUPABASE_URL + "/auth/v1/factors" + path,
      {
        method: "POST",
        headers: {
          apikey: process.env.SUPABASE_PUBLISHABLE_KEY!,
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      },
    );
    check(r.ok, "Authenticator request failed. Check the code and retry.");
    return r.json();
  };
  const existing = user.factors?.find(
    (f) => f.factor_type === "totp" && f.status === "verified",
  );
  if (!code) {
    if (existing) return { ready: true };
    const f = await request("", {
      factor_type: "totp",
      friendly_name: "Portal " + Date.now(),
    });
    return { secret: f.totp.secret, id: f.id };
  }
  const id = existing?.id || user.factors?.find((f) => f.id === factorId)?.id;
  check(id);
  const challenge = await request("/" + id + "/challenge", {});
  const s = await request("/" + id + "/verify", {
    challenge_id: challenge.id,
    code: z
      .string()
      .regex(/^\d{6}$/)
      .parse(code),
  });
  return session(s.access_token, s.expires_in);
}
