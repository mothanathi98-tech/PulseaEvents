import { describe, expect, it } from "vitest";
import {
  PAYFAST_SANDBOX_URL,
  amountToCents,
  buildPayFastCheckout,
  buildPayFastSignatureString,
  calculateSplitCents,
  centsToAmount,
  generatePayFastSignature,
  isAllowedPayFastIp,
  md5Hex,
  verifyNotificationSignature,
} from "./payfast.ts";

describe("PayFast helpers", () => {
  it("uses standard MD5 correctly", () => {
    expect(md5Hex("abc")).toBe("900150983cd24fb0d6963f7d28e17f72");
  });

  it("builds the documented ordered signature string", () => {
    const fields = {
      merchant_id: "10000100",
      merchant_key: "46f0cd694581a",
      return_url: "https://app.example/return",
      cancel_url: "https://app.example/cancel",
      notify_url: "https://app.example/itn",
      name_first: "Nkosinathi",
      name_last: "Mpansa",
      email_address: "buyer@example.com",
      m_payment_id: "pulsea_123",
      amount: "400.00",
      item_name: "PULSEA Event — General",
    };
    expect(buildPayFastSignatureString(fields, "secret pass")).toBe(
      "merchant_id=10000100&merchant_key=46f0cd694581a&return_url=https%3A%2F%2Fapp.example%2Freturn&cancel_url=https%3A%2F%2Fapp.example%2Fcancel&notify_url=https%3A%2F%2Fapp.example%2Fitn&name_first=Nkosinathi&name_last=Mpansa&email_address=buyer%40example.com&m_payment_id=pulsea_123&amount=400.00&item_name=PULSEA+Event+%E2%80%94+General&passphrase=secret+pass"
    );
  });

  it("round-trips an ITN signature using the raw form order", () => {
    const bodyWithoutSignature =
      "merchant_id=10000100&pf_payment_id=12345&payment_status=COMPLETE&amount_gross=400.00&m_payment_id=pulsea_123&item_name=PULSEA+Event";
    const signature = generatePayFastSignature(
      {
        merchant_id: "10000100",
        pf_payment_id: "12345",
        payment_status: "COMPLETE",
        amount_gross: "400.00",
        m_payment_id: "pulsea_123",
        item_name: "PULSEA Event",
      },
      "secret pass",
      ["merchant_id", "pf_payment_id", "payment_status", "amount_gross", "m_payment_id", "item_name"]
    );
    const rawBody = bodyWithoutSignature + "&signature=" + signature;
    expect(verifyNotificationSignature(rawBody, signature, "secret pass")).toBe(true);
    expect(verifyNotificationSignature(rawBody, "bad-signature", "secret pass")).toBe(false);
  });

  it("converts ZAR amounts to exact cents", () => {
    expect(amountToCents("400.00")).toBe(40000);
    expect(amountToCents("12.5")).toBe(1250);
    expect(amountToCents("12.345")).toBeNull();
    expect(centsToAmount(40000)).toBe("400.00");
  });

  it("calculates the configured Pulsea split percentage in cents", () => {
    expect(calculateSplitCents(40000, 10)).toBe(4000);
    expect(calculateSplitCents(40000, 10, 5000)).toBe(5000);
    expect(calculateSplitCents(40000, 10, undefined, 3000)).toBe(3000);
  });

  it("supports an exact fixed-cent venue split for a fractional Pulsea commission", () => {
    const grossCents = 40000;
    const commissionPercentage = 3.5;
    const commissionCents = calculateSplitCents(grossCents, commissionPercentage);
    const venueNetCents = grossCents - commissionCents;

    expect(commissionCents).toBe(1400);
    expect(venueNetCents).toBe(38600);

    const checkout = buildPayFastCheckout({
      merchantId: "10000100",
      merchantKey: "46f0cd694581a",
      passphrase: "secret pass",
      sandbox: true,
      returnUrl: "https://app.example/return",
      cancelUrl: "https://app.example/cancel",
      notifyUrl: "https://project.supabase.co/functions/v1/payfast-itn",
      nameFirst: "Nkosinathi",
      nameLast: "Mpansa",
      email: "buyer@example.com",
      paymentId: "pulsea_fractional",
      amountCents: grossCents,
      itemName: "PULSEA Event — General",
      splitMerchantId: "20000000",
      splitAmountCents: venueNetCents,
    });

    const split = JSON.parse(checkout.fields.setup);
    expect(split.split_payment.merchant_id).toBe("20000000");
    expect(split.split_payment.amount).toBe(38600);
    expect(split.split_payment.percentage).toBeUndefined();
    expect(checkout.fields.setup).not.toContain("secret pass");
  });

  it("builds a sandbox checkout form without leaking the passphrase", () => {
    const checkout = buildPayFastCheckout({
      merchantId: "10000100",
      merchantKey: "46f0cd694581a",
      passphrase: "secret pass",
      sandbox: true,
      returnUrl: "https://app.example/return?payment_ref=pulsea_123",
      cancelUrl: "https://app.example/cancel?payment_ref=pulsea_123",
      notifyUrl: "https://project.supabase.co/functions/v1/payfast-itn",
      nameFirst: "Nkosinathi",
      nameLast: "Mpansa",
      email: "buyer@example.com",
      cellNumber: "0820000000",
      paymentId: "pulsea_123",
      amountCents: 40000,
      itemName: "PULSEA Event — General",
      splitMerchantId: "20000000",
      splitPercentage: 10,
    });

    expect(checkout.action).toBe(PAYFAST_SANDBOX_URL);
    expect(checkout.fields.m_payment_id).toBe("pulsea_123");
    expect(checkout.fields.amount).toBe("400.00");
    expect(checkout.fields.signature).toMatch(/^[a-f0-9]{32}$/);
    expect(checkout.fields.passphrase).toBeUndefined();

    const split = JSON.parse(checkout.fields.setup);
    expect(split.split_payment.merchant_id).toBe("20000000");
    expect(split.split_payment.percentage).toBe(10);
  });

  it("recognizes the currently documented PayFast source IP ranges", () => {
    expect(isAllowedPayFastIp("197.97.145.150")).toBe(true);
    expect(isAllowedPayFastIp("41.74.179.210")).toBe(true);
    expect(isAllowedPayFastIp("102.216.36.5")).toBe(true);
    expect(isAllowedPayFastIp("102.216.36.130")).toBe(true);
    expect(isAllowedPayFastIp("144.126.193.139")).toBe(true);
    expect(isAllowedPayFastIp("8.8.8.8")).toBe(false);
  });
});
