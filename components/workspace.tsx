"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import {
  Bookmark,
  ChevronRight,
  Maximize,
  Minus,
  Plus,
  Download,
  Lock,
  ShieldCheck,
  CheckCircle2,
  BookOpen,
} from "lucide-react";
import { type Department, semesters } from "@/lib/catalog";
import { Button } from "./ui/button";
import { api, type Row } from "./api";
import Auth, { actions } from "./auth";
import { Admin } from "./admin";
import { forms, label, formatRupees } from "@/lib/forms";

function loadRazorpayScript(): Promise<boolean> {
  return new Promise((resolve) => {
    if (Reflect.get(window, "Razorpay")) return resolve(true);
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

function Reader({ id }: { id: string }) {
  const [doc, setDoc] = useState<Row>();
  const [scale, setScale] = useState(100);
  const [error, setError] = useState("");
  const [statusMsg, setStatusMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [dlBusy, setDlBusy] = useState(false);
  const [showPayModal, setShowPayModal] = useState(false);

  async function load(number?: number) {
    setBusy(true);
    try {
      setDoc(await api("read", { id, number }));
      setError("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    api("read", { id })
      .then(setDoc)
      .catch((e) => setError(e.message));
  }, [id]);

  // Keyboard page navigation (ArrowLeft / ArrowRight)
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!doc || busy) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === "ArrowLeft" && doc.page > 1) load(doc.page - 1);
      if (e.key === "ArrowRight" && doc.page < doc.pages) load(doc.page + 1);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  async function handleDownload() {
    if (!doc) return;
    setDlBusy(true);
    setError("");
    setStatusMsg("");
    try {
      const check = await api("download-check", { id });
      if (!check.canDownload) {
        if (check.needsPayment) {
          setShowPayModal(true);
        } else {
          setError("Download is not authorized for this PDF.");
        }
        return;
      }
      const res = await api("download", { id, mode: "url" });
      if (res.url) {
        const a = document.createElement("a");
        a.href = res.url;
        a.download = res.filename || "material.pdf";
        a.rel = "noopener noreferrer";
        document.body.appendChild(a);
        a.click();
        a.remove();
        setStatusMsg("Your authorized download started (link expires in 60 seconds).");
      }
    } catch (e) {
      setError((e as Error).message || "Unable to start download.");
    } finally {
      setDlBusy(false);
    }
  }

  async function handlePay() {
    if (!doc) return;
    setDlBusy(true);
    setError("");
    setStatusMsg("");
    try {
      const ord = await api("order", { material: id });
      const loaded = await loadRazorpayScript();
      if (!loaded) {
        setError("Unable to load Razorpay Checkout. Check your internet connection.");
        setDlBusy(false);
        return;
      }
      const RazorpayCtor = Reflect.get(window, "Razorpay");
      const rzp = new RazorpayCtor({
        key: ord.key,
        amount: ord.amount,
        currency: ord.currency || "INR",
        name: ord.name || "AVC Study Materials",
        description: ord.description || doc.title,
        order_id: ord.order,
        prefill: ord.prefill,
        handler: async (response: Row) => {
          try {
            const confirmed = await api("confirm", {
              order: response.razorpay_order_id,
              payment: response.razorpay_payment_id,
              signature: response.razorpay_signature,
            });
            if (confirmed.status === "paid" || confirmed.verified) {
              setShowPayModal(false);
              setStatusMsg("Payment verified! Download unlocked.");
              await load(doc.page);
            } else {
              setShowPayModal(false);
              setStatusMsg(
                "Payment received and awaiting server confirmation. Please refresh in a few seconds to download.",
              );
            }
          } catch (err) {
            setError((err as Error).message || "Payment verification failed.");
          } finally {
            setDlBusy(false);
          }
        },
        modal: {
          ondismiss: () => setDlBusy(false),
        },
        theme: { color: "#195de4" },
      });
      rzp.open();
    } catch (e) {
      setError((e as Error).message || "Unable to initiate payment.");
      setDlBusy(false);
    }
  }

  return (
    <div id="reader" className="stack bg-slate-900 text-white p-3 sm:p-4 rounded-xl">
      {error && (
        <div role="alert" className="rounded-lg bg-red-900/60 border border-red-500/40 px-3 py-2 text-sm text-red-100">
          {error}
        </div>
      )}
      {statusMsg && (
        <div role="status" className="rounded-lg bg-emerald-900/60 border border-emerald-500/40 px-3 py-2 text-sm text-emerald-100">
          {statusMsg}
        </div>
      )}
      {doc && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-white text-lg">{doc.title}</h3>
              <p className="text-xs text-slate-300 mt-0.5 inline-flex items-center gap-1.5">
                <BookOpen size={13} /> Free online reading · Watermarked for {doc.watermark}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {doc.download ? (
                <Button
                  disabled={dlBusy}
                  onClick={handleDownload}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white h-9 px-3 text-xs"
                >
                  <Download size={14} />
                  {dlBusy ? "Preparing…" : "Download PDF"}
                </Button>
              ) : doc.needsPayment ? (
                <Button
                  disabled={dlBusy}
                  onClick={() => setShowPayModal(true)}
                  className="bg-amber-500 hover:bg-amber-600 text-slate-950 h-9 px-3 text-xs"
                >
                  <Lock size={14} />
                  Buy PDF Download · {formatRupees(doc.price_paise)}
                </Button>
              ) : null}
            </div>
          </div>

          <div className="row justify-center flex-wrap gap-2 sticky top-0 z-10 bg-slate-900/95 py-2 border-y border-slate-700">
            <Button
              disabled={busy || doc.page <= 1}
              onClick={() => load(doc.page - 1)}
              className="h-9 px-3 text-xs"
            >
              Prev
            </Button>
            <div className="row gap-1 text-sm">
              <input
                type="number"
                min={1}
                max={doc.pages}
                aria-label="Jump to page"
                className="w-14 rounded bg-slate-800 border border-slate-600 px-2 py-1 text-center text-white text-xs"
                value={doc.page}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  if (n >= 1 && n <= doc.pages) load(n);
                }}
              />
              <span className="text-slate-300">/ {doc.pages}</span>
            </div>
            <Button
              disabled={busy || doc.page >= doc.pages}
              onClick={() => load(doc.page + 1)}
              className="h-9 px-3 text-xs"
            >
              Next
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="h-9 w-9 text-white hover:text-blue-300"
              aria-label="Zoom out"
              onClick={() => setScale(Math.max(50, scale - 25))}
            >
              <Minus size={16} />
            </Button>
            <button
              type="button"
              onClick={() => setScale(100)}
              className="text-xs font-semibold text-slate-200 min-w-[42px]"
            >
              {scale}%
            </button>
            <Button
              size="icon"
              variant="ghost"
              className="h-9 w-9 text-white hover:text-blue-300"
              aria-label="Zoom in"
              onClick={() => setScale(Math.min(300, scale + 25))}
            >
              <Plus size={16} />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="h-9 w-9 text-white hover:text-blue-300"
              aria-label="Full screen"
              onClick={() =>
                document.fullscreenElement
                  ? document.exitFullscreen()
                  : document.getElementById("reader")?.requestFullscreen?.()
              }
            >
              <Maximize size={16} />
            </Button>
          </div>

          <progress className="w-full h-1.5" value={doc.page} max={doc.pages} />

          <div
            className="overflow-auto max-h-[78vh] select-none bg-slate-950/60 rounded-lg p-2"
            onContextMenu={(e) => e.preventDefault()}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={doc.image}
              draggable={false}
              style={{ width: scale + "%", maxWidth: "none" }}
              className="mx-auto rounded shadow-lg"
              alt={"Page " + doc.page}
            />
          </div>
          <p className="text-[11px] text-slate-400 text-center">
            Pages are server-generated watermarked previews. Online reading is free for students.
          </p>
        </>
      )}
      {(busy || (!doc && !error)) && (
        <p role="status" className="text-center py-6 text-slate-300">
          Rendering page…
        </p>
      )}

      {showPayModal && doc && (
        <div className="modal-backdrop text-slate-900 dark:text-slate-100" role="dialog" aria-modal="true">
          <div className="modal-card stack">
            <h3>Unlock PDF Download</h3>
            <p>
              Online reading for <strong>{doc.title}</strong> is always free. To download the original PDF file for offline use, a one-time payment of{" "}
              <strong>{formatRupees(doc.price_paise)}</strong> is required.
            </p>
            {!doc.paymentsActive ? (
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100">
                Online payments are not activated yet. You can continue reading this study material online for free. Ask the administrator to configure Razorpay credentials to enable paid downloads.
              </div>
            ) : (
              <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-200">
                Payments are verified securely on the server via Razorpay before unlocking your download entitlement.
              </div>
            )}
            <div className="row justify-end gap-2">
              <Button variant="outline" onClick={() => setShowPayModal(false)}>
                Continue reading free
              </Button>
              {doc.paymentsActive && (
                <Button disabled={dlBusy} onClick={handlePay}>
                  {dlBusy ? "Processing…" : `Pay ${formatRupees(doc.price_paise)} & Unlock`}
                </Button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Items({ items, title }: { items: Row[]; title: string }) {
  const [saved, setSaved] = useState<Record<string, boolean>>({});
  const [error, setError] = useState("");
  return (
    <div className="stack">
      <h3>{title}</h3>
      {error && <p role="alert">{error}</p>}
      {!items.length && <p>No materials here yet.</p>}
      {items.slice(0, 12).map((i) => {
        const price = Number(i.download_price_paise || 0);
        return (
          <div key={i.id} className="panel row">
            <a
              className="flex-1 min-w-0"
              href={i.video || "/reader/" + i.id}
              rel={i.video ? "noopener noreferrer" : undefined}
              target={i.video ? "_blank" : undefined}
            >
              <strong>{i.title}</strong>
              <p className="text-sm">
                {i.code} · {i.category} {i.unit ? " · Unit " + i.unit : ""}
                {i.pages ? ` · ${i.pages} pages` : ""}
              </p>
              <div className="flex flex-wrap gap-2 mt-1 text-xs">
                <span className="badge badge-green">Free to read</span>
                {price > 0 && (
                  <span className="badge badge-amber">
                    Download {formatRupees(price)}
                  </span>
                )}
                {i.last_page && (
                  <span className="muted">Last read: Page {i.last_page}</span>
                )}
              </div>
            </a>
            <Button
              aria-label="Bookmark"
              variant="ghost"
              size="icon"
              aria-pressed={saved[i.id] ?? i.saved}
              onClick={async () => {
                const on = !(saved[i.id] ?? i.saved);
                try {
                  await api("bookmark", { id: i.id, on });
                  setSaved({ ...saved, [i.id]: on });
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
            >
              <Bookmark
                fill={(saved[i.id] ?? i.saved) ? "currentColor" : "none"}
              />
            </Button>
          </div>
        );
      })}
    </div>
  );
}

function ProfileEditor({
  profile,
  departments,
  onUpdated,
}: {
  profile: Row;
  departments: Department[];
  onUpdated: (p: Row) => void;
}) {
  const [form, setForm] = useState({
    full_name: profile.full_name || "",
    register_number: profile.register_number || "",
    department_id: profile.department_id || "",
    semester: profile.semester ? String(profile.semester) : "",
    admission_year: profile.admission_year ? String(profile.admission_year) : "",
  });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; tone: "success" | "error" } | null>(null);

  return (
    <form
      className="panel stack max-w-xl"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setMsg(null);
        try {
          const r = await api("profile-update", form);
          onUpdated(r.profile);
          setMsg({ text: "Profile updated successfully.", tone: "success" });
        } catch (err) {
          setMsg({ text: (err as Error).message, tone: "error" });
        } finally {
          setBusy(false);
        }
      }}
    >
      <p className="text-sm">
        Email: <strong>{profile.email}</strong>
      </p>
      <label>
        Full name
        <input
          className="field"
          required
          minLength={2}
          value={form.full_name}
          onChange={(e) => setForm({ ...form, full_name: e.target.value })}
        />
      </label>
      <label>
        Register number <small className="font-normal">(optional)</small>
        <input
          className="field"
          pattern="[A-Za-z0-9\-]{4,32}"
          placeholder="e.g. 820321104001"
          value={form.register_number}
          onChange={(e) => setForm({ ...form, register_number: e.target.value })}
        />
      </label>
      <label>
        Department <small className="font-normal">(optional)</small>
        <select
          className="field"
          value={form.department_id}
          onChange={(e) => setForm({ ...form, department_id: e.target.value })}
        >
          <option value="">Not set</option>
          {departments.map((d) => (
            <option key={d.id} value={d.id}>
              {d.code} — {d.name}
            </option>
          ))}
        </select>
      </label>
      <div className="grid sm:grid-cols-2 gap-3">
        <label>
          Semester <small className="font-normal">(optional)</small>
          <select
            className="field"
            value={form.semester}
            onChange={(e) => setForm({ ...form, semester: e.target.value })}
          >
            <option value="">Not set</option>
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
            min="1900"
            max={new Date().getFullYear() + 1}
            placeholder="e.g. 2025"
            value={form.admission_year}
            onChange={(e) => setForm({ ...form, admission_year: e.target.value })}
          />
        </label>
      </div>
      {msg && (
        <p
          role={msg.tone === "error" ? "alert" : "status"}
          className={msg.tone === "error" ? "text-red-600 text-sm" : "text-emerald-600 text-sm"}
        >
          {msg.text}
        </p>
      )}
      <Button type="submit" disabled={busy} className="w-fit">
        {busy ? "Saving…" : "Save profile"}
      </Button>
    </form>
  );
}

function MFA() {
  const [r, set] = useState<Row>({});
  const [err, show] = useState("");
  const [busy, setBusy] = useState(false);

  async function run(code?: string) {
    setBusy(true);
    show("");
    try {
      const data = await api("factor", { code, id: r.id });
      if (data.redirect) location.assign(data.redirect);
      else set(data);
    } catch (e) {
      show((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel stack max-w-md mx-auto">
      <div className="row gap-2">
        <ShieldCheck className="accent" size={24} />
        <h3>Administrator MFA Verification</h3>
      </div>
      <p className="text-sm">
        Two-factor authentication is required for all Admin Portal actions.
      </p>
      {err && <p role="alert" className="text-red-600 text-sm">{err}</p>}
      {r.secret && (
        <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-100">
          <p className="font-semibold">Add this secret key to your authenticator app:</p>
          <code className="block mt-1 font-mono text-xs break-all select-all">{r.secret}</code>
        </div>
      )}
      {r.ready || r.secret ? (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            run(String(new FormData(e.currentTarget).get("code")));
          }}
        >
          <label>
            6-digit authenticator code
            <input className="field" required name="code" inputMode="numeric" pattern="\d{6}" placeholder="123456" />
          </label>
          <Button disabled={busy}>{busy ? "Verifying…" : "Verify & Continue"}</Button>
        </form>
      ) : (
        <Button disabled={busy} onClick={() => run()}>
          {busy ? "Loading…" : "Set up or verify authenticator"}
        </Button>
      )}
    </div>
  );
}

function resolveAdminRoute(id?: string, query?: Record<string, string>) {
  const tab = query?.tab;
  if (!id || id === "dashboard") return { section: "dashboard", table: "dashboard" };
  if (id === "departments") {
    return {
      section: "departments",
      table:
        tab && ["departments", "semesters", "regulations", "material_categories"].includes(tab)
          ? tab
          : "departments",
    };
  }
  if (id === "subjects") {
    return {
      section: "subjects",
      table:
        tab && ["subjects", "subject_offerings"].includes(tab) ? tab : "subjects",
    };
  }
  if (id === "materials") return { section: "materials", table: "materials" };
  if (id === "students") return { section: "students", table: "profiles" };
  if (id === "payments") {
    return {
      section: "payments",
      table:
        tab && ["orders", "payment_transactions", "access_plans", "entitlements"].includes(tab)
          ? tab
          : "orders",
    };
  }
  if (id === "settings") return { section: "settings", table: "settings" };
  if (id === "audit-logs") {
    return {
      section: "audit-logs",
      table:
        tab && ["admin_audit_logs", "access_logs"].includes(tab) ? tab : "admin_audit_logs",
    };
  }
  if (Object.hasOwn(forms, id)) {
    return { section: id, table: id };
  }
  return { section: "dashboard", table: "dashboard" };
}

export default function Workspace({
  path,
  departments,
  signed,
  available,
  sessionLoading = false,
}: {
  path: string[];
  departments: Department[];
  signed: boolean;
  available: boolean;
  sessionLoading?: boolean;
}) {
  const [page, id, semester] = path;
  const [data, setData] = useState<Row>();
  const [error, setError] = useState("");
  const isAuthPage = Object.hasOwn(actions, page);
  const isAdminLogin = page === "admin" && id === "login";

  useEffect(() => {
    if (!signed || isAuthPage || isAdminLogin || sessionLoading) return;
    const query = Object.fromEntries(new URLSearchParams(location.search));
    const adminRoute = page === "admin" ? resolveAdminRoute(id, query) : null;
    const filters = {
      ...query,
      ...(page === "departments"
        ? { department: id, semester }
        : page === "subjects"
          ? { subject: id }
          : {}),
    };
    api("workspace", {
      ...filters,
      page,
      ...(adminRoute ? { section: adminRoute.section, table: adminRoute.table } : {}),
    })
      .then((r) => setData({ ...r, filters, adminRoute }))
      .catch((e) => setError(e.message));
  }, [page, id, semester, signed, isAuthPage, isAdminLogin, sessionLoading]);

  if (isAdminLogin) {
    return <Auth page="login" adminMode {...{ departments, available }} />;
  }

  if (sessionLoading && !isAuthPage) {
    return <p role="status">Checking session…</p>;
  }

  if (!signed || isAuthPage) {
    if (page === "admin") {
      return <Auth page="login" adminMode {...{ departments, available }} />;
    }
    return (
      <>
        {!isAuthPage && (
          <p className="text-center mb-4">
            Log in with your student account to access{" "}
            {label(page).toLowerCase()}.
          </p>
        )}
        <Auth page={isAuthPage ? page : "login"} {...{ departments, available }} />
      </>
    );
  }

  const logout = (
    <Button
      variant="outline"
      className="h-9 px-3 text-xs"
      onClick={async () => {
        try {
          await api("logout");
          location.assign("/");
        } catch (e) {
          setError((e as Error).message);
        }
      }}
    >
      Log out
    </Button>
  );

  if (error) {
    return (
      <div role="alert" className="panel stack max-w-lg mx-auto">
        <p className="text-red-600">{error}</p>
        <div className="row gap-2">
          <Link prefetch={false} href="/login" className="accent text-sm font-semibold">Go to Login</Link>
          {logout}
        </div>
      </div>
    );
  }

  if (!data) return <p role="status">Loading…</p>;

  const { profile: p, filters: f, subjects, items, notices, adminRoute } = data;

  if (p.suspended) {
    return (
      <div className="panel stack max-w-md mx-auto">
        <h2>Account suspended</h2>
        <p>Your account has been suspended. Please contact an administrator.</p>
        {logout}
      </div>
    );
  }

  if (data.challenge) {
    return (
      <div className="stack">
        <MFA />
        <div className="flex justify-center">{logout}</div>
      </div>
    );
  }

  if (page === "admin") {
    if (!p.admin) {
      return (
        <div className="panel stack max-w-md mx-auto">
          <h2>Administrator access required</h2>
          <p>Your account does not have administrator privileges.</p>
          <div className="row gap-2">
            <Link href="/dashboard" className="accent text-sm font-semibold">
              Back to Student Dashboard
            </Link>
            {logout}
          </div>
        </div>
      );
    }
    return (
      <Admin
        section={adminRoute?.section || "dashboard"}
        table={adminRoute?.table || "dashboard"}
        data={data}
        offset={Number(f.offset || 0)}
      />
    );
  }

  if (page === "reader") return <Reader id={id} />;

  const offset = Number(f.offset || 0);
  const dep = departments.find(
    (d) => d.id === (f.department || p.department_id),
  );
  const pageLink = (n: number) =>
    "?" + new URLSearchParams({ ...f, offset: String(n) });

  return (
    <div className="stack">
      <div className="row flex-wrap">
        <Link prefetch={false} href="/dashboard">
          Dashboard
        </Link>
        <Link prefetch={false} href="/materials">
          All materials
        </Link>
        <Link prefetch={false} href="/profile">
          Profile
        </Link>
        <Link prefetch={false} href="/settings">
          Settings
        </Link>
        <Link prefetch={false} href="/payments">
          Payments
        </Link>
        {p.admin && (
          <Link prefetch={false} className="accent font-semibold" href="/admin/dashboard">
            Admin Portal
          </Link>
        )}
        {logout}
      </div>

      <h2>
        {page === "dashboard"
          ? "Welcome, " + p.full_name
          : page === "departments"
            ? (dep?.code || "Department") + " · Semester " + semester
            : label(page)}
      </h2>

      {page === "dashboard" && (
        <p>
          {dep?.name ? `${dep.name}` : "All departments"}
          {p.semester ? ` · Semester ${p.semester}` : ""}
          {" · Online reading is free for all study materials"}
        </p>
      )}

      {page === "profile" && (
        <ProfileEditor
          profile={p}
          departments={data.departments || departments}
          onUpdated={(updated) => setData({ ...data, profile: updated })}
        />
      )}

      {page === "settings" && (
        <div className="panel stack max-w-xl">
          <Link prefetch={false} href="/forgot" className="accent font-semibold">
            Reset password by email
          </Link>
          <p>
            Use the theme switch in the header to save your light/dark display preference.
          </p>
        </div>
      )}

      {data.entitlements && data.entitlements.length > 0 && (
        <div className="stack">
          <h3>Purchased Download Entitlements</h3>
          {data.entitlements.map((e: Row) => (
            <div key={e.id} className="panel row justify-between">
              <div>
                <strong>{e.materials?.title || e.access_plans?.name || "Download Access"}</strong>
                <p className="text-xs">
                  {e.expires_at ? `Valid until ${new Date(e.expires_at).toLocaleDateString()}` : "Lifetime download access"}
                </p>
              </div>
              <span className="badge badge-green">
                <CheckCircle2 size={13} /> Unlocked
              </span>
            </div>
          ))}
        </div>
      )}

      {data.orders &&
        (!data.orders.length ? (
          <p>No payment history yet. Online reading is always free.</p>
        ) : (
          <div className="stack">
            <h3>Order History</h3>
            {data.orders.map((o: Row) => (
              <div key={o.id} className="panel">
                <div className="row justify-between flex-wrap">
                  <strong>{o.materials?.title || o.access_plans?.name || "Order"}</strong>
                  <span className={"badge " + (o.status === "paid" ? "badge-green" : o.status === "failed" ? "badge-red" : "badge-amber")}>
                    {o.status}
                  </span>
                </div>
                <p className="text-sm mt-1">{formatRupees(o.amount_paise)} · {new Date(o.created_at).toLocaleString()}</p>
              </div>
            ))}
          </div>
        ))}

      {["dashboard", "materials", "bookmarks"].includes(page) && (
        <form
          action={page === "bookmarks" ? "/bookmarks" : "/materials"}
          className="grid sm:grid-cols-3 gap-3"
        >
          <input
            className="field"
            aria-label="Search"
            name="q"
            defaultValue={f.q}
            placeholder="Search subjects or materials"
          />
          {data.categories && (
            <>
              {[
                ["department", departments],
                [
                  "semester",
                  semesters.map((id) => ({ id, name: "Semester " + id })),
                ],
                ["category", data.categories],
              ].map(([k, list]) => (
                <select
                  key={k}
                  className="field"
                  aria-label={label(k)}
                  name={k}
                  defaultValue={f[k]}
                >
                  <option value="">All {k}s</option>
                  {list.map((v: Row) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </select>
              ))}
              <input
                className="field"
                type="number"
                min="1"
                name="unit"
                aria-label="Unit"
                placeholder="Unit"
                defaultValue={f.unit}
              />
              <select
                className="field"
                name="sort"
                aria-label="Sort"
                defaultValue={f.sort}
              >
                <option value="latest">Newest first</option>
                <option value="title">Title A–Z</option>
              </select>
              {f.subject && (
                <input type="hidden" name="subject" value={f.subject} />
              )}
            </>
          )}
          <Button>Search</Button>
        </form>
      )}

      {subjects &&
        (!subjects.length ? (
          <p>No subjects have been assigned yet.</p>
        ) : page === "subjects" && id ? (
          <>
            <h3>
              {subjects[0].name} · {subjects[0].code}
            </h3>
            <p>
              {subjects[0].regulation} · {subjects[0].description}
            </p>
            {subjects[0].image && (
              // eslint-disable-next-line @next/next/no-img-element -- Keep administrator URLs out of the image proxy.
              <img className="max-h-52 rounded-lg" alt="" src={subjects[0].image} />
            )}
            <div className="gridcards">
              {Array.from({ length: subjects[0].units + 1 }, (_, i) => (
                <a
                  className="card"
                  href={"/materials?subject=" + id + (i ? "&unit=" + i : "")}
                  key={i}
                >
                  {i ? "Unit " + i : "All resources"}
                  <ChevronRight />
                </a>
              ))}
            </div>
          </>
        ) : (
          <div className="gridcards">
            {subjects.map((s: Row) => (
              <a className="card" key={s.id} href={"/subjects/" + s.id}>
                <div>
                  <h3>{s.name}</h3>
                  <p>
                    {s.code} · {s.regulation}
                  </p>
                </div>
                <ChevronRight />
              </a>
            ))}
          </div>
        ))}

      {notices && (
        <>
          <h3>Important announcements</h3>
          {!notices.length && <p>No announcements yet.</p>}
          {notices.slice(0, 12).map((n: Row) => (
            <div key={n.id} className="panel">
              <strong>{n.title}</strong>
              <p className="whitespace-pre-wrap">{n.body}</p>
            </div>
          ))}
        </>
      )}

      {items && (
        <Items
          items={items}
          title={page === "dashboard" ? "Recently uploaded" : "Study materials"}
        />
      )}
      {data.recent && (
        <>
          <Items title="Recently viewed" items={data.recent} />
          <Items title="Bookmarks" items={data.saved} />
        </>
      )}

      <div className="row gap-4 text-sm font-semibold">
        {offset > 0 && <a className="accent" href={pageLink(offset - 12)}>← Previous</a>}
        {(items?.length > 12 || notices?.length > 12) && (
          <a className="accent" href={pageLink(offset + 12)}>Next →</a>
        )}
      </div>
    </div>
  );
}
