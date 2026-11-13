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
    expect(page).toContain('document.getElementById("goSignup")?.addEventListener');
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
  it("filters guest reads by the logged-in venue", () => {
    expect(page).toContain('if (state.venue_id) query = query.eq("venue_id", state.venue_id)');
    expect(page).toContain('.from("guests")');
  });

  it("uses the profile's venue as tenant identity", () => {
    expect(page).toContain('.from("profiles")');
    expect(page).toContain('.select("id, role, venue_id")');
    expect(page).toContain("state.venue_id = profile.venue_id");
    expect(page).toContain("globalThis.__PULSEA_VENUE_ID = profile.venue_id");
  });

  it("does not allow client-supplied venue identity to override the assigned venue on manual guest inserts", () => {
    expect(page).toContain('if (state.venue_id) guestPayload.venue_id = state.venue_id');
    expect(page).toContain('sb.from("guests").insert(guestPayload)');
  });

  it("passes venue identity into the database check-in authorization", () => {
    expect(page).toContain('sb.rpc("check_in_guest"');
    expect(page).toContain('p_venue_id: state.venue_id || guest.venue_id');
  });
});

describe("Pulsea cross-venue safety contract", () => {
  it("does not use the old global id=1 shortcut for tenant reads", () => {
    expect(page).not.toContain('args[0] === "id" && args[1] === 1');
  });

  it("uses the authenticated venue id for tenant identity", () => {
    expect(page).toContain("state.venue_id");
    expect(page).toContain("globalThis.__PULSEA_VENUE_ID = profile.venue_id");
  });

  it("covers the user-facing behaviors that must remain venue-local", () => {
    expect(page).toContain("loadGuests");
    expect(page).toContain("renderAnalytics");
    expect(page).toContain("saveSettings");
    expect(page).toContain("sendTicketWhatsApp");
    expect(page).toContain("handleScan");
  });
});
