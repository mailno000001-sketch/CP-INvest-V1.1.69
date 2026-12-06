import { test, expect } from "@playwright/test";
import { completeTour } from "./helpers";

test.beforeAll(async ({ request }) => {
  await completeTour(request);
});

test("the watchlist Reports button opens the report shelf dialog", async ({ page }) => {
  await page.goto("/#/watch");
  const reportsButton = page.getByRole("button", { name: "Reports", exact: true });
  await expect(reportsButton).toBeVisible({ timeout: 60_000 });
  await reportsButton.click();
  await expect(page.getByRole("dialog", { name: "PDF reports" })).toBeVisible();
});

test("the screener PDF export triggers a browser download", async ({ page }) => {
  await page.goto("/#/screener");
  const exportPdf = page.getByRole("button", { name: /Save the current filtered \+ sorted rows.*as a PDF/ });
  await expect(exportPdf).toBeVisible({ timeout: 60_000 });

  const downloadPromise = page.waitForEvent("download");
  await exportPdf.click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.pdf$/i);
});
