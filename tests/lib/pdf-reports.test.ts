import { beforeEach, describe, expect, mock, test } from "bun:test";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";

const TMP_HOME = await fs.mkdtemp(path.join(os.tmpdir(), "cc-pdf-tests-"));
const TMP_REPORTS = path.join(TMP_HOME, "cp-invest-reports");

const realOs = await import("node:os");
mock.module("node:os", () => ({
  ...realOs,
  default: { ...realOs, homedir: () => TMP_HOME },
  homedir: () => TMP_HOME,
}));

const watchRows: Array<{ ticker: string }> = [];

const detailByTicker = new Map<string, unknown>();

const __dbFactory = () => ({
  db: {
    watchlistItem: {
      findMany: async () => watchRows.map((w) => ({ ...w })),
    },
  },
});
mock.module("@/lib/db", __dbFactory);

mock.module(require.resolve("@/lib/db"), __dbFactory);

const realAnalytics = await import(
  require.resolve("../../src/lib/analytics-service") + "?iso=pdf-reports-test"
);
mock.module("@/lib/analytics-service", () => ({
  ...realAnalytics,
  getStockDetail: async (ticker: string) => {
    if (!detailByTicker.has(ticker)) return null;
    const d = detailByTicker.get(ticker);
    if (d instanceof Error) throw d;
    return d;
  },
  getAllAnalytics: async () => [],
  loadCache: async () => ({}),
}));

const SERVICE_PATH = require.resolve("../../src/lib/reports/pdf-reports");
if (require.cache[SERVICE_PATH]) delete require.cache[SERVICE_PATH];

const {
  generateWatchlistReports,
  listReports,
  readReport,
  REPORTS_DIR,
  REPORTS_RATE_LIMIT_MS,
  generationRateLimited,
  getLastGenMs,
} = (await import(SERVICE_PATH)) as typeof import("../../src/lib/reports/pdf-reports");

function mkDetail(ticker: string): unknown {
  return {
    profile: {
      ticker,
      name: `${ticker} Industries Ltd`,
      exchanges: "NSE,BSE",
      sector: "Industrials",
      industry: "Capital Goods",
      companyType: "industrial",
      listingYear: 1995,
      marketCapCr: 12_400,
      price: 842.5,
      w52Low: 611,
      w52High: 905,
      moatScore: 7,
      description: "makes things",
      businessOverview: "makes good things",
      moatNotes: "moat",
      managementNotes: "mgmt",
      riskNotes: "risk",
    },
    financials: [
      {
        fiscalYear: "FY2023",
        revenue: 1_000,
        pat: 120,
        ebitda: 200,
        equity: 800,
        totalDebt: 150,
        cfo: 180,
        promoterHolding: 62,
        promoterPledge: 4,
      },
      {
        fiscalYear: "FY2024",
        revenue: 1_250,
        pat: 158,
        ebitda: 260,
        equity: 900,
        totalDebt: 140,
        cfo: 210,
        promoterHolding: 63,
        promoterPledge: 2,
      },
    ],
    computed: [],
    growth: {
      revenueCagr5y: 14.2,
      revenueCagr10y: 16.8,
      epsCagr5y: 18.1,
      patCagr5y: 17.5,
      fcfCagr5y: 15.0,
      profitableYears: 18,
      totalYears: 20,
      notes: ["revenue series is illustrative"],
    },
    coffeeCan: {},
    intelligentInvestor: {},
    businessQuality: {},
    redFlags: { flags: [{ rule: "pledge-rising", severity: "medium", message: "pledge rose in FY23" }] },
    valuation: {},
    management: { notes: ["promoter holding stable"] },
    finalReport: {
      classification: "QUALITY COMPOUNDER",
      classificationWhy: "high ROCE with reinvestment runway",
      thesis: "A dependable compounder with reinvestment runway.",
      majorRisks: ["cyclicality", "client concentration"],
      thesisBreakers: ["ROCE below 12% for 2 years"],
      defensiveStrengthScore: 74,
      businessQualityScore: 81,
      compounderScore: 66,
      coffeeCanScore: 21,
      marginOfSafetyPct: -8.4,
      longTermInvestmentScore: 77,
      valuationVerdict: "Fair",
      valuationStage: "STAGE 2",
      valuationStageWhy: "fair for the quality",
      disclaimer: "test disclaimer — information only",
    },
    factorScores: [
      { id: "promoter-behaviour", score: 8, max: 9, label: "STRONG (8/9)", verdict: "improving fundamentals", components: [], dataAvailability: "FULL", why: "" },
    ],
    pead: null,
  };
}

