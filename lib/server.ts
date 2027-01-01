import { createClient, type User } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { z } from "zod";
import { createHash } from "node:crypto";

export const STUDENT_PASSWORD_MIN = 6;
export const ADMIN_PASSWORD_MIN = 10;

export function getSupabaseUrl() {
  return process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "";
}
export function getSupabasePublishableKey() {
  return (
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    ""
  );
}
export function getSupabaseSecretKey() {
  return (
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    ""
  );
}

export const catalogConfigured = !!(
  getSupabaseUrl() && getSupabasePublishableKey()
);
export const configured = catalogConfigured && !!getSupabaseSecretKey();

export function isSupabaseConfigured() {
  return !!(
    getSupabaseUrl() &&
    getSupabasePublishableKey() &&
    getSupabaseSecretKey()
  );
}

export function client(privileged = false) {
  return createClient(
    getSupabaseUrl(),
    privileged ? getSupabaseSecretKey() : getSupabasePublishableKey(),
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
  if (r.error || r.data == null) {
    if (r.error) {
      const err = r.error as { code?: string; message?: string };
      console.error("[db] query failed", { code: err.code, message: err.message });
    }
    throw new Denied(
      "Unable to complete request. Check the details and try again.",
      400,
    );
  }
  return r.data;
}

function getProxyOrigin(req: Request): string | null {
  const host = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || req.headers.get("host");
  if (!host) return null;
  const proto =
    req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ||
    (host.startsWith("localhost") || host.startsWith("127.0.0.1") ? "http" : "https");
  return `${proto}://${host}`;
}

export function getRequestOrigin(req: Request): string | undefined {
  const origin = req.headers.get("origin")?.replace(/\/$/, "");
  if (origin && isOriginAllowed(req)) return origin;
  return getProxyOrigin(req) || process.env.SITE_URL?.replace(/\/$/, "") || undefined;
}

export function isOriginAllowed(req: Request) {
  const bearer = req.headers.get("authorization")?.startsWith("Bearer ");
  const origin = req.headers.get("origin")?.replace(/\/$/, "");
  if (bearer && !origin) return true;
  if (!origin) return false;
  if (process.env.SITE_URL && origin === process.env.SITE_URL.replace(/\/$/, "")) {
    return true;
  }
  const proxyOrigin = getProxyOrigin(req);
  if (proxyOrigin && origin === proxyOrigin) return true;
  try {
    const reqUrlOrigin = new URL(req.url).origin;
    if (origin === reqUrlOrigin) return true;
  } catch {
    // Ignore malformed URL
  }
  if (
    process.env.NODE_ENV === "development" &&
    (origin === "http://localhost:3000" || origin === "http://127.0.0.1:3000")
  ) {
    return true;
  }
  return false;
}

export function safeNextPath(input: string | null | undefined, fallback = "/") {
  if (!input || !input.startsWith("/") || input.startsWith("//") || input.includes("\\")) {
    return fallback;
  }
  return input;
}

export async function limit(key: string, max: number) {
  const res = await client(true).rpc("throttle", {
    k: createHash("sha256").update(key).digest("hex"),
    maximum: max,
  });
  if (res.error) {
    console.error("[rate-limit] throttle rpc failed", {
      code: res.error.code,
      message: res.error.message,
    });
    // Fail cleanly with a helpful DB configuration message if migrations haven't been run.
    throw new Denied(
      "Database setup is incomplete. Ensure the Supabase migrations have been applied.",
      503,
    );
  }
  check(
    res.data,
    "Too many requests. Please wait a minute and try again.",
    429,
  );
}

function cookieSecure(req?: Request) {
  if (req) {
    const proto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
    if (proto) return proto === "https";
    return req.url.startsWith("https://");
  }
  return process.env.NODE_ENV === "production";
}

function cookieOptions(maxAge: number, req?: Request) {
  const secure = cookieSecure(req);
  if (secure) {
    // SameSite=None; Secure; Partitioned keeps HttpOnly session cookies working inside HTTPS iframes & browsers.
    return {
      sameSite: "none" as const,
      secure: true,
      httpOnly: true,
      partitioned: true,
      path: "/",
      maxAge,
    };
  }
  return {
    sameSite: "lax" as const,
    secure: false,
    httpOnly: true,
    path: "/",
    maxAge,
  };
}

export async function setSessionCookies(
  accessToken: string,
  expiresIn: number,
  refreshToken?: string,
  req?: Request,
) {
  const jar = await cookies();
  jar.set("portal", accessToken, cookieOptions(Math.max(expiresIn || 3600, 60), req));
  if (refreshToken) {
    jar.set("portal_rt", refreshToken, cookieOptions(60 * 60 * 24 * 30, req));
  }
}

export async function clearSessionCookies(req?: Request) {
  const jar = await cookies();
  jar.set("portal", "", cookieOptions(0, req));
  jar.set("portal_rt", "", cookieOptions(0, req));
}

function decodeClaims(token: string) {
  const parts = token.split(".");
  check(parts.length === 3, "Session expired. Please log in again.", 401);
  try {
    return JSON.parse(Buffer.from(parts[1], "base64url").toString());
  } catch {
    throw new Denied("Session expired. Please log in again.", 401);
  }
}

function safeDecodeClaims(token: string): Record<string, unknown> | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    return JSON.parse(Buffer.from(parts[1], "base64url").toString());
  } catch {
    return null;
  }
}

