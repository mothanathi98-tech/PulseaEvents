import { describe, expect, it } from "vitest";
import {
  getQueryParam,
  buildTicketViewModel,
  ticketLoadState,
} from "../lib/ticket-utils.js";

describe("getQueryParam", () => {
  it("reads a normal query parameter", () => {
    expect(getQueryParam("?code=PSABC12", "code")).toBe("PSABC12");
  });

  it("reads encoded values", () => {
    expect(
      getQueryParam("?name=Lebo%20Mokoena", "name"),
    ).toBe("Lebo Mokoena");
  });

  it("returns null when missing", () => {
    expect(getQueryParam("?code=PSABC12", "missing")).toBeNull();
  });

  it("handles multiple parameters", () => {
    expect(
      getQueryParam("?code=PSABC12&foo=bar", "code"),
    ).toBe("PSABC12");
  });
});

describe("buildTicketViewModel", () => {
  it("builds a complete ticket view model", () => {
    const result = buildTicketViewModel(
      {
        name: "Lebo",
        ticket_type: "VIP",
        code: "PSABC12",
        phone: "0821234567",
        plus_ones: 2,
        checked_in: false,
      },
      {
        name: "SPLASH Durban",
        date: "2026-08-17",
        location: "Durban Beach",
      },
    );

    expect(result).toEqual({
      eventLogo: "SPLASH",
      eventLabel: "SPLASH Durban",
      guestName: "Lebo",
      ticketType: "VIP",
      code: "PSABC12",
      date: "2026-08-17",
      venue: "Durban Beach",
      phone: "0821234567",
      plusOnes: "2",
      checkedIn: false,
      pageTitle: "SPLASH Durban — Lebo",
    });
  });

  it("uses defaults when optional guest data is missing", () => {
    const result = buildTicketViewModel(
      {},
      {},
    );

    expect(result).toEqual({
      eventLogo: "SPLASH",
      eventLabel: "SPLASH",
      guestName: "Guest",
      ticketType: "General",
      code: undefined,
      date: "—",
      venue: "—",
      phone: "—",
      plusOnes: "0",
      checkedIn: false,
      pageTitle: "SPLASH — Ticket",
    });
  });

  it("preserves a zero plus-one value", () => {
    expect(
      buildTicketViewModel(
        { plus_ones: 0 },
        {},
      ).plusOnes,
    ).toBe("0");
  });

  it("marks checked-in guests correctly", () => {
    expect(
      buildTicketViewModel(
        { checked_in: true },
        {},
      ).checkedIn,
    ).toBe(true);
  });

  it("handles a false checked-in value", () => {
    expect(
      buildTicketViewModel(
        { checked_in: false },
        {},
      ).checkedIn,
    ).toBe(false);
  });
});

describe("ticketLoadState", () => {
  it("returns error when there is no code", () => {
    expect(ticketLoadState("")).toBe("error");
    expect(ticketLoadState(null)).toBe("error");
    expect(ticketLoadState(undefined)).toBe("error");
  });

  it("returns loading when a code exists", () => {
    expect(ticketLoadState("PSABC12")).toBe("loading");
  });
});
