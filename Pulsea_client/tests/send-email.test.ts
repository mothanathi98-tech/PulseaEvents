import { describe, it, expect, vi, beforeEach } from "vitest";
import { setTestEnv } from "../../vitest.setup.ts";
import { handleSendEmail, json } from "../Pulsea_client_send-email.ts";

const ANON_KEY = "test-anon-key";

function authHeaders(key = ANON_KEY) {
  return { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
}

function postRequest(body: unknown, headers: Record<string, string> = authHeaders()) {
  return new Request("https://example.com/send-email", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

describe("json helper", () => {
  it("returns JSON response with CORS header", async () => {
    const res = json({ ok: true }, 201, "https://app.test");
    expect(res.status).toBe(201);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://app.test");
    expect(await res.json()).toEqual({ ok: true });
  });
});

describe("handleSendEmail", () => {
  beforeEach(() => {
    setTestEnv({
      SUPABASE_ANON_KEY: ANON_KEY,
      RESEND_API_KEY: "re_test",
      RESEND_FROM: "Test <test@resend.dev>",
      ALLOWED_ORIGIN: "https://pulsea.test",
    });
  });

  describe("happy path", () => {
    it("sends email via Resend and returns success", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(
          new Response(JSON.stringify({ id: "email_123" }), { status: 200 }),
        ),
      );

      const res = await handleSendEmail(
        postRequest({
          to: "guest@test.com",
          subject: "Ticket",
          html: "<p>Hi</p>",
          event_name: "SPLASH",
        }),
      );

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ success: true, email_id: "email_123" });
      expect(fetch).toHaveBeenCalledWith(
        "https://api.resend.com/emails",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({
            from: "Test <test@resend.dev>",
            to: ["guest@test.com"],
            subject: "Ticket",
            html: "<p>Hi</p>",
          }),
        }),
      );
    });

    it("handles OPTIONS preflight with configured origin", async () => {
      const res = await handleSendEmail(
        new Request("https://example.com", { method: "OPTIONS" }),
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://pulsea.test");
      expect(res.headers.get("Access-Control-Allow-Methods")).toContain("POST");
    });
  });

  describe("edge cases", () => {
    it("defaults ALLOWED_ORIGIN to * when unset", async () => {
      setTestEnv({ SUPABASE_ANON_KEY: ANON_KEY, RESEND_API_KEY: "re_test" });
      const res = await handleSendEmail(
        new Request("https://example.com", { method: "OPTIONS" }),
      );
      expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    });

    it("uses default RESEND_FROM when unset", async () => {
      setTestEnv({ SUPABASE_ANON_KEY: ANON_KEY, RESEND_API_KEY: "re_test" });
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: "x" }), { status: 200 })),
      );

      await handleSendEmail(
        postRequest({ to: "a@b.com", subject: "S", html: "<p>x</p>", event_name: "E" }),
      );

      const call = vi.mocked(fetch).mock.calls[0][1] as RequestInit;
      const payload = JSON.parse(String(call.body));
      expect(payload.from).toBe("PULSEA Tickets <onboarding@resend.dev>");
    });
  });

  describe("error cases", () => {
    it("rejects non-POST methods", async () => {
      const res = await handleSendEmail(new Request("https://example.com", { method: "GET" }));
      expect(res.status).toBe(405);
      expect(await res.json()).toEqual({ error: "Method not allowed" });
    });

    it("rejects missing authorization", async () => {
      const res = await handleSendEmail(
        postRequest({ to: "a@b.com", subject: "S", html: "<p>x</p>", event_name: "E" }, {}),
      );
      expect(res.status).toBe(401);
    });

    it("rejects invalid bearer token", async () => {
      const res = await handleSendEmail(
        postRequest(
          { to: "a@b.com", subject: "S", html: "<p>x</p>", event_name: "E" },
          authHeaders("wrong"),
        ),
      );
      expect(res.status).toBe(401);
    });

    it("rejects invalid JSON body", async () => {
      const res = await handleSendEmail(
        new Request("https://example.com", {
          method: "POST",
          headers: authHeaders(),
          body: "{bad json",
        }),
      );
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "Invalid JSON body" });
    });

    it("rejects missing required fields", async () => {
      const res = await handleSendEmail(
        postRequest({ to: "a@b.com", subject: "", html: "", event_name: "E" }),
      );
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ error: expect.stringContaining("Missing required") });
    });

    it("returns 500 when RESEND_API_KEY is missing", async () => {
      setTestEnv({ SUPABASE_ANON_KEY: ANON_KEY });
      const res = await handleSendEmail(
        postRequest({ to: "a@b.com", subject: "S", html: "<p>x</p>", event_name: "E" }),
      );
      expect(res.status).toBe(500);
    });

    it("returns 502 when Resend fetch throws", async () => {
      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network down")));
      const res = await handleSendEmail(
        postRequest({ to: "a@b.com", subject: "S", html: "<p>x</p>", event_name: "E" }),
      );
      expect(res.status).toBe(502);
      expect(await res.json()).toMatchObject({ error: "Failed to reach Resend API" });
    });

    it("forwards Resend API error status and body", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(
          new Response(JSON.stringify({ message: "invalid from" }), { status: 422 }),
        ),
      );
      const res = await handleSendEmail(
        postRequest({ to: "a@b.com", subject: "S", html: "<p>x</p>", event_name: "E" }),
      );
      expect(res.status).toBe(422);
      expect(await res.json()).toMatchObject({ error: "Resend rejected the request" });
    });
  });
});
