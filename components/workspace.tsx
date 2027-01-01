"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Bookmark, ChevronRight, Maximize, Minus, Plus } from "lucide-react";
import { type Department, semesters } from "@/lib/catalog";
import { Button } from "./ui/button";
import { api, type Row } from "./api";
import Auth, { actions } from "./auth";
import { Admin } from "./admin";
import { label } from "@/lib/forms";

function Reader({ id }: { id: string }) {
  const [doc, set] = useState<Row>(),
    [scale, zoom] = useState(100),
    [error, show] = useState(""),
    [busy, wait] = useState(false);
  async function load(number?: number) {
    wait(true);
    try {
      set(await api("read", { id, number }));
      show("");
    } catch (e) {
      show((e as Error).message);
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    api("read", { id })
      .then(set)
      .catch((e) => show(e.message));
  }, [id]);
  return (
    <div
      id="reader"
      className="stack overflow-auto bg-slate-800 text-white p-3 rounded-lg"
    >
      {error && <div role="alert">{error}</div>}
      {doc && (
        <>
          <h3>
            {doc.title} {doc.preview ? "· Limited preview" : ""}
          </h3>
          <div className="row justify-center flex-wrap sticky top-0 bg-slate-800 py-2">
            <Button
              disabled={busy || doc.page <= 1}
              onClick={() => load(doc.page - 1)}
            >
              Prev
            </Button>
            <span>
              {doc.page} / {doc.pages}
            </span>
            <Button
              disabled={busy || doc.page >= doc.pages}
              onClick={() => load(doc.page + 1)}
            >
              Next
            </Button>
            <Button
              size="icon"
              aria-label="Zoom out"
              onClick={() => zoom(Math.max(50, scale - 25))}
            >
              <Minus />
            </Button>
            {scale}%
            <Button
              size="icon"
              aria-label="Zoom in"
              onClick={() => zoom(Math.min(300, scale + 25))}
            >
              <Plus />
            </Button>
            <Button
              size="icon"
              aria-label="Full screen"
              onClick={() =>
                document.fullscreenElement
                  ? document.exitFullscreen()
                  : document.getElementById("reader")?.requestFullscreen?.()
              }
            >
              <Maximize />
            </Button>
            {doc.download && (
              <form method="post" action="/api/download">
                <input type="hidden" name="id" value={id} />
                <Button>Download</Button>
              </form>
            )}
          </div>
          <progress className="w-full" value={doc.page} max={doc.pages} />
          <div className="overflow-auto max-h-[78vh]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={doc.image}
              style={{ width: scale + "%", maxWidth: "none" }}
              className="mx-auto"
              alt={"Page " + doc.page}
            />
          </div>
        </>
      )}
      {(busy || (!doc && !error)) && "Rendering page…"}
    </div>
  );
}
function Items({ items, title }: { items: Row[]; title: string }) {
  const [saved, set] = useState<Record<string, boolean>>({}),
    [error, show] = useState("");
  return (
    <div className="stack">
      <h3>{title}</h3>
      {error && <p role="alert">{error}</p>}
      {!items.length && <p>No materials here yet.</p>}
      {items.slice(0, 12).map((i) => (
        <div key={i.id} className="panel row">
          <a
            className="flex-1"
            href={i.video || "/reader/" + i.id}
            rel="noreferrer"
          >
            <strong>{i.title}</strong>
            <p>
              {i.code} · {i.category} {i.unit && " · Unit " + i.unit}
            </p>
            <small className="accent">
              {label(i.access)} {i.last_page && " · Page " + i.last_page}
            </small>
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
                set({ ...saved, [i.id]: on });
              } catch (e) {
                show((e as Error).message);
              }
            }}
          >
            <Bookmark
              fill={(saved[i.id] ?? i.saved) ? "currentColor" : "none"}
            />
          </Button>
        </div>
      ))}
    </div>
  );
}
function MFA() {
  const [r, set] = useState<Row>({}),
    [err, show] = useState("");
  async function run(code?: string) {
    try {
      const data = await api("factor", { code, id: r.id });
      if (data.redirect) location.reload();
      else set(data);
    } catch (e) {
      show((e as Error).message);
    }
  }
  return (
    <div className="panel stack max-w-md">
      <h3>Administrator verification</h3>
      {err && <p role="alert">{err}</p>}
      {r.secret && (
        <p>
          Enter this secret in your authenticator app and keep it private.{" "}
          {r.secret}
        </p>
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
            Authenticator code
            <input className="field" required name="code" />
          </label>
          <Button>Verify</Button>
        </form>
      ) : (
        <Button onClick={() => run()}>Set up or verify authenticator</Button>
      )}
    </div>
  );
}
export default function Workspace({
  path,
  departments,
  signed,
  available,
}: {
  path: string[];
  departments: Department[];
  signed: boolean;
  available: boolean;
}) {
  const [page, id, semester] = path;
  const [data, set] = useState<Row>(),
    [error, show] = useState("");
  const auth = Object.hasOwn(actions, page);
  const table = id || "profiles";
  useEffect(() => {
    if (!signed || auth) return;
    const query = Object.fromEntries(new URLSearchParams(location.search));
    const filters = {
      ...query,
      ...(page === "departments"
        ? { department: id, semester }
        : page === "subjects"
          ? { subject: id }
          : {}),
    };
    api("workspace", { ...filters, page, table })
      .then((r) => set({ ...r, filters }))
      .catch((e) => show(e.message));
  }, [page, id, semester, signed, auth, table]);
  if (!signed || auth)
    return (
      <>
        {!auth && (
          <p className="text-center mb-4">
            Log in with an approved student account to access{" "}
            {label(page).toLowerCase()}.
          </p>
        )}
        <Auth page={auth ? page : "login"} {...{ departments, available }} />
      </>
    );
  const logout = (
    <Button
      variant="outline"
      onClick={async () => {
        try {
          await api("logout");
          location.reload();
        } catch (e) {
          show((e as Error).message);
        }
      }}
    >
      Log out
    </Button>
  );
  if (error)
    return (
      <div role="alert" className="stack">
        {error}
        {logout}
      </div>
    );
  if (!data) return <p role="status">Loading…</p>;
  const { profile: p, filters: f, subjects, items, notices } = data;
  if (!p.approved)
    return (
      <div className="panel stack">
        <h2>Awaiting student approval</h2>
        <p>
          Your email is verified. An administrator must confirm your
          registration before you can access materials.
        </p>
        {logout}
      </div>
    );
  if (data.challenge)
    return (
      <>
        <MFA />
        {logout}
      </>
    );
  if (page === "admin")
    return <Admin table={table} data={data} offset={Number(f.offset || 0)} />;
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
          <Link prefetch={false} className="accent" href="/admin">
            Administration
          </Link>
        )}
        {logout}
      </div>
      <h2>
        {page === "dashboard"
          ? "Welcome, " + p.full_name
          : page === "departments"
            ? dep?.code + " · Semester " + semester
            : label(page)}
      </h2>
      {page === "dashboard" && (
        <p>
          {dep?.name} · Semester {p.semester}
        </p>
      )}
      {page === "profile" && (
        <div className="panel stack">
          {[
            "full_name",
            "email",
            "register_number",
            "admission_year",
            "semester",
          ].map((k) => (
            <p key={k}>
              {label(k)} · {p[k]}
            </p>
          ))}
          <p>Department · {dep?.name}</p>
        </div>
      )}
      {page === "settings" && (
        <>
          <Link prefetch={false} href="/forgot" className="accent">
            Reset password by email
          </Link>
          <p>
            Use the theme switch in the header to save your display preference.
            Contact an administrator to correct verified profile information.
          </p>
        </>
      )}
      {data.orders &&
        (!data.orders.length ? (
          <p>No payment history.</p>
        ) : (
          data.orders.map((o: Row) => (
            <div key={o.id} className="panel">
              {o.access_plans.name} · ₹{o.amount_paise / 100} · {o.status}
              <p>{o.created_at}</p>
              {o.payment_transactions.map((t: Row) => (
                <p key={t.created_at}>
                  {t.created_at} · {t.status}
                </p>
              ))}
            </div>
          ))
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
              <img className="max-h-52" alt="" src={subjects[0].image} />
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
      <div className="row">
        {offset > 0 && <a href={pageLink(offset - 12)}>Previous</a>}
        {(items?.length > 12 || notices?.length > 12) && (
          <a href={pageLink(offset + 12)}>Next</a>
        )}
      </div>
    </div>
  );
}
