import { describe, expect, it } from "vitest";
import {
  esc,
  generateCode,
  shouldShowHttpsWarning,
  validateImageFile,
  previewElementSuffix,
  imageFieldForSlot,
  computeAnalytics,
  countRecentCheckIns,
  buildHourlyBuckets,
  buildScanResultSummary,
  tabsForRole,
  hasRequiredRole,
  validatePassword,
  validateLoginFields,
  canAddDj,
} from "../lib/admin-utils.js";
import {
  flashClassForType,
  formatScanSuccessHtml,
  formatCheckedInCounter,
} from "../lib/scanner-utils.js";

describe("esc", () => {
  it("escapes HTML-sensitive characters", () => {
    expect(esc(`<script>alert("x")</script>`)).toBe(
      "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;",
    );
  });

  it("handles empty values", () => {
    expect(esc("")).toBe("");
    expect(esc(null)).toBe("");
    expect(esc(undefined)).toBe("");
  });

  it("does not leave angle brackets unescaped", () => {
    expect(esc("<img src=x onerror=alert(1)>")).not.toContain("<img");
  });
});

describe("generateCode", () => {
  it("adds the PS prefix", () => {
    expect(generateCode(new Uint8Array([0, 1, 2]))).toMatch(/^PS/);
  });

  it("is deterministic for the same bytes", () => {
    const bytes = new Uint8Array([1, 2, 3, 4]);
    expect(generateCode(bytes)).toBe(generateCode(bytes));
  });

  it("does not generate forbidden ambiguous characters", () => {
    const result = generateCode(new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]));
    expect(result).not.toMatch(/[ILO10]/);
  });
});

describe("shouldShowHttpsWarning", () => {
  it("does not warn on HTTPS", () => {
    expect(shouldShowHttpsWarning("https:", "example.com")).toBe(false);
  });

  it("does not warn on localhost", () => {
    expect(shouldShowHttpsWarning("http:", "localhost")).toBe(false);
    expect(shouldShowHttpsWarning("http:", "127.0.0.1")).toBe(false);
  });

  it("warns on insecure remote HTTP", () => {
    expect(shouldShowHttpsWarning("http:", "example.com")).toBe(true);
  });
});

describe("validateImageFile", () => {
  it("accepts JPEG, PNG, and WebP under the size limit", () => {
    expect(validateImageFile({ type: "image/jpeg", size: 1000 })).toEqual({ ok: true });
    expect(validateImageFile({ type: "image/png", size: 1000 })).toEqual({ ok: true });
    expect(validateImageFile({ type: "image/webp", size: 1000 })).toEqual({ ok: true });
  });

  it("rejects missing files", () => {
    expect(validateImageFile(null)).toEqual({ ok: false, error: "no_file" });
    expect(validateImageFile(undefined)).toEqual({ ok: false, error: "no_file" });
  });

  it("rejects unsupported MIME types", () => {
    expect(validateImageFile({ type: "text/html", size: 1000 })).toEqual({
      ok: false,
      error: "invalid_type",
    });
  });

  it("rejects files larger than 100 MB", () => {
    expect(
      validateImageFile({
        type: "image/jpeg",
        size: 100 * 1024 * 1024 + 1,
      }),
    ).toEqual({ ok: false, error: "too_large" });
  });

  it("accepts exactly 100 MB", () => {
    expect(
      validateImageFile({
        type: "image/jpeg",
        size: 100 * 1024 * 1024,
      }),
    ).toEqual({ ok: true });
  });
});

describe("previewElementSuffix", () => {
  it("maps known slots", () => {
    expect(previewElementSuffix("banner")).toBe("Banner");
    expect(previewElementSuffix("flyer")).toBe("Flyer");
    expect(previewElementSuffix("gallery")).toBe("Gallery");
    expect(previewElementSuffix("slide4")).toBe("Slide4");
    expect(previewElementSuffix("slide5")).toBe("Slide5");
  });

  it("capitalizes unknown slots", () => {
    expect(previewElementSuffix("thumbnail")).toBe("Thumbnail");
  });
});

