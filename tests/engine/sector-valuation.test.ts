import { afterAll, describe, expect, mock, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import {
  computeSectorValuation,
  isThinSample,
  SECTOR_VALUATION_THIN_SAMPLE,
  type SectorValuationInput,
} from "../../src/lib/engine/sector-valuation";

const row = (sector: string, fy: number, histPe: number | null, histPb: number | null): SectorValuationInput => ({ sector, fy, histPe, histPb });

describe("computeSectorValuation — the pure grouping kernel", () => {
  test("empty input → empty output (no sectors invented)", () => {
    expect(computeSectorValuation([])).toEqual([]);
  });

  test("odd N → the middle value (hand-computed)", () => {

    const out = computeSectorValuation([
      row("IT", 2024, 10, null),
      row("IT", 2024, 30, null),
      row("IT", 2024, 20, 2),
    ]);
    expect(out).toEqual([{ sector: "IT", fy: 2024, medianPe: 20, medianPb: 2, companies: 3 }]);
  });

  test("even N → the mean of the two middle values (hand-computed)", () => {
    const out = computeSectorValuation([
      row("Energy", 2023, 10, null),
      row("Energy", 2023, 20, null),
      row("Energy", 2023, 30, null),
      row("Energy", 2023, 40, null),
    ]);
    expect(out).toEqual([{ sector: "Energy", fy: 2023, medianPe: 25, medianPb: null, companies: 4 }]);

    const two = computeSectorValuation([row("Energy", 2023, 10, null), row("Energy", 2023, 21, null)]);
    expect(two[0].medianPe).toBe(15.5);
  });

  test("null exclusion: each median sees only its own non-null marks; companies = rows with ANY mark", () => {
    const out = computeSectorValuation([
      row("Pharma", 2024, 10, null),
      row("Pharma", 2024, null, 2),
      row("Pharma", 2024, 20, null),
      row("Pharma", 2024, null, 4),
    ]);

    expect(out).toEqual([{ sector: "Pharma", fy: 2024, medianPe: 15, medianPb: 3, companies: 4 }]);
  });

  test("a row with BOTH marks null stays out of companies and out of both medians", () => {
    const out = computeSectorValuation([
      row("Pharma", 2024, 10, null),
      row("Pharma", 2024, null, null),
      row("Pharma", 2024, 30, null),
    ]);
    expect(out).toEqual([{ sector: "Pharma", fy: 2024, medianPe: 20, medianPb: null, companies: 2 }]);
  });

  test("an all-null sector-year still yields its row — {null, null, 0}, not silence", () => {
    const out = computeSectorValuation([row("Ghost", 2020, null, null), row("Ghost", 2020, null, null)]);
    expect(out).toEqual([{ sector: "Ghost", fy: 2020, medianPe: null, medianPb: null, companies: 0 }]);
  });

  test("mixed sectors and fiscal years never bleed into each other", () => {
    const out = computeSectorValuation([
      row("IT", 2024, 10, null),
      row("IT", 2023, 50, null),
      row("Metals", 2024, 8, null),
      row("Metals", 2024, 12, null),
    ]);
    expect(out).toEqual([
      { sector: "IT", fy: 2023, medianPe: 50, medianPb: null, companies: 1 },
      { sector: "IT", fy: 2024, medianPe: 10, medianPb: null, companies: 1 },
      { sector: "Metals", fy: 2024, medianPe: 10, medianPb: null, companies: 2 },
    ]);
  });

  test("NaN and ±Infinity are 'not a measurement' — never enter a median or the count", () => {
    const out = computeSectorValuation([
      row("Junk", 2024, Number.NaN, Number.POSITIVE_INFINITY),
      row("Junk", 2024, 10, null),
    ]);
    expect(out).toEqual([{ sector: "Junk", fy: 2024, medianPe: 10, medianPb: null, companies: 1 }]);
  });

  test("unattributable rows are skipped honestly (empty sector, non-integer or NaN fy)", () => {
    expect(computeSectorValuation([row("", 2024, 10, null)])).toEqual([]);
    expect(computeSectorValuation([row("X", 2024.5, 10, null)])).toEqual([]);
    expect(computeSectorValuation([row("X", Number.NaN, 10, null)])).toEqual([]);
  });

  test("determinism: input order never matters, and two runs are identical", () => {
    const rows = [
      row("B", 2024, 14, null),
      row("A", 2023, 9, null),
      row("A", 2024, 30, null),
      row("B", 2023, 11, null),
      row("A", 2024, 10, null),
      row("B", 2024, 20, null),
      row("A", 2024, 20, null),
    ];
    const first = computeSectorValuation(rows);
    const shuffled = [...rows].reverse();
    const second = computeSectorValuation(shuffled);
    expect(second).toEqual(first);
    expect(computeSectorValuation(rows)).toEqual(first);

    expect(first.map((r) => `${r.sector}:${r.fy}`)).toEqual(["A:2023", "A:2024", "B:2023", "B:2024"]);

    expect(first.map((r) => r.medianPe)).toEqual([9, 20, 11, 17]);
  });

  test("thin-sample threshold: n < 5 (and only n ≥ 1) is thin", () => {
    expect(SECTOR_VALUATION_THIN_SAMPLE).toBe(5);
    expect(isThinSample(0)).toBe(false);
    expect(isThinSample(1)).toBe(true);
    expect(isThinSample(4)).toBe(true);
    expect(isThinSample(5)).toBe(false);
    expect(isThinSample(50)).toBe(false);
  });
});

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "cc-sector-valuation-"));
const DB_PATH = path.join(TMP, "fixture.db");
fs.copyFileSync(path.resolve(import.meta.dir, "../../db/schema-template.db"), DB_PATH);
const FIXTURE_URL = `file:${DB_PATH.replace(/\\/g, "/")}`;

