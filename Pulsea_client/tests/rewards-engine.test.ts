// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  evaluateEarlyBirdReward,
  evaluateFirstHourReward,
  evaluatePartnerTier,
  evaluateReferralReward,
  isVerifiedAttendee,
} from "../lib/rewards-engine.js";

const eventStart = "2026-11-30T20:00:00+02:00";

describe("Pulsea Events shared-value scenarios", () => {
  it("Scenario A: unlocks 50 points and a welcome drink for a 36-day Early Bird purchase", () => {
    const result = evaluateEarlyBirdReward({
      eventStartAt: eventStart,
      purchasedAt: "2026-10-25T12:00:00+02:00",
      ticketType: "Early Bird",
    });
    expect(result.unlocked).toBe(true);
    expect(result.points).toBe(50);
    expect(result.rewardType).toBe("FREE_WELCOME_DRINK");
    expect(result.daysBeforeEvent).toBeGreaterThan(30);
  });

  it("Scenario B: does not unlock early-purchase points for a General ticket bought two hours before doors", () => {
    const result = evaluateEarlyBirdReward({
      eventStartAt: eventStart,
      purchasedAt: "2026-11-30T18:00:00+02:00",
      ticketType: "General",
    });
    expect(result.unlocked).toBe(false);
    expect(result.points).toBe(0);
    expect(result.rewardType).toBeNull();
  });

  it("Scenario C: unlocks first-hour reward for a 20:25 scan when doors open at 20:00", () => {
    const result = evaluateFirstHourReward({
      eventStartAt: eventStart,
      checkedInAt: "2026-11-30T20:25:00+02:00",
    });
    expect(result.unlocked).toBe(true);
    expect(result.elapsedMinutes).toBe(25);
  });

  it("Scenario D: manual-code check-in at 20:40 uses the same first-hour rule", () => {
    const result = evaluateFirstHourReward({
      eventStartAt: eventStart,
      checkedInAt: "2026-11-30T20:40:00+02:00",
    });
    expect(result.unlocked).toBe(true);
    expect(result.elapsedMinutes).toBe(40);
  });

  it("does not award first-hour perks before doors or after the 60-minute window", () => {
    expect(evaluateFirstHourReward({
      eventStartAt: eventStart,
      checkedInAt: "2026-11-30T19:59:59+02:00",
    }).unlocked).toBe(false);
    expect(evaluateFirstHourReward({
      eventStartAt: eventStart,
      checkedInAt: "2026-11-30T21:01:00+02:00",
    }).unlocked).toBe(false);
  });

  it("treats the exact 60-minute boundary as inside the first hour", () => {
    expect(evaluateFirstHourReward({
      eventStartAt: eventStart,
      checkedInAt: "2026-11-30T21:00:00+02:00",
    }).unlocked).toBe(true);
  });

  it("Scenario E: credits a different referrer only after a verified payment", () => {
    expect(evaluateReferralReward({
      referrerCustomerId: "customer-a",
      buyerCustomerId: "customer-b",
      paymentVerified: true,
    })).toMatchObject({
      credited: true,
      discountAmountCents: 2000,
      referrerPoints: 100,
      referrerRewardType: "SKIP_THE_QUEUE",
    });
    expect(evaluateReferralReward({
      referrerCustomerId: "customer-a",
      buyerCustomerId: "customer-b",
      paymentVerified: false,
    }).credited).toBe(false);
  });

  it("rejects self-referrals", () => {
    expect(evaluateReferralReward({
      referrerCustomerId: "same-customer",
      buyerCustomerId: "same-customer",
      paymentVerified: true,
    }).credited).toBe(false);
  });

  it("Scenario F: a no-show is excluded from post-event rewards", () => {
    expect(isVerifiedAttendee({ paid: true, checkedInAt: null })).toBe(false);
    expect(isVerifiedAttendee({ paid: true, checkedInAt: eventStart })).toBe(true);
    expect(isVerifiedAttendee({ paid: false, checkedInAt: eventStart })).toBe(false);
  });

  it("Scenario G: 35 days early and 85% sell-through earns Gold and next-event benefits", () => {
    const result = evaluatePartnerTier({
      publishedAt: "2026-10-26T10:00:00+02:00",
      eventStartAt: eventStart,
      ticketsSold: 850,
      totalCapacity: 1000,
    });
    expect(result).toMatchObject({
      tier: "gold",
      qualifiesForGold: true,
      nextEventFeeDiscountPercentage: 1,
      featuredBannerCredit: true,
    });
  });

  it("Scenario H: a late listing at 30% capacity remains Silver", () => {
    const result = evaluatePartnerTier({
      publishedAt: "2026-11-27T10:00:00+02:00",
      eventStartAt: eventStart,
      ticketsSold: 300,
      totalCapacity: 1000,
    });
    expect(result.tier).toBe("silver");
    expect(result.qualifiesForGold).toBe(false);
    expect(result.featuredBannerCredit).toBe(false);
  });

  it("does not award Gold when either capacity or publication time is unknown", () => {
    expect(evaluatePartnerTier({
      publishedAt: null,
      eventStartAt: eventStart,
      ticketsSold: 900,
      totalCapacity: 1000,
    }).qualifiesForGold).toBe(false);
    expect(evaluatePartnerTier({
      publishedAt: "2026-10-01T10:00:00+02:00",
      eventStartAt: eventStart,
      ticketsSold: 900,
      totalCapacity: null,
    }).qualifiesForGold).toBe(false);
  });

  it("uses the 30-day threshold for non-Early-Bird ticket tiers", () => {
    const onThreshold = evaluateEarlyBirdReward({
      eventStartAt: eventStart,
      purchasedAt: "2026-10-31T20:00:00+02:00",
      ticketType: "General",
    });
    expect(onThreshold.unlocked).toBe(true);
    expect(onThreshold.daysBeforeEvent).toBe(30);
  });
});
