import * as utils from "./admin-utils.js";
import * as tenant from "./admin-tenant.js";
import "./admin-profile-tenancy.js";

Object.assign(window, utils, tenant);
export { utils, tenant };
export default { ...utils, ...tenant };

// The legacy admin page creates its Supabase client after this module loads.
// Wrap createClient so tenant context is available before any tenant-owned
// query runs, while keeping the existing HTML compatible during migration.
const installTenantClientBridge = () => {
  if (!window.supabase?.createClient || window.supabase.__pulseaTenantCreateClientPatched) return;

  const originalCreateClient = window.supabase.createClient.bind(window.supabase);

  const wrapBuilder = (builder, table, getVenueId) => {
    if (!builder || (typeof builder !== "object" && typeof builder !== "function")) return builder;
    return new Proxy(builder, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target);
        if (typeof value !== "function") return value;
        if (prop === "then" || prop === "catch" || prop === "finally") return value.bind(target);

        if (prop === "eq") {
          return (...args) => {
            const venueId = getVenueId();
            const next = new Set(["event_settings", "public_event", "guests"]).has(table) &&
              args[0] === "id" && args[1] === 1 && venueId
              ? value.call(target, "venue_id", venueId)
              : value.apply(target, args);
            return wrapBuilder(next, table, getVenueId);
          };
        }

        if (prop === "upsert") {
          return (values, options = {}) => {
            const venueId = getVenueId();
            if (new Set(["event_settings", "public_event", "guests"]).has(table) && venueId) {
              const rows = Array.isArray(values) ? values : [values];
              const rewritten = rows.map((row) => {
                const copy = { ...row, venue_id: venueId };
                if (table === "event_settings" || table === "public_event") delete copy.id;
                return copy;
              });
              const nextOptions = { ...options, onConflict: options.onConflict || "venue_id" };
              return wrapBuilder(
                value.call(target, Array.isArray(values) ? rewritten : rewritten[0], nextOptions),
                table,
                getVenueId
              );
            }
            return wrapBuilder(value.call(target, values, options), table, getVenueId);
          };
        }

        if (prop === "insert") {
          return (values, ...rest) => {
            const venueId = getVenueId();
            if (new Set(["event_settings", "public_event", "guests"]).has(table) && venueId) {
              const rows = Array.isArray(values) ? values : [values];
              const rewritten = rows.map((row) => ({ ...row, venue_id: venueId }));
              return wrapBuilder(
                value.call(target, Array.isArray(values) ? rewritten : rewritten[0], ...rest),
                table,
                getVenueId
              );
            }
            return wrapBuilder(value.call(target, values, ...rest), table, getVenueId);
          };
        }

        return (...args) => wrapBuilder(value.apply(target, args), table, getVenueId);
      }
    });
  };

  window.supabase.createClient = (...args) => {
    const rawClient = originalCreateClient(...args);
    let venueId = null;
    const rawFrom = rawClient.from.bind(rawClient);
    const rawGetSession = rawClient.auth.getSession.bind(rawClient.auth);
    const rawSignIn = rawClient.auth.signInWithPassword.bind(rawClient.auth);
    const rawSignOut = rawClient.auth.signOut.bind(rawClient.auth);
    const rawOnAuthStateChange = rawClient.auth.onAuthStateChange.bind(rawClient.auth);

    const resolveVenue = async (userId) => {
      if (!userId) {
        venueId = null;
        globalThis.__PULSEA_VENUE_ID = null;
        tenant.clearAdminTenant();
        return null;
      }
      const { data, error } = await rawFrom("profiles")
        .select("venue_id, role")
        .eq("id", userId)
        .maybeSingle();
      if (error) throw error;
      venueId = data?.venue_id || null;
      globalThis.__PULSEA_VENUE_ID = venueId;
      if (venueId && data?.role) {
        globalThis.__PULSEA_ADMIN_TENANT__ = { userId, role: data.role, venueId };
      }
      return venueId;
    };

    const auth = new Proxy(rawClient.auth, {
      get(target, prop) {
        if (prop === "getSession") {
          return async (...callArgs) => {
            const result = await rawGetSession(...callArgs);
            await resolveVenue(result?.data?.session?.user?.id || null).catch((error) => {
              console.error("PULSEA Admin tenant resolution failed:", error);
            });
            return result;
          };
        }
        if (prop === "signInWithPassword") {
          return async (...callArgs) => {
            const result = await rawSignIn(...callArgs);
            if (result?.data?.user?.id) {
              await resolveVenue(result.data.user.id).catch((error) => {
                console.error("PULSEA Admin tenant resolution failed:", error);
              });
            }
            return result;
          };
        }
        if (prop === "signOut") {
          return async (...callArgs) => {
            const result = await rawSignOut(...callArgs);
            venueId = null;
            globalThis.__PULSEA_VENUE_ID = null;
            tenant.clearAdminTenant();
            return result;
          };
        }
        if (prop === "onAuthStateChange") {
          return (callback) => rawOnAuthStateChange((_event, session) => {
            resolveVenue(session?.user?.id || null).catch((error) => {
              console.error("PULSEA Admin tenant resolution failed:", error);
            });
            return callback(_event, session);
          });
        }
        const value = Reflect.get(target, prop, target);
        return typeof value === "function" ? value.bind(target) : value;
      }
    });

    const client = new Proxy(rawClient, {
      get(target, prop) {
        if (prop === "auth") return auth;
        if (prop === "from") {
          return (table) => wrapBuilder(rawFrom(table), table, () => venueId);
        }
        const value = Reflect.get(target, prop, target);
        return typeof value === "function" ? value.bind(target) : value;
      }
    });

    window.sb = client;
    return client;
  };

  window.supabase.__pulseaTenantCreateClientPatched = true;
};

installTenantClientBridge();
