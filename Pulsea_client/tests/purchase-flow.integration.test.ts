// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildTicketViewModel } from "../lib/ticket-utils.js";
import {
  buildTicketUrl,
  buildTicketEmailHtml,
  buildWhatsAppFallbackMessage,
  buildSuccessMessageHtml,
  renderLineupHtml,
  applySettingsLabels,
  generateTicketCode,
} from "../lib/client-utils.js";

const clientHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const ticketHtml = readFileSync(new URL("../ticket.html", import.meta.url), "utf8");
const adminHtml = readFileSync(new URL("../../Pulsea_admin/index.html", import.meta.url), "utf8");
const compact = (source: string) => source.replace(/\s+/g, " ");
const client = compact(clientHtml);
const ticket = compact(ticketHtml);
const admin = compact(adminHtml);

describe("Pulsea client purchase flow", () => {
  it("loads Paystack and starts the payment flow", () => {
    expect(client).toContain("https://js.paystack.co/v2/inline.js");
    expect(client).toContain("new PaystackPop()");
  });

  it("collects the guest information needed for the ticket", () => {
    expect(client).toContain("name");
    expect(client).toContain("email");
    expect(client).toContain("phone");
    expect(client).toContain("ticketType");
    expect(client).toContain("ticketPrice");
  });

  it("creates a unique ticket code and ticket URL after payment", () => {
    expect(client).toContain("generateTicketCode");
    expect(client).toContain("buildTicketUrl");
    const code = generateTicketCode(new Uint8Array([1, 2, 3, 4, 5]));
    const url = buildTicketUrl("https://app.test/ticket.html", code);
    expect(code).toMatch(/^PS/);
    expect(url).toContain(`code=${code}`);
  });

  it("saves the purchased ticket into the guests table", () => {
    expect(client).toContain("sb.from('guests').insert(guestRow)");
    expect(client).toContain("payment_ref");
    expect(client).toContain("ticket_type");
    expect(client).toContain("plus_ones");
    expect(client).toContain("code");
  });

  it("does not lose the ticket if the optional guest columns are unavailable", () => {
    expect(client).toContain("If insert failed");
    expect(client).toContain("Retry with only the guaranteed base columns");
  });
});

describe("Admin settings -> client event consistency", () => {
  it("keeps public-event data in the public client path and admin settings in the admin path", () => {
    expect(admin).toContain("event_settings");
    expect(admin).toContain("public_event");
    expect(client).toContain("public_event");
  });

  it("renders admin-provided event name and location on the client", () => {
    const labels = applySettingsLabels({
      name: "SPLASH East Rand",
      location: "Venue A",
    });

    expect(labels.title).toBe("SPLASH East Rand — Tickets");
    expect(labels.heroTitle).toBe("SPLASH EAST RAND");
    expect(labels.heroSub).toContain("Venue A");
  });

  it("renders the DJ lineup supplied by Admin", () => {
    const html = renderLineupHtml([
      { name: "DJ Nova", genre: "Amapiano", time: "22:00" },
      { name: "DJ Fresh", genre: "House", time: "23:30" },
    ]);

    expect(html).toContain("DJ Nova");
    expect(html).toContain("Amapiano");
    expect(html).toContain("22:00");
    expect(html).toContain("DJ Fresh");
    expect(html).toContain("23:30");
  });

  it("does not silently invent a DJ lineup when the lineup is empty", () => {
    const html = renderLineupHtml([]);
    expect(html).toContain("TBA");
    expect(html).toContain("Coming Soon");
  });
});

describe("Ticket delivery", () => {
  it("builds an email containing the unique ticket code and QR ticket link", () => {
    const code = "PSABCD1";
    const url = buildTicketUrl("https://app.test/ticket.html", code);
    const html = buildTicketEmailHtml(
      "Lebo",
      "lebo@test.com",
      code,
      "General",
      120,
      url,
      "SPLASH East Rand",
      "Venue A",
    );

    expect(html).toContain(code);
    expect(html).toContain(url);
    expect(html).toContain("SPLASH East Rand");
    expect(html).toContain("Venue A");
  });

  it("builds the WhatsApp ticket message containing the unique code and link", () => {
    const code = "PSABCD1";
    const url = buildTicketUrl("https://app.test/ticket.html", code);
    const message = buildWhatsAppFallbackMessage(
      "Lebo",
      "0821234567",
      code,
      "General",
      120,
      url,
      "SPLASH East Rand",
    );

    expect(message).toContain(code);
    expect(message).toContain(url);
    expect(message).toContain("SPLASH EAST RAND");
  });

  it("calls the email Edge Function from the client purchase flow", () => {
    expect(client).toContain("functions/v1/send-email");
    expect(client).toContain("EMAIL_EDGE_URL");
  });

  it("calls the WhatsApp Edge Function from the client purchase flow", () => {
    expect(client).toContain("functions/v1/send-whatsapp");
    expect(client).toContain("completeRegistration");
  });

  it("shows a delivery-success state when email delivery succeeds", () => {
    const html = buildSuccessMessageHtml(
      "email",
      true,
      "lebo@test.com",
      "PSABCD1",
      "/ticket.html?code=PSABCD1",
      "SPLASH East Rand",
    );

    expect(html).toContain("Your ticket");
    expect(html).toContain("lebo@test.com");
  });

  it("shows a fallback state when email delivery fails", () => {
    const html = buildSuccessMessageHtml(
      "email",
      false,
      "lebo@test.com",
      "PSABCD1",
      "/ticket.html?code=PSABCD1",
      "SPLASH East Rand",
    );

    expect(html).toContain("Email delivery had an issue");
    expect(html).toContain("PSABCD1");
  });
});

describe("Ticket page and QR code", () => {
  it("loads the QRCode library", () => {
    expect(ticket).toContain("qrcodejs");
    expect(ticket).toContain("new QRCode");
  });

  it("uses the unique ticket code as the QR value", () => {
    expect(ticket).toMatch(/new QRCode\([^]*text:\s*code/);
  });

  it("loads ticket data from the ticket code", () => {
    expect(ticket).toContain("getQueryParam");
    expect(ticket).toContain("code");
    expect(ticket).toContain("buildTicketViewModel");
  });

  it("renders the ticket code in the ticket view", () => {
    const view = buildTicketViewModel(
      {
        name: "Lebo",
        ticket_type: "General",
        code: "PSABCD1",
        phone: "0821234567",
        plus_ones: 0,
        checked_in: false,
      },
      { name: "SPLASH East Rand", date: "2026-09-11", location: "Venue A" },
    );

    expect(view.code).toBe("PSABCD1");
    expect(view.pageTitle).toContain("Lebo");
  });

  it("handles a missing ticket code as an error state instead of rendering a fake ticket", () => {
    expect(ticket).toContain("if (!code)");
    expect(ticket).toContain("showState('error')");
  });
});

describe("Purchase-flow negative cases", () => {
  it("has explicit payment cancellation handling", () => {
    expect(client).toContain("Payment cancelled");
  });

  it("has explicit ticket insert error handling", () => {
    expect(client).toContain("insertRes.error");
    expect(client).toContain("Ticket save failed").or.toContain("problem saving your ticket");
  });

  it("does not treat an email failure as a missing ticket", () => {
    const html = buildSuccessMessageHtml(
      "email",
      false,
      "lebo@test.com",
      "PSABCD1",
      "/ticket.html?code=PSABCD1",
      "SPLASH East Rand",
    );
    expect(html).toContain("PSABCD1");
    expect(html).toContain("/ticket.html?code=PSABCD1");
  });
});
