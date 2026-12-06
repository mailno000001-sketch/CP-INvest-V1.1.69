import { beforeEach, afterAll, describe, expect, mock, test } from "bun:test";
import { armAiTestConfig } from "../helpers/ai-config-fixture";

const aiArm = armAiTestConfig();
afterAll(() => aiArm.restore());

const PURE = await import("../../src/lib/market-data/lender-metrics" + "?iso=lender-metrics-pure");
const {
  applyLenderSanity,
  parseLenderMetricsAnswer,
  parseQuarterLabel,
  quarterGapYears,
  mergeLenderSnapshot,
  LENDER_SANITY_BANDS,
  SWEEP_WAVE_SIZE,
} = PURE as typeof import("../../src/lib/market-data/lender-metrics");

describe("applyLenderSanity — the owner's sanity bands", () => {
  test("in-band values survive; the pass-through fields keep their shapes", () => {
    const { metrics, rejects } = applyLenderSanity({
      quarterLabel: " Q2 FY27 ",
      nimPct: 3.6,
      casaPct: 45,
      crarPct: 18.5,
      provisionCoveragePct: 72,
      costOfFundsPct: 4.9,
      creditCostPct: 0.6,
      loanBookCr: 260000,
      aumCr: 95000,
      depositCr: 2500000,
      embeddedValueCr: 42000,
      vnbMarginPct: 28,
      combinedRatioPct: 96,
      solvencyRatioPct: 210,
      sourceUrl: "https://example.com/hdfc-q2",
    });
    expect(rejects).toEqual([]);
    expect(metrics.quarterLabel).toBe("Q2 FY27");
    expect(metrics.nimPct).toBe(3.6);
    expect(metrics.casaPct).toBe(45);
    expect(metrics.crarPct).toBe(18.5);
    expect(metrics.provisionCoveragePct).toBe(72);
    expect(metrics.costOfFundsPct).toBe(4.9);
    expect(metrics.creditCostPct).toBe(0.6);
    expect(metrics.loanBookCr).toBe(260000);
    expect(metrics.aumCr).toBe(95000);
    expect(metrics.depositCr).toBe(2500000);
    expect(metrics.embeddedValueCr).toBe(42000);
    expect(metrics.vnbMarginPct).toBe(28);
    expect(metrics.combinedRatioPct).toBe(96);
    expect(metrics.solvencyRatioPct).toBe(210);
    expect(metrics.sourceUrl).toBe("https://example.com/hdfc-q2");
  });

  test("each band's out-of-band value is rejected (named band, never written)", () => {
    const cases: Array<[string, number, string]> = [
      ["nimPct", 45, "NIM % band 0.5–12"],
      ["casaPct", 80, "CASA % band 15–75"],
      ["crarPct", 5, "CRAR % band 8–30"],
      ["provisionCoveragePct", 150, "Provision coverage % band 20–100"],
      ["costOfFundsPct", 15, "Cost of funds % band 0.5–12"],
      ["creditCostPct", 9, "Credit cost % band 0.05–6"],
      ["combinedRatioPct", 40, "Combined ratio % band 50–160"],
      ["solvencyRatioPct", 500, "Solvency ratio % band 100–400"],
      ["vnbMarginPct", 75, "VNB margin % band 1–60"],
      ["loanBookCr", -5, "Loan book ₹ cr band > 0"],
    ];
    for (const [field, value, bandPrefix] of cases) {
      const { metrics, rejects } = applyLenderSanity({ [field]: value } as Record<string, unknown>);
      expect(metrics[field as keyof typeof metrics]).toBeNull();
      expect(rejects).toHaveLength(1);
      expect(rejects[0].field).toBe(field);
      expect(rejects[0].band).toBe(bandPrefix);
      expect(rejects[0].reason).toContain("rejected, not written");
    }
  });

  test("absent / non-numeric metrics stay honest nulls (no reject); junk URLs dropped", () => {
    const { metrics, rejects } = applyLenderSanity({
      nimPct: null,
      casaPct: "45%" as unknown,
      crarPct: Number.NaN,
      sourceUrl: "not-a-url",
    });
    expect(rejects).toEqual([]);
    expect(metrics.nimPct).toBeNull();
    expect(metrics.casaPct).toBeNull();
    expect(metrics.crarPct).toBeNull();
    expect(metrics.sourceUrl).toBeNull();
  });

  test("a valid metric still lands when a sibling is out-of-band (per-metric rejection)", () => {
    const { metrics, rejects } = applyLenderSanity({ nimPct: 3.5, crarPct: 99 });
    expect(metrics.nimPct).toBe(3.5);
    expect(metrics.crarPct).toBeNull();
    expect(rejects).toHaveLength(1);
    expect(rejects[0].field).toBe("crarPct");
  });
});

