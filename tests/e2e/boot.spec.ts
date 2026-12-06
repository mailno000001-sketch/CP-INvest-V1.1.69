import { test, expect } from "@playwright/test";

test("the terminal boots into its honest state with no page errors", async ({ page }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));

  const response = await page.goto("/");
  expect(response?.status()).toBeLessThan(400);

  await expect(page).toHaveTitle(/CP INvest/);
  await expect(page.locator("#cc-main")).toBeVisible();
  await expect(page.locator('nav[aria-label="Terminal views"]')).toBeVisible();
  await expect(page.locator('[aria-label="Data freshness"]')).toBeVisible();

  expect(pageErrors).toEqual([]);
});

test("the boot page is reachable as a document with the terminal shell", async ({ page }) => {
  const response = await page.goto("/");
  expect(response?.status()).toBe(200);
  const hasMain = await page.locator("#cc-main").count();
  expect(hasMain).toBeGreaterThan(0);
});
