// @vitest-environment node
import { describe, expect, it, beforeAll, afterAll } from "vitest";

type SupabaseClient = ReturnType<typeof import("@supabase/supabase-js").createClient>;

const url = process.env.PULSEA_TEST_SUPABASE_URL;
const serviceRoleKey = process.env.PULSEA_TEST_SUPABASE_SERVICE_ROLE_KEY;
const publishableKey = process.env.PULSEA_TEST_SUPABASE_PUBLISHABLE_KEY;

const describeLive = url && serviceRoleKey && publishableKey ? describe : describe.skip;

const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const ownerAEmail = `pulsea-owner-a-${suffix}@test.invalid`;
const ownerBEmail = `pulsea-owner-b-${suffix}@test.invalid`;
const securityEmail = `pulsea-security-${suffix}@test.invalid`;
const attackerEmail = `pulsea-attacker-${suffix}@test.invalid`;
const password = "PulseaTest!123456";

let admin: SupabaseClient;
let ownerA: SupabaseClient;
let ownerB: SupabaseClient;
let security: SupabaseClient;
let attacker: SupabaseClient;
let venueAId = "";
let venueBId = "";
let guestAId = "";
let guestBId = "";

async function makeClient(email: string) {
  const mod = await import("@supabase/supabase-js");
  const client = mod.createClient(url!, publishableKey!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const result = await client.auth.signInWithPassword({ email, password });
  if (result.error) throw result.error;
  return client;
}

describeLive("Pulsea live Supabase authorization tests", () => {
  beforeAll(async () => {
    const mod = await import("@supabase/supabase-js");
    admin = mod.createClient(url!, serviceRoleKey!, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });

    const created = await Promise.all([
      admin.auth.admin.createUser({ email: ownerAEmail, password, email_confirm: true }),
      admin.auth.admin.createUser({ email: ownerBEmail, password, email_confirm: true }),
      admin.auth.admin.createUser({ email: securityEmail, password, email_confirm: true }),
      admin.auth.admin.createUser({ email: attackerEmail, password, email_confirm: true }),
    ]);
    for (const result of created) expect(result.error).toBeNull();

    const ownerAId = created[0].data.user!.id;
    const ownerBId = created[1].data.user!.id;
    const securityId = created[2].data.user!.id;

    const venues = await admin.from("venues").insert([
      { name: `PULSEA Test A ${suffix}`, slug: `pulsea-test-a-${suffix}` },
      { name: `PULSEA Test B ${suffix}`, slug: `pulsea-test-b-${suffix}` },
    ]).select("id,slug");
    expect(venues.error).toBeNull();
    venueAId = venues.data![0].id;
    venueBId = venues.data![1].id;

    const profiles = await admin.from("profiles").insert([
      { id: ownerAId, email: ownerAEmail, role: "owner", venue_id: venueAId },
      { id: ownerBId, email: ownerBEmail, role: "owner", venue_id: venueBId },
      { id: securityId, email: securityEmail, role: "security", venue_id: venueAId },
    ]);
    expect(profiles.error).toBeNull();

    const settings = await admin.from("event_settings").insert([
      { venue_id: venueAId, ev_name: "A Event", price_early: 100, price_general: 150, price_vip: 250 },
      { venue_id: venueBId, ev_name: "B Event", price_early: 110, price_general: 160, price_vip: 260 },
    ]);
    expect(settings.error).toBeNull();

    const publicEvents = await admin.from("public_event").insert([
      { venue_id: venueAId, slug: `event-a-${suffix}`, name: "A Event" },
      { venue_id: venueBId, slug: `event-b-${suffix}`, name: "B Event" },
    ]);
    expect(publicEvents.error).toBeNull();

    const guests = await admin.from("guests").insert([
      { venue_id: venueAId, name: "Guest A", ticket_type: "General", price: 150, plus_ones: 0, code: `TEST-A-${suffix}`, checked_in: false },
      { venue_id: venueBId, name: "Guest B", ticket_type: "General", price: 160, plus_ones: 0, code: `TEST-B-${suffix}`, checked_in: false },
    ]).select("id,venue_id,name");
    expect(guests.error).toBeNull();
    guestAId = guests.data![0].id;
    guestBId = guests.data![1].id;

    ownerA = await makeClient(ownerAEmail);
    ownerB = await makeClient(ownerBEmail);
    security = await makeClient(securityEmail);
    attacker = await makeClient(attackerEmail);
  });

  afterAll(async () => {
    if (!admin) return;
    await admin.from("guests").delete().in("id", [guestAId, guestBId]);
    await admin.from("public_event").delete().in("venue_id", [venueAId, venueBId]);
    await admin.from("event_settings").delete().in("venue_id", [venueAId, venueBId]);
    await admin.from("profiles").delete().in("venue_id", [venueAId, venueBId]);
    await admin.from("venues").delete().in("id", [venueAId, venueBId]);
    const users = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
    for (const email of [ownerAEmail, ownerBEmail, securityEmail, attackerEmail]) {
      const user = users.data.users.find((candidate) => candidate.email === email);
      if (user) await admin.auth.admin.deleteUser(user.id);
    }
  });

  it("blocks profile self-promotion to owner", async () => {
    const { data: attackerUser } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
    const user = attackerUser.users.find((candidate) => candidate.email === attackerEmail)!;
    const result = await attacker.from("profiles").insert({
      id: user.id,
      email: attackerEmail,
      role: "owner",
      venue_id: venueAId,
    });
    expect(result.error).toBeTruthy();
    expect(result.error?.code).toBe("42501");
  });

  it("prevents Venue A from reading Venue B guests and event settings", async () => {
    const guest = await ownerA.from("guests").select("id,name").eq("id", guestBId);
    expect(guest.error).toBeNull();
    expect(guest.data).toEqual([]);

    const settings = await ownerA.from("event_settings").select("id,venue_id").eq("venue_id", venueBId);
    expect(settings.error).toBeNull();
    expect(settings.data).toEqual([]);
  });

  it("prevents Venue A from mutating or deleting Venue B guests", async () => {
    const update = await ownerA.from("guests").update({ name: "Tampered" }).eq("id", guestBId).select("id");
    expect(update.error).toBeNull();
    expect(update.data).toEqual([]);

    const del = await ownerA.from("guests").delete().eq("id", guestBId).select("id");
    expect(del.error).toBeNull();
    expect(del.data).toEqual([]);

    const verify = await admin.from("guests").select("name").eq("id", guestBId).single();
    expect(verify.data?.name).toBe("Guest B");
  });

  it("prevents Venue A from inserting or reassigning guests into Venue B", async () => {
    const insert = await ownerA.from("guests").insert({
      venue_id: venueBId,
      name: "Injected B",
      ticket_type: "General",
      price: 160,
      plus_ones: 0,
      code: `INJECT-${suffix}`,
      checked_in: false,
    });
    expect(insert.error).toBeTruthy();
    expect(insert.error?.code).toBe("42501");

    const move = await ownerA.from("guests").update({ venue_id: venueBId }).eq("id", guestAId).select("id");
    expect(move.error).toBeTruthy();
    expect(move.error?.code).toBe("42501");

    const verify = await admin.from("guests").select("venue_id").eq("id", guestAId).single();
    expect(verify.data?.venue_id).toBe(venueAId);
  });

  it("prevents Venue A from reading or writing Venue B public_event as an authenticated user", async () => {
    const read = await ownerA.from("public_event").select("id,name,venue_id").eq("venue_id", venueBId);
    expect(read.error).toBeNull();
    expect(read.data).toEqual([]);

    const update = await ownerA.from("public_event").update({ name: "Tampered B" }).eq("venue_id", venueBId).select("id");
    expect(update.error).toBeNull();
    expect(update.data).toEqual([]);
  });

  it("enforces WITH CHECK on event_settings/public_event inserts and updates", async () => {
    const badSettings = await ownerA.from("event_settings").insert({
      venue_id: venueBId,
      ev_name: "Injected B",
      price_early: 1,
      price_general: 2,
      price_vip: 3,
    });
    expect(badSettings.error?.code).toBe("42501");

    const moveSettings = await ownerA.from("event_settings").update({ venue_id: venueBId }).eq("venue_id", venueAId);
    expect(moveSettings.error?.code).toBe("42501");

    const badEvent = await ownerA.from("public_event").insert({
      venue_id: venueBId,
      slug: `inject-${suffix}`,
      name: "Injected B",
    });
    expect(badEvent.error?.code).toBe("42501");

    const moveEvent = await ownerA.from("public_event").update({ venue_id: venueBId }).eq("venue_id", venueAId);
    expect(moveEvent.error?.code).toBe("42501");
  });

  it("denies security role access to update_public_event_lineup RPC", async () => {
    const { data, error } = await security.rpc("update_public_event_lineup", {
      p_lineup: JSON.stringify([{ name: "Attacker DJ" }]),
    });
    expect(data).toBeNull();
    expect(error?.code).toBe("P0001");
    expect(error?.message).toContain("Owner or coowner access required");
  });

  it("keeps tenant isolation symmetric for Venue B", async () => {
    const read = await ownerB.from("guests").select("id").eq("id", guestAId);
    expect(read.data).toEqual([]);

    const update = await ownerB.from("guests").update({ checked_in: true }).eq("id", guestAId).select("id");
    expect(update.data).toEqual([]);

    const del = await ownerB.from("guests").delete().eq("id", guestAId).select("id");
    expect(del.data).toEqual([]);
  });
});
