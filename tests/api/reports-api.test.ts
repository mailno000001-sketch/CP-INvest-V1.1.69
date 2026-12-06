import { beforeEach, describe, expect, mock, test } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const TMP_HOME = await fs.mkdtemp(path.join(os.tmpdir(), "cc-reports-api-"));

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

const realAnalytics = await import("../../src/lib/analytics-service");
mock.module("@/lib/analytics-service", () => ({
  ...realAnalytics,
  getStockDetail: async (ticker: string) => {
    if (!detailByTicker.has(ticker)) return null;
    const d = detailByTicker.get(ticker);
    if (d instanceof Error) throw d;
    return d;
  },
}));

const SERVICE_PATH = require.resolve("../../src/lib/reports/pdf-reports");
if (require.cache[SERVICE_PATH]) delete require.cache[SERVICE_PATH];

delete (globalThis as { __ccPdfReports?: unknown }).__ccPdfReports;

const { GET: reportsGET, POST: reportsPOST } = (await import(
  require.resolve("../../src/app/api/reports/route") + "?iso=reports-api-test"
)) as typeof import("../../src/app/api/reports/route");

const req = (url: string, init?: RequestInit) => new Request(url, init);
const json = async (r: Response) => r.json();
const REPORTS_DIR = path.join(TMP_HOME, "cp-invest-reports");

async function until(fn: () => boolean | Promise<boolean>, ms = 10_000): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, 25));
  }
  return await fn();
}

async function pdfsOnDisk(): Promise<string[]> {
  try {
    return (await fs.readdir(REPORTS_DIR)).filter((n) => n.endsWith(".pdf"));
  } catch {
    return [];
  }
}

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
      notes: [],
    },
    coffeeCan: {},
    intelligentInvestor: {},
    businessQuality: {},
    redFlags: { flags: [] },
    valuation: {},
    management: { notes: [] },
    finalReport: {
      classification: "QUALITY COMPOUNDER",
      classificationWhy: "high ROCE with reinvestment runway",
      thesis: "A dependable compounder with reinvestment runway.",
      majorRisks: ["cyclicality"],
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
    factorScores: [],
    pead: null,
  };
}

beforeEach(async () => {
  watchRows.length = 0;
  detailByTicker.clear();
  await fs.rm(REPORTS_DIR, { recursive: true, force: true });
});

describe("GET /api/reports — the report shelf", () => {
  test("empty shelf → honest empty list + dir + rate-limit metadata", async () => {
    const res = await reportsGET(req("http://localhost/api/reports"));
    expect(res.status).toBe(200);
    const d = await json(res);
    expect(d.reports).toEqual([]);
    expect(d.dir).toContain("cp-invest-reports");
    expect(d.lastGeneratedAt).toBeNull();
    expect(d.rateLimitMs).toBe(60 * 60_000);
  });

  test("invalid report name (traversal / bad pattern) → 400, no file read", async () => {
    for (const bad of ["../../../etc/passwd", "KPIT.pdf", "kpit-2026-09-04.pdf"]) {
      const res = await reportsGET(req(`http://localhost/api/reports?file=${encodeURIComponent(bad)}`));
      expect(res.status).toBe(400);
      const d = await json(res);
      expect(d.error).toBe("Invalid report name");
    }
  });

  test("missing file (ENOENT) → 404", async () => {
    const res = await reportsGET(req("http://localhost/api/reports?file=KPIT-2020-01-01.pdf"));
    expect(res.status).toBe(404);
    const d = await json(res);
    expect(d.error).toBe("Report not found");
  });

  test("a pathological read failure (name resolves to a directory) → honest 500", async () => {
    await fs.mkdir(path.join(REPORTS_DIR, "BADCO-2020-01-01.pdf"), { recursive: true });
    const res = await reportsGET(req("http://localhost/api/reports?file=BADCO-2020-01-01.pdf"));
    expect(res.status).toBe(500);
    const d = await json(res);
    expect(d.error).toBe("Reports listing failed");
  });
});

