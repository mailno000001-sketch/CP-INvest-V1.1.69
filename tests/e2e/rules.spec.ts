import { test, expect } from "@playwright/test";
import { completeTour, relianceCompany } from "./helpers";

test.beforeAll(async ({ request }) => {
  await completeTour(request);
});

test("the investor-rules panel shows at least one master rule set", async ({ page, request }) => {
  const rel = await relianceCompany(request);
  await page.goto(`/#/company/${encodeURIComponent(rel.id)}`);
  const panel = page.locator("#investor-rules");
  await expect(panel).toBeVisible({ timeout: 60_000 });

  const masters = panel.getByText(/Peter Lynch|Saurabh Mukherjea/);
  await expect(masters.first()).toBeVisible({ timeout: 30_000 });
});

test("the dossier rule panel renders scores or honest placeholders", async ({ page, request }) => {
  const rel = await relianceCompany(request);
  await page.goto(`/#/company/${encodeURIComponent(rel.id)}`);
  const panel = page.locator("#investor-rules");
  await expect(panel).toBeVisible({ timeout: 60_000 });
  const text = await panel.innerText();
  expect(text.length).toBeGreaterThan(40);
  expect(text).toMatch(/Lynch|Mukherjea|MASTERS/i);
});