describe("parseLenderMetricsAnswer — lenient LLM JSON recovery (raw, pre-sanity)", () => {
  test("plain JSON object parses", () => {
    const out = parseLenderMetricsAnswer('{"quarterLabel":"Q2 FY27","nimPct":3.6,"sourceUrl":"https://x.example"}');
    expect(out).toEqual({ quarterLabel: "Q2 FY27", nimPct: 3.6, sourceUrl: "https://x.example" });
  });
  test("JSON inside prose / markdown fences recovers (first {...} wins)", () => {
    const out = parseLenderMetricsAnswer('Here you go:\n```json\n{"quarterLabel":"Jun 2026","crarPct":16.2}\n```');
    expect(out).toEqual({ quarterLabel: "Jun 2026", crarPct: 16.2 });
  });
  test("garbage / empty / non-JSON → null (honest nothing, never a throw)", () => {
    for (const junk of ["", "no json here", "{broken", "[]", "null"]) {
      expect(parseLenderMetricsAnswer(junk)).toBeNull();
    }
  });
});

describe("parseQuarterLabel + quarterGapYears — the growth math's clock", () => {
  test("Q<1-4> FY<yy|yyyy> parses to the quarter-end month + calendar year", () => {
    expect(parseQuarterLabel("Q1 FY27")).toEqual({ month: 6, year: 2026 });
    expect(parseQuarterLabel("Q2 FY27")).toEqual({ month: 9, year: 2026 });
    expect(parseQuarterLabel("Q3 FY2027")).toEqual({ month: 12, year: 2026 });
    expect(parseQuarterLabel("Q4 FY26")).toEqual({ month: 3, year: 2026 });
    expect(parseQuarterLabel("q2fy27")).toEqual({ month: 9, year: 2026 });
  });
  test("month-name labels parse (incl. the marketscreener-style 'Month day, year' live-verified shape)", () => {
    expect(parseQuarterLabel("Jun 2026")).toEqual({ month: 6, year: 2026 });
    expect(parseQuarterLabel("September 2026 quarter")).toEqual({ month: 9, year: 2026 });
    expect(parseQuarterLabel("September 30, 2025")).toEqual({ month: 9, year: 2025 });
  });
  test("unparseable labels → null (growth then abstains, never assumes)", () => {
    for (const junk of ["latest", "FY27", "annual", "", null, undefined, "Marketing 2024", "Quarterly review 2024"]) {
      expect(parseQuarterLabel(junk as string | null)).toBeNull();
    }
  });
  test("gap math: one quarter = 0.25y, four = 1y, same/reversed/unparsable → null", () => {
    expect(quarterGapYears({ month: 9, year: 2026 }, { month: 6, year: 2026 })).toBe(0.25);
    expect(quarterGapYears({ month: 9, year: 2027 }, { month: 9, year: 2026 })).toBe(1);
    expect(quarterGapYears({ month: 3, year: 2027 }, { month: 3, year: 2026 })).toBe(1);
    expect(quarterGapYears({ month: 9, year: 2026 }, { month: 9, year: 2026 })).toBeNull();
    expect(quarterGapYears({ month: 6, year: 2026 }, { month: 9, year: 2026 })).toBeNull();
    expect(quarterGapYears(null, { month: 9, year: 2026 })).toBeNull();
    expect(quarterGapYears({ month: 9, year: 2026 }, null)).toBeNull();
  });
});

