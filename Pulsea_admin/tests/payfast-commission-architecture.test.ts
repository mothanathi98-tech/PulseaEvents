// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const createPayment = readFileSync(
  new URL("../../supabase/functions/create-payment-intent/index.ts", import.meta.url),
  "utf8",
);
const migration = readFileSync(
  new URL("../../supabase/migrations/20260923220600_payfast_commission_and_fast_analytics.sql", import.meta.url),
  "utf8",
);
const admin = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const decimalMigration = readFileSync(
  new URL("../../supabase/migrations/20260928180000_payfast_decimal_commission_and_exact_split.sql", import.meta.url),
  "utf8",
);

describe("PayFast commission architecture", () => {
  it("reads venue payment terms instead of environment commission settings", () => {
    expect(createPayment).toContain('from("venue_payment_settings")');
    expect(createPayment).toContain("commission_percentage");
    expect(createPayment).toContain("payfast_split_merchant_id");
    expect(createPayment).not.toContain("PAYFAST_SPLIT_PERCENTAGE");
    expect(createPayment).not.toContain("PAYFAST_SPLIT_MERCHANT_ID");
  });

  it("sends the venue net as the PayFast split instead of sending Pulsea's commission to the venue", () => {
    expect(createPayment).toContain("const commissionPercentage = Number(paymentSettings.commission_percentage)");
    expect(createPayment).toContain("const venueNetAmountCents = amountCents - commissionAmountCents");
    expect(createPayment).toContain("splitAmountCents: venueNetAmountCents");
    expect(createPayment).not.toContain("splitPercentage: splitPercentage");
  });

  it("supports decimal commission rates at database precision", () => {
    expect(decimalMigration).toContain("type numeric(5,2)");
    expect(decimalMigration).toContain("commission_percentage >= 0 and commission_percentage <= 99");
  });

  it("stores the commercial snapshot on the payment intent", () => {
    expect(createPayment).toContain("commission_amount_cents: commissionAmountCents");
    expect(createPayment).toContain("venue_net_amount_cents: venueNetAmountCents");
    expect(createPayment).toContain("commission_percentage: splitPercentage");
  });

  it("does not give authenticated venue users write policies for commission terms", () => {
    expect(migration).toContain("alter table public.venue_payment_settings enable row level security");
    expect(migration).toContain("for select");
    expect(migration).not.toContain("on public.venue_payment_settings\n  for update");
    expect(migration).not.toContain("on public.venue_payment_settings\n  for insert");
    expect(migration).not.toContain("on public.venue_payment_settings\n  for delete");
  });

  it("removes legacy bank-account fields from Admin Settings", () => {
    const settingsStart = admin.indexOf("// ─────────────────────────────\n// SETTINGS TAB");
    const settingsEnd = admin.indexOf("async function saveSettings()", settingsStart);
    const settingsSection = admin.slice(settingsStart, settingsEnd);
    expect(settingsSection).not.toContain('id="sBank"');
    expect(settingsSection).not.toContain('id="sAccountNumber"');
    expect(settingsSection).not.toContain('id="sAccountName"');
    expect(settingsSection).not.toContain("Payout Details");
    expect(admin).not.toContain("payout_bank: payoutBank");
    expect(admin).not.toContain("payout_account_number: payoutAcc");
    expect(admin).not.toContain("payout_account_name: payoutName");
  });

  it("uses one server-side analytics aggregate instead of downloading every guest row", () => {
    const renderStart = admin.indexOf("async function renderAnalytics()");
    const renderEnd = admin.indexOf("// ─────────────────────────────\n// SETTINGS TAB", renderStart);
    const analyticsFunction = admin.slice(renderStart, renderEnd);
    expect(analyticsFunction).toContain('sb.rpc("get_venue_analytics_summary"');
    expect(analyticsFunction).toContain("buildAnalyticsFinancials");
    expect(analyticsFunction).toContain("scheduleAnalyticsRefresh");
    expect(analyticsFunction).not.toContain('sb.from("guests").select("*")');
    expect(analyticsFunction).toContain("Pulsea commission (");
    expect(analyticsFunction).toContain("Revenue after Pulsea commission");
  });
});
