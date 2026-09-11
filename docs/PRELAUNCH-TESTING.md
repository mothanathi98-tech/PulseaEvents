# PULSEA Pre-Launch QA / Security Test Plan

Branch: `qa/prelaunch-security-suite`

This document turns the pre-launch checklist into repeatable automated tests and records where the current implementation needs a code change rather than only a missing test.

## 1. Database authorization and 2. two-tenant isolation

`supabase/tests/001_pulsea_tenant_rls_prelaunch.test.sql` is the authoritative RLS test. It creates disposable Venue A and Venue B fixtures, authenticates as each test identity, and checks:

- a non-owner cannot insert a profile with `role = owner`;
- Venue A cannot read Venue B `guests`, `event_settings`, or authenticated `public_event` rows;
- Venue A cannot update or delete Venue B guests;
- Venue A cannot insert a guest/event/public-event row for Venue B;
- Venue A cannot change an existing row's `venue_id` to Venue B (the `WITH CHECK` side of the policy);
- a `security` role cannot call `update_public_event_lineup()`;
- the inverse Venue B -> Venue A checks also hold.

Run these against a dedicated local/test Supabase database, not production:

```powershell
supabase start
supabase test db supabase/tests/001_pulsea_tenant_rls_prelaunch.test.sql
```

Supabase documents pgTAP as the recommended database/RLS testing path and supports `supabase test db` for these tests.

Important: this test assumes the Supabase test-helper package is available so `tests.create_supabase_user()`, `tests.authenticate_as()`, and `tests.get_supabase_uid()` exist.

## 3. Payment flow correctness / abuse resistance

### Current finding: price tampering is still a real vulnerability in the client checkout

The new source gate checks the server-side `create-payment-intent` function and confirms that it calculates the amount from `event_settings` and sends `amountCents` to Paystack.

However, the public client currently calls `PaystackPop.newTransaction()` with:

```js
amount: ticketPrice * 100
```

That means a browser user can modify `ticketPrice` before checkout. The public client must not be the source of truth for the amount. The purchase path should instead be:

```text
public page
  -> server create-payment-intent
      -> read ticket price from event_settings
      -> create Paystack transaction
  -> browser opens returned access_code with Paystack Popup V2
  -> server verifies payment
  -> server creates/attaches ticket
```

This is an **underlying code fix**, not merely a missing test.

The negative values requested in the original audit (`-1` and a non-numeric string) should be used in the eventual browser/API test to prove they never influence the server-calculated amount.

### Payment failure vs cancellation

The current client has `onCancel`, but the pre-launch suite requires a distinct failed-payment path. Paystack Popup V2 exposes both `onSuccess` and `onCancel`, and also exposes transaction error/status information. Treating every non-success path as "Payment cancelled" is inaccurate.

This is an **underlying code fix**. Add a dedicated failure state such as `Payment failed — no ticket was issued. Please try again.` and reserve `Payment cancelled` for an explicit user close/cancel path.

### Webhook / server confirmation

The repository currently has `create-payment-intent`, but there is no `supabase/functions/paystack-webhook/index.ts` file on this branch. Because the webhook implementation is absent from source, the suite cannot honestly claim signature-verification coverage.

This is an **underlying implementation/repository gap** if the deployed webhook still exists outside Git. It must be restored to source control before launch and tested for:

```text
missing signature -> reject
bad signature -> reject
valid signature -> process exactly once
same reference twice -> idempotent
```

### Payment -> ticket race

The payment intent table gives the backend a reference, expected amount, status, expiry, and guest link, which is the right shape for reconciliation. The pre-launch flow still needs a real server-side confirmation path that makes payment and ticket creation recoverable when ticket insertion fails.

Required invariant:

```text
Paystack says paid
        |
        +--> ticket insert succeeds -> ticket available
        |
        +--> ticket insert fails ----> payment remains recoverable/reconcilable;
                                       venue can see the failed fulfillment
```

Do not solve this only with browser retries.

## 4. Auth and session tests

These need a real Supabase Auth test project. Keep the credentials in CI secrets and never commit them.

Install the SDK in the test environment and pin the version in the lockfile. As of this review, `@supabase/supabase-js` is `2.116.0` on npm.

A minimal replay test for password recovery can use `auth.admin.generateLink()` in a test project, consume the returned recovery token once, then attempt the same `verifyOtp` token a second time. The second use should fail.

Example:

