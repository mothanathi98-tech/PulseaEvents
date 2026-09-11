import { describe, expect, it } from "vitest";
import {
  parseTicketSelection,
  formatDisplayPrices,
  buildTicketSelectHtml,
  renderLineupHtml,
  buildGallerySlots,
  renderGalleryHtml,
  resolveCountdownTargetMs,
  formatCountdownParts,
  generateTicketCode,
  buildTicketUrl,
  buildTicketEmailHtml,
  buildWhatsAppFallbackMessage,
  buildSuccessMessageHtml,
  applySettingsLabels,
} from "../lib/client-utils.js";

describe("parseTicketSelection", () => {
  it("parses ticket type and price", () => {
    expect(parseTicketSelection("General – R120")).toEqual({
      ticketType: "General",
      ticketPrice: 120,
    });
  });

  it("supports a normal hyphen", () => {
    expect(parseTicketSelection("VIP - R250")).toEqual({
      ticketType: "VIP",
      ticketPrice: 250,
    });
  });

  it("returns zero when price is missing", () => {
    expect(parseTicketSelection("General")).toEqual({
      ticketType: "General",
      ticketPrice: 0,
    });
  });

  it("extracts the first R-number from a string", () => {
    expect(parseTicketSelection("Special – R1,200")).toEqual({
      ticketType: "Special",
      ticketPrice: 1,
    });
  });

  it("handles an empty string", () => {
    expect(parseTicketSelection("")).toEqual({
      ticketType: "",
      ticketPrice: 0,
    });
  });
});

describe("formatDisplayPrices", () => {
  it("uses configured prices", () => {
    expect(
      formatDisplayPrices({
        price_early: 50,
        price_general: "120",
        price_vip: 250,
      }),
    ).toEqual({
      early: "R50",
      general: "R120",
      vip: "R250",
    });
  });

  it("uses defaults when prices are missing", () => {
    expect(formatDisplayPrices({})).toEqual({
      early: "R80",
      general: "R120",
      vip: "R200",
    });
  });

  it("uses defaults for zero values", () => {
    expect(
      formatDisplayPrices({
        price_early: 0,
        price_general: 0,
        price_vip: 0,
      }),
    ).toEqual({
      early: "R80",
      general: "R120",
      vip: "R200",
    });
  });
});

describe("buildTicketSelectHtml", () => {
  it("includes all ticket types", () => {
    const html = buildTicketSelectHtml({
      early: "R80",
      general: "R120",
      vip: "R200",
    });

    expect(html).toContain("Select ticket type");
    expect(html).toContain("Early Bird");
    expect(html).toContain("General");
    expect(html).toContain("VIP");
    expect(html).toContain("R120");
  });
});

describe("renderLineupHtml", () => {
  it("renders placeholders for an empty lineup", () => {
    const html = renderLineupHtml([]);

    expect(html).toContain("TBA");
    expect(html).toContain("Coming Soon");
    expect(html).toContain("dj-card");
  });

  it("renders DJ name, genre and time", () => {
    const html = renderLineupHtml([
      { name: "DJ Fresh", genre: "House", time: "21:00" },
    ]);

    expect(html).toContain("DJ Fresh");
    expect(html).toContain("House");
    expect(html).toContain("21:00");
  });

  it("supports alternate field names", () => {
    const html = renderLineupHtml([
      { dj_name: "DJ Nova", genre: "Amapiano", time_slot: "22:00" },
    ]);

    expect(html).toContain("DJ Nova");
    expect(html).toContain("Amapiano");
    expect(html).toContain("22:00");
  });

  it("uses fallback values for missing DJ fields", () => {
    const html = renderLineupHtml([{}]);

    expect(html).toContain("TBA");
    expect(html).toContain("DJ Set");
    expect(html).toContain("Time TBA");
  });

  it("cycles through avatar icons", () => {
    const html = renderLineupHtml(
      Array.from({ length: 6 }, (_, i) => ({ name: `DJ ${i}` })),
    );

    expect(html).toContain("🎧");
    expect(html).toContain("🎵");
    expect(html).toContain("🔊");
    expect(html).toContain("🎤");
    expect(html).toContain("🎶");
  });

  it("escapes untrusted HTML in DJ data", () => {
    const html = renderLineupHtml([
      { name: '<img src=x onerror=alert(1)>' },
    ]);

    expect(html).not.toContain('<img src=x onerror=alert(1)>');
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });
});

