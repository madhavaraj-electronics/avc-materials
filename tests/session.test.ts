import { test } from "node:test";
import assert from "node:assert/strict";

// Simulate the Auth and PostgREST boundaries, keeping the route and SDK real.
test("protected API verifies the session, approval, MFA and origin", async (t) => {
  const origin = "https://portal.example";
  process.env.SITE_URL = origin;
  process.env.SUPABASE_URL = "https://db.example";
  process.env.SUPABASE_PUBLISHABLE_KEY = crypto.randomUUID();
  process.env.SUPABASE_SECRET_KEY = crypto.randomUUID();
  const id = crypto.randomUUID();
  const session = crypto.randomUUID();
  const profile = { id, approved: false, admin: false };
  let confirmed = false;
  let active = false;
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string | Request | URL) => {
    const endpoint = new URL(url instanceof Request ? url.url : url);
    requests.push(endpoint.pathname);
    switch (endpoint.pathname) {
      case "/auth/v1/user":
        return Response.json({
          id,
          email_confirmed_at: confirmed ? new Date().toISOString() : null,
        });
      case "/rest/v1/rpc/live_session":
        return Response.json(active);
      case "/rest/v1/profiles":
        assert.equal(endpoint.searchParams.get("id"), "eq." + id);
        return Response.json(profile);
      case "/rest/v1/rpc/throttle":
        return Response.json(true);
      default:
        return Response.json({ message: "Unexpected backend call" }, { status: 500 });
    }
  });
  const { POST } = await import("../app/api/[action]/route");
  const request = (action: string, exp = Date.now() / 1000 + 900, from = origin) => {
    const payload = Buffer.from(JSON.stringify({
      session_id: session, exp, aal: "aal1",
    })).toString("base64url");
    return POST(new Request(origin + "/api/" + action, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: from,
        authorization: "Bearer test." + payload + ".fixture",
      },
      body: JSON.stringify({ page: "profile", operation: "upload", table: "materials" }),
    }), { params: Promise.resolve({ action }) });
  };
  assert.equal((await request("admin", undefined, "https://other.example")).status, 403);
  assert.equal(requests.length, 0);
  assert.equal((await request("read")).status, 401);
  confirmed = true;
  assert.equal((await request("read")).status, 401);
  active = true;
  assert.equal((await request("read", 1)).status, 401);
  assert.equal((await request("download")).status, 403);
  profile.approved = true;
  assert.equal((await request("workspace")).status, 200);
  assert.equal((await request("admin")).status, 403);
  profile.admin = true;
  assert.equal((await request("admin")).status, 403);
  assert.equal((await (await request("workspace")).json()).challenge, true);
  assert.equal(requests.some((path) => path.includes("/storage/")), false);
});
