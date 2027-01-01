# A.V.C. study materials portal

Independent project for students in Mayiladuthurai. The illustration, six starter departments, semester numbers and resource categories are configurable starting points. They do not represent college approval or a verified curriculum. Only publish materials you have permission to distribute.

## Development

Use Node 24 LTS and npm. Install the Linux dependencies for native Canvas and fonts appropriate to your PDFs, including Tamil. Run from this directory.

```sh
npm ci
cp .env.example .env.local
npm run dev
```

Visit http://localhost:3000. Without Supabase credentials the public landing page and starter navigation work. With only the URL and publishable key, active departments and semesters come from the hosted catalog. Protected APIs return 503 until the server key is configured. There are no demo users or bypasses. Set SITE_URL to the exact origin without trailing slash (for local development, `http://localhost:3000`). Restart after changing configuration. Check `curl -s http://localhost:3000/api/session` — `configured: true` is required before signup. In browser DevTools → Network, verify registration submits `POST /api/register`, not a GET to `/register`. Never share the request body, cookies or API keys. If the portal previously put a password in the URL, change that password and clear the affected browser history.

## Configure a dedicated Supabase project

1. Use a fresh project. The auth trigger expects student fields on every signup. Review the migration before applying it in the SQL editor, or run the following commands with the Supabase CLI after checking the project reference. Do not apply against an unrelated auth database.

```sh
npx supabase login
npx supabase link --project-ref YOUR_PROJECT_REF
npx supabase db push --dry-run
npx supabase db push
```

2. Set SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY and SUPABASE_SECRET_KEY in the server environment. The secret key bypasses RLS. Never send it to a client. The public schema must be available to the Data API. Check that only active department and semester rows are readable anonymously. Students can read only their own profile directly. Other tables and privileged functions require the backend. Audit any pre-existing grants and storage policies.
3. The migration creates the private materials bucket with a 4,000,000 byte PDF limit. Leave it private with no student object policies or public links. Uploads use a server endpoint and random immutable object names. Keep the limit below the hosting request limit. Reconcile orphan objects after storage failures by comparing paths to material_files, and review before removing anything. Replacement changes the reference before deleting the previous object.
4. Enable email confirmation, TOTP, minimum 6-character passwords for student accounts (recommend longer passwords), strong administrator passwords (10+), short JWT lifetimes, SMTP, Auth rate limits and abuse monitoring. Set Auth site URL. Configure both Confirm signup and Reset password email templates to display the code using **{{ .Token }}**. The app uses codes, not link callbacks. Configure Cloudflare Turnstile in Supabase Auth with its secret and set NEXT_PUBLIC_TURNSTILE_SITE_KEY before building. Restrict allowed hostnames. Configure IP throttling at the edge and protect the Supabase Auth endpoint directly. Browser sessions use HttpOnly SameSite=Lax cookies, Secure in production. Reauthenticate after token expiry.
5. Register through /register and verify the first administrator's identity and email independently. From the SQL editor use the verified Auth user UUID in this one-time statement.

```sql
update public.profiles p set approved=true, admin=true
from auth.users u where u.id=p.id and u.email_confirmed_at is not null
and u.id = 'REPLACE_WITH_VERIFIED_USER_UUID'::uuid;
```

6. Log in, enroll a TOTP authenticator immediately, and verify the code. Protect initial enrollment with a controlled network and account. Visit /admin/profiles. Compare names, register numbers, department, year and email to authorized records before editing approval. Approval is mandatory and can be revoked. Resolve register number conflicts with an identity check. Direct Auth signup metadata never grants privileges. Revoke sessions and demote compromised administrators in the console.

## Publishing and access

Create subjects with a regulation, code and unit count. Assign each to one or more departments and semesters via Subject offerings. Semester switches are global. Add a draft material. Leaving unit blank makes it subject-wide. Upload a PDF, review and publish, or use a permitted free HTTPS video link. Shared subjects share resources and semester-plan access. Disabled departments are hidden. Foreign keys restrict deletion of referenced records. Use unpublish or disable when history needs to remain.

