// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
const page = readFileSync(new URL("../../../Pulsea_honeypot/index.html", import.meta.url), "utf8");

function compact(value: string) {
  return value.replace(/\s+/g, " ");
}

describe("Pulsea security honeypot", () => {
  it("accepts anonymous POST probes while keeping JWT verification disabled only for this decoy endpoint", () => {
    expect(readFileSync(new URL("./config.toml", import.meta.url), "utf8")).toContain("verify_jwt = false");
    expect(source).toContain("event_type");
    expect(source).toContain("security_honeypot_events");
  });

  it("never authenticates the submitted credentials", () => {
    expect(source).not.toContain("signInWithPassword");
    expect(source).toContain("Never authenticate");
  });

  it("does not read or store the submitted password", () => {
    expect(compact(page)).toContain("Deliberately do NOT send or store the password");
    expect(source).not.toContain("body.password");
    expect(source).not.toContain("attempted_password");
  });

  it("hashes the source IP instead of storing the raw IP", () => {
    expect(source).toContain("SHA-256");
    expect(source).toContain("ipHash");
    expect(source).not.toContain("source_ip: ip");
  });

  it("logs only supported security event types", () => {
    expect(source).toContain("login_attempt");
    expect(source).toContain("probe");
    expect(source).toContain("invalid_path");
  });
});
