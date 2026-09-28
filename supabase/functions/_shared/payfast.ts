import { Buffer } from "node:buffer";
import { createHash, timingSafeEqual } from "node:crypto";

export type PayFastFieldValue = string | number | null | undefined;

export const PAYFAST_SANDBOX_URL = "https://sandbox.payfast.co.za/eng/process";
export const PAYFAST_LIVE_URL = "https://www.payfast.co.za/eng/process";
export const PAYFAST_SANDBOX_VALIDATE_URL = "https://sandbox.payfast.co.za/eng/query/validate";
export const PAYFAST_LIVE_VALIDATE_URL = "https://www.payfast.co.za/eng/query/validate";

/**
 * PayFast Custom Integration signs fields in the order documented by PayFast.
 * Only fields Pulsea submits are included here. setup is deliberately excluded:
 * PayFast Split Payments documents setup as not being part of the signature.
 */
export const PAYFAST_SIGNATURE_ORDER = [
  "merchant_id",
  "merchant_key",
  "return_url",
  "cancel_url",
  "notify_url",
  "name_first",
  "name_last",
  "email_address",
  "cell_number",
  "m_payment_id",
  "amount",
  "item_name",
  "item_description",
  "custom_int1",
  "custom_int2",
  "custom_int3",
  "custom_int4",
  "custom_int5",
  "custom_str1",
  "custom_str2",
  "custom_str3",
  "custom_str4",
  "custom_str5",
] as const;

function encodePayFastValue(value: string): string {
  return encodeURIComponent(value.trim())
    .replace(/%20/g, "+")
    .replace(/[!'()*]/g, char => "%" + char.charCodeAt(0).toString(16).toUpperCase());
}

export function md5Hex(value: string): string {
  return createHash("md5").update(value, "utf8").digest("hex");
}

export function buildPayFastSignatureString(
  fields: Record<string, PayFastFieldValue>,
  passphrase?: string,
  order: readonly string[] = PAYFAST_SIGNATURE_ORDER,
): string {
  const parts: string[] = [];

  for (const key of order) {
    const value = fields[key];
    if (value === null || value === undefined) continue;
    const stringValue = String(value).trim();
    if (!stringValue) continue;
    parts.push(key + "=" + encodePayFastValue(stringValue));
  }

  if (passphrase?.trim()) {
    parts.push("passphrase=" + encodePayFastValue(passphrase));
  }

  return parts.join("&");
}

export function generatePayFastSignature(
  fields: Record<string, PayFastFieldValue>,
  passphrase?: string,
  order: readonly string[] = PAYFAST_SIGNATURE_ORDER,
): string {
  return md5Hex(buildPayFastSignatureString(fields, passphrase, order));
}

export function verifyNotificationSignature(
  rawBody: string,
  receivedSignature: string,
  passphrase?: string,
): boolean {
  if (!receivedSignature) return false;

  const params = new URLSearchParams(rawBody);
  const fields: Record<string, string> = {};

  for (const [key, value] of params.entries()) {
    if (key === "signature" || value === "") continue;
    fields[key] = value;
  }

  const source = [
    ...Object.entries(fields).map(([key, value]) => key + "=" + encodePayFastValue(value)),
    ...(passphrase?.trim() ? ["passphrase=" + encodePayFastValue(passphrase)] : []),
  ].join("&");

  const expected = md5Hex(source).toLowerCase();
  const received = receivedSignature.toLowerCase();

  if (expected.length !== received.length) return false;
  return timingSafeEqual(Buffer.from(expected), Buffer.from(received));
}

export function amountToCents(value: string | number): number | null {
  const raw = String(value).trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) return null;
  const amount = Number(raw);
  if (!Number.isFinite(amount) || amount < 0) return null;
  return Math.round(amount * 100);
}

export function centsToAmount(cents: number): string {
  if (!Number.isInteger(cents) || cents < 0) throw new Error("Invalid cents");
  return (cents / 100).toFixed(2);
}

export function calculateSplitCents(
  grossCents: number,
  percentage: number,
  minimumCents?: number,
  maximumCents?: number,
): number {
  if (!Number.isInteger(grossCents) || grossCents < 0) throw new Error("Invalid gross amount");
  if (!Number.isFinite(percentage) || percentage < 0 || percentage > 99) throw new Error("Split percentage must be between 0 and 99");

  let split = Math.round(grossCents * percentage / 100);
  if (minimumCents !== undefined) split = Math.max(split, minimumCents);
  if (maximumCents !== undefined) split = Math.min(split, maximumCents);
  return Math.max(0, Math.min(split, grossCents));
}

export function isAllowedPayFastIp(ip: string): boolean {
  const value = ip.trim();
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(value)) return false;
  const octets = value.split(".").map(Number);
  if (octets.some(o => o < 0 || o > 255)) return false;

  const n = (((octets[0] * 256) + octets[1]) * 256 + octets[2]) * 256 + octets[3];
  const networks = [
    { base: "197.97.145.144", mask: 28 },
    { base: "41.74.179.192", mask: 27 },
    { base: "102.216.36.0", mask: 28 },
    { base: "102.216.36.128", mask: 28 },
  ];

  return networks.some(({ base, mask }) => {
    const b = base.split(".").map(Number);
    const baseN = (((b[0] * 256) + b[1]) * 256 + b[2]) * 256 + b[3];
    const maskN = mask === 32 ? 0xffffffff : (0xffffffff << (32 - mask)) >>> 0;
    return (n >>> 0 & maskN) === (baseN >>> 0 & maskN);
  }) || value === "144.126.193.139";
}