describe("buildGallerySlots", () => {
  it("creates all five gallery slots", () => {
    const slots = buildGallerySlots({
      img_banner: "banner.jpg",
      img_flyer: "flyer.jpg",
    });

    expect(slots).toHaveLength(5);
    expect(slots[0].url).toBe("banner.jpg");
    expect(slots[1].url).toBe("flyer.jpg");
  });

  it("supports null input", () => {
    const slots = buildGallerySlots(null);

    expect(slots).toHaveLength(5);
    expect(slots.every((slot) => !slot.url)).toBe(true);
  });
});

describe("renderGalleryHtml", () => {
  it("returns null when there are no images", () => {
    expect(
      renderGalleryHtml([
        { url: "", label: "A", icon: "🌊", caption: "A" },
      ]),
    ).toBeNull();
  });

  it("renders an image when a URL exists", () => {
    const html = renderGalleryHtml([
      {
        url: "https://example.com/banner.jpg",
        label: "Event Banner",
        icon: "🌊",
        caption: "Main Visual",
      },
    ]);

    expect(html).toContain("<img");
    expect(html).toContain("banner.jpg");
    expect(html).toContain("Main Visual");
    expect(html).toContain("tall");
  });

  it("returns null when every gallery slot is missing", () => {
    const html = renderGalleryHtml([
      {
        url: "",
        label: "Event Banner",
        icon: "🌊",
        caption: "Main Visual",
      },
    ]);

    expect(html).toBeNull();
  });

  it("does not allow javascript URLs in gallery rendering", () => {
    const html = renderGalleryHtml([
      {
        url: 'javascript:alert("x")',
        label: "Event Banner",
        icon: "🌊",
        caption: "Main Visual",
      },
    ]);

    expect(html).not.toContain('javascript:alert("x")');
  });
});

describe("resolveCountdownTargetMs", () => {
  it("returns a valid ISO date timestamp", () => {
    const raw = "2026-08-17T10:00:00.000Z";
    expect(resolveCountdownTargetMs(raw)).toBe(Date.parse(raw));
  });

  it("uses a fallback thirty days from now for invalid dates", () => {
    const now = Date.parse("2026-08-17T10:00:00.000Z");
    expect(resolveCountdownTargetMs("not-a-date", now)).toBe(
      now + 30 * 86400000,
    );
  });

  it("uses the fallback for a missing date", () => {
    const now = Date.parse("2026-08-17T10:00:00.000Z");
    expect(resolveCountdownTargetMs(null, now)).toBe(
      now + 30 * 86400000,
    );
  });
});

describe("formatCountdownParts", () => {
  it("formats a positive duration", () => {
    const diff =
      2 * 86400000 +
      3 * 3600000 +
      4 * 60000 +
      5 * 1000;

    expect(formatCountdownParts(diff)).toEqual({
      days: "02",
      hours: "03",
      mins: "04",
      secs: "05",
      expired: false,
    });
  });

  it("marks zero as expired", () => {
    expect(formatCountdownParts(0)).toEqual({
      days: "00",
      hours: "00",
      mins: "00",
      secs: "00",
      expired: true,
    });
  });

  it("marks negative durations as expired", () => {
    expect(formatCountdownParts(-1000).expired).toBe(true);
  });
});

describe("generateTicketCode", () => {
  it("starts with PS", () => {
    expect(generateTicketCode(new Uint8Array([1, 2, 3]))).toMatch(/^PS/);
  });

  it("is deterministic for the same bytes", () => {
    const bytes = new Uint8Array([1, 2, 3, 4]);
    expect(generateTicketCode(bytes)).toBe(generateTicketCode(bytes));
  });

  it("produces one character per input byte after the prefix", () => {
    const result = generateTicketCode(new Uint8Array([1, 2, 3, 4, 5]));
    expect(result).toHaveLength(7);
  });

  it("does not include ambiguous characters", () => {
    const result = generateTicketCode(
      new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]),
    );

    expect(result).not.toMatch(/[ILO10]/);
  });
});

