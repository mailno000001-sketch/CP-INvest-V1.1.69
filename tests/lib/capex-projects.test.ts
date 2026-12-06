import { beforeEach, afterAll, describe, expect, mock, test } from "bun:test";
import { armAiTestConfig } from "../helpers/ai-config-fixture";

const aiArm = armAiTestConfig();
afterAll(() => aiArm.restore());

interface AnnouncementFixture {
  id: string;
  ticker: string;
  companyName: string;
  dateKey: string;
  occurredAt: Date;
  title: string;
  snippet: string | null;
  url: string | null;
}

interface CapexRowFixture {
  id: string;
  ticker: string;
  name: string;
  capacity: number | null;
  capacityUnit: string | null;
  capexCr: number | null;
  status: string;
  announcedDateKey: string | null;
  commissioningDateKey: string | null;
  sourceUrl: string | null;
}

let announcementRows: AnnouncementFixture[] = [];
let capexRows: CapexRowFixture[] = [];
let verificationRows: Array<Record<string, unknown>> = [];

const fakeDb = {
  announcement: {
    findMany: async (args: {
      where: { dateKey: { gte: string } };
      orderBy?: Array<{ dateKey?: string; occurredAt?: string }>;
      take?: number;
      select?: Record<string, boolean>;
    }) => {
      let rows = announcementRows.filter((r) => r.dateKey >= args.where.dateKey.gte);
      if (args.orderBy?.[0]?.dateKey === "desc") {
        rows = rows.slice().sort((a, b) => (a.dateKey < b.dateKey ? 1 : a.dateKey > b.dateKey ? -1 : b.occurredAt.getTime() - a.occurredAt.getTime()));
      }
      if (args.take) rows = rows.slice(0, args.take);
      return rows.map((r) => ({
        ticker: r.ticker,
        companyName: r.companyName,
        dateKey: r.dateKey,
        title: r.title,
        snippet: r.snippet,
        url: r.url,
      }));
    },
  },
  capexProject: {
    findMany: async (args: { where: { ticker: { in: string[] } }; select?: Record<string, boolean> }) => {
      const rows = capexRows.filter((r) => args.where.ticker.in.includes(r.ticker));
      return rows.map((r) => ({
        id: r.id, ticker: r.ticker, name: r.name, status: r.status, capexCr: r.capexCr,
        capacity: r.capacity, capacityUnit: r.capacityUnit, commissioningDateKey: r.commissioningDateKey, sourceUrl: r.sourceUrl,
      }));
    },
    create: async (args: { data: Omit<CapexRowFixture, "id"> }) => {
      const row: CapexRowFixture = { id: `cp${capexRows.length}`, ...args.data };
      capexRows.push(row);
      return { ...row };
    },
    update: async (args: { where: { id: string }; data: Partial<CapexRowFixture> }) => {
      const row = capexRows.find((r) => r.id === args.where.id);
      if (!row) throw new Error("capex project update target not found (fixture)");
      Object.assign(row, args.data);
      return { ...row };
    },
  },
  verificationLog: {
    createMany: async (args: { data: Array<Record<string, unknown>> }) => {
      verificationRows.push(...args.data);
      return { count: args.data.length };
    },
    create: async (args: { data: Record<string, unknown> }) => {
      verificationRows.push(args.data);
      return args.data;
    },
    count: async () => verificationRows.length,
    findMany: async () => [] as never[],
    deleteMany: async () => ({ count: 0 }),
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const realBootGrace = await import("../../src/lib/boot-grace");

const realGraceRemainingMs = realBootGrace.bootGraceRemainingMs.bind(realBootGrace);
const bootGraceNoDefer = () => ({
  ...realBootGrace,
  bootGraceRemainingMs: (minGraceMs: number, nowMs?: number) =>
    nowMs == null && process.env.CC_TEST_RUNNER === "1"
      ? 0
      : realGraceRemainingMs(minGraceMs, nowMs),
});
mock.module("@/lib/boot-grace", bootGraceNoDefer);
mock.module(require.resolve("@/lib/boot-grace"), bootGraceNoDefer);

let llmQueue: string[] = [];
mock.module("z-ai-web-dev-sdk", () => ({
  default: {
    create: async () => ({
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
  require.resolve("@/lib/ai/universal") + "?iso=capex-projects-lib-universal-bind"
);
mock.module(require.resolve("@/lib/ai/universal"), () => FRESH_UNIVERSAL);
mock.module("@/lib/ai/universal", () => FRESH_UNIVERSAL);

const FRESH_VERIFICATION = await import(
  require.resolve("@/lib/market-data/verification-service") + "?iso=capex-projects-verif-bind"
);
const verifMaskFactory = () => ({ ...FRESH_VERIFICATION });
mock.module(require.resolve("@/lib/market-data/verification-service"), verifMaskFactory);
mock.module("@/lib/market-data/verification-service", verifMaskFactory);

const SERVICE_PATH = require.resolve("../../src/lib/market-data/capex-projects");
const VERIFICATION_SERVICE_PATH = require.resolve("../../src/lib/market-data/verification-service");
const UNIVERSAL_PATH = require.resolve("@/lib/ai/universal");
for (const p of [SERVICE_PATH, VERIFICATION_SERVICE_PATH, UNIVERSAL_PATH]) {
  if (require.cache[p]) delete require.cache[p];
}
const svc = (await import(SERVICE_PATH + "?iso=capex-projects-test")) as typeof import("../../src/lib/market-data/capex-projects");
const {
  looksLikeCapexAnnouncement,
  parseCapexCapacity,
  parseCapexStatusFromText,
  parseCommissioningMonthYearKey,
  deriveCapexProjectName,
  validateCapexCandidate,
  runCapexProjectsSweep,
  getCapexLastSweepMs,
  CAPEX_MAX_CRORE,
  CAPEX_PROJECT_STATUSES,
} = svc;

const NOW = Date.now();
const RECENT_KEY = new Date(NOW - 30 * 86_400_000).toISOString().slice(0, 10);

function seedAnnouncement(
  ticker: string,
  title: string,
  snippet: string,
  dateKey = RECENT_KEY,
  companyName = `${ticker} Ltd`,
): void {
  announcementRows.push({
    id: `a${announcementRows.length}`,
    ticker,
    companyName,
    dateKey,
    occurredAt: new Date(`${dateKey}T10:00:00Z`),
    title,
    snippet,
    url: `https://example.com/${ticker}/${announcementRows.length}`,
  });
}

const CAPEX_TITLE = "Board approves capital expenditure for Salboni brownfield expansion";
const CAPEX_SNIPPET =
  "The company approved a capex of Rs 1,200 crore for the Salboni brownfield expansion, adding a capacity of 1 lakh TPA, targeted for completion by March 2027.";

beforeEach(() => {
  announcementRows = [];
  capexRows = [];
  verificationRows = [];
  llmQueue = [];
  (globalThis as unknown as Record<string, unknown>).__ccCapexSweepClock = 0;
  (globalThis as unknown as Record<string, unknown>).__ccCapexSweepInFlight = null;
});

describe("looksLikeCapexAnnouncement — the phrase + MARKER gate", () => {
  test("a real capex announcement passes", () => {
    expect(looksLikeCapexAnnouncement(`${CAPEX_TITLE} ${CAPEX_SNIPPET}`)).toBe(true);
  });

  test("a capex phrase ALONE is not enough (the marker gate keeps chatter out)", () => {
    expect(looksLikeCapexAnnouncement("The management said no major capex is planned this year")).toBe(false);
    expect(looksLikeCapexAnnouncement("capex capex capex")).toBe(false);
  });

  test("non-capex corporate news never qualifies", () => {
    expect(looksLikeCapexAnnouncement("Q3 results: net profit rises 12% to Rs 450 crore")).toBe(false);
    expect(looksLikeCapexAnnouncement("Dividend of Rs 5 per share announced")).toBe(false);
  });
});

describe("parseCapexCapacity", () => {
  test("the scale words multiply (1 lakh TPA → 100000 TPA)", () => {
    expect(parseCapexCapacity("adding a capacity of 1 lakh TPA")).toEqual({ capacity: 100000, capacityUnit: "TPA" });
    expect(parseCapexCapacity("a 300 MW solar park")).toEqual({ capacity: 300, capacityUnit: "MW" });
    expect(parseCapexCapacity("1.2 MTPA steel plant")).toEqual({ capacity: 1.2, capacityUnit: "MTPA" });
  });

  test("absent → null (never guessed)", () => {
    expect(parseCapexCapacity("approves capex of Rs 500 crore")).toBeNull();
    expect(parseCapexCapacity("")).toBeNull();
  });
});

describe("parseCapexStatusFromText — most specific first, ANNOUNCED default", () => {
  test("commissioned beats an older approval mention in the same text", () => {
    expect(parseCapexStatusFromText("The approved expansion has been commissioned; commercial production commenced")).toBe("COMMISSIONED");
  });
  test("the lifecycle keywords", () => {
    expect(parseCapexStatusFromText("the project has been shelved")).toBe("SHELVED");
    expect(parseCapexStatusFromText("construction has commenced on the new unit")).toBe("UNDER BUILD");
  });
  test("a fresh approval with no lifecycle keyword is ANNOUNCED", () => {
    expect(parseCapexStatusFromText(CAPEX_SNIPPET)).toBe("ANNOUNCED");
    expect(parseCapexStatusFromText("")).toBe("ANNOUNCED");
  });
});

describe("parseCommissioningMonthYearKey — month precision, day never invented", () => {
  test("\"by March 2027\" → 2027-03-01", () => {
    expect(parseCommissioningMonthYearKey("targeted for completion by March 2027", NOW)).toBe("2027-03-01");
    expect(parseCommissioningMonthYearKey("commissioning expected before Sep 2028", NOW)).toBe("2028-09-01");
  });
  test("the Indian FY form → March of the stated END year", () => {
    expect(parseCommissioningMonthYearKey("to be completed by FY2028", NOW)).toBe("2028-03-01");
    expect(parseCommissioningMonthYearKey("by FY 2030", NOW)).toBe("2030-03-01");
  });
  test("absent → null", () => {
    expect(parseCommissioningMonthYearKey("no timeline was given", NOW)).toBeNull();
  });
});

describe("deriveCapexProjectName — the rule-based key", () => {
  test("noise prefixes are stripped", () => {
    expect(deriveCapexProjectName("Stock Radar: Grasim approves capex for new line")).toBe(
      "Grasim approves capex for new line",
    );
  });
  test("too-short / non-text → null (honest skip)", () => {
    expect(deriveCapexProjectName("tiny")).toBeNull();
    expect(deriveCapexProjectName("12345678")).toBeNull();
    expect(deriveCapexProjectName("")).toBeNull();
  });
});

describe("validateCapexCandidate — the bands", () => {
  const base = {
    ticker: "JSWSTEEL",
    name: "Salboni brownfield expansion",
    capacity: 100000,
    capacityUnit: "TPA",
    capexCr: 1200,
    status: "ANNOUNCED" as const,
    announcedDateKey: RECENT_KEY,
    commissioningDateKey: "2027-03-01",
    sourceUrl: null,
  };

  test("a sane candidate passes untouched", () => {
    const v = validateCapexCandidate(base, NOW);
    expect(v.row).not.toBeNull();
    expect(v.rejectReasons).toEqual([]);
    expect(v.row!.capexCr).toBe(1200);
    expect(v.row!.capacity).toBe(100000);
  });

  test(`a capexCr outside (0, ${CAPEX_MAX_CRORE}) is NULLED — the row is kept`, () => {
    for (const bad of [0, -5, CAPEX_MAX_CRORE, CAPEX_MAX_CRORE * 10]) {
      const v = validateCapexCandidate({ ...base, capexCr: bad }, NOW);
      expect(v.row).not.toBeNull();
      expect(v.row!.capexCr).toBeNull();
      expect(v.rejectReasons.join(" ")).toContain("outside sanity band");
    }
  });

  test("a capacity without a unit is nulled (never stored unitless)", () => {
    const v = validateCapexCandidate({ ...base, capacityUnit: null }, NOW);
    expect(v.row).not.toBeNull();
    expect(v.row!.capacity).toBeNull();
    expect(v.rejectReasons.join(" ")).toContain("without a unit");
  });

  test("a bad status rejects the ROW outright (never written)", () => {
    const v = validateCapexCandidate({ ...base, status: "SOMETHING" as never }, NOW);
    expect(v.row).toBeNull();
    expect(v.rejectReasons.join(" ")).toContain("invalid status");
  });

  test("a bad name rejects the ROW; bad dates are nulled (row kept)", () => {
    expect(validateCapexCandidate({ ...base, name: "ab" }, NOW).row).toBeNull();
    const v = validateCapexCandidate({ ...base, announcedDateKey: "not-a-date" }, NOW);
    expect(v.row).not.toBeNull();
    expect(v.row!.announcedDateKey).toBeNull();
  });
});

describe("runCapexProjectsSweep — the deterministic rule-based leg (no LLM answer → honest fallback label)", () => {
  test("one realistic announcement → one row with the parsed outlay/capacity/commissioning; chatter filtered", async () => {
    seedAnnouncement("JSWSTEEL", CAPEX_TITLE, CAPEX_SNIPPET);
    seedAnnouncement("TCS", "Q3 results: net profit rises", "Consolidated net profit rose 12% to Rs 6,700 crore.");
    seedAnnouncement("ITC", "No major capex planned", "The management said no major capex is planned this year.");

    const res = await runCapexProjectsSweep({ force: true });
    expect(res.ok).toBe(true);
    expect(res.scanned).toBe(3);
    expect(res.candidates).toBe(1);
    expect(res.extraction).toBe("rule-based");
    expect(res.created).toBe(1);

    expect(capexRows).toHaveLength(1);
    const row = capexRows[0]!;
    expect(row.ticker).toBe("JSWSTEEL");
    expect(row.capexCr).toBe(1200);
    expect(row.capacity).toBe(100000);
    expect(row.capacityUnit).toBe("TPA");
    expect(row.status).toBe("ANNOUNCED");
    expect(row.announcedDateKey).toBe(RECENT_KEY);
    expect(row.commissioningDateKey).toBe("2027-03-01");
  });

  test("re-sweep of the SAME data churns nothing (idempotent [ticker, name] upserts)", async () => {
    seedAnnouncement("JSWSTEEL", CAPEX_TITLE, CAPEX_SNIPPET);
    await runCapexProjectsSweep({ force: true });
    const res2 = await runCapexProjectsSweep({ force: true });
    expect(res2.created).toBe(0);
    expect(res2.updated).toBe(0);
    expect(capexRows).toHaveLength(1);
  });

  test("no candidates → extraction 'skipped' (nothing to do, honestly)", async () => {
    seedAnnouncement("TCS", "Q3 results", "profit rose");
    const res = await runCapexProjectsSweep({ force: true });
    expect(res.candidates).toBe(0);
    expect(res.extraction).toBe("skipped");
  });

  test("non-force re-sweeps are rate-limited (the 20-min floor)", async () => {
    seedAnnouncement("JSWSTEEL", CAPEX_TITLE, CAPEX_SNIPPET);
    await runCapexProjectsSweep({ force: true });
    expect(getCapexLastSweepMs()).toBeGreaterThan(0);
    const res = await runCapexProjectsSweep();
    expect(res.extraction).toBe("skipped");
    expect(res.error).toContain("rate-limited");
  });
});

describe("runCapexProjectsSweep — the AI leg (the app's own universal gateway, SDK-stubbed)", () => {
  const LLM_ROW = (over: Partial<Record<string, unknown>> = {}) =>
    JSON.stringify([
      {
        idx: 0,
        name: "Salboni brownfield expansion",
        capacity: null,
        capacityUnit: null,
        capexCrore: 1200,
        status: "ANNOUNCED",
        announcedDate: RECENT_KEY,
        commissioningDate: "2027-03-01",
        ...over,
      },
    ]);

  test("the LLM's structured row lands with origin-ai behaviour; the STATUS LADDER updates in place", async () => {
    seedAnnouncement("JSWSTEEL", CAPEX_TITLE, CAPEX_SNIPPET);

    llmQueue.push(LLM_ROW());
    const res1 = await runCapexProjectsSweep({ force: true });
    expect(res1.extraction).toBe("ai");
    expect(res1.created).toBe(1);
    expect(capexRows[0]!.status).toBe("ANNOUNCED");
    expect(capexRows[0]!.capexCr).toBe(1200);

    llmQueue.push(LLM_ROW({ status: "COMMISSIONED" }));
    const res2 = await runCapexProjectsSweep({ force: true });
    expect(res2.created).toBe(0);
    expect(res2.updated).toBe(1);
    expect(capexRows).toHaveLength(1);
    expect(capexRows[0]!.status).toBe("COMMISSIONED");
  });

  test("the value-in-text gate: an LLM outlay NOT written in the text is NOT implemented (nulled + REJECTED audit)", async () => {
    seedAnnouncement("JSWSTEEL", CAPEX_TITLE, CAPEX_SNIPPET);
    llmQueue.push(LLM_ROW({ capexCrore: 98765 }));
    const res = await runCapexProjectsSweep({ force: true });
    expect(res.extraction).toBe("ai");
    expect(res.created).toBe(1);
    expect(res.rejected).toBeGreaterThanOrEqual(1);
    expect(capexRows[0]!.capexCr).toBeNull();
    const rejectedLogs = verificationRows.filter((v) => v.verdict === "REJECTED");
    expect(rejectedLogs.some((v) => String(v.reason).includes("NOT implemented"))).toBe(true);
  });

  test("an LLM row with an invalid status falls back to the text-derived status (never a schema violation)", async () => {
    seedAnnouncement("JSWSTEEL", CAPEX_TITLE, CAPEX_SNIPPET);
    llmQueue.push(LLM_ROW({ status: "SOMETHING-WEIRD" }));
    const res = await runCapexProjectsSweep({ force: true });
    expect(res.created).toBe(1);
    expect(capexRows[0]!.status).toBe("ANNOUNCED");
    expect(CAPEX_PROJECT_STATUSES.includes(capexRows[0]!.status as never)).toBe(true);
  });
});
