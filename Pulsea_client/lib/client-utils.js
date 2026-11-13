/** @typedef {{ name?: string; date?: string; time?: string; location?: string; price_early?: string|number; price_general?: string|number; price_vip?: string|number; countdown_target?: string|null; organiser_wa?: string; dj_lineup?: Array<{name?: string; dj_name?: string; genre?: string; time?: string; time_slot?: string}> }} EventSettings */

/**
 * Escape untrusted values before inserting them into HTML.
 * @param {unknown} value
 */
export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * @param {string} ticketValue e.g. "General – R120"
 */
export function parseTicketSelection(ticketValue) {
  const ticketType = ticketValue.split(/[–-]/)[0].trim();
  const priceMatch = ticketValue.match(/R\s*(\d+)/i);
  const ticketPrice = priceMatch ? parseInt(priceMatch[1], 10) : 0;
  return { ticketType, ticketPrice };
}

/**
 * @param {EventSettings} settings
 */
function cleanPrice(value, fallback) {
  const raw = String(value ?? "").trim().replace(/^R\s*/i, "");
  if (!raw || (Number.isFinite(Number(raw)) && Number(raw) <= 0)) return fallback;
  return "R" + raw;
}

export function formatDisplayPrices(settings = {}) {
  return {
    early: cleanPrice(settings.price_early, "R80"),
    general: cleanPrice(settings.price_general, "R120"),
    vip: cleanPrice(settings.price_vip, "R200"),
  };
}

/**
 * @param {{ early: string; general: string; vip: string }} prices
 */
export function buildTicketSelectHtml(prices) {
  return (
    '<option value="">Select ticket type</option>' +
    '<option value="Early Bird – ' + escapeHtml(prices.early) + '">🔥 Early Bird – ' + escapeHtml(prices.early) + "</option>" +
    '<option value="General – ' + escapeHtml(prices.general) + '">🌊 General – ' + escapeHtml(prices.general) + "</option>" +
    '<option value="VIP – ' + escapeHtml(prices.vip) + '">👑 VIP – ' + escapeHtml(prices.vip) + "</option>"
  );
}

/**
 * @param {Array<{name?: string; dj_name?: string; genre?: string; time?: string; time_slot?: string}>} lineup
 */
export function renderLineupHtml(lineup) {
  if (!lineup.length) {
    const icons = ["🎧", "🎵", "🔊"];
    return icons
      .map(function (icon) {
        return (
          '<div class="dj-card">' +
          '<div class="dj-avatar">' + escapeHtml(icon) + "</div>" +
          '<div class="dj-name">TBA</div>' +
          '<div class="dj-genre">Coming Soon</div>' +
          '<div class="dj-time">—</div>' +
          "</div>"
        );
      })
      .join("");
  }

  const icons = ["🎧", "🎵", "🔊", "🎤", "🎶"];
  return lineup
    .map(function (dj, i) {
      const djName = dj.name || dj.dj_name || "TBA";
      const genre = dj.genre || "DJ Set";
      const time = dj.time || dj.time_slot || "Time TBA";
      return (
        '<div class="dj-card">' +
        '<div class="dj-avatar">' + escapeHtml(icons[i % icons.length]) + "</div>" +
        '<div class="dj-name">' + escapeHtml(djName) + "</div>" +
        '<div class="dj-genre">' + escapeHtml(genre) + "</div>" +
        '<div class="dj-time">' + escapeHtml(time) + "</div>" +
        "</div>"
      );
    })
    .join("");
}

/**
 * @param {Record<string, unknown>|null} data
 */
export function buildGallerySlots(data) {
  return [
    { url: data && data.img_banner, label: "Event Banner", icon: "🌊", caption: "Main Visual" },
    { url: data && data.img_flyer, label: "Event Flyer", icon: "🎟️", caption: "Flyer" },
    { url: data && data.img_gallery, label: "Gallery Photo", icon: "📸", caption: "The Vibe" },
    { url: data && data.img_slide4, label: "Gallery Photo", icon: "🥂", caption: "Moments" },
    { url: data && data.img_slide5, label: "Gallery Photo", icon: "🌙", caption: "Night Vibes" },
  ];
}

/**
 * @param {ReturnType<typeof buildGallerySlots>} slots
 */