mock.module("@/lib/db", () => ({ db: new PrismaClient({ datasourceUrl: FIXTURE_URL }) }));

const { db } = await import("@/lib/db");
const svc = await import("@/lib/market-data/sector-valuation-service");
const route = await import("../../src/app/api/sector-valuation/route");

afterAll(async () => {
  await db.$disconnect();
  fs.rmSync(TMP, { recursive: true, force: true });
});

async function seedCompany(
  ticker: string,
  sector: string,
  confidence: string,
  fys: Array<{ fy: number; histPe: number | null; histPb: number | null }>,
): Promise<void> {
  const c = await db.company.create({
    data: {
      ticker,
      name: `${ticker} Fixture Co`,
      exchanges: "NSE",
      sector,
      industry: "Fixture",
      companyType: "industrial",
      description: "fixture",
      businessOverview: "",
      moatNotes: "",
      managementNotes: "",
      riskNotes: "",
      moatScore: 5,
      dataProvenance: { source: "fixture", asOf: "2026-10-17", methodology: "fixture row", confidence },
    },
  });
  for (const f of fys) {
    await db.financialYear.create({
      data: { companyId: c.id, fiscalYear: `FY${f.fy}`, year: f.fy, histPe: f.histPe, histPb: f.histPb },
    });
  }
}

describe("isIllustrativeSeed — the provenance marker (pure)", () => {
  test("only confidence === 'illustrative' marks a seed row", () => {
    expect(svc.isIllustrativeSeed(null)).toBe(false);
    expect(svc.isIllustrativeSeed(undefined)).toBe(false);
    expect(svc.isIllustrativeSeed("illustrative")).toBe(false);
    expect(svc.isIllustrativeSeed({})).toBe(false);
    expect(svc.isIllustrativeSeed({ confidence: "illustrative" })).toBe(true);
    expect(svc.isIllustrativeSeed({ confidence: "verified" })).toBe(false);
    expect(svc.isIllustrativeSeed({ confidence: "unverified" })).toBe(false);
    expect(svc.isIllustrativeSeed({ source: "x", confidence: "illustrative", asOf: "2026-01-01" })).toBe(true);
  });
});

