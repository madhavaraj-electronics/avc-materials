import Script from "next/script";
import { useState } from "react";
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
export default function Auth({
  page,
  departments,
  available,
}: {
  page: string;
  departments: Department[];
  available: boolean;
}) {
  const [action, set] = useState(page),
    [message, show] = useState(""),
    [busy, wait] = useState(false);
  const site = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  return (
    <div className="panel stack max-w-md mx-auto">
      <h2>{actions[action]}</h2>
      {!available && (
        <p role="alert">
          Student sign-in and registration are unavailable until the administrator finishes account setup.
        </p>
      )}
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          wait(true);
          try {
            const r = await api(
              action,
              Object.fromEntries(new FormData(e.currentTarget)),
            );
            if (r.redirect)
              location.assign(
                action === "login" && location.pathname !== "/login"
                  ? location.href
                  : r.redirect,
              );
            else {
              show(r.message);
              set(r.next);
            }
          } catch (err) {
            show((err as Error).message);
          } finally {
            wait(false);
            Reflect.get(window, "turnstile")?.reset();
          }
        }}
      >
        <label>
          Email address
          <input
            required
            className="field"
            type="email"
            name="email"
            autoComplete="email"
          />
        </label>
        {action === "register" && (
          <>
            <label>
              Full name
              <input
                className="field"
                name="full_name"
                required
                minLength={2}
              />
            </label>
            <label>
              Register number
              <input
                name="register_number"
                className="field"
                required
                pattern="[A-Za-z0-9\-]{4,32}"
              />
            </label>
            <label>
              Department
              <select className="field" required name="department_id">
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.code}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Semester
              <select name="semester" className="field">
                {semesters.map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
            <label>
              Admission year
              <input
                className="field"
                type="number"
                name="admission_year"
                required
                min="1900"
                max={new Date().getFullYear()}
              />
            </label>
            <p>Email verification and administrator approval are required.</p>
          </>
        )}
        {["verify", "reset"].includes(action) && (
          <label>
            Email code
            <input name="code" className="field" required inputMode="numeric" />
          </label>
        )}
        {!["verify", "forgot"].includes(action) && (
          <label>
            {action === "reset" ? "New password" : "Password"}
            <input
              type="password"
              className="field"
              name="password"
              minLength={10}
              maxLength={128}
              required
              autoComplete={
                action === "login" ? "current-password" : "new-password"
              }
            />
            <small>At least 10 characters</small>
          </label>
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
        {message && <p role="status">{message}</p>}
        <Button disabled={busy || !available}>
          {busy ? "Please wait…" : actions[action]}
        </Button>
      </form>
      <div className="row flex-wrap accent text-sm">
        {Object.keys(actions)
          .filter((k) => k !== action && k !== "reset")
          .map((k) => (
            <a key={k} href={"/" + k}>
              {k === "forgot" ? "Forgot password?" : actions[k]}
            </a>
          ))}
      </div>
    </div>
  );
}
