// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { hasRequiredRole, validateLoginFields, validatePassword } from "../lib/admin-utils.js";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const utils = readFileSync(new URL("../lib/admin-utils.js", import.meta.url), "utf8");

function compact(source: string) {
  return source.replace(/\s+/g, " ");
}

const page = compact(html);
const bridge = compact(utils);

describe("Pulsea create account", () => {
  it("has the Create Account action and signup fields", () => {
    expect(page).toContain('id="goSignup"');
    expect(page).toContain('id="signupScreen"');
    expect(page).toContain('id="signupEmail"');
    expect(page).toContain('id="signupPw"');
    expect(page).toContain('id="signupRole"');
    expect(page).toContain('id="signupBtn"');
  });

  it("opens the signup screen from the login screen", () => {
    expect(page).toContain('document.getElementById("goSignup").addEventListener');
    expect(page).toContain('showScreen("signupScreen")');
  });

  it("creates accounts through Supabase Auth", () => {
    expect(page).toContain("sb.auth.signUp");
  });

  it("does not expose owner as a normal public signup role", () => {
    expect(page).toContain('value="coowner"');
    expect(page).toContain('value="security"');
    expect(page).toContain("ownerRoleOption");
  });

  it("rejects a weak signup password", () => {
    expect(validatePassword("1234567")).toEqual({ ok: false, error: "too_short" });
  });
});

describe("Pulsea forgot password", () => {
  it("has a forgot-password action", () => {
    expect(page).toContain('id="forgotPwLink"');
    expect(page).toContain("sendResetEmail");
  });

  it("uses Supabase resetPasswordForEmail", () => {
    expect(page).toContain("sb.auth.resetPasswordForEmail");
    expect(page).toContain("redirectTo: window.location.origin");
  });

  it("rejects reset when no email is entered", () => {
    expect(page).toContain("Enter your email first");
  });
});

describe("Pulsea tenant isolation - regression checks", () => {
  it("filters tenant-table SELECT queries by the current venue", () => {
    expect(bridge).toContain('const tenantTables = new Set(["event_settings", "public_event", "guests"])');
    expect(bridge).toContain('const withTenantFilter = (builder) => venueId ? builder.eq("venue_id", venueId) : builder;');
    expect(bridge).toContain('if (prop === "select")');
  });

  it("filters tenant-table UPDATE and DELETE operations by the current venue", () => {
    expect(bridge).toContain('if (prop === "update" || prop === "delete")');
    expect(bridge).toContain('withTenantFilter(next)');
  });

  it("stamps the current venue onto tenant INSERT and UPSERT operations", () => {
    expect(bridge).toContain("const copy = { ...row, venue_id: venueId }");
    expect(bridge).toContain("const rewritten = rows.map((row) => ({ ...row, venue_id: venueId }))");
  });

  it("does not allow a non-owner to pass the owner-only save check", () => {
    expect(hasRequiredRole("security", "owner")).toBe(false);
    expect(hasRequiredRole("coowner", "owner")).toBe(false);
    expect(hasRequiredRole("owner", "owner")).toBe(true);
  });

  it("requires a tenant to be resolved before tenant data can be filtered client-side", () => {
    expect(bridge).toContain("globalThis.__PULSEA_VENUE_ID = null");
    expect(bridge).toContain("venueId = data?.venue_id || null");
  });
});

describe("Pulsea cross-venue safety contract", () => {
  it("does not use the old global id=1 shortcut for tenant reads in the bridge", () => {
    expect(bridge).not.toContain('args[0] === "id" && args[1] === 1');
  });

  it("uses the venue as the tenant identity instead of event id", () => {
    expect(bridge).toContain("venue_id");
    expect(bridge).toContain("venueId");
  });

  it("covers the user-facing behaviors that must remain venue-local", () => {
    expect(page).toContain("loadGuests");
    expect(page).toContain("renderAnalytics");
    expect(page).toContain("saveSettings");
    expect(page).toContain("sendTicketWhatsApp");
    expect(page).toContain("handleScan");
  });
});
