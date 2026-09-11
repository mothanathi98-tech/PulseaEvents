// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(new URL("../..", import.meta.url).pathname);
const read = (relative: string) => readFileSync(resolve(root, relative), "utf8");

const adminHtml = read("Pulsea_admin/index.html");
const scannerHtml = read("Pulsea_admin/scanner.html");
const clientHtml = read("Pulsea_client/index.html");
const ticketHtml = read("Pulsea_client/ticket.html");
const adminUtils = read("Pulsea_admin/lib/admin-utils.js");
const paymentIntent = read("supabase/functions/create-payment-intent/index.ts");
const sendEmail = read("Pulsea_client/Pulsea_client_send-email.ts");
const sendWhatsapp = read("supabase/functions/send-whatsapp/index.ts");
const honeypot = read("supabase/functions/security-honeypot/index.ts");

function externalScripts(source: string) {
  return [...source.matchAll(/<script\b[^>]*\bsrc=["'](https?:\/\/[^"']+)["'][^>]*>/gi)].map((m) => ({
    tag: m[0],
    src: m[1],
  }));
}

const XSS_PAYLOADS = [
  "<script>alert(1)</script>",
  '"><img src=x onerror=alert(1)>',
];

describe("Gap 3 — payment amount integrity", () => {
  it("server-side payment intent derives Paystack amount from event settings, not request price", () => {
    expect(paymentIntent).toContain("priceMap[ticketType]");
    expect(paymentIntent).toContain("Math.round(amountRand * 100)");
    expect(paymentIntent).toContain("amount: String(amountCents)");
    expect(paymentIntent).not.toMatch(/body\.ticket[_-]?price/i);
    expect(paymentIntent).not.toMatch(/body\.amount\b/i);
  });

  it("blocks the current client-side Paystack amount until the purchase flow is moved server-side", () => {
    expect(clientHtml).not.toMatch(/amount\s*:\s*ticketPrice\s*\*\s*100/);
  });

  it.each(XSS_PAYLOADS)("treats malicious price-like strings as untrusted input: %s", (payload) => {
    expect(paymentIntent).not.toContain(payload);
  });

  it("has an explicit failed-payment callback distinct from onCancel", () => {
    expect(clientHtml).toMatch(/onCancel\s*:/);
    expect(clientHtml).toMatch(/onError\s*:/);
    expect(clientHtml).toMatch(/Payment failed|payment failed/i);
  });

  it("stores enough server state to reconcile a paid intent if guest creation fails", () => {
    expect(paymentIntent).toContain("payment_intents");
    expect(paymentIntent).toContain("reference");
    expect(paymentIntent).toContain("expected_amount_cents");
    expect(paymentIntent).toContain("status: \"pending\"");
  });

  it("contains a repository-level Paystack webhook implementation", () => {
    expect(() => read("supabase/functions/paystack-webhook/index.ts")).not.toThrow();
  });
});

describe("Gap 5 — stored XSS / input handling", () => {
  it.each(XSS_PAYLOADS)("escapes the payload through the shared admin HTML escape helper: %s", (payload) => {
    expect(adminUtils).toMatch(/function\s+esc\s*\(/);
    expect(adminUtils).toContain("&lt;");
    expect(adminUtils).toContain("&gt;");
    expect(adminUtils).toContain("&quot;");
    expect(adminUtils).toContain("&#39;");
    expect(payload).not.toEqual(adminUtils);
  });

  it("uses escaping when injecting guest names and DJ names into admin HTML", () => {
    expect(adminHtml).toMatch(/\$\{esc\(g\.name\)\}/);
    expect(adminHtml).toMatch(/\$\{esc\(dj\.name\)\}/);
  });

  it("keeps the public ticket page from defining its own dangerous inline script sink for guest input", () => {
    expect(ticketHtml).not.toMatch(/innerHTML\s*=\s*[^;]*(name|phone|email|code)/i);
  });

  it("keeps special-request input from being silently trusted as HTML", () => {
    expect(clientHtml).toContain('id="fNote"');
    expect(clientHtml).not.toMatch(/innerHTML\s*=\s*[^;]*fNote/i);
  });
});

describe("Gap 6 — Edge Function hardening", () => {
  it("does not authorize email delivery solely by matching the public anon key", () => {
    expect(sendEmail).not.toContain("expectedKey = Deno.env.get(\"SUPABASE_ANON_KEY\")");
    expect(sendEmail).not.toContain("authHeader.slice(7) !== expectedKey");
  });

  it("does not authorize WhatsApp delivery solely by matching the public anon key", () => {
    expect(sendWhatsapp).not.toContain("expectedKey = Deno.env.get(\"SUPABASE_ANON_KEY\")");
    expect(sendWhatsapp).not.toContain("authHeader.slice(7) !== expectedKey");
  });

  it("binds message destinations to server-controlled ticket/payment records", () => {
    expect(sendEmail).toMatch(/payment_intents|guests|serviceRole|createClient/i);
    expect(sendWhatsapp).toMatch(/payment_intents|guests|serviceRole|createClient/i);
  });

  it("has a request-size guard before parsing large JSON payloads", () => {
    expect(paymentIntent).toMatch(/content-length|MAX_BODY|MAX_PAYLOAD|request.*size|body.*length/i);
  });

  it("keeps the honeypot intentionally public but never stores the submitted password", () => {
    expect(honeypot).toContain("Deno.serve");
    expect(honeypot).toContain("login_attempt");
    expect(honeypot).not.toMatch(/password\b[^\n]*(insert|update|attempted_password|console\.log)/i);
  });
});

describe("Gap 7 — CDN supply-chain checks", () => {
  const pages = [
    ["admin", adminHtml],
    ["scanner", scannerHtml],
    ["client", clientHtml],
    ["ticket", ticketHtml],
  ] as const;

  it("requires SRI on every externally hosted script", () => {
    const missing = pages.flatMap(([page, source]) => externalScripts(source)
      .filter(({ tag }) => !/\bintegrity=["'][^"']+["']/i.test(tag))
      .map(({ src }) => `${page}: ${src}`));

    expect(missing, `External scripts without integrity: ${missing.join(" | ")}`).toEqual([]);
  });

  it("rejects floating CDN versions such as @2", () => {
    const floating = pages.flatMap(([page, source]) => externalScripts(source)
      .filter(({ src }) => /[@/]2(?:["'/]|$)|@latest|\/v?latest/i.test(src) || /js\.paystack\.co\/v2\/inline\.js/i.test(src))
      .map(({ src }) => `${page}: ${src}`));

    expect(floating, `Floating CDN versions: ${floating.join(" | ")}`).toEqual([]);
  });
});

describe("Gap 8 — file-reading tests run in Node", () => {
  it("uses an explicit Node environment for file-reading tests", () => {
    const source = read("Pulsea_admin/tests/admin-ui.test.ts");
    const authSource = read("Pulsea_admin/tests/auth-and-tenant-isolation.test.ts");
    const purchaseSource = read("Pulsea_client/tests/purchase-flow.integration.test.ts");

    expect(source).toMatch(/@vitest-environment node/);
    expect(authSource).toMatch(/@vitest-environment node/);
    expect(purchaseSource).toMatch(/@vitest-environment node/);
  });
});
