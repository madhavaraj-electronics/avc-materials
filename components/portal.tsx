"use client";
import Link from "next/link";
import { useState, useEffect } from "react";
import {
  GraduationCap,
  Menu,
  Moon,
  Sun,
  Search,
  Cpu,
  CodeXml,
  Zap,
  Cog,
  Building2,
  BrainCircuit,
  ArrowRight,
  MapPin,
  BookOpen,
  ChevronRight,
  ShieldCheck,
  UserCircle2,
  LogOut,
} from "lucide-react";
import { Button } from "./ui/button";
import { type Department, semesters } from "@/lib/catalog";
import { api, getSession } from "./api";
import Workspace from "./workspace";

export type PortalUser = {
  id: string;
  full_name: string;
  email: string;
  admin: boolean;
  suspended?: boolean;
  semester?: number | null;
  department_id?: string | null;
};

export function SearchBox({ value = "" }: { value?: string }) {
  return (
    <form className="search" action="/materials">
      <Search className="muted" size={21} />
      <input
        aria-label="Search materials"
        name="q"
        defaultValue={value}
        maxLength={90}
        placeholder="Search study materials..."
      />
      <Button>Search</Button>
    </form>
  );
}

export function Portal({
  path,
  departments,
  signed: initialSigned,
  currentUser = null,
  hasRefreshCookie = false,
  available,
  terms = semesters,
}: {
  terms?: number[];
  path: string[];
  departments: Department[];
  signed: boolean;
  currentUser?: PortalUser | null;
  hasRefreshCookie?: boolean;
  available: boolean;
}) {
  const [dark, setDark] = useState(false);
  const [open, setOpen] = useState(false);
  const [user, setUser] = useState<PortalUser | null>(currentUser);
  const [refreshing, setRefreshing] = useState(
    !currentUser && hasRefreshCookie && available,
  );

  const signed = !!user || (initialSigned && !available);

  function theme(on: boolean) {
    document.documentElement.classList.toggle("dark", on);
    setDark(on);
    localStorage.theme = on ? "dark" : "light";
  }

  useEffect(() => {
    const frame = requestAnimationFrame(() =>
      theme(localStorage.theme === "dark"),
    );
    return () => cancelAnimationFrame(frame);
  }, []);

  // Automatically refresh an expired access token via the HttpOnly refresh cookie.
  useEffect(() => {
    if (!refreshing) return;
    let active = true;
    getSession()
      .then((res) => {
        if (!active) return;
        if (res.user) setUser(res.user as PortalUser);
      })
      .finally(() => {
        if (active) setRefreshing(false);
      });
    return () => {
      active = false;
    };
  }, [refreshing]);

  const [page, id, sem] = path;
  const dep = departments.find((d) => d.id === id);
  const links = [
    ["", "Home"],
    ["departments", "Departments"],
    ["bookmarks", "Bookmarks"],
    ["announcements", "Announcements"],
    ...(signed ? [["dashboard", "Dashboard"]] : []),
  ];

  const isAdmin = page === "admin" && id !== "login";

  async function handleLogout() {
    try {
      await api("logout");
    } finally {
      setUser(null);
      location.assign("/");
    }
  }

  return (
    <div className="min-h-screen flex flex-col">
      <header>
        <div className="wrap">
          <Link prefetch={false} href="/" className="brand">
            <span className="logo">
              <GraduationCap size={31} />
            </span>
            <span>
              AVC Engineering<small>Study Materials Portal</small>
            </span>
          </Link>
          <nav className={open ? "open" : ""}>
            {links.map(([key, title]) => (
              <a
                key={key}
                className={(page || "") === key ? "active" : ""}
                href={"/" + key}
              >
                {title}
              </a>
            ))}
            {!signed && !refreshing && (
              <Link prefetch={false} className="mobile-login" href="/login">
                Log in
              </Link>
            )}
            {user?.admin && (
              <Link
                prefetch={false}
                className="mobile-login accent font-semibold"
                href="/admin/dashboard"
              >
                Admin Portal
              </Link>
            )}
          </nav>
          <div className="row">
            <Button
              aria-label="Toggle color theme"
              variant="ghost"
              size="icon"
              onClick={() => theme(!dark)}
            >
              {dark ? <Sun size={20} /> : <Moon size={20} />}
            </Button>
            {refreshing ? (
              <span className="text-xs muted px-2">Loading…</span>
            ) : signed ? (
              <div className="row gap-2">
                <Link
                  prefetch={false}
                  href="/profile"
                  className="inline-flex items-center gap-1.5 text-sm font-semibold px-2 py-1 rounded-lg hover:bg-blue-50 dark:hover:bg-slate-800 max-w-[180px]"
                  title={user?.email || "Student Profile"}
                >
                  <UserCircle2 size={18} className="accent shrink-0" />
                  <span className="truncate">{user?.full_name || "Profile"}</span>
                </Link>
                {user?.admin && (
                  <Link
                    prefetch={false}
                    href="/admin/dashboard"
                    className="hidden sm:inline-flex items-center gap-1 text-xs font-semibold accent px-2 py-1 rounded-lg border border-blue-200 dark:border-blue-800"
                  >
                    <ShieldCheck size={14} />
                    Admin
                  </Link>
                )}
                <Button
                  aria-label="Log out"
                  title="Log out"
                  variant="ghost"
                  size="icon"
                  onClick={handleLogout}
                >
                  <LogOut size={18} />
                </Button>
              </div>
            ) : (
              <>
                <Link
                  prefetch={false}
                  className="hidden sm:block text-sm font-semibold px-2"
                  href="/login"
                >
                  Log in
                </Link>
                <Link
                  prefetch={false}
                  className="bg-blue-600 text-white hover:text-white! hover:bg-blue-700 text-sm font-semibold px-4 py-2.5 rounded-lg"
                  href="/register"
                >
                  Register
                </Link>
              </>
            )}
            <Button
              className="menu"
              aria-label="Navigation"
              aria-expanded={open}
              size="icon"
              variant="ghost"
              onClick={() => setOpen(!open)}
            >
              <Menu />
            </Button>
          </div>
        </div>
      </header>
      <main className="flex-1">
        {!page && (
          <div className="hero">
            <div className="wrap">
              <article>
                <div className="eyebrow">
                  <BookOpen size={17} /> A.V.C. College of Engineering
                </div>
                <h1>
                  Study Materials <span className="accent">Portal</span>
                </h1>
                <p>
                  {user
                    ? `Welcome back, ${user.full_name}. Browse notes, question papers, and read materials online for free.`
                    : "Find notes, question papers, and more by subject or semester."}
                </p>
                <SearchBox />
              </article>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="art" alt="" src="/campus.webp" />
            </div>
          </div>
        )}
        <section className={isAdmin ? "wrap-wide py-8" : "wrap"}>
          {!page || (page === "departments" && !id) ? (
            <>
              <h2>Browse by department</h2>
              <p className="mt-2">
                Choose your department to explore study materials.
              </p>
              <div className="gridcards">
                {departments.map((d) => {
                  const i = [
                    "ECE",
                    "CSE",
                    "EEE",
                    "MECH",
                    "CIVIL",
                    "AI & DS",
                  ].indexOf(d.code);
                  const Icon =
                    [Cpu, CodeXml, Zap, Cog, Building2, BrainCircuit][i] ||
                    BookOpen;
                  return (
                    <a
                      className="card"
                      href={"/departments/" + d.id}
                      key={d.id}
                    >
                      <span
                        className="tile"
                        style={{
                          color:
                            [
                              "#2368ea",
                              "#7c3aed",
                              "#d88400",
                              "#0a9684",
                              "#e66630",
                              "#d13b91",
                            ][i] || "var(--blue)",
                        }}
                      >
                        <Icon size={31} strokeWidth={1.8} />
                      </span>
                      <div>
                        <h3>{d.code}</h3>
                        <p>{d.name}</p>
                      </div>
                      <ArrowRight size={19} />
                    </a>
                  );
                })}
              </div>
              {!departments.length && <p>No active departments.</p>}
            </>
          ) : page === "departments" && dep && !sem ? (
            <>
              <Link prefetch={false} className="accent" href="/departments">
                ← Departments
              </Link>
              <h1>{dep.name}</h1>
              <p>Select your semester</p>
              <div className="gridcards">
                {terms.map((s) => (
                  <a
                    className="card"
                    href={"/departments/" + id + "/" + s}
                    key={s}
                  >
                    <h3>Semester {s}</h3>
                    <ChevronRight />
                  </a>
                ))}
              </div>
            </>
          ) : (
            <Workspace
              key={path.join("/")}
              {...{ departments, path, signed, available, sessionLoading: refreshing }}
            />
          )}
        </section>
      </main>
      <footer>
        <div className="wrap flex flex-wrap items-center justify-between gap-4 muted">
          <span className="flex gap-2 items-center">
            <MapPin size={16} />
            Mayiladuthurai, Tamil Nadu
          </span>
          <div className="flex flex-wrap items-center gap-5">
            <span>Independent student resource • Unofficial</span>
            <Link
              prefetch={false}
              href="/admin/login"
              className="inline-flex items-center gap-1.5 font-semibold accent hover:underline"
            >
              <ShieldCheck size={15} />
              Admin Portal
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
