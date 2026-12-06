import { test, expect } from "@playwright/test";
import { completeTour, relianceCompany } from "./helpers";

test.beforeAll(async ({ request }) => {
  await completeTour(request);
});

test("the dossier renders the Stock card section", async ({ page, request }) => {
  const rel = await relianceCompany(request);
  await page.goto(`/#/company/${encodeURIComponent(rel.id)}`);
  const stockCard = page.locator("#final-card");
  await expect(stockCard).toBeVisible({ timeout: 60_000 });
  await expect(stockCard.getByText(/Stock card/i)).toBeVisible();
});

test("the dossier renders the Investor rules section", async ({ page, request }) => {
  const rel = await relianceCompany(request);
  await page.goto(`/#/company/${encodeURIComponent(rel.id)}`);
  await expect(page.locator("#investor-rules")).toBeVisible({ timeout: 60_000 });
});
