import { beforeEach, afterAll, describe, expect, mock, test } from "bun:test";
import { armAiTestConfig } from "../helpers/ai-config-fixture";

const aiArm = armAiTestConfig();
afterAll(() => aiArm.restore());

interface DossierFixture {
  id: string;
  ticker: string;
  companyName: string;
  researchJson: string;
  refreshedAt: Date;
}

interface SubsRowFixture {
  id: string;
  parentTicker: string;
  subsidiaryName: string;
  ownershipPct: number | null;
  fy: number;
  revenueCr: number | null;
  patCr: number | null;
  netWorthCr: number | null;
  sourceUrl: string | null;
  createdAt: Date;
}

let dossierRows: DossierFixture[] = [];
let subsRows: SubsRowFixture[] = [];
let verificationRows: Array<Record<string, unknown>> = [];

const fakeDb = {
  deepResearchRow: {
    findMany: async (args: {
      orderBy?: { refreshedAt?: string };
      select?: Record<string, boolean>;
    }) => {
      const rows = dossierRows.slice();
      if (args?.orderBy?.refreshedAt === "asc") {
        rows.sort((a, b) => a.refreshedAt.getTime() - b.refreshedAt.getTime());
      }
      return rows.map((r) => ({
        ticker: r.ticker,
        companyName: r.companyName,
        researchJson: r.researchJson,
        refreshedAt: r.refreshedAt,
      }));
    },
  },
  subsidiaryFinancial: {
    findFirst: async (args: {
      where: { parentTicker: string };
      orderBy?: { createdAt?: string };
      select?: Record<string, boolean>;
    }) => {
      let rows = subsRows.filter((r) => r.parentTicker === args.where.parentTicker);
      if (args?.orderBy?.createdAt === "desc") {
        rows = rows.slice().sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      }
      const row = rows[0];
      if (!row) return null;
      return { createdAt: row.createdAt };
    },
    findMany: async (args: { where: { parentTicker: string }; select?: Record<string, boolean> }) => {
      const rows = subsRows.filter((r) => r.parentTicker === args.where.parentTicker);
      return rows.map((r) => ({
        id: r.id, subsidiaryName: r.subsidiaryName, fy: r.fy, ownershipPct: r.ownershipPct,
        revenueCr: r.revenueCr, patCr: r.patCr, netWorthCr: r.netWorthCr, sourceUrl: r.sourceUrl,
      }));
    },
    create: async (args: { data: Omit<SubsRowFixture, "id" | "createdAt"> }) => {
      const row: SubsRowFixture = { id: `sf${subsRows.length}`, createdAt: new Date(), ...args.data };
      subsRows.push(row);
      return { ...row };
    },
    update: async (args: { where: { id: string }; data: Partial<SubsRowFixture> }) => {
      const row = subsRows.find((r) => r.id === args.where.id);
      if (!row) throw new Error("subsidiary update target not found (fixture)");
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
  require.resolve("@/lib/ai/universal") + "?iso=subsidiary-financials-lib-universal-bind"
);
const aiState = { noKey: false };
const universalFacade = () => ({
  ...FRESH_UNIVERSAL,
  aiClient: async () => {
    if (aiState.noKey) {
      throw new Error("AI not configured — no .z-ai-config found and no key saved in Settings (test fixture)");
    }
    return FRESH_UNIVERSAL.aiClient();
  },
});
mock.module(require.resolve("@/lib/ai/universal"), universalFacade);
mock.module("@/lib/ai/universal", universalFacade);

const SERVICE_PATH = require.resolve("../../src/lib/market-data/subsidiary-financials");
const VERIFICATION_SERVICE_PATH = require.resolve("../../src/lib/market-data/verification-service");
const UNIVERSAL_PATH = require.resolve("@/lib/ai/universal");

const FRESH_VERIF = await import(
  require.resolve("@/lib/market-data/verification-service") + "?iso=subsidiary-financials-verif-bind"
);
const verifMaskFactory = () => ({ ...FRESH_VERIF });
mock.module(require.resolve("@/lib/market-data/verification-service"), verifMaskFactory);
mock.module("@/lib/market-data/verification-service", verifMaskFactory);

for (const p of [SERVICE_PATH, VERIFICATION_SERVICE_PATH, UNIVERSAL_PATH]) {
  if (require.cache[p]) delete require.cache[p];
}
const svc = (await import(SERVICE_PATH + "?iso=subsidiary-financials-test")) as typeof import("../../src/lib/market-data/subsidiary-financials");
const {
  parseDossierJson,
  buildDossierCorpus,
  dossierSourceUrls,
  validateSubsidiaryCandidate,
  runSubsidiaryFinancialsSweep,
  getSubsidiaryLastSweepMs,
  SUBSIDIARY_MONEY_CEILING_CR,
} = svc;

const NOW = Date.now();
const DOSSIER_URL = "https://www.example.com/annual-report-notes";

const DOSSIER_JSON = JSON.stringify({
  moat: "The parent's cement franchise is the deepest in its markets.",
  outlook: "Subsidiary performance is the swing factor for group margins.",
  risks: ["Subsidiary losses could widen if input costs stay elevated."],
  growthDrivers: ["The subsidiary's new line lifts group capacity 12%."],
  quotes: [
    {
      text: "UltraTech Nathdwara Cementes (UNCL), a wholly-owned material subsidiary (74% held through the group chain), reported FY2024 revenue of Rs 4,500 crore, PAT of Rs 620 crore and net worth of Rs 3,800 crore.",
      url: DOSSIER_URL,
    },
  ],
  sources: [{ url: DOSSIER_URL }, { url: "javascript:alert(1)" }],
});

function seedDossier(ticker: string, refreshedAtDaysAgo = 30): void {
  dossierRows.push({
    id: `dr${dossierRows.length}`,
    ticker,
    companyName: `${ticker} Ltd`,
    researchJson: DOSSIER_JSON,
    refreshedAt: new Date(NOW - refreshedAtDaysAgo * 86_400_000),
  });
}

const LLM_ROWS = JSON.stringify([
  {
    subsidiaryName: "UltraTech Nathdwara Cementes",
    ownershipPct: 74,
    fy: 2024,
    revenueCr: 4500,
    patCr: 620,
    netWorthCr: 3800,
    sourceUrl: DOSSIER_URL,
  },
]);

beforeEach(() => {
  dossierRows = [];
  subsRows = [];
  verificationRows = [];
  llmQueue = [];
  aiState.noKey = false;
  (globalThis as unknown as Record<string, unknown>).__ccSubsidiarySweepClock = 0;
  (globalThis as unknown as Record<string, unknown>).__ccSubsidiarySweepInFlight = null;
});

describe("parseDossierJson", () => {
  test("a valid persisted dossier parses", () => {
    const d = parseDossierJson(DOSSIER_JSON);
    expect(d).not.toBeNull();
    expect(d!.quotes).toHaveLength(1);
  });

  test("garbage is an honest null (never a crash)", () => {
    expect(parseDossierJson("not json at all")).toBeNull();
    expect(parseDossierJson("123")).toBeNull();
  });
});

describe("buildDossierCorpus", () => {
  test("the dossier's prose + quotes are joined into one corpus", () => {
    const d = parseDossierJson(DOSSIER_JSON)!;
    const corpus = buildDossierCorpus(d);
    expect(corpus).toContain("UltraTech Nathdwara Cementes");
    expect(corpus).toContain("The parent's cement franchise");
    expect(corpus).toContain("Subsidiary losses could widen");
  });

  test("an empty dossier yields an empty corpus (the sweep skips it)", () => {
    expect(buildDossierCorpus({})).toBe("");
    expect(buildDossierCorpus({ moat: "  ", quotes: [] })).toBe("");
  });
});

describe("dossierSourceUrls", () => {
  test("sources + quote URLs, http(s) only, deduped", () => {
    const d = parseDossierJson(DOSSIER_JSON)!;
    const urls = dossierSourceUrls(d);
    expect(urls).toEqual([DOSSIER_URL]);
  });
});

describe("validateSubsidiaryCandidate — the bands", () => {
  const base = {
    parentTicker: "ULTRACEMCO",
    subsidiaryName: "UltraTech Nathdwara Cementes",
    ownershipPct: 74,
    fy: 2024,
    revenueCr: 4500,
    patCr: 620,
    netWorthCr: 3800,
    sourceUrl: DOSSIER_URL,
  };

  test("a sane row passes untouched", () => {
    const v = validateSubsidiaryCandidate(base, NOW);
    expect(v.row).not.toBeNull();
    expect(v.rejectReasons).toEqual([]);
  });

  test("ownership outside 0–100 is NULLED — the row is kept", () => {
    for (const bad of [-5, 150]) {
      const v = validateSubsidiaryCandidate({ ...base, ownershipPct: bad }, NOW);
      expect(v.row).not.toBeNull();
      expect(v.row!.ownershipPct).toBeNull();
      expect(v.rejectReasons.join(" ")).toContain("outside 0–100");
    }
  });

  test("a money field outside the band NULLS itself (row kept)", () => {
    const v = validateSubsidiaryCandidate({ ...base, revenueCr: SUBSIDIARY_MONEY_CEILING_CR }, NOW);
    expect(v.row).not.toBeNull();
    expect(v.row!.revenueCr).toBeNull();
    expect(v.rejectReasons.join(" ")).toContain("outside sanity band");
  });

  test("a bad name / ticker / fy rejects the ROW outright (never written)", () => {
    expect(validateSubsidiaryCandidate({ ...base, subsidiaryName: "x" }, NOW).row).toBeNull();
    expect(validateSubsidiaryCandidate({ ...base, parentTicker: "" }, NOW).row).toBeNull();
    expect(validateSubsidiaryCandidate({ ...base, fy: 1850 }, NOW).row).toBeNull();
  });

  test("a forward FY label up to current+1 is legitimate", () => {
    const maxFy = new Date(NOW).getUTCFullYear() + 1;
    expect(validateSubsidiaryCandidate({ ...base, fy: maxFy }, NOW).row).not.toBeNull();
    expect(validateSubsidiaryCandidate({ ...base, fy: maxFy + 1 }, NOW).row).toBeNull();
  });
});

describe("runSubsidiaryFinancialsSweep — the AI leg", () => {
  test("one dossier's extraction lands as rows (value-in-text passing, the dossier's own URL)", async () => {
    seedDossier("ULTRACEMCO");
    llmQueue.push(LLM_ROWS);

    const res = await runSubsidiaryFinancialsSweep({ force: true });
    expect(res.ok).toBe(true);
    expect(res.extraction).toBe("ai");
    expect(res.created).toBe(1);

    expect(subsRows).toHaveLength(1);
    const row = subsRows[0]!;
    expect(row.parentTicker).toBe("ULTRACEMCO");
    expect(row.subsidiaryName).toBe("UltraTech Nathdwara Cementes");
    expect(row.ownershipPct).toBe(74);
    expect(row.fy).toBe(2024);
    expect(row.revenueCr).toBe(4500);
    expect(row.patCr).toBe(620);
    expect(row.netWorthCr).toBe(3800);
    expect(row.sourceUrl).toBe(DOSSIER_URL);
  });

  test("the freshness guard: stored rows NEWER than the dossier's refresh → the dossier is SKIPPED (no due dossiers)", async () => {
    seedDossier("ULTRACEMCO");
    llmQueue.push(LLM_ROWS);
    await runSubsidiaryFinancialsSweep({ force: true });
    expect(subsRows).toHaveLength(1);

    const res2 = await runSubsidiaryFinancialsSweep({ force: true });
    expect(res2.extraction).toBe("skipped");
    expect(res2.note).toContain("no due dossiers");
    expect(subsRows).toHaveLength(1);
  });

  test("a REFRESHED dossier re-extracts and UPDATES in place (never duplicates)", async () => {
    seedDossier("ULTRACEMCO", 60);
    llmQueue.push(LLM_ROWS);
    await runSubsidiaryFinancialsSweep({ force: true });
    expect(subsRows).toHaveLength(1);

    dossierRows[0]!.refreshedAt = new Date();
    dossierRows[0]!.researchJson = DOSSIER_JSON.replace("PAT of Rs 620 crore", "PAT of Rs 810 crore");
    llmQueue.push(JSON.stringify([
      { subsidiaryName: "UltraTech Nathdwara Cementes", ownershipPct: 74, fy: 2024, revenueCr: 4500, patCr: 810, netWorthCr: 3800, sourceUrl: DOSSIER_URL },
    ]));
    const res2 = await runSubsidiaryFinancialsSweep({ force: true });
    expect(res2.extraction).toBe("ai");
    expect(res2.created).toBe(0);
    expect(res2.updated).toBe(1);
    expect(subsRows).toHaveLength(1);
    expect(subsRows[0]!.patCr).toBe(810);
  });

  test("a refreshed corpus WITHOUT the new figure: the value-in-text gate REJECTS it and no stale update lands", async () => {
    seedDossier("ULTRACEMCO", 60);
    llmQueue.push(LLM_ROWS);
    await runSubsidiaryFinancialsSweep({ force: true });
    expect(subsRows[0]!.patCr).toBe(620);

    dossierRows[0]!.refreshedAt = new Date();
    llmQueue.push(JSON.stringify([
      { subsidiaryName: "UltraTech Nathdwara Cementes", ownershipPct: 74, fy: 2024, revenueCr: 4500, patCr: 810, netWorthCr: 3800, sourceUrl: DOSSIER_URL },
    ]));
    const res2 = await runSubsidiaryFinancialsSweep({ force: true });
    expect(res2.updated).toBe(0);
    expect(res2.rejected).toBeGreaterThanOrEqual(1);
    expect(subsRows[0]!.patCr).toBe(620);
  });

  test("a row with NO fiscal year is REJECTED honestly (the [parent, subsidiary, fy] key cannot be built)", async () => {
    seedDossier("ULTRACEMCO");
    llmQueue.push(JSON.stringify([
      { subsidiaryName: "Some Subsidiary", ownershipPct: 51, fy: null, revenueCr: 4500, patCr: null, netWorthCr: null, sourceUrl: DOSSIER_URL },
    ]));
    const res = await runSubsidiaryFinancialsSweep({ force: true });
    expect(res.created).toBe(0);
    expect(subsRows).toHaveLength(0);
    expect(verificationRows.some((v) => v.verdict === "REJECTED" && String(v.reason).includes("fiscal year"))).toBe(true);
  });

  test("the value-in-text gate: an LLM figure NOT written in the corpus is NOT implemented", async () => {
    seedDossier("ULTRACEMCO");
    llmQueue.push(JSON.stringify([
      { subsidiaryName: "UltraTech Nathdwara Cementes", ownershipPct: 74, fy: 2024, revenueCr: 99999, patCr: 620, netWorthCr: 3800, sourceUrl: DOSSIER_URL },
    ]));
    const res = await runSubsidiaryFinancialsSweep({ force: true });
    expect(res.created).toBe(1);
    expect(subsRows[0]!.revenueCr).toBeNull();
    expect(subsRows[0]!.patCr).toBe(620);
    expect(verificationRows.some((v) => v.verdict === "REJECTED" && String(v.reason).includes("NOT implemented"))).toBe(true);
  });

  test("an LLM failure on one dossier (queue empty) skips it without killing the sweep", async () => {
    seedDossier("ULTRACEMCO");
    const res = await runSubsidiaryFinancialsSweep({ force: true });
    expect(res.ok).toBe(true);
    expect(res.created).toBe(0);
    expect(subsRows).toHaveLength(0);
  });
});

describe("runSubsidiaryFinancialsSweep — the no-key honest no-op", () => {
  test("AI not configured → nothing extracted, nothing written, the note names the Settings fix", async () => {
    aiState.noKey = true;
    seedDossier("ULTRACEMCO");
    const res = await runSubsidiaryFinancialsSweep({ force: true });
    expect(res.ok).toBe(true);
    expect(res.extraction).toBe("skipped-no-key");
    expect(res.extracted).toBe(0);
    expect(res.created).toBe(0);
    expect(res.note).toContain("Settings");
    expect(subsRows).toHaveLength(0);
  });
});

describe("runSubsidiaryFinancialsSweep — rate limiting", () => {
  test("non-force re-runs are rate-limited (the 20-min floor)", async () => {
    seedDossier("ULTRACEMCO");
    llmQueue.push(LLM_ROWS);
    await runSubsidiaryFinancialsSweep({ force: true });
    expect(getSubsidiaryLastSweepMs()).toBeGreaterThan(0);
    const res = await runSubsidiaryFinancialsSweep();
    expect(res.extraction).toBe("skipped");
    expect(res.error).toContain("rate-limited");
  });
});
