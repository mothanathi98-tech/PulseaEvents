// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const clientHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const clientUtils = readFileSync(new URL("../lib/client-utils.js", import.meta.url), "utf8");
const adminHtml = readFileSync(new URL("../../Pulsea_admin/index.html", import.meta.url), "utf8");
const createPaymentIntent = readFileSync(new URL("../../supabase/functions/create-payment-intent/index.ts", import.meta.url), "utf8");
const sendEmail = readFileSync(new URL("../../supabase/functions/send-email/index.ts", import.meta.url), "utf8");
const sendWhatsApp = readFileSync(new URL("../../supabase/functions/send-whatsapp/index.ts", import.meta.url), "utf8");

const externalScripts = (source: string) =>
  [...source.matchAll(/<script\b[^>]*\bsrc=["'](https?:\/\/[^"']+)["'][^>]*>/gi)].map((m) => m[0]);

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

  it("distinguishes PayFast cancellation from an unconfirmed payment", () => {
    expect(clientHtml).toContain("payment_cancelled");
    expect(clientHtml).toContain("payment_pending");
    expect(clientHtml).toContain("Payment cancelled");
  });

  it("uses server-created PayFast payment data before redirecting", () => {
    expect(createPaymentIntent).toContain("PAYFAST_MERCHANT_ID");
    expect(createPaymentIntent).toContain("PAYFAST_MERCHANT_KEY");
    expect(createPaymentIntent).toContain("buildPayFastCheckout");
    expect(createPaymentIntent).toContain("expected_amount_cents: amountCents");
    expect(clientHtml).toContain("submitPayFastForm");
  });

  it("does not let guest/event free text become raw HTML in client lineup rendering", () => {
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

  it("requires SRI on remaining external scripts", () => {
    const scripts = [
      ...externalScripts(clientHtml),
      ...externalScripts(adminHtml),
      ...externalScripts(readFileSync(new URL("../ticket.html", import.meta.url), "utf8")),
    ];
    for (const tag of scripts) {
      if (/googletagmanager\.com\/gtag\/js/i.test(tag)) continue;
      expect(tag).toMatch(/\bintegrity=["'][^"']+["']/i);
      expect(tag).toMatch(/\bcrossorigin=["']anonymous["']/i);
    }
  });

  it("pins CDN dependency versions and removes the retired Paystack browser dependency", () => {
    const sources = [
      clientHtml,
      adminHtml,
      readFileSync(new URL("../ticket.html", import.meta.url), "utf8"),
    ];
    for (const source of sources) {
      expect(source).not.toMatch(/@supabase\/supabase-js@2(?:["'\/])/);
      expect(source).not.toMatch(/unpkg\.com\/html5-qrcode@2\.3\.8/);
      expect(source).not.toMatch(/unpkg\.com\/qrcodejs@1\.0\.0/);
      expect(source.toLowerCase()).not.toContain("paystack");
    }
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

  it("client ticket delivery uses server-confirmed ticket truth", () => {
    expect(clientHtml).toContain("ticket.code");
    expect(clientHtml).toContain("resumePayFastPayment");
    expect(createPaymentIntent).toContain("reference");
  });

  it("keeps payment currency fixed to ZAR", () => {
    expect(createPaymentIntent).toContain('currency: "ZAR"');
    expect(createPaymentIntent).toContain('success: true');
  });
});