describe("mergeLenderSnapshot — fill-only (a fresh null NEVER erases a stored value)", () => {
  const stored = {
    quarterLabel: "Q2 FY27",
    nimPct: 3.6,
    casaPct: 45,
    crarPct: 18.5,
    provisionCoveragePct: 72,
    costOfFundsPct: 4.9,
    creditCostPct: 0.6,
    loanBookCr: 260000,
    aumCr: null,
    depositCr: 2500000,
    embeddedValueCr: null,
    vnbMarginPct: null,
    combinedRatioPct: null,
    solvencyRatioPct: null,
    sourceUrl: "https://old.example",
  };
  test("no stored row → only the fresh non-null values land", () => {
    const merged = mergeLenderSnapshot(null, {
      quarterLabel: "Q2 FY27", nimPct: 3.5, casaPct: null, crarPct: null, provisionCoveragePct: null,
      costOfFundsPct: null, creditCostPct: null, loanBookCr: null, aumCr: 90000, depositCr: null,
      embeddedValueCr: null, vnbMarginPct: null, combinedRatioPct: null, solvencyRatioPct: null,
      sourceUrl: "https://new.example",
    });
    expect(merged.nimPct).toBe(3.5);
    expect(merged.aumCr).toBe(90000);
    expect(merged.casaPct).toBeNull();
    expect(merged.sourceUrl).toBe("https://new.example");
  });
  test("fresh non-null WINS (a re-fetch re-verifies); fresh null keeps the stored value", () => {
    const merged = mergeLenderSnapshot(stored, {
      quarterLabel: "Q2 FY27", nimPct: 3.7, casaPct: null, crarPct: null, provisionCoveragePct: null,
      costOfFundsPct: null, creditCostPct: null, loanBookCr: null, aumCr: null, depositCr: null,
      embeddedValueCr: null, vnbMarginPct: null, combinedRatioPct: null, solvencyRatioPct: null,
      sourceUrl: null,
    });
    expect(merged.nimPct).toBe(3.7);
    expect(merged.casaPct).toBe(45);
    expect(merged.depositCr).toBe(2500000);
    expect(merged.sourceUrl).toBe("https://old.example");
  });
});

interface SnapRow {
  id: string;
  ticker: string;
  quarterLabel: string;
  [k: string]: unknown;
}
interface CompanyRow {
  ticker: string;
  name: string;
  companyType: string;
  marketCapCr: number | null;
}

const snapRows: SnapRow[] = [];
const verificationRows: Array<Record<string, unknown>> = [];
const companyRows: CompanyRow[] = [];
let snapSeq = 0;

