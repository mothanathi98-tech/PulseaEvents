// @vitest-environment node
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(
  new URL("../supabase/migrations/20261114090000_customer_rewards_partner_tiers.sql", import.meta.url),
  "utf8",
);
const secondMigration = readFileSync(
  new URL("../supabase/migrations/20261114093000_rewards_backfill_and_partner_benefits.sql", import.meta.url),
  "utf8",
);
const thirdMigration = readFileSync(
  new URL("../supabase/migrations/20261114094500_fix_purchase_reward_trigger_order.sql", import.meta.url),
  "utf8",
);

function mainFile(path: string): string {
  try {
    return execFileSync("git", ["show", "origin/main:" + path], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    throw new Error(
      "Fetch origin/main before running compatibility tests; could not read " + path +
      ". Original error: " + String(error),
    );
  }
}

describe("main branch compatibility after additive Supabase migrations", () => {
  it("keeps the legacy guest check-in columns writable by main's scanner", () => {
    const mainAdmin = mainFile("Pulsea_admin/index.html");
    expect(mainAdmin).toContain('sb.from("guests").update({ checked_in: true, checked_in_at: new Date().toISOString() })');
    expect(migration).toMatch(/alter table public\.guests[\s\S]*?add column if not exists purchased_at/);
    expect(migration).toContain("add column if not exists checked_in_at");
    expect(migration).toContain("create or replace function private.prepare_first_hour_reward");
    expect(secondMigration).toContain("create or replace function private.track_public_event_publication");
  });

  it("keeps main's original public ticket lookup available", () => {
    const mainTicket = mainFile("Pulsea_client/ticket.html");
    expect(mainTicket).toContain("get_ticket_by_code");
    expect(migration).toContain("create or replace function public.get_ticket_by_code_v2");
    expect(migration).not.toMatch(/drop\s+function\s+(if\s+exists\s+)?public\.get_ticket_by_code\s*\(/i);
  });

  it("keeps the PayFast payment finalizer and its confirmation contract intact", () => {
    const mainItn = mainFile("supabase/functions/payfast-itn/index.ts");
    expect(mainItn).toContain('db.rpc("finalize_payment_ticket"');
    expect(migration).not.toMatch(/drop\s+function\s+(if\s+exists\s+)?public\.finalize_payment_ticket\s*\(/i);
    expect(migration).not.toMatch(/drop\s+table\s+(if\s+exists\s+)?public\.(guests|payment_intents|venues|public_event)/i);
    expect(migration).not.toMatch(/rename\s+to\s+(tickets|customers)/i);
  });

  it("uses additive schema changes and keeps legacy scanner writes reward-aware", () => {
    expect(migration).toContain("add column if not exists reward_unlocked");
    expect(migration).toContain("add column if not exists customer_id");
    expect(thirdMigration).toContain("before insert on public.guests");
    expect(thirdMigration).toContain("after insert on public.guests");
    expect(migration).toContain("after update of checked_in on public.guests");
  });
});
