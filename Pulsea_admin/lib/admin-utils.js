/** @param {string|null|undefined} str */
export function esc(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** @param {Function} fn @param {number} delay */
export function debounce(fn, delay) {
  let timer;
  return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), delay); };
}

const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
/** @param {Uint8Array} bytes */
export function generateCode(bytes) { return "PS" + Array.from(bytes).map((b) => CODE_CHARS[b % CODE_CHARS.length]).join(""); }

/** @param {string} protocol @param {string} hostname */
export function shouldShowHttpsWarning(protocol, hostname) { return protocol !== "https:" && hostname !== "localhost" && hostname !== "127.0.0.1"; }

/** @param {{ type?: string; size?: number }|null|undefined} file */
export function validateImageFile(file) {
  if (!file) return { ok: false, error: "no_file" };
  const allowed = ["image/jpeg", "image/png", "image/webp"];
  if (!allowed.includes(file.type)) return { ok: false, error: "invalid_type" };
  if ((file.size ?? 0) > 100 * 1024 * 1024) return { ok: false, error: "too_large" };
  return { ok: true };
}

/** @param {string} slot */
export function previewElementSuffix(slot) {
  const capMap = { banner: "Banner", flyer: "Flyer", gallery: "Gallery", slide4: "Slide4", slide5: "Slide5" };
  return capMap[slot] || slot.charAt(0).toUpperCase() + slot.slice(1);
}

/** @param {string} slot */
export function imageFieldForSlot(slot) {
  const fieldMap = { banner: "img_banner", flyer: "img_flyer", gallery: "img_gallery", slide4: "img_slide4", slide5: "img_slide5" };
  return fieldMap[slot] || "img_" + slot;
}

/** @param {Array<{ checked_in?: boolean; plus_ones?: number; ticket_type?: string }>} guests @param {{ "Early Bird"?: number; General?: number; VIP?: number }} prices */
export function computeAnalytics(guests, prices) {
  const all = guests || [];
  const inside = all.filter((g) => g.checked_in);
  const pending = all.filter((g) => !g.checked_in);
  const total = all.reduce((s, g) => s + 1 + (g.plus_ones || 0), 0);
  const inTotal = inside.reduce((s, g) => s + 1 + (g.plus_ones || 0), 0);
  const byType = {};
  all.forEach((g) => { byType[g.ticket_type] = (byType[g.ticket_type] || 0) + 1; });
  const revenue = Object.entries(byType).reduce((sum, [type, count]) => sum + (prices[type] || 0) * count, 0);
  const checkedByType = inside.reduce((acc, g) => { acc[g.ticket_type] = (acc[g.ticket_type] || 0) + 1; return acc; }, {});
  const checkedRevenue = Object.entries(checkedByType).reduce((sum, [type, count]) => sum + (prices[type] || 0) * count, 0);
  const attendancePct = total ? Math.round((inTotal / total) * 100) : 0;
  return { all, inside, pending, total, inTotal, byType, revenue, checkedRevenue, attendancePct, revenueOutside: revenue - checkedRevenue };
}

/** @param {Array<{ checked_in_at?: string }>} inside @param {number} [nowMs] */
export function countRecentCheckIns(inside, nowMs = Date.now()) {
  const thirtyMinsAgo = new Date(nowMs - 30 * 60 * 1000).toISOString();
  return inside.filter((g) => g.checked_in_at && g.checked_in_at > thirtyMinsAgo).length;
}

/** @param {Array<{ checked_in_at?: string }>} inside @param {number} [nowMs] */
export function buildHourlyBuckets(inside, nowMs = Date.now()) {
  const hourBuckets = Array.from({ length: 8 }, (_, i) => {
    const h = new Date(nowMs - (7 - i) * 3600000);
    return { label: h.getHours() + ":00", count: 0, key: h.getHours() };
  });
  inside.forEach((g) => {
    if (!g.checked_in_at) return;
    const h = new Date(g.checked_in_at).getHours();
    const bucket = hourBuckets.find((b) => b.key === h);
    if (bucket) bucket.count++;
  });
  const maxBucket = Math.max(...hourBuckets.map((b) => b.count), 1);
  return { hourBuckets, maxBucket };
}

/** @param {{ checked_in?: boolean; name?: string; ticket_type?: string; code?: string; plus_ones?: number }|null} guest @param {string} code */
export function buildScanResultSummary(guest, code) {
  if (!guest) return { found: false, code };
  return { found: true, alreadyCheckedIn: !!guest.checked_in, name: guest.name, ticketType: guest.ticket_type || "General", code: guest.code || code, plusOnes: guest.plus_ones || 0 };
}