const db = {
  company: {
    findUnique: async ({ where }: { where: { ticker: string } }) =>
      companyRows.find((c) => c.ticker === where.ticker) ?? null,
    findMany: async ({ where }: { where?: { companyType?: string } }) =>
      companyRows.filter((c) => !where?.companyType || c.companyType === where.companyType),
    count: async ({ where }: { where?: { companyType?: string } }) =>
      companyRows.filter((c) => !where?.companyType || c.companyType === where.companyType).length,
  },
  lenderMetricSnapshot: {
    findUnique: async ({ where }: { where: { ticker_quarterLabel: { ticker: string; quarterLabel: string } } }) =>
      snapRows.find((s) => s.ticker === where.ticker_quarterLabel.ticker && s.quarterLabel === where.ticker_quarterLabel.quarterLabel) ?? null,
    findMany: async (args?: { where?: { ticker?: string; capturedAt?: { gte?: Date } }; orderBy?: unknown; take?: number }) => {
      let rows = [...snapRows] as SnapRow[];
      if (args?.where?.ticker) rows = rows.filter((r) => r.ticker === args.where!.ticker);
      if (args?.where?.capturedAt?.gte) {
        rows = rows.filter((r) => new Date(r.capturedAt as string) >= args.where!.capturedAt!.gte!);
      }
      rows.sort((a, b) => new Date(b.capturedAt as string).getTime() - new Date(a.capturedAt as string).getTime());
      return (args?.take != null ? rows.slice(0, args.take) : rows) as never[];
    },
    upsert: async ({ where, create }: { where: { ticker_quarterLabel: { ticker: string; quarterLabel: string } }; create: Record<string, unknown> }) => {
      const existing = snapRows.find(
        (s) => s.ticker === where.ticker_quarterLabel.ticker && s.quarterLabel === where.ticker_quarterLabel.quarterLabel,
      );
      if (existing) {
        Object.assign(existing, create, { id: existing.id });
        return existing;
      }
      const row = { ...create, id: `lm-${snapSeq++}` } as SnapRow;
      snapRows.push(row);
      return row;
    },
    count: async () => snapRows.length,
  },
  verificationLog: {
    createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => {
      for (const d of data) verificationRows.push(d);
      return { count: data.length };
    },
    create: async ({ data }: { data: Record<string, unknown> }) => {
      verificationRows.push(data);
      return data;
    },
    count: async () => verificationRows.length,
    findMany: async () => [] as never[],
    deleteMany: async () => ({ count: 0 }),
  },
  appSetting: {
    findUnique: async () => null,
  },
};

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

interface Hit {
  url: string;
  name: string;
  snippet: string;
  host_name: string;
  date: string;
}
let searchHits: Hit[] = [];
let llmQueue: string[] = [];
const invokeCalls: Array<{ query: string; num: number; recency_days?: number }> = [];

mock.module("z-ai-web-dev-sdk", () => ({
  default: {
    create: async () => ({
      functions: {
        invoke: async (_fn: string, args: { query: string; num: number; recency_days?: number }) => {
          invokeCalls.push(args);
          return searchHits;
        },
      },
      chat: {
        completions: {
          create: async () => {
            const next = llmQueue.shift();
            if (next == null) throw new Error("LLM queue empty");
            return { choices: [{ message: { content: next } }] };
          },
        },
      },
    }),
  },
}));

const FRESH_UNIVERSAL = await import(
  require.resolve("@/lib/ai/universal") + "?iso=lender-metrics-lib-universal-bind"
);
mock.module(require.resolve("@/lib/ai/universal"), () => FRESH_UNIVERSAL);
mock.module("@/lib/ai/universal", () => FRESH_UNIVERSAL);

const SERVICE_PATH = require.resolve("../../src/lib/market-data/lender-metrics");
const VERIFICATION_SERVICE_PATH = require.resolve("../../src/lib/market-data/verification-service");
const UNIVERSAL_PATH = require.resolve("../../src/lib/ai/universal");
for (const p of [SERVICE_PATH, VERIFICATION_SERVICE_PATH, UNIVERSAL_PATH]) {
  if (require.cache[p]) delete require.cache[p];
}

const FRESH_VERIF = await import(
  require.resolve("@/lib/market-data/verification-service") + "?iso=lender-metrics-verif-bind"
);
const verifMaskFactory = () => ({ ...FRESH_VERIF });
mock.module(require.resolve("@/lib/market-data/verification-service"), verifMaskFactory);
mock.module("@/lib/market-data/verification-service", verifMaskFactory);

const SUT = (await import(SERVICE_PATH + "?iso=lender-metrics-test")) as typeof import("../../src/lib/market-data/lender-metrics");
const { fetchLenderMetrics, planLenderSweep, sweepLenderMetrics, readLenderMetrics, toLenderCtx, loadLenderCtxMap } = SUT;

