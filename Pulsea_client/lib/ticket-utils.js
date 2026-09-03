/**
 * @param {string} search
 * @param {string} key
 */
export function getQueryParam(search, key) {
  return new URLSearchParams(search).get(key);
}

/**
 * @param {{ name?: string; ticket_type?: string; code?: string; phone?: string; plus_ones?: number|null; checked_in?: boolean }} guest
 * @param {{ name?: string; date?: string; location?: string }} event
 */
export function buildTicketViewModel(guest, event = {}) {
  const eventName = event.name || "SPLASH";
  return {
    eventLogo: eventName.split(" ")[0].toUpperCase(),
    eventLabel: eventName,
    guestName: guest.name || "Guest",
    ticketType: guest.ticket_type || "General",
    code: guest.code,
    date: event.date || "—",
    venue: event.location || "—",
    phone: guest.phone || "—",
    plusOnes: guest.plus_ones != null ? String(guest.plus_ones) : "0",
    checkedIn: !!guest.checked_in,
    pageTitle: eventName + " — " + (guest.name || "Ticket"),
  };
}

/**
 * @param {string|null|undefined} code
 */
export function ticketLoadState(code) {
  if (!code) return "error";
  return "loading";
}
