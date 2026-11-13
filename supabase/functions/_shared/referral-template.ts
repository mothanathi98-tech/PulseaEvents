const safeText = (value: unknown, max = 160) =>
  String(value ?? "").replace(/[<>]/g, "").slice(0, max);

export function buildReferralTemplateBody(params: {
  friendName: string;
  eventName: string;
  voucherCode: string;
}) {
  return {
    messaging_product: "whatsapp",
    type: "template",
    template: {
      name: "pulsea_referral_reward",
      language: { code: "en" },
      components: [{
        type: "body",
        parameters: [
          { type: "text", text: safeText(params.friendName) },
          { type: "text", text: safeText(params.eventName) },
          { type: "text", text: safeText(params.voucherCode, 40) },
          { type: "text", text: "Skip-the-Queue Fast Pass" },
        ],
      }],
    },
  };
}