beforeEach(() => {
  snapRows.length = 0;
  verificationRows.length = 0;
  companyRows.length = 0;
  snapSeq = 0;
  searchHits = [];
  llmQueue = [];
  invokeCalls.length = 0;
});

const HIT: Hit = {
  url: "https://results.example/hdfc-q2-fy27",
  name: "HDFC Bank Q2 FY27 results: NIM 3.6%, CRAR 18.5%",
  snippet: "HDFC Bank reported Q2 FY27 net interest margin of 3.6%...",
  host_name: "results.example",
  date: "2026-10-18",
};

describe("fetchLenderMetrics — the manual per-company fetch (search → LLM → sanity → fill-only upsert)", () => {
  test("happy path: in-band metrics written with the quarter + sourceUrl; UNVERIFIED audit row logged", async () => {
    companyRows.push({ ticker: "HDFCBANK", name: "HDFC Bank Limited", companyType: "financial", marketCapCr: 1400000 });
    searchHits = [HIT];
    llmQueue.push(
      JSON.stringify({
        quarterLabel: "Q2 FY27", nimPct: 3.6, casaPct: 45, crarPct: 18.5, provisionCoveragePct: 72,
        costOfFundsPct: 4.9, creditCostPct: 0.6, loanBookCr: 260000, aumCr: null, depositCr: 2500000,
        embeddedValueCr: null, vnbMarginPct: null, combinedRatioPct: null, solvencyRatioPct: null,
        sourceUrl: HIT.url,
      }),
    );
    const res = await fetchLenderMetrics("hdfcbank");
    expect(res.ok).toBe(true);
    expect(res.written).toBe(1);
    expect(res.rejected).toBe(0);
    expect(res.note).toContain("Q2 FY27");

    expect(invokeCalls).toHaveLength(1);
    expect(invokeCalls[0].query).toContain("HDFC Bank Limited");
    expect(invokeCalls[0].recency_days).toBe(SUT.LENDER_SEARCH_RECENCY_DAYS);
    expect(invokeCalls[0].recency_days).toBe(120);

    expect(snapRows).toHaveLength(1);
    expect(snapRows[0].ticker).toBe("HDFCBANK");
    expect(snapRows[0].quarterLabel).toBe("Q2 FY27");
    expect(snapRows[0].nimPct).toBe(3.6);
    expect(snapRows[0].sourceUrl).toBe(HIT.url);

    expect(verificationRows).toHaveLength(1);
    expect(verificationRows[0].verdict).toBe("UNVERIFIED");
    expect(verificationRows[0].entityKind).toBe("lender-metric");
  });

  test("out-of-band metrics are REJECTED (logged, never written) while in-band siblings still land", async () => {
    companyRows.push({ ticker: "SBIN", name: "State Bank of India", companyType: "financial", marketCapCr: 700000 });
    searchHits = [HIT];
    llmQueue.push(JSON.stringify({ quarterLabel: "Q2 FY27", nimPct: 45, crarPct: 14.2, sourceUrl: HIT.url }));
    const res = await fetchLenderMetrics("SBIN");
    expect(res.ok).toBe(true);
    expect(res.written).toBe(1);
    expect(res.rejected).toBe(1);
    expect(snapRows).toHaveLength(1);
    expect(snapRows[0].nimPct).toBeNull();
    expect(snapRows[0].crarPct).toBe(14.2);
    const rejects = verificationRows.filter((r) => r.verdict === "REJECTED");
    expect(rejects).toHaveLength(1);
    expect(rejects[0].field).toBe("nimPct");
    expect(rejects[0].reason).toContain("0.5–12");
  });

  test("quarterless extraction → the WHOLE row rejected (a snapshot is identified by its quarter)", async () => {
    companyRows.push({ ticker: "AXISBANK", name: "Axis Bank Limited", companyType: "financial", marketCapCr: 350000 });
    searchHits = [HIT];
    llmQueue.push(JSON.stringify({ quarterLabel: null, nimPct: 3.4, sourceUrl: HIT.url }));
    const res = await fetchLenderMetrics("AXISBANK");
    expect(res.ok).toBe(false);
    expect(res.written).toBe(0);
    expect(snapRows).toHaveLength(0);
    expect(res.note).toContain("no quarter label");
    expect(verificationRows.some((r) => r.verdict === "REJECTED" && String(r.entityKey).includes("no quarter label"))).toBe(true);
  });

  test("all metrics null/absent → honest nothing-disclosed note, NO row written", async () => {
    companyRows.push({ ticker: "UTIAMC", name: "UTI Asset Management Company Ltd", companyType: "financial", marketCapCr: 20000 });
    searchHits = [HIT];
    llmQueue.push(JSON.stringify({ quarterLabel: "Q2 FY27", nimPct: null, sourceUrl: null }));
    const res = await fetchLenderMetrics("UTIAMC");
    expect(res.ok).toBe(false);
    expect(res.written).toBe(0);
    expect(snapRows).toHaveLength(0);
    expect(res.note).toContain("nothing disclosed");
  });

  test("no search hits (AI key off / nothing indexed) and unknown tickers → honest notes, never a throw", async () => {
    companyRows.push({ ticker: "HDFCBANK", name: "HDFC Bank Limited", companyType: "financial", marketCapCr: 1400000 });
    searchHits = [];
    const noHits = await fetchLenderMetrics("HDFCBANK");
    expect(noHits.ok).toBe(false);
    expect(noHits.note).toContain("no results");
    const unknown = await fetchLenderMetrics("NOSUCH");
    expect(unknown.ok).toBe(false);
    expect(unknown.note).toContain("unknown ticker");
    const empty = await fetchLenderMetrics("   ");
    expect(empty.ok).toBe(false);
  });

  test("re-fetch of the SAME quarter: fresh value updates, fresh null keeps the stored value (fill-only)", async () => {
    companyRows.push({ ticker: "KOTAKBANK", name: "Kotak Mahindra Bank Ltd", companyType: "financial", marketCapCr: 400000 });
    searchHits = [HIT];
    llmQueue.push(JSON.stringify({ quarterLabel: "Q2 FY27", nimPct: 5.2, crarPct: 20.1, sourceUrl: HIT.url }));
    await fetchLenderMetrics("KOTAKBANK");
    expect(snapRows).toHaveLength(1);

    llmQueue.push(JSON.stringify({ quarterLabel: "Q2 FY27", nimPct: 5.4, sourceUrl: HIT.url }));
    const res = await fetchLenderMetrics("KOTAKBANK");
    expect(res.written).toBe(1);
    expect(snapRows).toHaveLength(1);
    expect(snapRows[0].nimPct).toBe(5.4);
    expect(snapRows[0].crarPct).toBe(20.1);
  });
});

