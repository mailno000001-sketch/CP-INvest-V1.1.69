import { readFile } from "node:fs/promises";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { completeTour } from "./helpers";

test.beforeAll(async ({ request }) => {
  await completeTour(request);
});

test("the seeded RELIANCE demo tape lists through the companies API", async ({ request }) => {
  const res = await request.get("/api/companies");
  expect(res.ok()).toBeTruthy();
  const d = (await res.json()) as { companies?: { ticker: string; name: string }[] };
  const rel = (d.companies ?? []).find((c) => c.ticker === "RELIANCE");
  expect(rel).toBeTruthy();
  expect(rel?.name).toContain("Reliance");
});

test("a broker holdings CSV imports through the app's own import API", async ({ request }) => {
  const csv = await readFile(path.join(__dirname, "fixtures", "reliance.csv"), "utf8");
  const res = await request.post("/api/portfolios/import", { data: { csv, broker: "auto" } });
  expect(res.ok()).toBeTruthy();
  const d = (await res.json()) as {
    added?: number;
    updated?: number;
    tickers?: string[];
    detectedBroker?: string;
    skippedRows?: { symbol: string; reason: string }[];
    error?: string;
  };
  expect(d.error).toBeUndefined();
  expect(d.detectedBroker).toBe("zerodha");
  expect(d.tickers).toContain("RELIANCE");
  expect((d.added ?? 0) + (d.updated ?? 0)).toBeGreaterThanOrEqual(1);
});

test("the screener view shows the seeded row", async ({ page }) => {
  await page.goto("/#/screener");
  await expect(page.getByText("RELIANCE", { exact: true }).first()).toBeVisible({ timeout: 30_000 });
});

test("the fetch-all wiring is present and stays unconfirmed (offline lane)", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Open settings" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  await dialog.getByRole("tab", { name: "Data" }).click();

  await expect(dialog.getByText("FETCH ALL DATA").first()).toBeVisible();
  const armButton = dialog.getByRole("button", { name: "Fetch all data", exact: true });
  await expect(armButton).toBeEnabled();
  await armButton.click();

  await expect(dialog.getByRole("button", { name: "Yes — fetch all data", exact: true })).toBeVisible();
  const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });
  await expect(cancel).toBeVisible();
  await cancel.click();

  await expect(dialog.getByRole("button", { name: "Yes — fetch all data", exact: true })).toHaveCount(0);
  await expect(armButton).toBeVisible();
});

test("opening the seeded screener row navigates to its dossier", async ({ page }) => {
  await page.goto("/#/screener");
  const row = page.getByRole("button", { name: "Open Reliance Industries Ltd detail" });
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.click();
  await expect(page).toHaveURL(/#\/company\//);
});
