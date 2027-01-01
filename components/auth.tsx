"use client";
import Link from "next/link";
import Script from "next/script";
import { useState, useEffect } from "react";
import { Eye, EyeOff, ChevronDown, ChevronUp, ShieldCheck } from "lucide-react";
import { type Department, semesters } from "@/lib/catalog";
import { Button } from "./ui/button";
import { api } from "./api";

export const actions: Record<string, string> = {
  login: "Log in",
  register: "Register",
  verify: "Verify email",
  forgot: "Send recovery code",
  reset: "Reset password",
};

const STUDENT_MIN_PASSWORD = 6;
const ADMIN_MIN_PASSWORD = 10;

const QUERY_ERRORS: Record<string, string> = {
  config: "Supabase server credentials are not configured yet.",
  verification_failed: "Email verification link is invalid or expired. Request a new code or link.",
  missing_code: "Email verification code is missing from the link.",
  invalid_input: "Check your details and try again.",
  origin: "This request was rejected. Open the portal directly and try again.",
  rate_limit: "Too many attempts. Wait a minute and try again.",
  auth_failed: "Authentication failed. Check your credentials or try again.",
};

export default function Auth({
  page,
  departments,
  available,
  adminMode = false,
}: {
  page: string;
  departments: Department[];
  available: boolean;
  adminMode?: boolean;
}) {
  const [action, setAction] = useState(adminMode ? "admin-login" : page);
  const [message, setMessage] = useState("");
  const [tone, setTone] = useState<"error" | "success" | "info">("info");
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showOptional, setShowOptional] = useState(false);

  // Controlled validation for required fields so submit buttons stay accurate and responsive.
  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const err = params.get("error");
    const verified = params.get("verified");
    const notice = params.get("notice");
    if (!err && verified !== "1" && !notice) return;
    const frame = requestAnimationFrame(() => {
      if (err && QUERY_ERRORS[err]) {
        setTone("error");
        setMessage(QUERY_ERRORS[err]);
      } else if (notice === "verify" || notice === "reset") {
        setTone("info");
        setMessage("Check your email for the confirmation or reset code, then enter it below.");
      } else if (verified === "1") {
        setTone("success");
        setMessage("Email verified! You can now log in with your email and password.");
      }
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  const site = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  const minPw = adminMode || action === "admin-login" ? ADMIN_MIN_PASSWORD : STUDENT_MIN_PASSWORD;
  const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

  const title =
    action === "admin-login"
      ? "Admin Portal Login"
      : actions[action] || "Log in";

  return (
    <div className="panel stack max-w-md mx-auto">
      <div className="stack gap-1">
        <div className="row gap-2">
          {adminMode && <ShieldCheck className="accent" size={24} />}
          <h2>{title}</h2>
        </div>
        {adminMode ? (
          <p className="text-sm">
            Sign in with your administrator email, strong password (min {ADMIN_MIN_PASSWORD} characters), and authenticator code.
          </p>
        ) : action === "register" ? (
          <p className="text-sm">
            Create your student account with just your name, email, and a password (6+ characters).
          </p>
        ) : action === "login" ? (
          <p className="text-sm">
            Log in to read study materials online for free.
          </p>
        ) : null}
      </div>

      {!available && (
        <div
          role="alert"
          className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-3 text-sm text-amber-950 dark:border-amber-600/70 dark:bg-amber-950/50 dark:text-amber-100 stack gap-1.5"
        >
          <p className="font-semibold text-amber-950 dark:text-amber-100">
            Supabase is not connected in this environment yet.
          </p>
          <p className="text-amber-900 dark:text-amber-200 leading-relaxed">
            Add these server secrets in <strong>Settings → Secrets</strong> (or{" "}
            <code className="font-mono text-xs">.env.local</code>) and restart:
          </p>
          <ul className="list-disc pl-5 text-xs font-mono text-amber-950 dark:text-amber-100 space-y-0.5 break-all">
            <li>SUPABASE_URL</li>
            <li>SUPABASE_PUBLISHABLE_KEY <span className="font-sans text-[11px] opacity-80">(or SUPABASE_ANON_KEY)</span></li>
            <li>SUPABASE_SECRET_KEY <span className="font-sans text-[11px] opacity-80">(or SUPABASE_SERVICE_ROLE_KEY)</span></li>
          </ul>
        </div>
      )}

      <form
        className="stack"
        method="post"
        action={"/api/" + action}
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          setMessage("");
          if (action === "register" && fullName.trim().length < 2) {
            setTone("error");
            setMessage("Please enter your full name (at least 2 characters).");
            return;
          }
          if (!emailValid) {
            setTone("error");
            setMessage("Please enter a valid email address.");
            return;
          }
          if (["verify", "reset"].includes(action) && !/^\d{6,10}$/.test(code.trim())) {
            setTone("error");
            setMessage("Enter the 6–10 digit numeric code from your email.");
            return;
          }
          if (!["verify", "forgot"].includes(action) && password.length < minPw) {
            setTone("error");
            setMessage(`Password must be at least ${minPw} characters.`);
            return;
          }
          setBusy(true);
          try {
            const formData = new FormData(e.currentTarget);
            const payload = Object.fromEntries(formData.entries());
            const r = await api(action, payload);
            if (r.message) {
              setTone("success");
              setMessage(r.message);
            }
            if (r.redirect) {
              const target =
                action === "login" &&
                !["/login", "/register", "/verify", "/forgot", "/reset"].includes(
                  location.pathname,
                )
                  ? location.href
                  : r.redirect;
              location.assign(target);
              return;
            }
            if (r.next) {
              setAction(r.next);
              setPassword("");
              setCode("");
            }
          } catch (err) {
            setTone("error");
            setMessage((err as Error).message || "Authentication failed. Please try again.");
          } finally {
            setBusy(false);
            Reflect.get(window, "turnstile")?.reset();
          }
        }}
      >
        {action === "register" && (
          <label>
            Full name
            <input
              className="field"
              name="full_name"
              required
              minLength={2}
              maxLength={100}
              autoComplete="name"
              placeholder="e.g. Priya Sundaram"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
            />
          </label>
        )}

        <label>
          Email address
          <input
            required
            className="field"
            type="email"
            name="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>

        {["verify", "reset"].includes(action) && (
          <label>
            Email verification code
            <input
              name="code"
              className="field"
              required
              inputMode="numeric"
              placeholder="6-digit code from your email"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </label>
        )}

        {!["verify", "forgot"].includes(action) && (
          <label>
            {action === "reset" ? "New password" : "Password"}
            <div className="relative flex items-center">
              <input
                type={showPassword ? "text" : "password"}
                className="field pr-11"
                name="password"
                minLength={minPw}
                maxLength={128}
                required
                autoComplete={
                  action === "login" || action === "admin-login"
                    ? "current-password"
                    : "new-password"
                }
                placeholder={`At least ${minPw} characters`}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <button
                type="button"
                aria-label={showPassword ? "Hide password" : "Show password"}
                onClick={() => setShowPassword((prev) => !prev)}
                className="absolute right-2.5 p-1 text-slate-500 hover:text-blue-600"
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
            <small>
              {adminMode
                ? `Minimum ${ADMIN_MIN_PASSWORD} characters for administrator accounts.`
                : `Minimum ${STUDENT_MIN_PASSWORD} characters.`}
            </small>
          </label>
        )}

        {action === "register" && (
          <div className="rounded-lg border border-slate-200 dark:border-slate-700 p-3">
            <button
              type="button"
              onClick={() => setShowOptional((prev) => !prev)}
              className="flex w-full items-center justify-between text-sm font-semibold"
            >
              <span>Academic profile details (optional)</span>
              {showOptional ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
            </button>
            {showOptional && (
              <div className="stack mt-3">
                <label>
                  Register number <small className="font-normal">(optional)</small>
                  <input
                    name="register_number"
                    className="field"
                    pattern="[A-Za-z0-9\-]{4,32}"
                    placeholder="e.g. 820321104001"
                  />
                </label>
                <label>
                  Department <small className="font-normal">(optional)</small>
                  <select className="field" name="department_id" defaultValue="">
                    <option value="">Select later…</option>
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.code} — {d.name}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <label>
                    Semester <small className="font-normal">(optional)</small>
                    <select name="semester" className="field" defaultValue="">
                      <option value="">Select later…</option>
                      {semesters.map((n) => (
                        <option key={n} value={n}>
                          Semester {n}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Admission year <small className="font-normal">(optional)</small>
                    <input
                      className="field"
                      type="number"
                      name="admission_year"
                      min="1900"
                      max={new Date().getFullYear() + 1}
                      placeholder="e.g. 2025"
                    />
                  </label>
                </div>
              </div>
            )}
          </div>
        )}

        {site && (
          <>
            <Script src="https://challenges.cloudflare.com/turnstile/v0/api.js" />
            <div
              className="cf-turnstile"
              data-sitekey={site}
              data-size="flexible"
            />
          </>
        )}

        {message && (
          <p
            role={tone === "error" ? "alert" : "status"}
            className={
              "rounded-lg border px-3 py-2 text-sm " +
              (tone === "error"
                ? "border-red-300 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200"
                : tone === "success"
                  ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200"
                  : "border-blue-200 bg-blue-50 text-blue-900 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-200")
            }
          >
            {message}
          </p>
        )}

        <Button type="submit" disabled={busy}>
          {busy ? "Please wait…" : title}
        </Button>
      </form>

      {!adminMode ? (
        <div className="row flex-wrap justify-between gap-3 accent text-sm">
          {action !== "login" && (
            <Link prefetch={false} href="/login" onClick={(e) => { e.preventDefault(); setAction("login"); setMessage(""); }}>
              Log in
            </Link>
          )}
          {action !== "register" && (
            <Link prefetch={false} href="/register" onClick={(e) => { e.preventDefault(); setAction("register"); setMessage(""); }}>
              Create student account
            </Link>
          )}
          {action !== "forgot" && (
            <Link prefetch={false} href="/forgot" onClick={(e) => { e.preventDefault(); setAction("forgot"); setMessage(""); }}>
              Forgot password?
            </Link>
          )}
          {action !== "verify" && (
            <Link prefetch={false} href="/verify" onClick={(e) => { e.preventDefault(); setAction("verify"); setMessage(""); }}>
              Verify email
            </Link>
          )}
        </div>
      ) : (
        <div className="row justify-between text-sm">
          <Link prefetch={false} className="muted" href="/">
            ← Back to Student Portal
          </Link>
          <Link prefetch={false} className="accent" href="/forgot">
            Forgot password?
          </Link>
        </div>
      )}
    </div>
  );
}