function deriveFullName(user: User, meta?: Record<string, unknown>) {
  const raw =
    (typeof meta?.full_name === "string" && meta.full_name) ||
    (typeof user.user_metadata?.full_name === "string" && user.user_metadata.full_name) ||
    (user.email ? user.email.split("@")[0] : "Student");
  return raw.trim().slice(0, 100) || "Student";
}

/**
 * Guarantees a student profile record exists for the given Supabase Auth user.
 * Never overwrites existing privileges (admin/approved/suspended) and never stores passwords.
 */
export async function ensureProfile(
  db: ReturnType<typeof client>,
  user: User,
  meta?: Record<string, unknown>,
) {
  const existing = await db
    .from("profiles")
    .select()
    .eq("id", user.id)
    .maybeSingle();

  if (existing.data) return existing.data;
  if (existing.error) {
    console.error("[profile] lookup failed", {
      code: existing.error.code,
      message: existing.error.message,
    });
  }

  const row: Record<string, string | number | boolean | null> = {
    id: user.id,
    full_name: deriveFullName(user, meta),
    email: (user.email || "").toLowerCase(),
    approved: true,
    suspended: false,
    admin: false,
  };

  const regRaw =
    (typeof meta?.register_number === "string" && meta.register_number) ||
    (typeof user.user_metadata?.register_number === "string" && user.user_metadata.register_number) ||
    "";
  const reg = regRaw.trim().toUpperCase();
  if (/^[A-Z0-9-]{4,32}$/.test(reg)) row.register_number = reg;

  const depRaw =
    (typeof meta?.department_id === "string" && meta.department_id) ||
    (typeof user.user_metadata?.department_id === "string" && user.user_metadata.department_id) ||
    "";
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(depRaw.trim())) {
    row.department_id = depRaw.trim();
  }

  const semRaw = meta?.semester ?? user.user_metadata?.semester;
  const sem = Number(semRaw);
  if (Number.isInteger(sem) && sem >= 1 && sem <= 8) row.semester = sem;

  const yrRaw = meta?.admission_year ?? user.user_metadata?.admission_year;
  const yr = Number(yrRaw);
  if (Number.isInteger(yr) && yr >= 1900 && yr <= 2100) row.admission_year = yr;

  const inserted = await db
    .from("profiles")
    .upsert(row, { onConflict: "id", ignoreDuplicates: true })
    .select()
    .maybeSingle();

  if (inserted.error) {
    console.error("[profile] upsert failed", {
      code: inserted.error.code,
      message: inserted.error.message,
    });
    if (inserted.error.code === "23502") {
      throw new Denied(
        "Database profile schema needs updating. Apply the latest Supabase migrations (20270101120000_portal_v2.sql and 20270101140000_fix_auth_profiles.sql).",
        500,
      );
    }
    if (inserted.error.code === "23505") {
      throw new Denied(
        "That register number is already linked to another account.",
        400,
      );
    }
    throw new Denied(
      "Your account was created, but saving your student profile failed. Please contact the administrator.",
      500,
    );
  }

  if (inserted.data) return inserted.data;

  // Re-read in case a concurrent trigger/request inserted it right before upsert.
  const retry = await db.from("profiles").select().eq("id", user.id).single();
  if (retry.error || !retry.data) {
    console.error("[profile] re-read failed", {
      code: retry.error?.code,
      message: retry.error?.message,
    });
    throw new Denied(
      "Unable to load your student profile after signup. Please try logging in.",
      500,
    );
  }
  return retry.data;
}