describe("service + route over the fixture DB", () => {
  test("honest empty state: no fundamentals at all → fy null, rows [], HTTP 200", async () => {
    const res = await route.GET(new Request("http://localhost/api/sector-valuation"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { fy: number | null; rows: unknown[]; thinSample: number; note: string };
    expect(body.fy).toBeNull();
    expect(body.rows).toEqual([]);
    expect(body.thinSample).toBe(5);
    expect(body.note).toContain("No sector valuation data yet");

    expect(await db.sectorValuationYear.count()).toBe(0);
  });

  test("seed the fixture universe once", async () => {
    await seedCompany("ALPHA", "IT", "verified", [{ fy: 2024, histPe: 10, histPb: null }]);
    await seedCompany("BETA", "IT", "verified", [{ fy: 2024, histPe: 20, histPb: null }]);
    await seedCompany("GAMMA", "IT", "verified", [{ fy: 2024, histPe: 30, histPb: 2 }]);
    await seedCompany("DELTA", "IT", "verified", [{ fy: 2024, histPe: null, histPb: null }]);
    await seedCompany("EPSLN", "Information Technology", "verified", [{ fy: 2024, histPe: 40, histPb: null }]);
    await seedCompany("ZETA", "Information Technology", "verified", [{ fy: 2024, histPe: 60, histPb: null }]);
    await seedCompany("ETA", "Financials", "verified", [{ fy: 2023, histPe: null, histPb: 1 }]);
    await seedCompany("THETA", "Financials", "verified", [{ fy: 2023, histPe: null, histPb: 3 }]);
    await seedCompany("IOTA", "IT", "illustrative", [{ fy: 2024, histPe: 999, histPb: 99 }]);
    await seedCompany("KAPPA", "Energy", "unverified", [{ fy: 2024, histPe: 12, histPb: null }]);
    await seedCompany("LAMBDA", "   ", "verified", [{ fy: 2024, histPe: 50, histPb: null }]);
    await seedCompany("MU", "Financials", "verified", [{ fy: 2024, histPe: null, histPb: null }]);
    expect(await db.financialYear.count()).toBe(12);
  });

  test("computeAndStoreSectorValuations: excludes illustrative, canonicalizes sectors, skips blanks + zero-information groups", async () => {
    const stats = await svc.computeAndStoreSectorValuations();
    expect(stats.fyRowsRead).toBe(12);
    expect(stats.illustrativeFyRowsSkipped).toBe(1);
    expect(stats.rowsWritten).toBe(3);
    expect(stats.sectors).toBe(3);

    const persisted = await db.sectorValuationYear.findMany({ orderBy: [{ sector: "asc" }, { fy: "asc" }] });
    expect(persisted.map((r) => `${r.sector}:${r.fy}`)).toEqual(["Energy:2024", "Financials:2023", "Information Technology:2024"]);

    const it = persisted.find((r) => r.sector === "Information Technology");
    expect(it?.medianPe).toBe(30);
    expect(it?.medianPb).toBe(2);
    expect(it?.companies).toBe(5);

    const fin = persisted.find((r) => r.sector === "Financials" && r.fy === 2023);
    expect(fin?.medianPe).toBeNull();
    expect(fin?.medianPb).toBe(2);
    expect(fin?.companies).toBe(2);

    const energy = persisted.find((r) => r.sector === "Energy");
    expect(energy?.medianPe).toBe(12);
    expect(energy?.companies).toBe(1);

    expect(persisted.some((r) => r.fy === 2024 && r.sector === "Financials")).toBe(false);
  });

  test("median rounding on persist: a .005 boundary lands as roundTo(…, 2)", async () => {

    await seedCompany("NINE", "Rounding", "verified", [{ fy: 2022, histPe: 10.111, histPb: null }]);
    await seedCompany("TEN", "Rounding", "verified", [{ fy: 2022, histPe: 20.115, histPb: null }]);
    await svc.computeAndStoreSectorValuations();
    const r = await db.sectorValuationYear.findUnique({ where: { sector_fy: { sector: "Rounding", fy: 2022 } } });
    expect(r?.medianPe).toBe(15.11);
  });

  test("idempotence: a second pass writes the same values, no duplicates", async () => {
    const before = await db.sectorValuationYear.findMany({ orderBy: [{ sector: "asc" }, { fy: "asc" }] });
    const stats = await svc.computeAndStoreSectorValuations();
    const after = await db.sectorValuationYear.findMany({ orderBy: [{ sector: "asc" }, { fy: "asc" }] });
    expect(stats.rowsWritten).toBe(4);
    expect(after).toEqual(before);
  });

  test("NEVER deletes: a persisted (sector, fy) without current input rows survives recompute", async () => {
    await db.sectorValuationYear.create({
      data: { sector: "Ghost", fy: 2015, medianPe: 8, medianPb: null, companies: 2 },
    });
    await svc.computeAndStoreSectorValuations();
    const ghost = await db.sectorValuationYear.findUnique({ where: { sector_fy: { sector: "Ghost", fy: 2015 } } });
    expect(ghost?.medianPe).toBe(8);
    expect(await db.sectorValuationYear.count()).toBe(5);
  });

  test("getSectorValuation: latest FY having data by default; exact year on demand; honest empty", async () => {
    const latest = await svc.getSectorValuation();
    expect(latest.fy).toBe(2024);
    expect(latest.rows.map((r) => r.sector)).toEqual(["Energy", "Information Technology"]);

    const y2023 = await svc.getSectorValuation(2023);
    expect(y2023.fy).toBe(2023);
    expect(y2023.rows).toEqual([{ sector: "Financials", medianPe: null, medianPb: 2, companies: 2 }]);

    const none = await svc.getSectorValuation(2019);
    expect(none).toEqual({ fy: null, rows: [] });
  });

  test("route: serves the persisted latest-FY rows; ?fy= reads the exact year; bad ?fy= is a 400", async () => {
    const res = await route.GET(new Request("http://localhost/api/sector-valuation"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      fy: number | null;
      rows: Array<{ sector: string; medianPe: number | null; medianPb: number | null; companies: number }>;
      thinSample: number;
      note: string;
    };
    expect(body.fy).toBe(2024);
    expect(body.rows).toEqual([
      { sector: "Energy", medianPe: 12, medianPb: null, companies: 1 },
      { sector: "Information Technology", medianPe: 30, medianPb: 2, companies: 5 },
    ]);
    expect(body.thinSample).toBe(5);
    expect(body.note).toContain("no fetch");

    const fy2023 = await route.GET(new Request("http://localhost/api/sector-valuation?fy=2023"));
    expect(fy2023.status).toBe(200);
    expect(((await fy2023.json()) as { rows: Array<{ sector: string }> }).rows.map((r) => r.sector)).toEqual(["Financials"]);

    const bad = await route.GET(new Request("http://localhost/api/sector-valuation?fy=abc"));
    expect(bad.status).toBe(400);
    const bad2 = await route.GET(new Request("http://localhost/api/sector-valuation?fy=1200"));
    expect(bad2.status).toBe(400);

    const empty = await route.GET(new Request("http://localhost/api/sector-valuation?fy=2011"));
    expect(empty.status).toBe(200);
    const emptyBody = (await empty.json()) as { fy: number | null; rows: unknown[] };
    expect(emptyBody.fy).toBeNull();
    expect(emptyBody.rows).toEqual([]);
  });
});
