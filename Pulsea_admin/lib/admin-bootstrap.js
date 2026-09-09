import * as utils from "./admin-utils.js";
import * as tenant from "./admin-tenant.js";
import "./admin-profile-tenancy.js";

Object.assign(window, utils, tenant);
export { utils, tenant };
export default { ...utils, ...tenant };

// Keep the authoritative tenant context synchronized with Auth lifecycle.
// The existing UI bridge remains temporarily for compatibility; this context
// is the source of truth that the UI migration will consume next.
const syncTenantFromSession = (session) => {
  const userId = session?.user?.id || null;
  if (!userId) {
    tenant.clearAdminTenant();
    return;
  }
  setTimeout(() => {
    tenant.resolveAdminTenant(window.sb, userId).catch((error) => {
      console.error("PULSEA Admin tenant resolution failed:", error);
      tenant.clearAdminTenant();
    });
  }, 0);
};

if (typeof window.sb !== "undefined" && window.sb?.auth?.onAuthStateChange) {
  window.sb.auth.onAuthStateChange((_event, session) => syncTenantFromSession(session));
}
