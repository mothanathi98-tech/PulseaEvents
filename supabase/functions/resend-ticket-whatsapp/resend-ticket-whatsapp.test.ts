import { describe, expect, it } from "vitest";

import {
  buildTicketUrl,
  buildTemplateBody,
  canResendRole,
} from "../index.ts";

describe("resend-ticket-whatsapp helpers", () => {
  it("builds a ticket URL from the server-controlled base URL", () => {
    expect(buildTicketUrl("https://app.pulsea.co.za/", "PSABC12")).toBe(
      "https://app.pulsea.co.za/ticket.html?code=PSABC12",
    );
  });

  it("URL-encodes the ticket code", () => {
    expect(buildTicketUrl("https://app.pulsea.co.za", "PS A/B")).toBe(
      "https://app.pulsea.co.za/ticket.html?code=PS%20A%2FB",
    );
  });

  it("rejects an unsafe ticket base URL", () => {
    expect(() => buildTicketUrl("javascript:alert(1)", "PSABC12")).toThrow(
      "PUBLIC_TICKET_BASE_URL must be an http(s) URL",
    );
  });

  it("builds an approved-template request with a URL-button parameter", () => {
    const request = buildTemplateBody("PSABC12") as any;
    expect(request.messaging_product).toBe("whatsapp");
    expect(request.type).toBe("template");
    expect(request.template.components[0].type).toBe("button");
    expect(request.template.components[0].sub_type).toBe("url");
    expect(request.template.components[0].parameters[0].text).toBe("PSABC12");
  });

  it("allows ticket resend for venue owners and co-owners only", () => {
    expect(canResendRole("owner")).toBe(true);
    expect(canResendRole("coowner")).toBe(true);
    expect(canResendRole("security")).toBe(false);
    expect(canResendRole(null)).toBe(false);
  });
});