```ts
// @vitest-environment node
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const url = process.env.SUPABASE_TEST_URL!;
const anonKey = process.env.SUPABASE_TEST_PUBLISHABLE_KEY!;
const serviceKey = process.env.SUPABASE_TEST_SERVICE_ROLE_KEY!;
const email = `recovery-${Date.now()}@test.invalid`;
const password = "Strong-Test-Password-123!";

const admin = createClient(url, serviceKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const client = createClient(url, anonKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

let userId = "";

describe("Supabase recovery token lifecycle", () => {
  beforeAll(async () => {
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    if (error) throw error;
    userId = data.user.id;
  });

  afterAll(async () => {
    if (userId) await admin.auth.admin.deleteUser(userId);
  });

  it("rejects the same recovery token after first use", async () => {
    const generated = await admin.auth.admin.generateLink({
      type: "recovery",
      email,
    });
    expect(generated.error).toBeNull();
    expect(generated.data.properties?.hashed_token).toBeTruthy();

    const tokenHash = generated.data.properties!.hashed_token;

    const first = await client.auth.verifyOtp({
      type: "recovery",
      token_hash: tokenHash,
    });
    expect(first.error).toBeNull();

    const second = await client.auth.verifyOtp({
      type: "recovery",
      token_hash: tokenHash,
    });
    expect(second.error).not.toBeNull();
  });

  it("invalidates the refresh token after logout", async () => {
    const login = await client.auth.signInWithPassword({ email, password });
    expect(login.error).toBeNull();
    const refreshToken = login.data.session!.refresh_token;

    const logout = await client.auth.signOut();
    expect(logout.error).toBeNull();

    const replay = await client.auth.refreshSession({
      refresh_token: refreshToken,
    });
    expect(replay.error).not.toBeNull();
  });
});
```

The recovery-expiry check should be run in a dedicated test project where the Auth recovery/OTP lifetime is intentionally shortened. Do not wait an hour in normal CI. Configure the test project with a short recovery expiry, generate a token, wait past the configured expiry, and assert that `verifyOtp` fails.

Repeated `signInWithPassword` requests should also be tested at the deployed boundary. The current frontend does not itself provide meaningful brute-force protection; enforce rate limiting/backoff at the Auth/provider layer or at an edge gateway before exposing real paying users.

## 5. Stored XSS / input handling

`tests/prelaunch/prelaunch-static-security.test.ts` checks the existing shared HTML escaping path plus the known admin guest/DJ render sites. It uses both requested payload classes:

```text
<script>alert(1)</script>
"><img src=x onerror=alert(1)>
```

The current admin code already uses `esc(g.name)` and `esc(dj.name)` in the main HTML render paths.

The correct long-term browser test is to inject each payload through the actual form and assert:

```ts
await expect(page.locator(".guest-name")).toContainText(payload);
await expect(page.locator(".guest-name script")).toHaveCount(0);
await expect(page.locator("img[onerror]", { has: ... })).toHaveCount(0);
```

Repeat the assertion on the admin guest list, the public event page, and the ticket page for every field that is actually displayed.

If a value is intentionally rendered as HTML, sanitize it with an allow-list sanitizer rather than using raw `innerHTML`.

## 6. Edge Function hardening

Current repository findings:

- `send-email` authorizes requests by comparing a bearer token to the public `SUPABASE_ANON_KEY`.
- `send-whatsapp` does the same.
- Neither function binds its destination to a server-side ticket/payment record.
- `create-payment-intent` validates venue existence and rate-limits payment creation, but does not currently impose an explicit request-body size limit before `req.json()`.
- the honeypot is intentionally public because it is a decoy endpoint; that is the one deliberate exception to the "unauthenticated must be rejected" rule.

The email and WhatsApp authorization model is an **underlying security fix**, not just a test gap. A publishable key is not proof that the caller is allowed to send to an arbitrary email address or phone number.

Recommended invariant:

```text
browser/session
    -> server-authorized intent/ticket reference
        -> server reads canonical recipient from its own database
        -> server sends message
```

Do not accept an arbitrary `to` or `phone` field as the authorization boundary.

Every public-facing Edge Function should also have a bounded body parser or Content-Length/body-size check so an oversized request is rejected before expensive parsing/work.

For the honeypot, keep the endpoint public but verify that passwords are never persisted, logged, or forwarded.

## 7. CDN supply-chain / SRI

The repository currently contains external scripts without SRI, and several use floating versions. Current examples include:

- Supabase JS via `@2`
- Paystack via `/v2/inline.js`
- html5-qrcode via pinned `2.3.8` in one page
- qrcodejs `1.0.0`

SRI only makes sense for an immutable, exact resource URL. A floating `@2` alias is not suitable for a fixed integrity hash.

The branch contains `scripts/generate-sri.mjs` to calculate SHA-384 hashes:

```powershell
node scripts/generate-sri.mjs `
  https://cdn.jsdelivr.net/npm/html5-qrcode@2.3.8/html5-qrcode.min.js `
  https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js `
  https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.116.0/dist/umd/supabase.min.js
```

At this review point the environment could not download those CDN assets directly, so I am not inventing digest values. Run the script from a machine with outbound HTTPS and copy the resulting `sha384-...` values into the exact script tags after pinning their URLs.

For qrcodejs 1.0.0, a published cdnjs example currently shows this SHA-512 integrity value for the exact file:

```text
sha512-CNgIRecGo7nphbeZ04Sc13ka07paqdeTu0WR1IM4kNcpmBAUSHSQX0FslNhTDadL4O5SAGapGt4FodqL8My0mA==
```

The test gate still recommends regenerating and recording one consistent hash set yourself so the URL and digest are guaranteed to match exactly.

Paystack is different: its documented CDN is `https://js.paystack.co/v2/inline.js` without a versioned static asset path. That makes a normal static SRI pin unsuitable today. Treat Paystack's provider-hosted script as an explicit exception and test CSP/HTTPS plus provider integrity controls, or package the supported library through a versioned dependency if Paystack's distribution/licensing permits it.

## 8. Vitest file-reading test infrastructure

The current test suite uses `readFileSync(new URL(..., import.meta.url))` in file-reading tests while the default environment is `happy-dom`.

The branch's source gate checks that those files opt into the Node environment explicitly. That is the correct immediate fix for those specific tests because Node owns `node:fs` and filesystem URLs.

For the long-term structure, a separate Vitest project/workspace is cleaner:

```text
unit tests     -> happy-dom
source/file tests -> node
browser tests  -> Playwright
```

That prevents a developer from forgetting the per-file environment comment when adding a new source-reading test. Until a workspace split is added, the per-file `// @vitest-environment node` directive is appropriate and should be standardized.

## Playwright decision

Vitest alone is **not sufficient** before Pulsea goes live with real ZAR payments.

Vitest is excellent for deterministic functions, message formatting, validation, source contracts, and server/database tests. It does not prove that the deployed browser flow works when users actually click through the event page, open Paystack, return from payment, receive a ticket URL/QR, and see the expected success/failure state.

Add a small Playwright layer before launch.

### Minimal browser smoke

Do not make CI spend real money. Use Paystack test mode and a dedicated test venue/test event. Where possible, put payment initialization behind a server adapter that can be stubbed in CI while a separate manual/staging smoke test uses Paystack's real test environment.

A minimal shape is:

```ts
import { test, expect } from "@playwright/test";

const baseURL = process.env.PULSEA_TEST_BASE_URL!;

test("guest buys a ticket end to end", async ({ page }) => {
  await page.goto(`${baseURL}/Pulsea_client/?venue=pulsea-test-a`);

  await page.getByLabel(/name/i).fill("QA Guest");
  await page.getByLabel(/email/i).fill("qa-guest@test.invalid");
  await page.getByLabel(/phone/i).fill("0820000000");
  await page.getByRole("button", { name: /buy|book|reserve/i }).click();

  // In CI, replace the provider interaction with a test payment adapter.
  // In staging, run a dedicated Paystack test-mode smoke against the real Popup.
  await expect(page).toHaveURL(/ticket|success/i);

  await expect(page.getByText(/your ticket|confirmed/i)).toBeVisible();
  await expect(page.locator("canvas, img").first()).toBeVisible();
});
```

For the real staging smoke, assert the entire invariant rather than just that a success page appeared:

```text
selected ticket price == event_settings price
payment reference == server verified reference
guest row exists for the same venue
payment intent status == confirmed
ticket code exists and is unique
QR encodes that ticket code
email/WhatsApp delivery is attempted
repeat scan is rejected
```

## Launch gate

Do not call the money path launch-ready while any of these are unresolved:

1. client-side Paystack amount is still based on mutable `ticketPrice`;
2. payment failure and cancellation are still conflated;
3. webhook source/signature verification is missing from the repository;
4. email/WhatsApp send authorization relies only on the public anon key;
5. RLS integration tests have not passed on the test database;
6. CDN scripts remain floating or lack an explicit supply-chain decision;
7. the browser purchase flow has not passed a Playwright/staging smoke test.

The good news is that the current database RLS structure is already pointed in the right direction: tenant filtering is present on the core private tables and the owner/co-owner `WITH CHECK` policies are explicit. The remaining work is primarily proving the boundary from browser -> payment -> fulfillment and tightening the public Edge Functions.
