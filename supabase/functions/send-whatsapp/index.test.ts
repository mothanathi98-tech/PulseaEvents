// @vitest-environment node
import { describe, expect, it } from "vitest";
import { buildWhatsAppMessage, type WhatsAppPayload } from "../_shared/whatsapp-ticket-template.ts";

const base: WhatsAppPayload = {
  phone: "0821234567",
  name: "Lebo",
  code: "PSABC12",
  ticket_url: "https://app.test/ticket.html?code=PSABC12",
  ticket_type: "Early Bird",
  event_name: "SPLASH",
  price: 80,
};

describe("Rewards-aware WhatsApp ticket template", () => {
  it("shows the early-bird perk in its own section below the QR link", () => {
    const message = buildWhatsAppMessage({
      ...base,
      reward_unlocked: true,
      reward_types: ["FREE_WELCOME_DRINK"],
    });
    expect(message).toContain("UNLOCKED PERK");
    expect(message).toContain("Free Welcome Drink");
    expect(message.indexOf("Your Ticket & QR Code")).toBeLessThan(message.indexOf("UNLOCKED PERK"));
  });

  it("prompts a standard ticket holder to arrive in the first hour", () => {
    const message = buildWhatsAppMessage(base);
    expect(message).toContain("first 60 minutes");
    expect(message).not.toContain("UNLOCKED PERK");
  });

  it("includes a referral link and the two-sided value proposition", () => {
    const message = buildWhatsAppMessage({
      ...base,
      referral_link: "https://app.test/?ref=PUL123",
    });
    expect(message).toContain("https://app.test/?ref=PUL123");
    expect(message).toContain("R20 off");
    expect(message).toContain("100 Pulsea Points");
  });

  it("uses only the supplied verified reward types", () => {
    const message = buildWhatsAppMessage({
      ...base,
      reward_unlocked: false,
      reward_types: ["FREE_WELCOME_DRINK"],
    });
    expect(message).not.toContain("UNLOCKED PERK");
  });
});
