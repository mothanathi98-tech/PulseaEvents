import * as utils from "./client-utils.js";
import { resolvePublicTenant, getVenueSlug } from "./tenant-router.js";

Object.assign(window, utils);

// ── MULTI-TENANT RESOLUTION ──────────────────────────────────────────────
// This resolves the real venue from the URL and exposes it before
// loadSplashData() runs (index.html waits on window.__PULSEA_TENANT_READY
// on DOMContentLoaded, which fires after this module script finishes).
window.__PULSEA_TENANT = null;
window.__PULSEA_TENANT_READY = (async () => {
  try {
    var supaClient = window.sb || window.supabase.createClient(
      "https://zmtowqobvcrghtnuossz.supabase.co",
      "sb_publishable_lccbyRTnve25INEuybQrGQ_WuWvQhFC"
    );
    if (!getVenueSlug()) {
      window.__PULSEA_TENANT = null;
      return null;
    }
    var tenant = await resolvePublicTenant(supaClient);
    window.__PULSEA_TENANT = tenant;
    return tenant;
  } catch (err) {
    console.warn("PULSEA: tenant resolution failed —", err && err.message);
    window.__PULSEA_TENANT = null;
    return null;
  }
})();

export default utils;