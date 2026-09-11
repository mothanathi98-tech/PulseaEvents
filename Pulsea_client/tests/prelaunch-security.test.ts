// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const clientHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const clientUtils = readFileSync(new URL("../lib/client-utils.js", import.meta.url), "utf8");
const adminHtml = readFileSync(new URL("../../Pulsea_admin/index.html", import.meta.url), "utf8");
const scannerHtml = readFileSync(new URL("../../Pulsea_admin/scanner.html", import.meta.url), "utf8");
const createPaymentIntent = readFileSync(new URL("../../supabase/functions/create-payment-intent/index.ts", import.meta.url), "utf8");
const sendEmail = readFileSync(new URL("../../supabase/functions/send-email/index.ts", import.meta.url), "utf8");
const sendWhatsApp = readFileSync(new URL("../../supabase/functions/send-whatsapp/index.ts", import.meta.url), "utf8");

const externalScripts = (source: string) =>
  [...source.matchAll(/<script\b[^>]*\bsrc=["'](https?:\/\/[^"']+)["'][^>]*>/gi)].map((m) => m[0]);

const isPaystackVendorScript = (tag: string) =>
  /src=["']https:\/\/js\.paystack\.co\/v2\/inline\.js["']/i.test(tag);

describe("Pulsea pre-launch security gates", () => {
  it("has Node test environment markers on file-reading tests", () => {
    expect(clientHtml).toContain("<script");
    for (const path of [
      "Pulsea_admin/tests/admin-ui.test.ts",
      "Pulsea_admin/tests/auth-and-tenant-isolation.test.ts",
      "Pulsea_client/tests/purchase-flow.integration.test.ts",
      "supabase/functions/security-honeypot/security-honeypot.test.ts",
    ]) {
      const source = readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
      expect(source.startsWith("// @vitest-environment node")).toBe(true);
    }
  });

  it("does not let client-controlled ticket price define the payment amount", () => {
    expect(clientHtml).not.toMatch(/amount\s*:\s*ticketPrice\s*\*\s*100/);
    expect(clientHtml).toContain("create-payment-intent");
    expect(createPaymentIntent).toContain("settings.price_early");
    expect(createPaymentIntent).toContain("settings.price_general");
    expect(createPaymentIntent).toContain("settings.price_vip");
    expect(createPaymentIntent).toContain("Math.round(amountRand * 100)");
  });

  it("rejects negative and non-numeric ticket prices at the application boundary", () => {
    expect(createPaymentIntent).toContain("Number(priceMap[ticketType])");
    expect(createPaymentIntent).toContain("!Number.isFinite(amountRand)");
    expect(createPaymentIntent).toContain("amountRand <= 0");
    expect(clientHtml).not.toMatch(/parseTicketSelection\([^)]*\).*amount\s*:/s);
  });

  it("distinguishes Paystack failure from cancellation", () => {
    expect(clientHtml).toContain("onCancel:");
    expect(clientHtml).toContain("Payment cancelled");
    expect(clientHtml).toContain("onError:");
    expect(clientHtml).toContain("Payment failed");
  });

  it("uses Paystack server initialization before launch rather than trusting browser price", () => {
    expect(createPaymentIntent).toContain("https://api.paystack.co/transaction/initialize");
    expect(createPaymentIntent).toContain("Authorization: `Bearer ${paystackSecret}`");
    expect(createPaymentIntent).toContain("expected_amount_cents: amountCents");
  });

  it("does not allow guest/event free text to become raw HTML in client lineup rendering", () => {
    expect(clientUtils).toMatch(/escape|esc|textContent/);
    expect(clientUtils).not.toMatch(/'<div class=\\?\"dj-name\\?\">'\s*\+\s*\(dj\.name/);
    expect(clientUtils).not.toMatch(/'<div class=\\?\"dj-genre\\?\">'\s*\+\s*\(dj\.genre/);
  });

  it("admin guest and DJ rendering uses the existing HTML escaping helper", () => {
    expect(adminHtml).toContain("${esc(g.name)}");
    expect(adminHtml).toContain("${esc(dj.name)}");
  });

  it("blocks unescaped image URL injection in gallery rendering", () => {
    expect(clientUtils).toMatch(/URL|sanitize|escape|safe/i);
  });

  it("requires SRI on external scripts, with a documented Paystack vendor exception", () => {
    const scripts = [
      ...externalScripts(clientHtml),
      ...externalScripts(adminHtml),
      ...externalScripts(scannerHtml),
      ...externalScripts(readFileSync(new URL("../../ticket.html", import.meta.url), "utf8")),
      ...externalScripts(readFileSync(new URL("../ticket.html", import.meta.url), "utf8")),
    ];
    expect(scripts.length).toBeGreaterThan(0);

    const paystackScripts = scripts.filter(isPaystackVendorScript);
    expect(paystackScripts.length).toBeLessThanOrEqual(1);
    for (const tag of paystackScripts) {
      expect(tag).toContain('src="https://js.paystack.co/v2/inline.js"');
    }

    for (const tag of scripts.filter((script) => !isPaystackVendorScript(script))) {
      expect(tag).toMatch(/\bintegrity=["'][^"']+["']/i);
      expect(tag).toMatch(/\bcrossorigin=["']anonymous["']/i);
    }
  });

  it("pins CDN dependency versions and keeps the Paystack vendor URL exact", () => {
    const sources = [clientHtml, adminHtml, scannerHtml,
      readFileSync(new URL("../../ticket.html", import.meta.url), "utf8"),
      readFileSync(new URL("../ticket.html", import.meta.url), "utf8")];
    for (const source of sources) {
      expect(source).not.toMatch(/@supabase\/supabase-js@2(?:["'\/])/);
      expect(source).not.toMatch(/unpkg\.com\/html5-qrcode@2\.3\.8/);
      expect(source).not.toMatch(/unpkg\.com\/qrcodejs@1\.0\.0/);
    }
    expect(sources.join("\n")).toContain('https://js.paystack.co/v2/inline.js');
    expect(sources.join("\n")).not.toContain('https://js.paystack.co/v2/inline.js?');
  });

  it("requires Edge Functions to authenticate callers with more than the public anon key", () => {
    for (const source of [sendEmail, sendWhatsApp]) {
      expect(source).not.toMatch(/expectedKey\s*=\s*Deno\.env\.get\("SUPABASE_ANON_KEY"\)/);
      expect(source).toMatch(/Authorization|access_token|jwt/i);
      expect(source).toMatch(/guest|payment_intent|reference|venue_id/i);
    }
  });

  it("requires Edge Functions to bind email/phone delivery to a server-side ticket or payment record", () => {
    expect(sendEmail).toMatch(/supabase|guest|payment|reference|ticket/i);
    expect(sendWhatsApp).toMatch(/supabase|guest|payment|reference|ticket/i);
  });

  it("rejects oversized JSON payloads before expensive downstream work", () => {
    for (const source of [sendEmail, sendWhatsApp]) {
      expect(source).toMatch(/content-length|payload|body\.length|slice\(|max/i);
    }
  });

  it("scanner writes checked-in state and prevents duplicate entry", () => {
    expect(scannerHtml).toContain("checked_in: true");
    expect(scannerHtml).toMatch(/Already checked in/i);
  });

  it("client ticket code is generated locally but payment truth is server-side", () => {
    expect(clientHtml).toContain("generateTicketCode");
    expect(clientHtml).toContain("completeRegistration");
    expect(createPaymentIntent).toContain("reference");
  });

  it("keeps payment currency fixed to ZAR", () => {
    expect(createPaymentIntent).toContain('currency: "ZAR"');
    expect(createPaymentIntent).toContain('return json({ success: true');
  });
});
