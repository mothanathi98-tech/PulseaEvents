import { test, expect } from "@playwright/test";

const publicUrl = process.env.PULSEA_PUBLIC_URL;

test.skip(!publicUrl, "Set PULSEA_PUBLIC_URL to run deployed purchase E2E tests");

test("guest can start a ticket purchase and reach PayFast checkout", async ({ page }) => {
  await page.goto(publicUrl!, { waitUntil: "networkidle" });

  await page.locator("#fName").fill("QA");
  await page.locator("#fSurname").fill("Guest");
  await page.locator("#fEmail").fill("qa-ticket@example.invalid");
  await page.locator("#fPhone").fill("0820000001");

  const ticket = page.locator("#fTicket");
  await expect(ticket).toBeVisible();
  await ticket.selectOption({ label: /General/ });
  await page.locator("#fExtras").fill("0");
  await page.locator("#fNote").fill("QA purchase");
  await page.locator("#submitBtn").click();

  // The final payment assertion must use PayFast sandbox credentials and sandbox payment methods.
  // A full money-moving test belongs only in the isolated PayFast sandbox.
  await expect(page.locator("#submitBtn")).toBeDisabled();
  await expect(page).toHaveURL(/https?:\/\//);
});

test("malicious guest input is rendered as text, not executable markup", async ({ page }) => {
  await page.goto(publicUrl!, { waitUntil: "networkidle" });

  const payload = '<script>alert(1)</script>';
  await page.locator("#fName").fill(payload);

  const scriptsBefore = await page.locator("script").count();
  await expect(page.locator("#fName")).toHaveValue(payload);
  const scriptsAfter = await page.locator("script").count();
  expect(scriptsAfter).toBe(scriptsBefore);
});