export type PayFastCheckoutOptions = {
  merchantId: string;
  merchantKey: string;
  passphrase?: string;
  sandbox: boolean;
  returnUrl: string;
  cancelUrl: string;
  notifyUrl: string;
  nameFirst: string;
  nameLast: string;
  email: string;
  cellNumber?: string;
  paymentId: string;
  amountCents: number;
  itemName: string;
  itemDescription?: string;
  splitMerchantId?: string;
  splitPercentage?: number;
  splitAmountCents?: number;
  splitMinimumCents?: number;
  splitMaximumCents?: number;
};

export function buildPayFastCheckout(options: PayFastCheckoutOptions) {
  const fields: Record<string, string> = {
    merchant_id: options.merchantId,
    merchant_key: options.merchantKey,
    return_url: options.returnUrl,
    cancel_url: options.cancelUrl,
    notify_url: options.notifyUrl,
    name_first: options.nameFirst,
    name_last: options.nameLast,
    email_address: options.email,
    m_payment_id: options.paymentId,
    amount: centsToAmount(options.amountCents),
    item_name: options.itemName,
    item_description: options.itemDescription || "PULSEA ticket",
  };

  if (options.cellNumber) fields.cell_number = options.cellNumber;

  if (options.splitMerchantId) {
    const split: Record<string, string | number> = {
      merchant_id: options.splitMerchantId,
    };

    if (options.splitAmountCents !== undefined) {
      if (!Number.isInteger(options.splitAmountCents) || options.splitAmountCents < 0) {
        throw new Error("PayFast split amount must be a non-negative integer number of cents");
      }
      split.amount = options.splitAmountCents;
    } else if (options.splitPercentage !== undefined) {
      if (!Number.isInteger(options.splitPercentage) || options.splitPercentage < 0 || options.splitPercentage > 99) {
        throw new Error("PayFast percentage splits must use a whole number; use splitAmountCents for fractional rates");
      }
      split.percentage = options.splitPercentage;
    } else {
      throw new Error("PayFast split requires an amount or percentage");
    }

    if (options.splitMinimumCents !== undefined) split.min = options.splitMinimumCents;
    if (options.splitMaximumCents !== undefined) split.max = options.splitMaximumCents;
    fields.setup = JSON.stringify({ split_payment: split });
  }

  fields.signature = generatePayFastSignature(fields, options.passphrase);

  return {
    action: options.sandbox ? PAYFAST_SANDBOX_URL : PAYFAST_LIVE_URL,
    method: "POST" as const,
    fields,
  };
}