export type SessionUserSummary = {
  id: string;
  full_name: string;
  email: string;
  admin: boolean;
  suspended: boolean;
  semester?: number | null;
  department_id?: string | null;
};

/**
 * Non-throwing server-side helper for Server Components to display authenticated
 * user info in the header without breaking public pages or causing redirect loops.
 */
export async function getCurrentSessionUser(): Promise<{
  user: SessionUserSummary | null;
  hasRefreshCookie: boolean;
}> {
  if (!isSupabaseConfigured()) {
    return { user: null, hasRefreshCookie: false };
  }
  const jar = await cookies();
  const token = jar.get("portal")?.value;
  const hasRefreshCookie = jar.has("portal_rt");
  if (!token) return { user: null, hasRefreshCookie };

  const claims = safeDecodeClaims(token);
  if (!claims || typeof claims.exp !== "number" || claims.exp <= Date.now() / 1000) {
    return { user: null, hasRefreshCookie };
  }

  try {
    const db = client(true);
    const {
      data: { user },
      error,
    } = await db.auth.getUser(token);
    if (error || !user) {
      return { user: null, hasRefreshCookie };
    }
    const { data: profile } = await db
      .from("profiles")
      .select("id, full_name, email, admin, suspended, semester, department_id")
      .eq("id", user.id)
      .maybeSingle();

    if (!profile) {
      const created = await ensureProfile(db, user);
      return {
        user: {
          id: created.id,
          full_name: created.full_name,
          email: created.email,
          admin: !!created.admin,
          suspended: !!created.suspended,
          semester: created.semester ?? null,
          department_id: created.department_id ?? null,
        },
        hasRefreshCookie,
      };
    }

    if (profile.suspended) {
      return { user: null, hasRefreshCookie: false };
    }

    return {
      user: {
        id: profile.id,
        full_name: profile.full_name,
        email: profile.email,
        admin: !!profile.admin,
        suspended: !!profile.suspended,
        semester: profile.semester ?? null,
        department_id: profile.department_id ?? null,
      },
      hasRefreshCookie,
    };
  } catch (err) {
    console.error("[session] getCurrentSessionUser error", (err as Error).message);
    return { user: null, hasRefreshCookie };
  }
}

export async function identity(req: Request) {
  const authHeader = req.headers.get("Authorization")?.match(/^Bearer (.+)$/)?.[1];
  const jar = authHeader ? null : await cookies();
  let token = authHeader || jar?.get("portal")?.value;
  const refreshToken = jar?.get("portal_rt")?.value;

  if (!token && refreshToken) {
    const { data, error } = await client().auth.refreshSession({
      refresh_token: refreshToken,
    });
    if (!error && data.session) {
      token = data.session.access_token;
      await setSessionCookies(
        data.session.access_token,
        data.session.expires_in,
        data.session.refresh_token,
        req,
      );
    }
  }
  check(token, "Please log in.", 401);

  const db = client(true);
  let {
    data: { user },
  } = await db.auth.getUser(token);

  if (!user && refreshToken) {
    const refreshed = await client().auth.refreshSession({
      refresh_token: refreshToken,
    });
    if (!refreshed.error && refreshed.data.session) {
      token = refreshed.data.session.access_token;
      await setSessionCookies(
        refreshed.data.session.access_token,
        refreshed.data.session.expires_in,
        refreshed.data.session.refresh_token,
        req,
      );
      user = refreshed.data.user;
    }
  }

  check(
    user?.email_confirmed_at,
    "Please verify your email address before continuing.",
    401,
  );
  const claims = decodeClaims(token);
  check(
    typeof claims.session_id === "string" &&
      z.uuid().safeParse(claims.session_id).success &&
      claims.exp > Date.now() / 1000 &&
      result(
        await db.rpc("live_session", { sid: claims.session_id, uid: user.id }),
      ),
    "Session expired. Please log in again.",
    401,
  );
  const profile = await ensureProfile(db, user);
  check(
    !profile.suspended,
    "Your account has been suspended. Contact an administrator.",
    403,
  );
  return { profile, user, token, mfa: claims.aal === "aal2", db };
}