describe("planLenderSweep + sweepLenderMetrics — the polite manual wave", () => {
  test("plan: every financial company, market-cap descending (unknown caps last)", async () => {
    companyRows.push(
      { ticker: "SMALLFIN", name: "Small Finance", companyType: "financial", marketCapCr: 1000 },
      { ticker: "HDFCBANK", name: "HDFC Bank Limited", companyType: "financial", marketCapCr: 1400000 },
      { ticker: "SBIN", name: "State Bank of India", companyType: "financial", marketCapCr: 700000 },
      { ticker: "NOCAP", name: "No Cap Lender", companyType: "financial", marketCapCr: null },
      { ticker: "RELIANCE", name: "Reliance Industries", companyType: "industrial", marketCapCr: 1900000 },
    );
    const plan = await planLenderSweep();
    expect(plan.total).toBe(4);
    expect(plan.tickers).toEqual(["HDFCBANK", "SBIN", "SMALLFIN", "NOCAP"]);
  });

  test("wave bound + honest remaining count (Rule 15: pacing, never a drop)", async () => {
    expect(SWEEP_WAVE_SIZE).toBe(25);
    for (let i = 0; i < 30; i++) {
      companyRows.push({ ticker: `L${i}`, name: `Lender ${i}`, companyType: "financial", marketCapCr: 1000 - i });
    }
    const fetched: string[] = [];
    const res = await sweepLenderMetrics({
      delayMs: 0,
      fetch: async (t) => {
        fetched.push(t);
        return { ticker: t, ok: true, written: 1, rejected: 0 };
      },
    });
    expect(res.ok).toBe(true);
    expect(res.processed).toBe(25);
    expect(res.remaining).toBe(5);
    expect(res.written).toBe(25);
    expect(res.note).toContain("5 still pending");
    expect(res.note).toContain("click SWEEP ALL LENDERS again");

    expect(fetched[0]).toBe("L0");
    expect(fetched[24]).toBe("L24");
  });

  test("companies with a FRESH snapshot are skipped — the wave drains the still-pending rest", async () => {
    for (let i = 0; i < 3; i++) {
      companyRows.push({ ticker: `F${i}`, name: `Fresh ${i}`, companyType: "financial", marketCapCr: 900 - i });
    }
    companyRows.push({ ticker: "P0", name: "Pending 0", companyType: "financial", marketCapCr: 500 });

    snapRows.push({
      id: `lm-${snapSeq++}`, ticker: "F0", quarterLabel: "Q2 FY27", nimPct: 4, capturedAt: new Date(),
    } as unknown as SnapRow);
    const fetched: string[] = [];
    const res = await sweepLenderMetrics({
      delayMs: 0,
      fetch: async (t) => {
        fetched.push(t);
        return { ticker: t, ok: true, written: 1, rejected: 0 };
      },
    });
    expect(fetched).not.toContain("F0");
    expect(fetched).toContain("F1");
    expect(fetched).toContain("F2");
    expect(fetched).toContain("P0");
    expect(res.processed).toBe(3);
    expect(res.remaining).toBe(0);
    expect(res.note).toContain("the whole lender universe is now covered");
  });

  test("no financial companies → the honest empty note", async () => {
    const res = await sweepLenderMetrics({ delayMs: 0, fetch: async () => { throw new Error("must not be called"); } });
    expect(res.processed).toBe(0);
    expect(res.note).toContain("no financial companies");
  });
});

