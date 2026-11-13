export interface WhatsAppPayload {
  phone: string;
  name: string;
  code: string;
  ticket_url?: string;
  ticket_type: string;
  event_name: string;
  price?: string | number;
  plus_ones?: number;
  payment_ref?: string;
  reference?: string;
  reward_unlocked?: boolean;
  reward_types?: string[];
  referral_link?: string;
}

export function normalizeDisplayPrice(price: string | number | undefined | null): string {
  if (price === undefined || price === null || price === "") return "";
  const priceStr = String(price);
  const match = priceStr.match(/R\s*(\d+)/i);
  if (match) return "R" + match[1];
  if (!Number.isNaN(Number(priceStr))) return "R" + priceStr;
  return priceStr;
}

export function buildWhatsAppMessage(body: WhatsAppPayload): string {
  const { name, code, ticket_url, ticket_type, event_name, price, plus_ones } = body;
  const displayPrice = normalizeDisplayPrice(price);
  const extras = plus_ones && plus_ones > 0 ? "\n👥 *Plus Ones:* " + plus_ones : "";
  const priceStr = displayPrice ? "\n💰 *Paid:* " + displayPrice : "";
  const linkStr = ticket_url ? "\n\n🔗 *Your Ticket & QR Code:*\n" + ticket_url : "";
  const rewardTypes = Array.isArray(body.reward_types) ? body.reward_types : [];
  const rewardLabels: Record<string, string> = {
    FREE_WELCOME_DRINK: "Free Welcome Drink — show this at the bar",
    SKIP_THE_QUEUE: "Skip-the-Queue Fast Pass",
    VIP_WRISTBAND: "VIP Wristband",
    NEXT_EVENT_DISCOUNT: "Next Event Discount",
  };
  const rewardSection = body.reward_unlocked && rewardTypes.length
    ? "\n\n🎁 *UNLOCKED PERK*\n" + rewardTypes.map(type => rewardLabels[type] || type.replaceAll("_", " ")).join("\n")
    : "";
  const arrivalPrompt = "\n\n⏱️ Arrive within the first 60 minutes after doors open to unlock an on-site arrival perk.";
  const referralSection = body.referral_link
    ? "\n\n🤝 *Invite a friend:* " + body.referral_link +
      "\nThey get R20 off. You earn 100 Pulsea Points after their paid booking."
    : "";

  return (
    "🎟️ *TICKET CONFIRMED — " + (event_name || "PULSEA").toUpperCase() + "*\n\n" +
    "👤 *Name:* " + name + "\n" +
    "🎫 *Ticket Type:* " + (ticket_type || "General") + "\n" +
    "🔑 *Your Code:* " + code +
    priceStr + extras + linkStr + rewardSection + arrivalPrompt + referralSection +
    "\n\n_Screenshot this message or open the link above to view your QR code. Show it at the door._\n\n" +
    "*Powered by PULSEA™*"
  );
}