export type Context = Awaited<ReturnType<typeof identity>>;
export type Input = Record<string, string>;

const optionalUuid = z
  .string()
  .optional()
  .transform((v) => (v?.trim() ? v.trim() : undefined))
  .pipe(z.uuid().optional());

const optionalRegisterNumber = z
  .string()
  .optional()
  .transform((v) => (v?.trim() ? v.trim().toUpperCase() : undefined))
  .pipe(
    z
      .string()
      .regex(/^[A-Z0-9-]{4,32}$/, "Register number must be 4–32 letters, numbers, or hyphens.")
      .optional(),
  );

const optionalSemester = z
  .string()
  .optional()
  .transform((v) => (v?.trim() ? Number(v.trim()) : undefined))
  .pipe(z.number().int().min(1).max(8).optional());

const optionalYear = z
  .string()
  .optional()
  .transform((v) => (v?.trim() ? Number(v.trim()) : undefined))
  .pipe(
    z
      .number()
      .int()
      .min(1900)
      .max(new Date().getFullYear() + 1)
      .optional(),
  );

export const profileUpdateSchema = z.object({
  full_name: z.string().trim().min(2, "Full name must be at least 2 characters.").max(100),
  register_number: optionalRegisterNumber,
  department_id: optionalUuid,
  semester: optionalSemester,
  admission_year: optionalYear,
});

function mapAuthError(error: { message?: string; status?: number; code?: string }, context: "register" | "login") {
  const raw = (error.message || "").toLowerCase();
  const code = (error.code || "").toLowerCase();
  console.error(`[auth:${context}] supabase error`, { status: error.status, code: error.code, message: error.message });

  if (raw.includes("fetch failed") || raw.includes("network") || raw.includes("enotfound")) {
    return new Denied("Unable to reach Supabase authentication server. Check SUPABASE_URL and network connectivity.", 503);
  }
  if (raw.includes("database error saving new user") || raw.includes("unexpected_failure")) {
    return new Denied(
      "Database profile trigger failed while creating your account. Apply the latest Supabase migrations (20270101120000_portal_v2.sql and 20270101140000_fix_auth_profiles.sql) and retry.",
      500,
    );
  }
  if (raw.includes("already registered") || raw.includes("already exists") || code === "user_already_exists") {
    return new Denied(
      "An account with this email is already registered. Please log in or reset your password.",
      409,
    );
  }
  if (raw.includes("email not confirmed") || code === "email_not_confirmed") {
    return new Denied(
      "Please verify your email address first using the confirmation code or link sent to your inbox.",
      403,
    );
  }
  if (raw.includes("password")) {
    return new Denied(
      `Password was rejected by the authentication server. Use at least ${STUDENT_PASSWORD_MIN} characters and ensure Supabase Auth minimum password length is set to 6.`,
      400,
    );
  }
  if (raw.includes("invalid login credentials") || code === "invalid_credentials") {
    return new Denied("Incorrect email or password. Please check your credentials and try again.", 401);
  }
  if (raw.includes("rate limit") || error.status === 429) {
    return new Denied("Too many authentication attempts. Please wait a minute and try again.", 429);
  }
  return new Denied(
    context === "register"
      ? "Registration could not be completed. Please try again."
      : "Unable to sign in right now. Please check your credentials and try again.",
    error.status && error.status >= 400 && error.status < 600 ? error.status : 400,
  );
}

