// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
function compact(value: string) { return value.replace(/\\s+/g, " "); }
const page = compact(source);
const admin = readFileSync(new URL("../../../Pulsea_admin/index.html", import.meta.url), "utf8");

describe("resend-ticket-whatsapp function", () => {
  it("requires a signed-in owner or co-owner", () => {
    expect(page).toContain('callerProfile.role');
    expect(page).toContain('role === "owner" || role === "coowner"');
    expect(page).toContain('Authorization');
  });

  it("looks up the guest inside the callers venue", () => {
    expect(page).toContain('.eq("venue_id", callerProfile.venue_id)');
    expect(page).toContain('Guest not found for this venue');
  });

  it("builds the ticket URL on the server", () => {
    expect(page).toContain('/ticket.html?code=');
    expect(page).toContain('encodeURIComponent(code)');
  });

  it("uses a WhatsApp template with a dynamic URL button", () => {
    expect(page).toContain('type: "template"');
    expect(page).toContain('sub_type: "url"');
    expect(page).toContain('parameters: [{ type: "text", text: code }]');
  });

  it("never sends a client-provided phone number or ticket code", () => {
    expect(page).toContain("guest_id");
    expect(page).toContain("String(body.guest_id || "").trim()");
    expect(page).toContain("guest.phone");
    expect(page).toContain("guest.code");
  });

  it("returns Meta provider error details without returning the access token", () => {
    expect(page).toContain('Meta API error:');
    expect(page).toContain('meta_error_code');
    expect(page).toContain('detail: metaError?.message || metaData');
    expect(page).toContain("Authorization: `Bearer ${accessTokenSecret}`");
  });
});

describe("admin integration", () => {
  it("calls the isolated function through the Supabase client", () => {
    expect(admin).toContain('const RESEND_TICKET_FUNCTION = "resend-ticket-whatsapp"');
    expect(admin).toContain("sb.functions.invoke(RESEND_TICKET_FUNCTION");
    expect(admin).toContain("body: { guest_id: guestId }");
  });

  it("uses the real user session rather than the publishable key as a bearer token", () => {
    expect(admin).toContain("sb.auth.getSession()");
    expect(admin).not.toContain('"Authorization": "Bearer " + SUPA_KEY' );
  });

  it("surfaces provider error details", () => {
    expect(admin).toContain("error.context");
    expect(admin).toContain("meta_error_code");
  });
});

describe("purchase-flow isolation", () => {
  it("does not replace the existing purchase WhatsApp sender", () => {
    expect(admin).toContain('const EDGE_URL = "https://zmtowqobvcrghtnuossz.supabase.co/functions/v1/send-whatsapp"');
  });
});