/** @param {string} role @param {string[]} ownerTabs @param {string[]} securityTabs */
export function tabsForRole(role, ownerTabs = ["guests", "scanner", "analytics", "settings"], securityTabs = ["scanner"]) { return role === "security" ? securityTabs : ownerTabs; }
/** @param {string} serverRole @param {string} requiredRole */
export function hasRequiredRole(serverRole, requiredRole) { return serverRole === requiredRole; }
/** @param {string} password */
export function validatePassword(password) { if (!password) return { ok: false, error: "empty" }; if (password.length < 8) return { ok: false, error: "too_short" }; return { ok: true }; }
/** @param {string} email @param {string} password */
export function validateLoginFields(email, password) { if (!email || !password) return { ok: false, error: "missing_fields" }; return { ok: true }; }
/** @param {string} name @param {Array<{ name: string; time: string }>} lineup */
export function canAddDj(name, lineup) { if (!name.trim()) return { ok: false, error: "missing_name" }; if (lineup.length >= 50) return { ok: false, error: "max_reached" }; return { ok: true }; }

// Venue tenancy compatibility layer for the existing admin UI.
function installVenueTenancyBridge() {
  try {
    if (typeof sb === "undefined" || !sb || sb.__pulseaVenueBridgeInstalled) return;
    const originalFrom = sb.from.bind(sb);
    const originalGetSession = sb.auth.getSession.bind(sb.auth);
    const originalSignIn = sb.auth.signInWithPassword.bind(sb.auth);
    const originalSignOut = sb.auth.signOut.bind(sb.auth);
    let venueId = null;
    globalThis.__PULSEA_VENUE_ID = null;

    const resolveVenue = async (userId) => {
      if (!userId) { venueId = null; globalThis.__PULSEA_VENUE_ID = null; return null; }
      const { data, error } = await originalFrom("profiles").select("venue_id").eq("id", userId).maybeSingle();
      if (error) throw error;
      venueId = data?.venue_id || null;
      globalThis.__PULSEA_VENUE_ID = venueId;
      return venueId;
    };

    sb.auth.getSession = async (...args) => {
      const result = await originalGetSession(...args);
      await resolveVenue(result?.data?.session?.user?.id || null).catch(() => {});
      return result;
    };
    sb.auth.signInWithPassword = async (...args) => {
      const result = await originalSignIn(...args);
      if (result?.data?.user?.id) await resolveVenue(result.data.user.id).catch(() => {});
      return result;
    };
    sb.auth.signOut = async (...args) => {
      const result = await originalSignOut(...args);
      venueId = null;
      globalThis.__PULSEA_VENUE_ID = null;
      return result;
    };

    const tenantTables = new Set(["event_settings", "public_event", "guests"]);
    const withTenantFilter = (builder) => venueId ? builder.eq("venue_id", venueId) : builder;
    const wrapBuilder = (builder, table) => {
      if (!builder || (typeof builder !== "object" && typeof builder !== "function")) return builder;
      return new Proxy(builder, {
        get(target, prop) {
          const value = Reflect.get(target, prop, target);
          if (typeof value !== "function") return value;
          if (prop === "then" || prop === "catch" || prop === "finally") return value.bind(target);
          if (prop === "select") {
            return (...args) => {
              const next = value.apply(target, args);
              return wrapBuilder(tenantTables.has(table) ? withTenantFilter(next) : next, table);
            };
          }
          if (prop === "update" || prop === "delete") {
            return (...args) => {
              const next = value.apply(target, args);
              return wrapBuilder(tenantTables.has(table) ? withTenantFilter(next) : next, table);
            };
          }
          if (prop === "eq") {
            return (...args) => {
              const next = value.apply(target, args);
              return wrapBuilder(next, table);
            };
          }
          if (prop === "upsert") {
            return (values, options = {}) => {
              if (tenantTables.has(table) && venueId) {
                const rows = Array.isArray(values) ? values : [values];
                const rewritten = rows.map((row) => {
                  const copy = { ...row, venue_id: venueId };
                  if (table === "event_settings" || table === "public_event") delete copy.id;
                  return copy;
                });
                const nextOptions = { ...options, onConflict: options.onConflict || "venue_id" };
                const next = value.call(target, Array.isArray(values) ? rewritten : rewritten[0], nextOptions);
                return wrapBuilder(next, table);
              }
              return wrapBuilder(value.call(target, values, options), table);
            };
          }
          if (prop === "insert") {
            return (values, ...rest) => {
              if (tenantTables.has(table) && venueId) {
                const rows = Array.isArray(values) ? values : [values];
                const rewritten = rows.map((row) => ({ ...row, venue_id: venueId }));
                return wrapBuilder(value.call(target, Array.isArray(values) ? rewritten : rewritten[0], ...rest), table);
              }
              return wrapBuilder(value.call(target, values, ...rest), table);
            };
          }
          return (...args) => wrapBuilder(value.apply(target, args), table);
        }
      });
    };

    sb.from = (table) => wrapBuilder(originalFrom(table), table);
    sb.__pulseaVenueBridgeInstalled = true;
  } catch (error) {
    console.error("PULSEA venue bridge failed to install:", error);
  }
}

installVenueTenancyBridge();
