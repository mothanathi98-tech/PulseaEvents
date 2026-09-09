// Transitional tenant enforcement for legacy Admin profile creation.
// The existing signup flow inserts into profiles after auth.signUp().
// Keep that insert bound to the currently authenticated Admin's venue.
const installProfileTenantGuard = () => {
  if (typeof window === "undefined" || !window.sb || window.sb.__pulseaProfileTenantGuardInstalled) return;

  const originalFrom = window.sb.from.bind(window.sb);
  const wrap = (builder, table) => {
    if (table !== "profiles" || !builder) return builder;
    return new Proxy(builder, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target);
        if (typeof value !== "function") return value;
        if (prop === "then" || prop === "catch" || prop === "finally") return value.bind(target);
        if (prop !== "insert") return (...args) => wrap(value.apply(target, args), table);

        return (values, ...rest) => {
          const venueId = globalThis.__PULSEA_ADMIN_TENANT__?.venueId || globalThis.__PULSEA_VENUE_ID || null;
          if (!venueId) return value.call(target, values, ...rest);
          const rows = Array.isArray(values) ? values : [values];
          const rewritten = rows.map((row) => ({ ...row, venue_id: venueId }));
          return wrap(value.call(target, Array.isArray(values) ? rewritten : rewritten[0], ...rest), table);
        };
      }
    });
  };

  window.sb.from = (table) => wrap(originalFrom(table), table);
  window.sb.__pulseaProfileTenantGuardInstalled = true;
};

installProfileTenantGuard();
