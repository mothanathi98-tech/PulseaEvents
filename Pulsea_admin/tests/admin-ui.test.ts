// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildScanResultSummary, validateLoginFields, hasRequiredRole, validatePassword } from "../lib/admin-utils.js";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const utils = readFileSync(new URL("../lib/admin-utils.js", import.meta.url), "utf8");

function compact(source: string) {
  return source.replace(/\s+/g, " ");
}

const page = compact(html);
const bridge = compact(utils);

describe("Pulsea admin sign-in", () => {
  it("has a sign-in button and sends credentials through Supabase auth", () => {
    expect(page).toContain('id="loginBtn"');
    expect(page).toContain('document.getElementById("loginBtn")');
    expect(page).toContain("sb.auth.signInWithPassword");
  });

  it("handles missing login fields as a negative case", () => {
    expect(validateLoginFields("", "password")).toEqual({
      ok: false,
      error: "missing_fields",
    });
    expect(validateLoginFields("admin@pulsea.co.za", "")).toEqual({
      ok: false,
      error: "missing_fields",
    });
  });

  it("returns the user to the login flow when authentication is not successful", () => {
    expect(page).toContain("Login failed");
    expect(page).toContain('btn.textContent = "ENTER"');
  });
});

describe("Pulsea Create Account", () => {
  it("has a Create Account button and wires it to the signup screen", () => {
    expect(page).toContain('id="goSignup"');
    expect(page).toContain('document.getElementById("goSignup").addEventListener');
    expect(page).toContain('showScreen("signupScreen")');
  });

  it("has the signup form and submits through Supabase auth", () => {
    expect(page).toContain('id="signupScreen"');
    expect(page).toContain('id="signupEmail"');
    expect(page).toContain('id="signupPw"');
    expect(page).toContain('id="signupBtn"');
    expect(page).toContain("sb.auth.signUp");
  });

  it("rejects a weak signup password as a negative case", () => {
    expect(validatePassword("1234567")).toEqual({ ok: false, error: "too_short" });
  });

  it("does not expose Owner in public signup markup", () => {
    expect(page).toContain('value="coowner"');
    expect(page).toContain('value="security"');
    expect(page).not.toContain('<option value="owner">');
  });
});

describe("Pulsea forgot password", () => {
  it("has the forgot password control and handler", () => {
    expect(page).toContain('id="forgotPwLink"');
    expect(page).toContain("sendResetEmail");
  });

  it("uses Supabase password reset", () => {
    expect(page).toContain("sb.auth.resetPasswordForEmail");
    expect(page).toContain("redirectTo: window.location.origin");
  });

  it("handles an empty email as a negative case", () => {
    expect(page).toContain("Enter your email first");
  });
});

describe("Pulsea scanner and check-in", () => {
  it("wires the scanner controls", () => {
    expect(page).toContain('id="scanToggleBtn"');
    expect(page).toContain('id="manualSearchBtn"');
    expect(page).toContain("toggleScanner");
    expect(page).toContain("searchByCode");
    expect(page).toContain("handleScan(decodedText)");
  });

  it("checks a valid ticket in through the shared rewards-aware RPC", () => {
    expect(page).toContain('sb.rpc("check_in_guest"');
    expect(page).toContain("first_hour_reward_unlocked");
    expect(page).toContain("REWARD UNLOCKED");
    expect(buildScanResultSummary({ checked_in: false, name: "Lebo", ticket_type: "General" }, "PS123")).toMatchObject({
      found: true,
      alreadyCheckedIn: false,
      name: "Lebo",
    });
  });

  it("rejects an already checked-in ticket", () => {
    expect(page).toContain("Already checked in");
    expect(buildScanResultSummary({ checked_in: true, name: "Lebo", ticket_type: "General" }, "PS123")).toMatchObject({
      found: true,
      alreadyCheckedIn: true,
    });
  });

  it("rejects a ticket code that cannot be found", () => {
    expect(page).toContain("Not Found");
    expect(buildScanResultSummary(null, "BADCODE")).toEqual({
      found: false,
      code: "BADCODE",
    });
  });

  it("rejects manual scan when no code is entered", () => {
    expect(page).toContain("Enter a code");
  });
});