describe("toLenderCtx + loadLenderCtxMap — the facts layer's LenderCtx", () => {
  test("toLenderCtx: latest metrics + prior book/EV + parsed gap", () => {
    const ctx = toLenderCtx({
      latest: {
        quarterLabel: "Q2 FY27", nimPct: 3.6, casaPct: 45, crarPct: 18.5, provisionCoveragePct: 72,
        costOfFundsPct: 4.9, creditCostPct: 0.6, loanBookCr: 260000, aumCr: null, depositCr: 2500000,
        embeddedValueCr: 42000, vnbMarginPct: 28, combinedRatioPct: null, solvencyRatioPct: null,
        sourceUrl: "https://x.example", capturedAt: "2026-10-20T04:00:00.000Z",
      },
      prev: { quarterLabel: "Q1 FY27", bookCr: 250000, embeddedValueCr: 40500 },
    });
    expect(ctx.quarterLabel).toBe("Q2 FY27");
    expect(ctx.nimPct).toBe(3.6);
    expect(ctx.embeddedValueCr).toBe(42000);
    expect(ctx.prevEmbeddedValueCr).toBe(40500);
    expect(ctx.prevBookCr).toBe(250000);
    expect(ctx.gapYears).toBe(0.25);
    expect(ctx.sourceUrl).toBe("https://x.example");
  });

  test("loadLenderCtxMap: latest + prior DISTINCT quarter; a same-quarter re-capture never masquerades as history", async () => {
    const now = Date.now();

    companyRows.push({ ticker: "LICI", name: "Life Insurance Corporation Of India", companyType: "financial", marketCapCr: 500000 });
    snapRows.push(
      {
        id: `lm-${snapSeq++}`, ticker: "LICI", quarterLabel: "Q1 FY27", embeddedValueCr: 40500, aumCr: 5000000,
        capturedAt: new Date(now - 100 * 86_400_000),
      } as unknown as SnapRow,
      {
        id: `lm-${snapSeq++}`, ticker: "LICI", quarterLabel: "Q2 FY27", embeddedValueCr: 42000, aumCr: 5200000,
        capturedAt: new Date(now - 95 * 86_400_000),
      } as unknown as SnapRow,

      {
        id: `lm-${snapSeq++}`, ticker: "LICI", quarterLabel: "Q2 FY27", embeddedValueCr: 42200, aumCr: 5210000,
        capturedAt: new Date(now - 1 * 86_400_000),
      } as unknown as SnapRow,
    );
    const map = await loadLenderCtxMap();
    expect(map.size).toBe(1);
    const ctx = map.get("LICI")!;
    expect(ctx.quarterLabel).toBe("Q2 FY27");
    expect(ctx.embeddedValueCr).toBe(42200);
    expect(ctx.prevEmbeddedValueCr).toBe(40500);
    expect(ctx.prevBookCr).toBe(5000000);
    expect(ctx.gapYears).toBe(0.25);
  });

  test("readLenderMetrics: latest + full history, unknown ticker → honest empty", async () => {
    companyRows.push({ ticker: "HDFCBANK", name: "HDFC Bank Limited", companyType: "financial", marketCapCr: 1400000 });
    snapRows.push(
      { id: `lm-${snapSeq++}`, ticker: "HDFCBANK", quarterLabel: "Q1 FY27", nimPct: 3.5, capturedAt: new Date(Date.now() - 90 * 86_400_000) } as unknown as SnapRow,
      { id: `lm-${snapSeq++}`, ticker: "HDFCBANK", quarterLabel: "Q2 FY27", nimPct: 3.6, capturedAt: new Date() } as unknown as SnapRow,
    );
    const read = await readLenderMetrics("hdfcbank");
    expect(read.ticker).toBe("HDFCBANK");
    expect(read.latest?.quarterLabel).toBe("Q2 FY27");
    expect(read.history).toHaveLength(2);
    const empty = await readLenderMetrics("UNKNOWNX");
    expect(empty.latest).toBeNull();
    expect(empty.history).toEqual([]);
  });
});