export function renderGalleryHtml(slots) {
  const hasAny = slots.some(function (s) {
    return !!s.url;
  });
  if (!hasAny) return null;

  return slots
    .map(function (s, i) {
      if (s.url) {
        return (
          '<div class="vibe-cell' + (i === 0 ? " tall" : "") + '">' +
          '<img src="' + escapeHtml(s.url) + '" style="width:100%;height:100%;object-fit:cover;min-height:200px;border-radius:16px;" />' +
          '<div class="vibe-overlay"><span class="vibe-caption">' + escapeHtml(s.caption) + "</span></div>" +
          "</div>"
        );
      }
      return (
        '<div class="vibe-cell' + (i === 0 ? " tall" : "") + '">' +
        '<div class="vibe-placeholder">' +
        '<div class="v-icon">' + escapeHtml(s.icon) + "</div>" +
        '<div class="v-text">' + escapeHtml(s.label) + "</div>" +
        "</div>" +
        "</div>"
      );
    })
    .join("");
}

/**
 * @param {string|null|undefined} raw ISO datetime
 * @param {number} [nowMs]
 */
export function resolveCountdownTargetMs(raw, nowMs = Date.now()) {
  try {
    const eventMs = raw ? new Date(raw).getTime() : NaN;
    if (Number.isNaN(eventMs)) throw new Error("bad date");
    return eventMs;
  } catch {
    return nowMs + 30 * 86400000;
  }
}

/**
 * @param {number} diff ms until event
 */
export function formatCountdownParts(diff) {
  if (diff <= 0) {
    return { days: "00", hours: "00", mins: "00", secs: "00", expired: true };
  }
  return {
    days: String(Math.floor(diff / 86400000)).padStart(2, "0"),
    hours: String(Math.floor((diff % 86400000) / 3600000)).padStart(2, "0"),
    mins: String(Math.floor((diff % 3600000) / 60000)).padStart(2, "0"),
    secs: String(Math.floor((diff % 60000) / 1000)).padStart(2, "0"),
    expired: false,
  };
}

const TICKET_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/**
 * @param {Uint8Array} bytes
 */
export function generateTicketCode(bytes) {
  return (
    "PS" +
    Array.from(bytes)
      .map(function (b) {
        return TICKET_CHARS[b % TICKET_CHARS.length];
      })
      .join("")
  );
}

/**
 * @param {string} baseUrl
 * @param {string} code
 */
export function buildTicketUrl(baseUrl, code) {
  const venue = typeof window !== "undefined"
    ? new URLSearchParams(window.location.search).get("venue")
    : null;
  const query = "code=" + encodeURIComponent(String(code ?? ""));
  return baseUrl + "?" + query + (venue ? "&venue=" + encodeURIComponent(venue) : "");
}

/**
 * @param {string} name
 * @param {string} email
 * @param {string} ticketCode
 * @param {string} ticketType
 * @param {number} ticketPrice
 * @param {string} ticketUrl
 * @param {string} eventName
 * @param {string} venue
 */
export function buildTicketEmailHtml(name, email, ticketCode, ticketType, ticketPrice, ticketUrl, eventName, venue) {
  void email;
  const eventShort = String(eventName || "").split(" ")[0].toUpperCase();
  return (
    '<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;background:#03050e;color:#f0f2ff;padding:0;border-radius:16px;overflow:hidden;">' +
    '<div style="background:linear-gradient(135deg,rgba(0,212,255,0.15),rgba(123,97,255,0.15));padding:40px;text-align:center;border-bottom:1px solid rgba(0,212,255,0.15);">' +
    '<div style="font-size:32px;letter-spacing:10px;font-weight:900;color:#00d4ff;">' + escapeHtml(eventShort) + "</div>" +
    '<div style="font-size:11px;letter-spacing:4px;color:#6b728a;margin-top:6px;text-transform:uppercase;">Your Ticket Confirmation</div>' +
    "</div>" +
    '<div style="padding:40px;">' +
    '<p style="font-size:16px;color:#f0f2ff;margin:0 0 12px;">Dear ' + escapeHtml(name) + ",</p>" +
    '<p style="font-size:15px;color:#a0a8c0;line-height:1.8;margin:0 0 32px;">Please find below the link to your QR code and unique code for <strong style="color:#00d4ff;">' +
    escapeHtml(eventName) +
    "</strong>. Open it on your phone and present the QR code at the door for entry.</p>" +
    '<div style="text-align:center;margin-bottom:32px;">' +
    '<a href="' + escapeHtml(ticketUrl) + '" style="background:linear-gradient(135deg,#00d4ff,#7b61ff);color:#000;text-decoration:none;padding:16px 40px;border-radius:50px;font-weight:800;letter-spacing:2px;font-size:14px;text-transform:uppercase;display:inline-block;">View My Ticket &amp; QR Code 🎟️</a>' +
    "</div>" +
    '<div style="background:rgba(255,255,255,0.04);border:1px solid rgba(0,212,255,0.2);border-radius:12px;padding:24px;text-align:center;margin-bottom:32px;">' +
    '<div style="font-size:10px;letter-spacing:4px;color:#6b728a;text-transform:uppercase;margin-bottom:10px;">Your Unique Code</div>' +
    '<div style="font-size:30px;font-weight:900;letter-spacing:8px;color:#00d4ff;font-family:monospace;">' + escapeHtml(ticketCode) + "</div>" +
    '<div style="font-size:12px;color:#6b728a;margin-top:8px;">' + escapeHtml(ticketType) + " &nbsp;·&nbsp; R" + escapeHtml(ticketPrice) + "</div>" +
    "</div>" +
    '<p style="font-size:13px;color:#6b728a;line-height:1.6;text-align:center;margin-bottom:40px;">If the button above doesn\'t work, copy this link into your browser:<br/><span style="color:#00d4ff;">' +
    escapeHtml(ticketUrl) +
    "</span></p>" +
    '<div style="border-top:1px solid rgba(255,255,255,0.06);padding-top:24px;">' +
    '<p style="font-size:14px;color:#6b728a;margin:0 0 4px;">Groovy Night,</p>' +
    '<p style="font-size:15px;color:#f0f2ff;font-weight:700;margin:0;">' + escapeHtml(venue) + "</p>" +
    "</div></div>" +
    '<div style="background:rgba(0,0,0,0.3);padding:20px;text-align:center;border-top:1px solid rgba(255,255,255,0.05);">' +
    '<span style="font-size:10px;letter-spacing:3px;color:rgba(107,114,138,0.6);">POWERED BY </span><span style="font-size:10px;letter-spacing:3px;font-weight:800;color:#00d4ff;">PULSEA™</span>' +
    "</div></div>"
  );
}