describe("POST /api/reports — regenerate now", () => {
  test("eligible (not rate-limited) → background generation fired, PDFs really LAND", async () => {
    watchRows.push({ ticker: "KPIT" }, { ticker: "RUPA" });
    detailByTicker.set("KPIT", mkDetail("KPIT"));
    detailByTicker.set("RUPA", mkDetail("RUPA"));
    const res = await reportsPOST(req("http://localhost/api/reports", {
      method: "POST",
      body: JSON.stringify({ force: true }),
    }));
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ ok: true, started: true });
    const landed = await until(async () => (await pdfsOnDisk()).length === 2);
    expect(landed).toBe(true);
    const names = (await pdfsOnDisk()).sort();
    expect(names[0]).toMatch(/^KPIT-\d{4}-\d{2}-\d{2}\.pdf$/);
    expect(names[1]).toMatch(/^RUPA-\d{4}-\d{2}-\d{2}\.pdf$/);
  });

  test("generated PDF streams via GET ?file= with the %PDF- magic + headers", async () => {
    watchRows.push({ ticker: "KPIT" });
    detailByTicker.set("KPIT", mkDetail("KPIT"));
    await reportsPOST(req("http://localhost/api/reports", {
      method: "POST",
      body: JSON.stringify({ force: true }),
    }));
    await until(async () => (await pdfsOnDisk()).length === 1);
    const name = (await pdfsOnDisk())[0];
    const res = await reportsGET(req(`http://localhost/api/reports?file=${encodeURIComponent(name)}`));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/pdf");
    expect(res.headers.get("Content-Disposition")).toBe(`inline; filename="${name}"`);
    expect(res.headers.get("Cache-Control")).toBe("no-store");

    const text = await res.text();
    expect(text.slice(0, 5)).toBe("%PDF-");
    expect(text.length).toBeGreaterThan(1_000);

    const d = await json(await reportsGET(req("http://localhost/api/reports")));
    expect(d.reports).toHaveLength(1);
    expect(d.reports[0].name).toBe(name);
    expect(d.reports[0].ticker).toBe("KPIT");
    expect(d.reports[0].bytes).toBeGreaterThan(1_000);
    expect(d.reports[0].dateKey).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(d.lastGeneratedAt).not.toBeNull();
  });

  test("rate-limited (generated within the last hour, no force) → honest 200 rateLimited", async () => {

    const res = await reportsPOST(req("http://localhost/api/reports", {
      method: "POST",
      body: JSON.stringify({}),
    }));
    expect(res.status).toBe(200);
    const d = await json(res);
    expect(d).toMatchObject({ ok: true, started: false, rateLimited: true });
    expect(d.error).toContain("rate-limited");
    expect(d.lastGeneratedAt).not.toBeNull();
  });

  test("force bypasses the 1-hour rate limit", async () => {
    const res = await reportsPOST(req("http://localhost/api/reports", {
      method: "POST",
      body: JSON.stringify({ force: true }),
    }));
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ ok: true, started: true });
  });

  test("invalid JSON body → the honest 400 client error (junk is a 4xx; a valid {} body still degrades to the rate-checked request)", async () => {
    const junk = await reportsPOST(req("http://localhost/api/reports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "not json {{",
    }));
    expect(junk.status).toBe(400);
    expect((await json(junk)).error).toContain("not valid JSON");
    const valid = await reportsPOST(req("http://localhost/api/reports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    }));
    expect(valid.status).toBe(200);
    const d = await json(valid);
    expect(d.rateLimited).toBe(true);
    expect(d.started).toBe(false);
  });

  test("generation failure is CONTAINED (fire-and-forget): 200 started:true, no PDF for the failed company", async () => {
    watchRows.push({ ticker: "BOOM" });
    detailByTicker.set("BOOM", new Error("cache exploded"));
    const res = await reportsPOST(req("http://localhost/api/reports", {
      method: "POST",
      body: JSON.stringify({ force: true }),
    }));
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ ok: true, started: true });

    await new Promise((r) => setTimeout(r, 300));
    expect((await pdfsOnDisk()).some((n) => n.startsWith("BOOM-"))).toBe(false);
  });
});
