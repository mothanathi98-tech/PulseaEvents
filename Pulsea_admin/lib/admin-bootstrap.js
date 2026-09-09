import * as utils from "./admin-utils.js";
import * as tenant from "./admin-tenant.js";
import "./admin-profile-tenancy.js";

Object.assign(window, utils, tenant);
export { utils, tenant };
export default { ...utils, ...tenant };

let authListenerInstalled = false;

const syncTenantFromSession = (session) => {
  const userId = session?.user?.id || null;
  if (!userId) {
    tenant.clearAdminTenant();
    return;
  }
  tenant.resolveAdminTenant(window.sb, userId).catch((error) => {
    console.error("PULSEA Admin tenant resolution failed:", error);
    tenant.clearAdminTenant();
  });
};

const installAuthTenantSync = () => {
  if (authListenerInstalled || !window.sb?.auth?.onAuthStateChange) return;
  authListenerInstalled = true;
  window.sb.auth.onAuthStateChange((_event, session) => syncTenantFromSession(session));
};

if (window.sb?.auth?.onAuthStateChange) {
  installAuthTenantSync();
} else {
  window.addEventListener("pulsea:supabase-ready", installAuthTenantSync, { once: true });
  window.addEventListener("DOMContentLoaded", installAuthTenantSync, { once: true });
}
