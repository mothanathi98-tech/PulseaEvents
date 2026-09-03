import { describe, it, expect, vi, beforeEach } from "vitest";
import { setTestEnv } from "../../vitest.setup.ts";
import {
  handleSendWhatsApp,
  normalizePhoneE164,
  normalizeDisplayPrice,
  buildWhatsAppMessage,
  json,
} from "../Pulsea_client_send-whatsapp.ts";

const ANON_KEY = "test-anon-key";

function authHeaders(key = ANON_KEY) {
  return { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
}

function postRequest(body: unknown, headers: Record<string, string> = authHeaders()) {
  return new Request("https://example.com/send-whatsapp", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

const basePayload = {
  phone: "0821234567",
  name: "Lebo",
  code: "PSABC12",
  ticket_type: "General",
  event_name: "SPLASH",
  price: "General – R120",
  plus_ones: 2,
  ticket_url: "https://app.test/ticket.html?code=PSABC12",
};

describe("normalizePhoneE164", () => {
  it("converts local 0-prefix numbers", () => {
    expect(normalizePhoneE164("0821234567")).toBe("27821234567");
  });

  it("keeps numbers already in 27 format", () => {
    expect(normalizePhoneE164("27821234567")).toBe("27821234567");
  });

  it("strips non-digits before normalizing", () => {
    expect(normalizePhoneE164("082 123 4567")).toBe("27821234567");
  });

  it("prefixes bare numbers with 27", () => {
    expect(normalizePhoneE164("821234567")).toBe("27821234567");
  });
});

describe("normalizeDisplayPrice", () => {
  it("extracts R amount from ticket label", () => {
    expect(normalizeDisplayPrice("General – R120")).toBe("R120");
  });

  it("formats numeric prices", () => {
    expect(normalizeDisplayPrice(120)).toBe("R120");
    expect(normalizeDisplayPrice("120")).toBe("R120");
  });

  it("returns empty for missing price", () => {
    expect(normalizeDisplayPrice(undefined)).toBe("");
    expect(normalizeDisplayPrice("")).toBe("");
  });

  it("falls back to raw string when no digits", () => {
    expect(normalizeDisplayPrice("Complimentary")).toBe("Complimentary");
  });
});

describe("buildWhatsAppMessage", () => {
  it("includes guest, code, price, plus ones, and link", () => {
    const msg = buildWhatsAppMessage(basePayload);
    expect(msg).toContain("TICKET CONFIRMED — SPLASH");
    expect(msg).toContain("Lebo");
    expect(msg).toContain("PSABC12");
    expect(msg).toContain("R120");
    expect(msg).toContain("*Plus Ones:* 2");
    expect(msg).toContain("ticket.html?code=PSABC12");
    expect(msg).toContain("PULSEA");
  });

  it("defaults event name when missing", () => {
    const msg = buildWhatsAppMessage({ ...basePayload, event_name: "" });    expect(msg).toContain("SPLASH");
  });

  it("omits optional sections when absent", () => {
    const msg = buildWhatsAppMessage({
      phone: "082",
      name: "A",
      code: "PS1",
      ticket_type: "General",
      event_name: "Splash",
    });
    expect(msg).not.toContain("Plus Ones");
    expect(msg).not.toContain("Paid:");
    expect(msg).not.toContain("Your Ticket & QR Code");
  });
});

describe("handleSendWhatsApp", () => {
  beforeEach(() => {
    setTestEnv({
      SUPABASE_ANON_KEY: ANON_KEY,
      META_PHONE_NUMBER_ID: "12345",
      META_ACCESS_TOKEN: "meta_token",
      ALLOWED_ORIGIN: "https://pulsea.test",
    });
  });

  it("posts to Meta API with normalized phone and returns success", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ messages: [{ id: "wamid.abc" }] }), { status: 200 }),
      ),
    );

    const res = await handleSendWhatsApp(postRequest(basePayload));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, message_id: "wamid.abc" });

    const [, init] = vi.mocked(fetch).mock.calls[0];
    const body = JSON.parse(String((init as RequestInit).body));
    expect(body.to).toBe("27821234567");
    expect(body.text.body).toContain("PSABC12");
  });

  it("handles OPTIONS preflight", async () => {
    const res = await handleSendWhatsApp(new Request("https://x", { method: "OPTIONS" }));
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://pulsea.test");
  });

  it("rejects GET with 405", async () => {
    const res = await handleSendWhatsApp(new Request("https://x", { method: "GET" }));
    expect(res.status).toBe(405);
  });

  it("rejects unauthorized requests", async () => {
    const res = await handleSendWhatsApp(postRequest(basePayload, {}));
    expect(res.status).toBe(401);
  });

  it("rejects invalid JSON", async () => {
    const res = await handleSendWhatsApp(
      new Request("https://x", { method: "POST", headers: authHeaders(), body: "not-json" }),
    );
    expect(res.status).toBe(400);
  });

  it("rejects missing phone, name, or code", async () => {
    const res = await handleSendWhatsApp(
      postRequest({ phone: "082", name: "", code: "PS1", ticket_type: "G", event_name: "E" }),
    );
    expect(res.status).toBe(400);
  });

  it("returns 500 when Meta credentials missing", async () => {
    setTestEnv({ SUPABASE_ANON_KEY: ANON_KEY });
    const res = await handleSendWhatsApp(postRequest(basePayload));
    expect(res.status).toBe(500);
  });

  it("returns 502 when Meta fetch fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    const res = await handleSendWhatsApp(postRequest(basePayload));
    expect(res.status).toBe(502);
  });

  it("forwards Meta API errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { message: "bad token" } }), { status: 403 }),
      ),
    );
    const res = await handleSendWhatsApp(postRequest(basePayload));
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: "Meta API rejected the request" });
  });
});

describe("json helper (whatsapp)", () => {
  it("sets CORS on responses", async () => {
    const res = json({ ok: 1 }, 200, "https://x.test");
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://x.test");
  });
});
