// @vitest-environment node
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const admin = readFileSync(new URL("../Pulsea_admin/index.html", import.meta.url), "utf8");
const authUtils = readFileSync(new URL("../Pulsea_admin/lib/admin-utils.js", import.meta.url), "utf8");

describe("Pulsea auth pre-launch checks", () => {
  it("uses Supabase sign-in rather than client-side password comparison", () => {
    expect(admin).toContain("signInWithPassword");
    expect(admin).not.toMatch(/password\s*===\s*['\"][^'\"]+['\"]/i);
  });

  it("handles explicit failed-login state", () => {
    expect(admin).toContain("signInWithPassword");
    expect(admin).toMatch(/error\.message|Login failed|Invalid login/i);
  });

  it("does not rely on a local-storage-only logout", () => {
    expect(admin).toMatch(/(?:await\s+)?(?:sb|supabase)\.auth\.signOut/);
    expect(admin).toMatch(/await\s+sb\.auth\.signOut|await\s+supabase\.auth\.signOut/);
  });

  it("does not claim an access token is immediately revoked by logout", () => {
    // Supabase access JWTs remain valid until expiry after sign-out; secure
    // operations must use RLS/auth checks and sensitive endpoints should use
    // session_id validation when immediate revocation is required.
    expect(authUtils).not.toContain("logoutAccessTokenRevokedImmediately");
  });

  it("keeps role authorization out of user-editable metadata", () => {
    expect(admin).not.toMatch(/user_metadata\.role|raw_user_meta_data.*role/i);
    expect(authUtils).not.toMatch(/user_metadata\.role|raw_user_meta_data.*role/i);
  });
});
