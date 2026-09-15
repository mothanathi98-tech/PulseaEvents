const STARTUP_TIMEOUT_MS = 10000;
const SUPABASE_CDN = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.116.0/dist/umd/supabase.js";

function setStartupError(message, error) {
  console.error("PULSEA Admin startup error:", error || message);
  const loader = document.getElementById("loadingScreen");
  if (!loader) return;

  const text = loader.querySelector(".loader-text");
  if (text) text.textContent = message;

  const spinner = loader.querySelector(".loader");
  if (spinner) spinner.style.display = "none";
}

function loadSupabaseFallback() {
  return new Promise((resolve, reject) => {
    if (window.supabase?.createClient) {
      resolve(window.supabase);
      return;
    }

    const existing = document.querySelector('script[data-pulsea-supabase-fallback="true"]');
    if (existing) {
      existing.addEventListener("load", () => resolve(window.supabase));
      existing.addEventListener("error", () => reject(new Error("Supabase CDN fallback failed to load")));
      return;
    }

    const script = document.createElement("script");
    script.src = SUPABASE_CDN;
    script.dataset.pulseaSupabaseFallback = "true";
    script.async = false;
    script.onload = () => {
      if (window.supabase?.createClient) resolve(window.supabase);
      else reject(new Error("Supabase loaded but createClient is unavailable"));
    };
    script.onerror = () => reject(new Error("Supabase CDN fallback failed to load"));
    document.head.appendChild(script);
  });
}

async function bootstrapAdmin() {
  const timeout = new Promise((_, reject) =>
    setTimeout(() => reject(new Error("Admin bootstrap timeout")), STARTUP_TIMEOUT_MS)
  );

  try {
    await Promise.race([loadSupabaseFallback(), timeout]);

    if (!window.supabase?.createClient) {
      throw new Error("Supabase client is unavailable");
    }

    const utils = await import("./admin-utils.js");
    Object.assign(window, utils);

    window.__PULSEA_ADMIN_BOOTSTRAPPED = true;
    window.dispatchEvent(new CustomEvent("pulsea:admin-bootstrap-ready"));
    console.info("PULSEA Admin bootstrap ready");
    return utils;
  } catch (error) {
    window.__PULSEA_ADMIN_BOOTSTRAP_ERROR = error;
    setStartupError("ADMIN STARTUP FAILED — REFRESH TO RETRY", error);
    window.dispatchEvent(new CustomEvent("pulsea:admin-bootstrap-error", { detail: error }));
    return null;
  }
}

window.addEventListener("error", (event) => {
  console.error("PULSEA Admin uncaught error:", event.error || event.message);
});

window.addEventListener("unhandledrejection", (event) => {
  console.error("PULSEA Admin unhandled rejection:", event.reason);
});

const bootstrapResult = await bootstrapAdmin();
export default bootstrapResult;