/**
 * @param {string} name
 * @param {string} phone
 * @param {string} ticketCode
 * @param {string} ticketType
 * @param {number} ticketPrice
 * @param {string} ticketUrl
 * @param {string} eventName
 * @param {string} [note]
 */
export function buildWhatsAppFallbackMessage(name, phone, ticketCode, ticketType, ticketPrice, ticketUrl, eventName, note) {
  void phone;
  return (
    "🎟️ *CONFIRMED: " + String(eventName || "").toUpperCase() + "*\n\n" +
    "👤 *Guest:* " + name + "\n" +
    "🎫 *Ticket:* " + ticketType + "\n" +
    "🔑 *Code:* " + ticketCode + "\n" +
    "💰 *Paid:* R" + ticketPrice + "\n" +
    "🔗 *Your Ticket & QR Code:*\n" + ticketUrl + "\n\n" +
    "_Open the link to view & save your QR code. Show it at the door._" +
    (note ? "\n📝 " + note : "") +
    "\n\n*PULSEA™*"
  );
}

/**
 * @param {"wa"|"email"} method
 * @param {boolean} emailOk
 * @param {string} email
 * @param {string} ticketCode
 * @param {string} ticketUrl
 * @param {string} eventName
 */
export function buildSuccessMessageHtml(method, emailOk, email, ticketCode, ticketUrl, eventName) {
  if (method === "email") {
    if (emailOk) {
      return (
        "Your ticket & QR code has been sent to <strong style=\"color:#00d4ff\">" + escapeHtml(email) + "</strong>.<br>" +
        "Check your inbox (and spam just in case).<br><br>" +
        "See you at " + escapeHtml(eventName) + "! 💦🎶"
      );
    }
    return (
      "⚠️ Email delivery had an issue. Your ticket code is:<br>" +
      '<strong style="color:#00d4ff;font-family:monospace;letter-spacing:4px">' + escapeHtml(ticketCode) + "</strong><br><br>" +
      '<a href="' + escapeHtml(ticketUrl) + '" target="_blank" style="color:#00d4ff">Tap here to view your QR code 🎟️</a><br><br>' +
      "Screenshot this or save the link. Show QR at the door."
    );
  }
  return (
    "Your ticket & QR code is on its way to your WhatsApp.<br><br>" +
    "See you at " + escapeHtml(eventName) + "! 💦🎶"
  );
}

/**
 * @param {EventSettings} settings
 */
export function applySettingsLabels(settings = {}) {
  const name = settings.name || "SPLASH";
  return {
    title: name + " — Tickets",
    logoText: name.split(" ")[0].toUpperCase(),
    heroTag: "🌊 " + name,
    heroTitle: name.toUpperCase(),
    heroSub: name + " · " + (settings.location || "Venue TBA"),
    footerSub: settings.location ? name + " · " + settings.location : null,
  };
}
