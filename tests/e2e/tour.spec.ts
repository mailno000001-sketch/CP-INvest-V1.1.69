import { test, expect } from "@playwright/test";
import { clearTour, tourCompletedAt } from "./helpers";

test.beforeAll(async ({ request }) => {
  await clearTour(request);
});

test("a fresh visitor sees the 5-step tour and can finish it", async ({ page, request }) => {
  await page.goto("/");
  const tour = page.getByRole("dialog", { name: "First-run tour" });
  await expect(tour).toBeVisible();
  await expect(tour.getByText("Step 1 of 5")).toBeVisible();

  for (let step = 2; step <= 5; step++) {
    await tour.getByRole("button", { name: "Next" }).click();
    await expect(tour.getByText(`Step ${step} of 5`)).toBeVisible();
  }
  await tour.getByRole("button", { name: "Finish tour" }).click();
  await expect(tour).toBeHidden();
  await expect
    .poll(async () => tourCompletedAt(request), { timeout: 10_000 })
    .not.toBeNull();
});

test("finishing persists completion server-side and survives a reload", async ({ page, request }) => {
  const completedAt = await tourCompletedAt(request);
  expect(completedAt).not.toBeNull();

  await page.goto("/");
  await page.waitForTimeout(1_500);
  await expect(page.getByRole("dialog", { name: "First-run tour" })).toHaveCount(0);
});

test("a cleared tour reappears for the next fresh visitor", async ({ page, request }) => {
  await clearTour(request);
  await page.goto("/");
  const tour = page.getByRole("dialog", { name: "First-run tour" });
  await expect(tour).toBeVisible();
  await expect(tour.getByText("Step 1 of 5")).toBeVisible();
});

test("pressing Escape skips the tour and still records completion", async ({ page, request }) => {
  await page.goto("/");
  const tour = page.getByRole("dialog", { name: "First-run tour" });
  await expect(tour).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tour).toBeHidden();

  await expect
    .poll(async () => tourCompletedAt(request), { timeout: 10_000 })
    .not.toBeNull();
  const mirror = await page.evaluate(() => window.localStorage.getItem("cc-tour-completed"));
  expect(mirror).toBe("1");
});
