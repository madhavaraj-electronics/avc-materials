import { test } from "node:test";
import assert from "node:assert/strict";

// Simulate the Auth and PostgREST boundaries, keeping the route, SDK, and profile checks real.
test("protected API verifies session, suspension, admin MFA, origin, duplicate signup, and profile creation", async (t) => {
  const origin = "https://portal.example";
  process.env.SITE_URL = origin;
  process.env.SUPABASE_URL = "https://db.example";
  process.env.SUPABASE_PUBLISHABLE_KEY = crypto.randomUUID();
  process.env.SUPABASE_SECRET_KEY = crypto.randomUUID();
  const id = crypto.randomUUID();
  const session = crypto.randomUUID();
  const profile = {
    id,
    full_name: "Priya Student",
    email: "student@example.org",
    approved: true,
    suspended: false,
    admin: false,
  };
  let confirmed = false;
  let active = false;
  let duplicateSignup = false;
  let triggerFailure = false;
  let profileMissing = false;
  const requests: string[] = [];

  t.mock.method(globalThis, "fetch", async (url: string | Request | URL, init?: RequestInit) => {
    const endpoint = new URL(url instanceof Request ? url.url : url);
    requests.push(endpoint.pathname);
    switch (endpoint.pathname) {
      case "/auth/v1/user":
        return Response.json({
          id,
          email: "student@example.org",
          email_confirmed_at: confirmed ? new Date().toISOString() : null,
          user_metadata: { full_name: "Priya Student" },
        });
      case "/rest/v1/rpc/live_session":
        return Response.json(active);
      case "/rest/v1/profiles":
        if (init?.method === "POST") {
          profileMissing = false;
          return Response.json(profile, { status: 201 });
        }
        return Response.json(profileMissing ? null : profile);
      case "/rest/v1/rpc/throttle":
        return Response.json(true);
      case "/rest/v1/departments":
        return Response.json([]);
      case "/auth/v1/signup":
        if (triggerFailure) {
          return Response.json(
            { message: "Database error saving new user", code: "unexpected_failure" },
            { status: 500 },
          );
        }
        return Response.json({
          user: {
            id,
            email: "student@example.org",
            user_metadata: { full_name: "Priya Student" },
            identities: duplicateSignup ? [] : [{ id: "identity-1" }],
          },
          session: null,
        });
      default:
        return Response.json({ message: "Unexpected backend call" }, { status: 500 });
    }
  });

  const { POST, GET } = await import("../app/api/[action]/route");

  const request = (
    action: string,
    exp = Date.now() / 1000 + 900,
    from = origin,
    extraBody: Record<string, unknown> = {},
  ) => {
    const payload = Buffer.from(
      JSON.stringify({ session_id: session, exp, aal: "aal1" }),
    ).toString("base64url");
    return POST(
      new Request(origin + "/api/" + action, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: from,
          authorization: "Bearer test." + payload + ".fixture",
        },
        body: JSON.stringify({
          page: action === "workspace" ? "profile" : undefined,
          operation: "upload",
          table: "materials",
          ...extraBody,
        }),
      }),
      { params: Promise.resolve({ action }) },
    );
  };

  // Origin check must fail closed for cross-site origins.
  assert.equal((await request("admin", undefined, "https://other.example")).status, 403);
  assert.equal(requests.length, 0);

  // Same-origin proxy host must work even if SITE_URL is mistakenly set to localhost:3000.
  const prevSiteUrl = process.env.SITE_URL;
  process.env.SITE_URL = "http://localhost:3000";
  const previewOrigin = "https://preview.run.app";
  const proxyReq = await POST(
    new Request(previewOrigin + "/api/register", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: previewOrigin,
        "x-forwarded-host": "preview.run.app",
        "x-forwarded-proto": "https",
      },
      body: JSON.stringify({
        full_name: "Priya Student",
        email: "student@example.org",
        password: "secret",
      }),
    }),
    { params: Promise.resolve({ action: "register" }) },
  );
  assert.equal(proxyReq.status, 200);
  // Cross-site request must still be rejected with SITE_URL set to localhost.
  const evilProxyReq = await POST(
    new Request(previewOrigin + "/api/register", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://evil.example",
        "x-forwarded-host": "preview.run.app",
        "x-forwarded-proto": "https",
      },
      body: JSON.stringify({
        full_name: "Evil",
        email: "evil@example.org",
        password: "secret",
      }),
    }),
    { params: Promise.resolve({ action: "register" }) },
  );
  assert.equal(evilProxyReq.status, 403);
  process.env.SITE_URL = prevSiteUrl;

  // Unconfirmed email / inactive session / expired JWT.
  assert.equal((await request("read")).status, 401);
  confirmed = true;
  assert.equal((await request("read")).status, 401);
  active = true;
  assert.equal((await request("read", 1)).status, 401);

  // Suspended student is blocked.
  profile.suspended = true;
  assert.equal((await request("workspace")).status, 403);
  profile.suspended = false;

  // Missing profile row is created idempotently on the server.
  profileMissing = true;
  assert.equal((await request("workspace")).status, 200);
  assert.equal(profileMissing, false);

  // Normal student can access workspace, NOT admin.
  assert.equal((await request("admin")).status, 403);

  // Admin without MFA is challenged on admin workspace and blocked on admin mutations.
  profile.admin = true;
  assert.equal((await request("admin")).status, 403);
  const adminWs = await request("workspace", undefined, origin, {
    page: "admin",
    section: "dashboard",
  });
  assert.equal((await adminWs.json()).challenge, true);

  // Student registration accepts a 6-character password with only full_name + email.
  profileMissing = true;
  const regRes = await POST(
    new Request(origin + "/api/register", {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({
        full_name: "Priya Student",
        email: "student@example.org",
        password: "secret",
      }),
    }),
    { params: Promise.resolve({ action: "register" }) },
  );
  assert.equal(regRes.status, 200);
  assert.equal(profileMissing, false);

  // Duplicate email (obfuscated identities: []) returns 409 instead of fake success.
  duplicateSignup = true;
  const dupRes = await POST(
    new Request(origin + "/api/register", {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({
        full_name: "Priya Student",
        email: "student@example.org",
        password: "secret",
      }),
    }),
    { params: Promise.resolve({ action: "register" }) },
  );
  assert.equal(dupRes.status, 409);
  duplicateSignup = false;

  // Trigger failure returns clear 500 error referencing migrations.
  triggerFailure = true;
  const trigRes = await POST(
    new Request(origin + "/api/register", {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({
        full_name: "Priya Student",
        email: "student@example.org",
        password: "secret",
      }),
    }),
    { params: Promise.resolve({ action: "register" }) },
  );
  assert.equal(trigRes.status, 500);
  assert.match((await trigRes.json()).error, /migrations/i);
  triggerFailure = false;

  // Admin login rejects a 6-character password (must be 10+).
  const adminLoginRes = await POST(
    new Request(origin + "/api/admin-login", {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({
        email: "admin@example.org",
        password: "secret",
      }),
    }),
    { params: Promise.resolve({ action: "admin-login" }) },
  );
  assert.equal(adminLoginRes.status, 400);

  // GET /api/session responds cleanly with bearer token.
  const payload = Buffer.from(
    JSON.stringify({ session_id: session, exp: Date.now() / 1000 + 900, aal: "aal1" }),
  ).toString("base64url");
  const sessionRes = await GET(
    new Request(origin + "/api/session", {
      method: "GET",
      headers: { authorization: "Bearer test." + payload + ".fixture" },
    }),
    { params: Promise.resolve({ action: "session" }) },
  );
  assert.equal(sessionRes.status, 200);
  assert.equal((await sessionRes.json()).user.full_name, "Priya Student");

  assert.equal(requests.some((path) => path.includes("/storage/")), false);
});
