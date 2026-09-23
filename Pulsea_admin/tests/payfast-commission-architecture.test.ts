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

describe("PayFast commission architecture", () => {
  it("reads venue payment terms instead of environment commission settings", () => {
    expect(createPayment).toContain('from("venue_payment_settings")');
    expect(createPayment).toContain("commission_percentage");
    expect(createPayment).toContain("payfast_split_merchant_id");
    expect(createPayment).not.toContain("PAYFAST_SPLIT_PERCENTAGE");
    expect(createPayment).not.toContain("PAYFAST_SPLIT_MERCHANT_ID");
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

  it("uses one server-side analytics aggregate instead of downloading every guest row", () => {
    expect(admin).toContain('sb.rpc("get_venue_analytics_summary"');
    expect(admin).toContain("buildAnalyticsFinancials");
    expect(admin).toContain("scheduleAnalyticsRefresh");
    expect(admin).not.toContain('sb.from("guests").select("*")');
    expect(admin).toContain("Pulsea commission (");
    expect(admin).toContain("Revenue after Pulsea commission");
  });
});
