const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

function validDate(value, fieldName) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new TypeError(fieldName + " must be a valid date");
  }
  return date;
}

/**
 * A ticket earns the early-purchase perk when it is the Early Bird tier OR
 * the verified payment timestamp is at least 30 full days before doors open.
 * @param {{ eventStartAt: string|Date, purchasedAt: string|Date, ticketType?: string }} input
 */
export function evaluateEarlyBirdReward({ eventStartAt, purchasedAt, ticketType = "" }) {
  const start = validDate(eventStartAt, "eventStartAt");
  const purchased = validDate(purchasedAt, "purchasedAt");
  const daysBefore = (start.getTime() - purchased.getTime()) / DAY_MS;
  const earlyBirdTier = String(ticketType).trim().toLowerCase() === "early bird";
  const qualifiesByDate = daysBefore >= 30;
  return {
    unlocked: earlyBirdTier || qualifiesByDate,
    earlyBirdTier,
    qualifiesByDate,
    daysBeforeEvent: daysBefore,
    points: earlyBirdTier || qualifiesByDate ? 50 : 0,
    rewardType: earlyBirdTier || qualifiesByDate ? "FREE_WELCOME_DRINK" : null,
  };
}

/**
 * The first hour is inclusive at exactly 60 minutes and excludes arrivals
 * before the configured doors-open timestamp.
 * @param {{ eventStartAt: string|Date, checkedInAt: string|Date }} input
 */
export function evaluateFirstHourReward({ eventStartAt, checkedInAt }) {
  const start = validDate(eventStartAt, "eventStartAt");
  const checkedIn = validDate(checkedInAt, "checkedInAt");
  const elapsedMs = checkedIn.getTime() - start.getTime();
  const unlocked = elapsedMs >= 0 && elapsedMs <= HOUR_MS;
  return {
    unlocked,
    elapsedMinutes: elapsedMs / 60000,
    rewardType: unlocked ? "FIRST_HOUR_REWARD" : null,
  };
}

/**
 * Gold requires BOTH publication lead time and sell-through targets.
 * Events with unknown capacity/publication time do not qualify.
 * @param {{ publishedAt?: string|Date|null, eventStartAt?: string|Date|null, ticketsSold: number, totalCapacity?: number|null }} input
 */
export function evaluatePartnerTier({ publishedAt, eventStartAt, ticketsSold, totalCapacity }) {
  const sold = Number(ticketsSold);
  const capacity = Number(totalCapacity);
  const validCapacity = Number.isFinite(capacity) && capacity > 0;
  const validSold = Number.isFinite(sold) && sold >= 0;
  const datesAvailable = Boolean(publishedAt && eventStartAt);
  const daysPublishedBeforeEvent = datesAvailable
    ? (validDate(eventStartAt, "eventStartAt").getTime() -
       validDate(publishedAt, "publishedAt").getTime()) / DAY_MS
    : null;
  const sellThroughPercent = validCapacity && validSold
    ? (sold / capacity) * 100
    : 0;
  const qualifiesForGold =
    datesAvailable &&
    validCapacity &&
    validSold &&
    daysPublishedBeforeEvent >= 30 &&
    sellThroughPercent >= 80;
  return {
    tier: qualifiesForGold ? "gold" : "silver",
    qualifiesForGold,
    daysPublishedBeforeEvent,
    ticketsSold: validSold ? sold : 0,
    totalCapacity: validCapacity ? capacity : null,
    sellThroughPercent,
    nextEventFeeDiscountPercentage: qualifiesForGold ? 1 : 0,
    featuredBannerCredit: qualifiesForGold,
  };
}

/**
 * Only a verified, paid ticket can create referral credit. Callers should
 * persist this result through the payment-finalization path.
 * @param {{ referrerCustomerId?: string|null, buyerCustomerId?: string|null, paymentVerified: boolean }} input
 */
export function evaluateReferralReward({ referrerCustomerId, buyerCustomerId, paymentVerified }) {
  const valid = Boolean(
    paymentVerified &&
    referrerCustomerId &&
    buyerCustomerId &&
    referrerCustomerId !== buyerCustomerId
  );
  return {
    credited: valid,
    discountAmountCents: valid ? 2000 : 0,
    referrerPoints: valid ? 100 : 0,
    referrerRewardType: valid ? "SKIP_THE_QUEUE" : null,
  };
}

/**
 * No-show exclusion: only tickets with a completed check-in are post-event eligible.
 * @param {{ checkedInAt?: string|Date|null, paid?: boolean }} ticket
 */
export function isVerifiedAttendee(ticket) {
  return Boolean(ticket?.paid !== false && ticket?.checkedInAt);
}
