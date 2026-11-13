// @vitest-environment node
import { describe, expect, it } from "vitest";
import { buildReferralTemplateBody } from "../_shared/referral-template.ts";

describe("Verified referral notification", () => {
  it("builds the WhatsApp template with the friend, event, voucher and Fast Pass", () => {
    const body = buildReferralTemplateBody({
      friendName: "Guest B",
      eventName: "Friday Rooftop",
      voucherCode: "PUL-ABC123",
    });

    expect(body.messaging_product).toBe("whatsapp");
    expect(body.type).toBe("template");
    expect(body.template.name).toBe("pulsea_referral_reward");
    expect(body.template.components[0].parameters).toEqual([
      { type: "text", text: "Guest B" },
      { type: "text", text: "Friday Rooftop" },
      { type: "text", text: "PUL-ABC123" },
      { type: "text", text: "Skip-the-Queue Fast Pass" },
    ]);
  });

  it("does not allow HTML injection in notification template parameters", () => {
    const body = buildReferralTemplateBody({
      friendName: "<script>alert(1)</script>",
      eventName: "<img src=x onerror=alert(1)>",
      voucherCode: "<b>code</b>",
    });
    const params = body.template.components[0].parameters;
    expect(params.every((parameter) => !/[<>]/.test(parameter.text))).toBe(true);
  });
});