describe("buildTicketUrl", () => {
  it("adds the ticket code as a query parameter", () => {
    expect(
      buildTicketUrl("https://app.test/ticket.html", "PSABC12"),
    ).toBe("https://app.test/ticket.html?code=PSABC12");
  });

  it("encodes unsafe characters in the ticket code", () => {
    expect(buildTicketUrl("/ticket", "PS ABC")).toBe("/ticket?code=PS%20ABC");
  });
});

describe("buildTicketEmailHtml", () => {
  it("contains the customer, event, ticket and venue data", () => {
    const html = buildTicketEmailHtml(
      "Lebo",
      "lebo@test.com",
      "PSABC12",
      "General",
      120,
      "https://app.test/ticket.html?code=PSABC12",
      "SPLASH Durban",
      "Beach Venue",
    );

    expect(html).toContain("Dear Lebo");
    expect(html).toContain("SPLASH");
    expect(html).toContain("PSABC12");
    expect(html).toContain("General");
    expect(html).toContain("R120");
    expect(html).toContain("Beach Venue");
    expect(html).toContain("ticket.html?code=PSABC12");
    expect(html).toContain("PULSEA");
  });

  it("escapes customer input before inserting it into HTML", () => {
    const html = buildTicketEmailHtml(
      '<img src=x onerror=alert(1)>',
      "x@test.com",
      "PS1",
      "General",
      120,
      "https://app.test/ticket",
      "SPLASH",
      "Venue",
    );

    expect(html).not.toContain('<img src=x onerror=alert(1)>');
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });
});

describe("buildWhatsAppFallbackMessage", () => {
  it("contains the ticket details", () => {
    const msg = buildWhatsAppFallbackMessage(
      "Lebo",
      "0821234567",
      "PSABC12",
      "General",
      120,
      "https://app.test/ticket?code=PSABC12",
      "SPLASH",
      "Bring your ID",
    );

    expect(msg).toContain("Lebo");
    expect(msg).toContain("PSABC12");
    expect(msg).toContain("General");
    expect(msg).toContain("R120");
    expect(msg).toContain("Bring your ID");
    expect(msg).toContain("PULSEA");
  });

  it("omits the note when no note is supplied", () => {
    const msg = buildWhatsAppFallbackMessage(
      "A",
      "082",
      "PS1",
      "General",
      100,
      "/ticket",
      "SPLASH",
    );

    expect(msg).not.toContain("📝");
  });
});

describe("buildSuccessMessageHtml", () => {
  it("reports successful email delivery", () => {
    const html = buildSuccessMessageHtml(
      "email",
      true,
      "a@test.com",
      "PS1",
      "/ticket?code=PS1",
      "SPLASH",
    );

    expect(html).toContain("a@test.com");
    expect(html).toContain("Your ticket");
  });

  it("provides a fallback when email fails", () => {
    const html = buildSuccessMessageHtml(
      "email",
      false,
      "a@test.com",
      "PS1",
      "/ticket?code=PS1",
      "SPLASH",
    );

    expect(html).toContain("PS1");
    expect(html).toContain("/ticket?code=PS1");
    expect(html).toContain("Email delivery had an issue");
  });

  it("reports WhatsApp delivery", () => {
    const html = buildSuccessMessageHtml(
      "wa",
      false,
      "a@test.com",
      "PS1",
      "/ticket?code=PS1",
      "SPLASH",
    );

    expect(html).toContain("WhatsApp");
    expect(html).toContain("SPLASH");
  });
});

describe("applySettingsLabels", () => {
  it("builds labels from event settings", () => {
    expect(
      applySettingsLabels({
        name: "SPLASH Durban",
        location: "Durban Beach",
      }),
    ).toEqual({
      title: "SPLASH Durban — Tickets",
      logoText: "SPLASH",
      heroTag: "🌊 SPLASH Durban",
      heroTitle: "SPLASH DURBAN",
      heroSub: "SPLASH Durban · Durban Beach",
      footerSub: "SPLASH Durban · Durban Beach",
    });
  });

  it("uses defaults when settings are missing", () => {
    expect(applySettingsLabels({})).toEqual({
      title: "SPLASH — Tickets",
      logoText: "SPLASH",
      heroTag: "🌊 SPLASH",
      heroTitle: "SPLASH",
      heroSub: "SPLASH · Venue TBA",
      footerSub: null,
    });
  });
});