beforeEach(async () => {
  watchRows.length = 0;
  detailByTicker.clear();

  await fs.rm(TMP_REPORTS, { recursive: true, force: true });
});

describe("generateWatchlistReports — one PDF per watched company", () => {
  test("writes a real dated PDF (%PDF magic) with the ticker-dateKey naming", async () => {
    watchRows.push({ ticker: "KPIT" });
    detailByTicker.set("KPIT", mkDetail("KPIT"));
    const res = await generateWatchlistReports();
    expect(res.errors).toHaveLength(0);
    expect(res.written).toHaveLength(1);
    const w = res.written[0];
    expect(w.ticker).toBe("KPIT");
    expect(w.bytes).toBeGreaterThan(1_000);
    expect(w.file).toBe(path.join(REPORTS_DIR, path.basename(w.file)));
    expect(path.basename(w.file)).toMatch(/^KPIT-\d{4}-\d{2}-\d{2}\.pdf$/);

    const disk = await fs.readFile(w.file);
    expect(disk.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(disk.byteLength).toBe(w.bytes);
  });

  test("v4.16.2: the disclaimer footer lands on EVERY page exactly once (page 1 included, last page not doubled)", async () => {
    watchRows.push({ ticker: "KPIT" });
    detailByTicker.set("KPIT", mkDetail("KPIT"));
    const res = await generateWatchlistReports();
    expect(res.errors).toHaveLength(0);
    const raw = (await fs.readFile(res.written[0]!.file)).toString("latin1");
    const pages = (raw.match(/\/Type[\s]*\/Page[^s]/g) || []).length;
    expect(pages).toBeGreaterThanOrEqual(2);

    expect(raw).toContain("Page 1");

    const disclaimerCount = (raw.match(/Information only/g) || []).length;
    expect(disclaimerCount).toBe(pages);
    const pageOneCount = (raw.match(/Page 1(?![0-9])/g) || []).length;
    expect(pageOneCount).toBe(1);
  });

  test("multiple companies → one file each; per-company failure never aborts the batch", async () => {
    watchRows.push({ ticker: "KPIT" }, { ticker: "RUPA" }, { ticker: "VTL" });
    detailByTicker.set("KPIT", mkDetail("KPIT"));
    detailByTicker.set("RUPA", mkDetail("RUPA"));

    const res = await generateWatchlistReports();
    expect(res.written).toHaveLength(2);
    expect(res.errors).toHaveLength(1);
    expect(res.errors[0].ticker).toBe("VTL");
    expect(res.errors[0].error).toContain("no analytics");
  });

  test("a THROWING analytics lookup is collected as an error, batch continues", async () => {
    watchRows.push({ ticker: "KPIT" }, { ticker: "BOOM" });
    detailByTicker.set("KPIT", mkDetail("KPIT"));
    detailByTicker.set("BOOM", new Error("cache exploded"));
    const res = await generateWatchlistReports();
    expect(res.written).toHaveLength(1);
    expect(res.errors[0].ticker).toBe("BOOM");
    expect(res.errors[0].error).toContain("cache exploded");
  });

  test("empty watchlist → nothing written, no errors, dir created", async () => {
    const res = await generateWatchlistReports();
    expect(res.written).toHaveLength(0);
    expect(res.errors).toHaveLength(0);
    const st = await fs.stat(REPORTS_DIR);
    expect(st.isDirectory()).toBe(true);
  });

  test("single-flight: a concurrent second call rides the same promise", async () => {
    watchRows.push({ ticker: "KPIT" });
    detailByTicker.set("KPIT", mkDetail("KPIT"));
    const [a, b] = await Promise.all([generateWatchlistReports(), generateWatchlistReports()]);
    expect(a).toBe(b);
    expect(a.written).toHaveLength(1);
  });

  test("rate limit: a run within the last hour is rate-limited", async () => {
    watchRows.push({ ticker: "KPIT" });
    detailByTicker.set("KPIT", mkDetail("KPIT"));

    await generateWatchlistReports();
    expect(generationRateLimited()).toBe(true);
    expect(getLastGenMs()).toBeGreaterThan(0);
    expect(REPORTS_RATE_LIMIT_MS).toBe(60 * 60_000);
  });
});

describe("listReports / readReport — the report shelf", () => {
  test("lists only pattern-valid files, newest first, ticker/dateKey parsed", async () => {
    watchRows.push({ ticker: "KPIT" }, { ticker: "RUPA" });
    detailByTicker.set("KPIT", mkDetail("KPIT"));
    detailByTicker.set("RUPA", mkDetail("RUPA"));
    await generateWatchlistReports();

    await fs.writeFile(path.join(REPORTS_DIR, "notes.txt"), "junk");
    await fs.writeFile(path.join(REPORTS_DIR, "../escape.pdf"), "junk");
    const files = await listReports();
    expect(files).toHaveLength(2);
    expect(files[0].name).toMatch(/\.pdf$/);
    for (const f of files) {
      expect(f.ticker).toMatch(/^(KPIT|RUPA)$/);
      expect(f.dateKey).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(f.bytes).toBeGreaterThan(1_000);
      expect(f.mtime).toBeTruthy();
    }
  });

  test("absent dir → honest empty list", async () => {
    await fs.rm(REPORTS_DIR, { recursive: true, force: true });
    const files = await listReports();
    expect(files).toEqual([]);
  });

  test("a stat failure on ONE file drops that file only — the shelf stays populated", async () => {
    watchRows.push({ ticker: "KPIT" }, { ticker: "RUPA" });
    detailByTicker.set("KPIT", mkDetail("KPIT"));
    detailByTicker.set("RUPA", mkDetail("RUPA"));
    await generateWatchlistReports();
    const before = await listReports();
    expect(before.length).toBeGreaterThanOrEqual(2);

    await fs.symlink(
      path.join(os.tmpdir(), `cc-pdf-tests-gone-${Date.now()}.pdf`),
      path.join(REPORTS_DIR, "ZZGONE-2099-01-01.pdf"),
    );
    const after = await listReports();
    expect(after).toHaveLength(before.length);
    expect(after.every((f) => f.ticker !== "ZZGONE")).toBe(true);
    await fs.rm(path.join(REPORTS_DIR, "ZZGONE-2099-01-01.pdf"), { force: true });
  });

  test("readReport streams the bytes for a valid name", async () => {
    watchRows.push({ ticker: "KPIT" });
    detailByTicker.set("KPIT", mkDetail("KPIT"));
    const res = await generateWatchlistReports();
    const name = path.basename(res.written[0].file);
    const bytes = await readReport(name);
    expect(bytes.subarray(0, 5).toString("latin1")).toBe("%PDF-");
  });

  test("readReport rejects invalid names (traversal, wrong pattern) — no path escape", async () => {
    await expect(readReport("../../../etc/passwd")).rejects.toThrow("invalid report name");
    await expect(readReport("KPIT.pdf")).rejects.toThrow("invalid report name");
    await expect(readReport("kpit-2026-09-04.pdf")).rejects.toThrow("invalid report name");
    await expect(readReport("KPIT-99-99-99.pdf")).rejects.toThrow("invalid report name");
  });
});