Free PDFs are viewable by approved students. Preview is limited to the first two pages even with a plan. Premium and download materials show previews without an entitlement. Premium permits full reading with a matching grant. Only download materials with an explicit download grant allow an original attachment. All reader pages are server-rendered JPEGs with repeated student watermarks. Downloaded originals are unwatermarked. Browser screenshots, recording, developer tools and external cameras cannot be prevented. Treat all links and PDFs as untrusted. Review uploads before publication, scan originals with a malware scanner outside this app and use isolated rendering infrastructure before accepting uploads from untrusted publishers. Parser checks do not constitute malware scanning.

Create plans with a price in paise and one scope (material, subject, semester) or a duration for library-wide access. For a monthly pass use your chosen duration. This is a fixed-term grant without automatic renewal. Use Entitlements to grant or revoke. Inactive plans cannot be purchased. Existing grants remain valid until expiration or revocation. Create a new plan to change its scope.

## Payment integration boundary

Payments default off. There is no live checkout UI. After approval, use a separate Razorpay test account with the three server secrets from .env.example and PAYMENTS_ENABLED=true in staging only. POST /api/order with a plan UUID. Server determines amount and currency. Pass its returned order and public key to Checkout. POST /api/confirm with order, payment and signature for verification. Only a signed raw-body webhook at /api/webhook for payment.captured can settle an order and grant access. Subscribe also to payment.failed. Test invalid signatures, amounts, retries, failure then success, and delayed events. The transaction locks the order and enforces unique payment and grant IDs. Reconcile provider history with orders and manually revoke refunds. Complete checkout, refund and subscription handling, compliance review and test-mode verification before considering live activation.

## Checks and deployment

```sh
npm run check
npm run lint
npm test
npm run build
npx playwright install chromium
npm run e2e
npm start
```

Browser tests clear Supabase credentials in a separate process on loopback port 3317. They launch the production server and use fixtures for approved browsing. PGlite tests use real PostgreSQL with simulated Supabase roles and auth/storage tables. Before rollout, test two student accounts, expired/revoked sessions, MFA recovery, direct storage denials, PDF upload/replacement/deletion, Turnstile and code delivery in staging. Review Supabase Security Advisor and audit logs. Perform an independent security review. Do not log tokens, OTPs, signed payloads, raw documents or PII.

Initialize Git if necessary. Review git status, stage reviewed files and commit. Create a private GitHub repository, set its origin and push your branch. Enable branch protection, secret scanning, Dependabot and required CI. Import the repository into Vercel using Next.js and Node 24 with npm ci and npm run build. Configure environment variables separately for preview and production. Use a dedicated staging backend for previews. Set SITE_URL and Auth URLs to your HTTPS origin. Check the native canvas binding, PDF fonts, memory, request size and function timeouts on Vercel. Enforce HTTPS, trusted proxy IP forwarding, edge rate limits and alerts for repeated 401/403/429 responses. Tighten the inline-script CSP with per-request nonces before high-risk deployments. Rotate keys on exposure. Limit audit log access and set a retention policy for access logs and stale rate counters.

## Backups and recovery

Enable managed daily database backups and point-in-time recovery where available. Back up private Storage objects separately with encrypted offsite copies and a dated path manifest. Database snapshots alone do not restore file contents. Keep credentials in a separate vault. Test restoration to an isolated project regularly. Freeze writes, restore database and matching objects, reconcile material_files against the manifest, verify auth, RLS, MFA, payment history and sample watermarks, then switch environment variables and reopen traffic. Reconcile webhook events missed during downtime.

## Android

Use Supabase Auth with the publishable key, encrypted token storage and platform refresh handling. Supply the user's access token as Authorization Bearer to the same HTTPS POST endpoints without a browser Origin header. Use /api/workspace with page dashboard, departments (department UUID and semester), subjects (subject UUID), materials (optional subject, category, unit, q, offset and sort), bookmarks or payments. Send /api/bookmark with id and boolean on. POST /api/read with id and optional number returns one data-URL image, page, pages, preview and download flags. Enforce decisions on the server. Never embed service keys. Clear protected caches on logout and set WindowManager.LayoutParams.FLAG_SECURE on sensitive native screens. Use a native Supabase MFA flow for administrative users.
