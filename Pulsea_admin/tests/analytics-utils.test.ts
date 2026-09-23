// @vitest-environment node
import { describe, expect, it } from "vitest";
import { buildAnalyticsFinancials } from "../lib/admin-utils.js";

describe("Pulsea commission analytics simulation", () => {
  it("calculates commission and post-commission revenue exactly", () => {
    expect(buildAnalyticsFinancials(100000, 4)).toEqual({
      grossRevenue: 100000,
      commissionPercentage: 4,
      commissionAmount: 4000,
      netRevenue: 96000,
    });
  });

  it("keeps an existing financial snapshot stable when the future commission changes", () => {
    const existingSnapshot = buildAnalyticsFinancials(500, 4);
    const newTransaction = buildAnalyticsFinancials(500, 7);

    expect(existingSnapshot.commissionAmount).toBe(20);
    expect(existingSnapshot.netRevenue).toBe(480);
    expect(newTransaction.commissionAmount).toBe(35);
    expect(newTransaction.netRevenue).toBe(465);
    expect(existingSnapshot).not.toEqual(newTransaction);
  });

  it("rounds financial values to cents", () => {
    expect(buildAnalyticsFinancials(99.99, 4.5)).toMatchObject({
      commissionPercentage: 4.5,
      commissionAmount: 4.5,
      netRevenue: 95.49,
    });
  });
});