describe("imageFieldForSlot", () => {
  it("maps known slots to database fields", () => {
    expect(imageFieldForSlot("banner")).toBe("img_banner");
    expect(imageFieldForSlot("flyer")).toBe("img_flyer");
    expect(imageFieldForSlot("gallery")).toBe("img_gallery");
    expect(imageFieldForSlot("slide4")).toBe("img_slide4");
    expect(imageFieldForSlot("slide5")).toBe("img_slide5");
  });

  it("falls back for unknown slots", () => {
    expect(imageFieldForSlot("hero")).toBe("img_hero");
  });
});

describe("computeAnalytics", () => {
  const guests = [
    { checked_in: true, plus_ones: 2, ticket_type: "General" },
    { checked_in: false, plus_ones: 0, ticket_type: "VIP" },
    { checked_in: true, plus_ones: 1, ticket_type: "General" },
  ];

  const prices = {
    General: 120,
    VIP: 200,
  };

  it("calculates totals and attendance", () => {
    const result = computeAnalytics(guests, prices);

    expect(result.total).toBe(6);
    expect(result.inTotal).toBe(5);
    expect(result.attendancePct).toBe(83);
    expect(result.byType).toEqual({
      General: 2,
      VIP: 1,
    });
  });

  it("calculates revenue", () => {
    const result = computeAnalytics(guests, prices);

    expect(result.revenue).toBe(440);
    expect(result.checkedRevenue).toBe(240);
    expect(result.revenueOutside).toBe(200);
  });

  it("handles an empty guest list", () => {
    const result = computeAnalytics([], prices);

    expect(result.total).toBe(0);
    expect(result.inTotal).toBe(0);
    expect(result.revenue).toBe(0);
    expect(result.attendancePct).toBe(0);
  });

  it("treats missing guest arrays as empty", () => {
    const result = computeAnalytics(undefined, prices);

    expect(result.total).toBe(0);
    expect(result.byType).toEqual({});
  });
});

describe("countRecentCheckIns", () => {
  const now = Date.parse("2026-08-17T10:00:00.000Z");

  it("counts check-ins inside the last 30 minutes", () => {
    const inside = [
      { checked_in_at: "2026-08-17T09:45:00.000Z" },
      { checked_in_at: "2026-08-17T09:31:00.000Z" },
      { checked_in_at: "2026-08-17T09:20:00.000Z" },
      {},
    ];

    expect(countRecentCheckIns(inside, now)).toBe(2);
  });
});

describe("buildHourlyBuckets", () => {
  it("creates eight hourly buckets", () => {
    const result = buildHourlyBuckets([], Date.parse("2026-08-17T10:30:00.000Z"));

    expect(result.hourBuckets).toHaveLength(8);
    expect(result.maxBucket).toBe(1);
  });

  it("counts check-ins into matching hours", () => {
    const inside = [
      { checked_in_at: "2026-08-17T10:05:00.000Z" },
      { checked_in_at: "2026-08-17T09:10:00.000Z" },
    ];

    const result = buildHourlyBuckets(
      inside,
      Date.parse("2026-08-17T10:30:00.000Z"),
    );

    expect(result.hourBuckets.reduce((sum, b) => sum + b.count, 0)).toBe(2);
    expect(result.maxBucket).toBe(1);
  });
});

describe("buildScanResultSummary", () => {
  it("returns not-found for a missing guest", () => {
    expect(buildScanResultSummary(null, "PS123")).toEqual({
      found: false,
      code: "PS123",
    });
  });

  it("builds a successful summary", () => {
    expect(
      buildScanResultSummary(
        {
          checked_in: false,
          name: "Lebo",
          ticket_type: "VIP",
          code: "PSABC",
          plus_ones: 2,
        },
        "PSfallback",
      ),
    ).toEqual({
      found: true,
      alreadyCheckedIn: false,
      name: "Lebo",
      ticketType: "VIP",
      code: "PSABC",
      plusOnes: 2,
    });
  });

  it("detects an already checked-in guest", () => {
    const result = buildScanResultSummary(
      { checked_in: true, name: "A", ticket_type: "General" },
      "PS1",
    );

    expect(result.alreadyCheckedIn).toBe(true);
  });
});

