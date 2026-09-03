/**
 * @param {"success"|"error"} type
 */
export function flashClassForType(type) {
  return type === "success" ? "flash-success" : "flash-error";
}

/**
 * @param {{ checked_in?: boolean; name?: string; ticket_type?: string; plus_ones?: number }|null|undefined} data
 */
export function formatScanSuccessHtml(data) {
  if (!data) {
    return { html: "❌ Invalid Ticket", tone: "error" };
  }

  if (data.checked_in) {
    return {
      html:
        "⚠️ Already Checked In<br><br>" +
        "<b>" + data.name + "</b><br>" +
        "Ticket: " + data.ticket_type + "<br>" +
        "Extras: " + (data.plus_ones || 0),
      tone: "error",
    };
  }

  return {
    html:
      "✅ ENTRY APPROVED<br><br>" +
      "<b>" + data.name + "</b><br>" +
      "Ticket: " + data.ticket_type + "<br>" +
      "Extras: " + (data.plus_ones || 0),
    tone: "success",
  };
}

/**
 * @param {number|null|undefined} count
 */
export function formatCheckedInCounter(count) {
  return "Checked in: " + (count || 0);
}