export async function authenticate(action: string, b: Input, req: Request) {
  const auth = client().auth;
  if (action === "logout") {
    const token = (await cookies()).get("portal")?.value;
    await clearSessionCookies(req);
    if (token) await client(true).auth.admin.signOut(token, "local").catch(() => {});
    return { redirect: "/" };
  }

  const parsedEmail = z
    .email("Please enter a valid email address.")
    .max(254)
    .safeParse((b.email || "").trim());
  check(parsedEmail.success, "Please enter a valid email address.", 400);
  const email = parsedEmail.data.toLowerCase();

  await limit("email:" + email, action === "admin-login" ? 5 : 10);

  const options = b["cf-turnstile-response"]
    ? { captchaToken: b["cf-turnstile-response"] }
    : undefined;

  const minLen = action === "admin-login" ? ADMIN_PASSWORD_MIN : STUDENT_PASSWORD_MIN;
  const parsePassword = (label = "Password") => {
    const r = z
      .string()
      .min(minLen, `${label} must be at least ${minLen} characters.`)
      .max(128, `${label} must be 128 characters or fewer.`)
      .safeParse(b.password || "");
    check(r.success, r.error?.issues[0]?.message || `Invalid ${label.toLowerCase()}.`, 400);
    return r.data;
  };

  if (action === "register") {
    const parsedMeta = profileUpdateSchema.safeParse(b);
    check(
      parsedMeta.success,
      parsedMeta.error?.issues[0]?.message || "Check your registration details.",
      400,
    );
    const pw = parsePassword("Password");
    const data: Record<string, string | number> = {
      full_name: parsedMeta.data.full_name,
    };
    if (parsedMeta.data.register_number)
      data.register_number = parsedMeta.data.register_number;
    if (parsedMeta.data.department_id)
      data.department_id = parsedMeta.data.department_id;
    if (parsedMeta.data.semester) data.semester = parsedMeta.data.semester;
    if (parsedMeta.data.admission_year)
      data.admission_year = parsedMeta.data.admission_year;

    const reqOrigin = getRequestOrigin(req);

    const { data: signedUp, error } = await auth.signUp({
      email,
      password: pw,
      options: {
        ...options,
        data,
        ...(reqOrigin ? { emailRedirectTo: `${reqOrigin}/auth/callback` } : {}),
      },
    });
    if (error) throw mapAuthError(error, "register");

    // Supabase obfuscates duplicate emails by returning identities: [] when email confirmation is enabled.
    if (
      signedUp.user &&
      Array.isArray(signedUp.user.identities) &&
      signedUp.user.identities.length === 0
    ) {
      throw new Denied(
        "An account with this email is already registered. Please log in or reset your password.",
        409,
      );
    }

    if (!signedUp.user) {
      throw new Denied(
        "Account creation did not return a user record. Please try again.",
        500,
      );
    }

    // Guarantee profile record exists even if the database trigger was skipped or failed silently.
    const db = client(true);
    await ensureProfile(db, signedUp.user, data);

    // If Supabase email confirmation is disabled, a live session is returned immediately.
    if (signedUp.session) {
      await setSessionCookies(
        signedUp.session.access_token,
        signedUp.session.expires_in,
        signedUp.session.refresh_token,
        req,
      );
      return {
        redirect: "/",
        message: "Account created successfully! Redirecting to the homepage…",
      };
    }

    return {
      message:
        "Account created! Check your email for the verification link or 6-digit code to activate your login.",
      next: "verify",
    };
  }

  if (action === "forgot") {
    const reqOrigin = getRequestOrigin(req);
    const { error } = await auth.resetPasswordForEmail(email, {
      ...options,
      ...(reqOrigin ? { redirectTo: `${reqOrigin}/auth/callback?next=/reset` } : {}),
    });
    if (error) {
      console.error("[auth:forgot] error", { code: error.code, message: error.message });
    }
    return {
      next: "reset",
      message:
        "If an account exists for that email, a password reset code has been sent.",
    };
  }

  if (action === "reset" || action === "verify") {
    const code = z
      .string()
      .regex(/^\d{6,10}$/, "Enter the numeric code from your email.")
      .safeParse((b.code || "").trim());
    check(code.success, code.error?.issues[0]?.message || "Invalid code.", 400);
    const { data: verified, error } = await auth.verifyOtp({
      email,
      token: code.data,
      type: action === "reset" ? "recovery" : "signup",
      options,
    });
    check(!error && verified.user, "Invalid or expired verification code.", 400);
    if (action === "reset") {
      const newPw = parsePassword("New password");
      const db = client(true);
      const { error: updateErr } = await db.auth.admin.updateUserById(
        verified.user.id,
        { password: newPw },
      );
      check(
        !updateErr,
        "Password reset failed. Please request a new code.",
        400,
      );
      if (verified.session?.access_token) {
        await db.auth.admin
          .signOut(verified.session.access_token, "local")
          .catch(() => {});
      }
      return {
        redirect: "/login",
        message: "Password updated! Please log in with your new password.",
      };
    }
    if (verified.user) {
      await ensureProfile(client(true), verified.user);
    }
    if (verified.session) {
      await setSessionCookies(
        verified.session.access_token,
        verified.session.expires_in,
        verified.session.refresh_token,
        req,
      );
      return { redirect: "/", message: "Email verified! Welcome." };
    }
    return { redirect: "/login", message: "Email verified! You can now log in." };
  }

  // login or admin-login
  const pw = parsePassword("Password");
  const { data, error } = await auth.signInWithPassword({
    email,
    password: pw,
    options,
  });
  if (error) throw mapAuthError(error, "login");
  check(
    data.session && data.user,
    "Session could not be created. Please try logging in again.",
    401,
  );

  // Ensure the profile row exists (idempotent) before checking role/suspension.
  const db = client(true);
  const profile = await ensureProfile(db, data.user);

  if (profile.suspended) {
    await db.auth.admin.signOut(data.session.access_token, "local").catch(() => {});
    throw new Denied("Your account has been suspended. Contact an administrator.", 403);
  }

  if (action === "admin-login" && !profile.admin) {
    await db.auth.admin.signOut(data.session.access_token, "local").catch(() => {});
    throw new Denied("Administrator privileges are required to access the Admin Portal.", 403);
  }

  await setSessionCookies(
    data.session.access_token,
    data.session.expires_in,
    data.session.refresh_token,
    req,
  );

  return {
    redirect: action === "admin-login" ? "/admin/dashboard" : "/",
    user: {
      id: profile.id,
      full_name: profile.full_name,
      email: profile.email,
      admin: !!profile.admin,
    },
  };
}

export async function factor(
  { token, user, profile }: Context,
  code: string,
  factorId: string,
  req?: Request,
) {
  check(profile.admin, "Administrator access required.", 403);
  const request = async (path: string, body: object) => {
    const r = await fetch(
      getSupabaseUrl() + "/auth/v1/factors" + path,
      {
        method: "POST",
        headers: {
          apikey: getSupabasePublishableKey(),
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
      friendly_name: "AVC Admin " + Date.now(),
    });
    return { secret: f.totp.secret, id: f.id, uri: f.totp.uri };
  }
  const id = existing?.id || user.factors?.find((f) => f.id === factorId)?.id;
  check(id, "Authenticator factor not found.", 400);
  const challenge = await request("/" + id + "/challenge", {});
  const s = await request("/" + id + "/verify", {
    challenge_id: challenge.id,
    code: z
      .string()
      .regex(/^\d{6}$/, "Enter the 6-digit code from your authenticator app.")
      .parse(code.trim()),
  });
  await setSessionCookies(s.access_token, s.expires_in, s.refresh_token, req);
  return { redirect: "/admin/dashboard" };
}