describe("Pulsea analytics", () => {
  it("renders every analytics section", () => {
    const requiredSections = [
      "Tickets Sold",
      "Checked In",
      "Total People",
      "Est. Revenue",
      "Real-Time PULSEA",
      "Ticket Breakdown",
      "Attendance Progress",
      "Revenue Breakdown",
      "Early Arrivals (First Hour)",
      "Reward & Promo Performance",
      "Check-In Activity (Last 8 Hours)",
      "In last 30 min",
      "Still Outside",
      "Walked In Value",
      'id="refreshAnalyticsBtn"',
    ];

    for (const section of requiredSections) {
      expect(page).toContain(section);
    }
  });

  it("re-renders analytics when Refresh is clicked", () => {
    expect(page).toContain('document.getElementById("refreshAnalyticsBtn").addEventListener("click", renderAnalytics)');
    expect(page).toContain("if (activeTab === \"analytics\") renderAnalytics();");
  });

  it("uses the live event ticket prices and calculates attendance/revenue", () => {
    expect(page).toContain("price_early");
    expect(page).toContain("price_general");
    expect(page).toContain("price_vip");
    expect(page).toContain("attendancePct");
    expect(page).toContain("checkedRevenue");
    expect(page).toContain("revenue - checkedRevenue");
  });
});

describe("Pulsea Save Settings", () => {
  it("wires the Save button to saveSettings", () => {
    expect(page).toContain('id="saveSettingsBtn"');
    expect(page).toContain('document.getElementById("saveSettingsBtn").addEventListener("click", saveSettings)');
  });

  it("requires owner role before saving", () => {
    expect(page).toContain("loadUserProfile(state.user?.id)");
    expect(page).toContain('serverProfile.role !== "owner"');
    expect(page).toContain("Owner access required");
    expect(hasRequiredRole("coowner", "owner")).toBe(false);
  });

  it("protects against double-click saves", () => {
    expect(page).toContain("saveBtn.disabled = true");
    expect(page).toContain('saveBtn.textContent = "⏳ Saving..."');
  });
});

describe("Pulsea logout", () => {
  it("wires the logout button", () => {
    expect(page).toContain('id="logoutBtn"');
    expect(page).toContain('document.getElementById("logoutBtn").addEventListener("click", logout)');
    expect(page).toContain("await sb.auth.signOut()");
  });

  it("clears the browser session on logout", () => {
    expect(page).toContain("sessionStorage.clear()");
  });
});

describe("Pulsea tenant isolation", () => {
  it("adds the current venue to tenant table reads", () => {
    expect(bridge).toContain('const tenantTables = new Set(["event_settings", "public_event", "guests"])');
    expect(bridge).toContain('const withTenantFilter = (builder) => venueId ? builder.eq("venue_id", venueId) : builder;');
    expect(bridge).toContain('if (prop === "select")');
  });

  it("adds the current venue to tenant table updates/deletes", () => {
    expect(bridge).toContain('if (prop === "update" || prop === "delete")');
    expect(bridge).toContain('withTenantFilter(next)');
  });

  it("stamps the current venue onto tenant inserts/upserts", () => {
    expect(bridge).toContain("const copy = { ...row, venue_id: venueId }");
    expect(bridge).toContain("const rewritten = rows.map((row) => ({ ...row, venue_id: venueId }))");
  });

  it("prevents client writes from choosing a different tenant", () => {
    expect(bridge).toContain("const copy = { ...row, venue_id: venueId }");
    expect(bridge).toContain("const rewritten = rows.map((row) => ({ ...row, venue_id: venueId }))");
    expect(bridge).toContain('withTenantFilter(next)');
  });

  it("resolves tenant identity from the authenticated profile and keeps it out of client-controlled role fields", () => {
    expect(bridge).toContain('originalFrom("profiles").select("venue_id")');
    expect(bridge).toContain("venueId = data?.venue_id || null");
    expect(bridge).toContain("globalThis.__PULSEA_VENUE_ID = venueId");
    expect(bridge).not.toContain("role: profile.venue_id");
  });
});

describe("Pulsea security honeypot", () => {
  it("keeps the decoy separate from the real authentication flow", () => {
    expect(page).toContain("Login failed");
    expect(page).not.toContain("security-honeypot");
  });

  it("does not send passwords to the honeypot endpoint", () => {
    const honeypot = readFileSync(new URL("../../Pulsea_honeypot/index.html", import.meta.url), "utf8");
    const compactHoneypot = compact(honeypot);
    expect(compactHoneypot).toContain("Deliberately do NOT send or store the password.");
    expect(compactHoneypot).not.toContain('body: JSON.stringify({ password');
  });
});