describe("tabsForRole and hasRequiredRole", () => {
  it("limits security users to scanner by default", () => {
    expect(tabsForRole("security")).toEqual(["scanner"]);
  });

  it("gives owners the full owner tab set", () => {
    expect(tabsForRole("owner")).toEqual([
      "guests",
      "scanner",
      "analytics",
      "settings",
    ]);
  });

  it("supports custom tab sets", () => {
    expect(tabsForRole("security", ["a", "b"], ["scanner"])).toEqual(["scanner"]);
  });

  it("requires exact role matches", () => {
    expect(hasRequiredRole("security", "security")).toBe(true);
    expect(hasRequiredRole("security", "owner")).toBe(false);
    expect(hasRequiredRole("SECURITY", "security")).toBe(false);
    expect(hasRequiredRole("", "security")).toBe(false);
  });
});

describe("validatePassword", () => {
  it("rejects empty passwords", () => {
    expect(validatePassword("")).toEqual({ ok: false, error: "empty" });
  });

  it("rejects passwords shorter than eight characters", () => {
    expect(validatePassword("1234567")).toEqual({
      ok: false,
      error: "too_short",
    });
  });

  it("accepts eight characters", () => {
    expect(validatePassword("12345678")).toEqual({ ok: true });
  });
});

describe("validateLoginFields", () => {
  it("accepts two non-empty fields", () => {
    expect(validateLoginFields("a@test.com", "password")).toEqual({ ok: true });
  });

  it("rejects missing email", () => {
    expect(validateLoginFields("", "password")).toEqual({
      ok: false,
      error: "missing_fields",
    });
  });

  it("rejects missing password", () => {
    expect(validateLoginFields("a@test.com", "")).toEqual({
      ok: false,
      error: "missing_fields",
    });
  });
});

describe("canAddDj", () => {
  it("accepts a valid DJ when below the limit", () => {
    expect(canAddDj("DJ Fresh", [])).toEqual({ ok: true });
  });

  it("rejects blank names", () => {
    expect(canAddDj("   ", [])).toEqual({
      ok: false,
      error: "missing_name",
    });
  });

  it("rejects the 51st DJ", () => {
    const lineup = Array.from({ length: 50 }, (_, i) => ({
      name: `DJ ${i}`,
      time: "20:00",
    }));

    expect(canAddDj("DJ 51", lineup)).toEqual({
      ok: false,
      error: "max_reached",
    });
  });
});

describe("scanner formatting", () => {
  it("maps success and error classes", () => {
    expect(flashClassForType("success")).toBe("flash-success");
    expect(flashClassForType("error")).toBe("flash-error");
  });

  it("formats invalid tickets as errors", () => {
    expect(formatScanSuccessHtml(null)).toEqual({
      html: "❌ Invalid Ticket",
      tone: "error",
    });
  });

  it("formats valid tickets as approved", () => {
    const result = formatScanSuccessHtml({
      checked_in: false,
      name: "Lebo",
      ticket_type: "General",
      plus_ones: 2,
    });

    expect(result.tone).toBe("success");
    expect(result.html).toContain("ENTRY APPROVED");
    expect(result.html).toContain("Lebo");
    expect(result.html).toContain("Extras: 2");
  });

  it("formats already checked-in tickets as errors", () => {
    const result = formatScanSuccessHtml({
      checked_in: true,
      name: "Lebo",
      ticket_type: "General",
      plus_ones: 2,
    });

    expect(result.tone).toBe("error");
    expect(result.html).toContain("Already Checked In");
  });

  it("formats missing counts as zero", () => {
    expect(formatCheckedInCounter(undefined)).toBe("Checked in: 0");
    expect(formatCheckedInCounter(0)).toBe("Checked in: 0");
    expect(formatCheckedInCounter(5)).toBe("Checked in: 5");
  });

  it("currently exposes unescaped scanner data", () => {
    const result = formatScanSuccessHtml({
      checked_in: false,
      name: "<img src=x onerror=alert(1)>",
      ticket_type: "General",
      plus_ones: 0,
    });

    expect(result.html).toContain("<img src=x onerror=alert(1)>");
  });
});