describe("exported constants", () => {
  test("the sanity bands carry the owner's spec numbers (V1.1.61: fraction-proof floors — a decimal-fraction mis-parse never lands as a percent)", () => {
    expect(LENDER_SANITY_BANDS.nimPct).toEqual({ min: 0.5, max: 12, label: "NIM %" });
    expect(LENDER_SANITY_BANDS.casaPct).toEqual({ min: 15, max: 75, label: "CASA %" });
    expect(LENDER_SANITY_BANDS.crarPct).toEqual({ min: 8, max: 30, label: "CRAR %" });
    expect(LENDER_SANITY_BANDS.provisionCoveragePct).toEqual({ min: 20, max: 100, label: "Provision coverage %" });
    expect(LENDER_SANITY_BANDS.costOfFundsPct).toEqual({ min: 0.5, max: 12, label: "Cost of funds %" });
    expect(LENDER_SANITY_BANDS.creditCostPct).toEqual({ min: 0.05, max: 6, label: "Credit cost %" });
    expect(LENDER_SANITY_BANDS.combinedRatioPct).toEqual({ min: 50, max: 160, label: "Combined ratio %" });
    expect(LENDER_SANITY_BANDS.solvencyRatioPct).toEqual({ min: 100, max: 400, label: "Solvency ratio %" });
    expect(LENDER_SANITY_BANDS.vnbMarginPct).toEqual({ min: 1, max: 60, label: "VNB margin %" });
  });
});
