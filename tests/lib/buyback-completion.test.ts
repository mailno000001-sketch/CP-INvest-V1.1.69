import { beforeEach, describe, expect, mock, test } from "bun:test";

interface CaRowFixture {
  id: string;
  ticker: string | null;
  companyName: string;
  kind: string;
  dateKey: string;
  occurredAt: Date;
  createdAt: Date;
  valueCr: number | null;
  recordDateKey: string | null;
  exDateKey: string | null;
  finalSizeCr: number | null;
  finalPriceRupees: number | null;
  tenderedPct: number | null;
  title: string;
  snippet: string | null;
}

let caRows: CaRowFixture[] = [];
let verificationRows: Array<Record<string, unknown>> = [];

const fakeDb = {
  corporateActionRow: {

    findMany: async (args: {
      where?: { kind?: string; ticker?: string; dateKey?: { lt?: string } };
      orderBy?: Array<{ dateKey?: string; occurredAt?: string }>;
      select?: Record<string, boolean>;
    }) => {
      let rows = caRows.slice();
      if (args?.where?.kind) rows = rows.filter((r) => r.kind === args.where!.kind);
      if (args?.where?.ticker) rows = rows.filter((r) => r.ticker === args.where!.ticker);
      if (args?.where?.dateKey?.lt) rows = rows.filter((r) => r.dateKey < args.where!.dateKey!.lt!);
      if (args?.orderBy?.[0]?.dateKey === "desc") {
        rows = rows.slice().sort((a, b) =>
          b.dateKey.localeCompare(a.dateKey) || b.occurredAt.getTime() - a.occurredAt.getTime(),
        );
      }
      if (args?.select) {
        return rows.map((r) => {
          const out: Record<string, unknown> = {};
          for (const k of Object.keys(args.select!)) out[k] = (r as unknown as Record<string, unknown>)[k];
          return out;
        });
      }
      return rows.map((r) => ({ ...r }));
    },
    update: async (args: {
      where: { id: string };
      data: Partial<Pick<CaRowFixture, "recordDateKey" | "exDateKey" | "finalSizeCr" | "finalPriceRupees" | "tenderedPct">>;
    }) => {
      const row = caRows.find((r) => r.id === args.where.id);
      if (!row) throw new Error("ca-row update target not found (fixture)");
      Object.assign(row, args.data);
      return { ...row };
    },
  },
  verificationLog: {
    create: async (args: { data: Record<string, unknown> }) => {
      verificationRows.push(args.data);
      return args.data;
    },
    createMany: async (args: { data: Array<Record<string, unknown>> }) => {
      verificationRows.push(...args.data);
      return { count: args.data.length };
    },
    count: async () => verificationRows.length,
    findMany: async () => [] as never[],
    deleteMany: async () => ({ count: 0 }),
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const VERIFICATION_SERVICE_PATH = require.resolve("../../src/lib/market-data/verification-service");
const FRESH_VERIF = await import(
  require.resolve("@/lib/market-data/verification-service") + "?iso=buyback-completion-verif-bind"
);
const verifMaskFactory = () => ({ ...FRESH_VERIF });
mock.module(require.resolve("@/lib/market-data/verification-service"), verifMaskFactory);
mock.module("@/lib/market-data/verification-service", verifMaskFactory);
if (require.cache[VERIFICATION_SERVICE_PATH]) delete require.cache[VERIFICATION_SERVICE_PATH];

const SUT_PATH = require.resolve("../../src/lib/market-data/corporate-actions-tracker");
const SUT_FRESH = SUT_PATH + "?iso=buyback-completion-test";
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const svc = (await import(SUT_FRESH)) as typeof import("../../src/lib/market-data/corporate-actions-tracker");
const {
  parseBuybackDateKey,
  parseBuybackFactsFromText,
  sanitizeBuybackFacts,
  matchBuybackCompletionTarget,
  runBuybackCompletionCatchUp,
  BUYBACK_FINAL_SIZE_MAX_CR,
} = svc;

function seedCaRow(over: Partial<CaRowFixture>): CaRowFixture {
  const row: CaRowFixture = {
    id: `ca${caRows.length}`,
    ticker: "TATASTEEL",
    companyName: "Tata Steel Ltd",
    kind: "BUYBACK",
    dateKey: "2026-01-10",
    occurredAt: new Date("2026-01-10T10:00:00Z"),
    createdAt: new Date("2026-01-10T10:05:00Z"),
    valueCr: 2000,
    recordDateKey: null,
    exDateKey: null,
    finalSizeCr: null,
    finalPriceRupees: null,
    tenderedPct: null,
    title: "Board approves buyback of shares worth Rs 2,000 crore",
    snippet: "The board approved a buyback of equity shares worth Rs 2,000 crore through the tender route.",
    ...over,
  };
  caRows.push(row);
  return row;
}

const COMPLETION_TITLE = "Buyback completed";
const COMPLETION_SNIPPET =
  "The company has completed its buyback; it bought back shares worth Rs 1,150 crore. The final buyback price was Rs 2,850 per share. About 45% of shares were tendered and accepted. The record date was December 5, 2025 and the ex-date was December 4, 2025.";

beforeEach(() => {
  caRows = [];
  verificationRows = [];
});

describe("parseBuybackDateKey — every shape Indian filings use", () => {
  test("month-name forms, day-first numerics, ISO", () => {
    expect(parseBuybackDateKey("December 5, 2026")).toBe("2026-12-05");
    expect(parseBuybackDateKey("Dec 5 2026")).toBe("2026-12-05");
    expect(parseBuybackDateKey("5 December 2026")).toBe("2026-12-05");
    expect(parseBuybackDateKey("5th December, 2026")).toBe("2026-12-05");
    expect(parseBuybackDateKey("05/12/2026")).toBe("2026-12-05");
    expect(parseBuybackDateKey("2026-12-05")).toBe("2026-12-05");
  });

  test("a typo'd/hallucinated year is never stored (the 1990…+2 band)", () => {
    expect(parseBuybackDateKey("December 5, 1899")).toBeNull();
    expect(parseBuybackDateKey("December 5, 2999")).toBeNull();
    expect(parseBuybackDateKey("garbage")).toBeNull();
    expect(parseBuybackDateKey("")).toBeNull();
  });
});

describe("parseBuybackFactsFromText — the completion gate + the final facts", () => {
  test("a completion mention extracts every stated fact; nothing is guessed", () => {
    const f = parseBuybackFactsFromText(`${COMPLETION_TITLE} ${COMPLETION_SNIPPET}`);
    expect(f.isCompletionMention).toBe(true);
    expect(f.finalSizeCr).toBe(1150);
    expect(f.finalPriceRupees).toBe(2850);
    expect(f.tenderedPct).toBe(45);
    expect(f.recordDateKey).toBe("2025-12-05");
    expect(f.exDateKey).toBe("2025-12-04");
  });

  test("an INTERIM progress note is NOT a completion — the final facts stay null (conservative both ways)", () => {
    const f = parseBuybackFactsFromText(
      "Update: the company has so far bought back shares worth Rs 900 crore under the ongoing buyback programme.",
    );
    expect(f.isCompletionMention).toBe(false);
    expect(f.finalSizeCr).toBeNull();
    expect(f.finalPriceRupees).toBeNull();
    expect(f.tenderedPct).toBeNull();
  });

  test("an OFFER price alone is never a final price (the finality anchor)", () => {
    const f = parseBuybackFactsFromText(
      "The buyback is completed. The buyback price of Rs 2,600 per share was announced earlier.",
    );
    expect(f.isCompletionMention).toBe(true);
    expect(f.finalPriceRupees).toBeNull();
  });

  test("a record-date notice (no completion) still yields its lifecycle dates", () => {
    const f = parseBuybackFactsFromText(
      "Buyback record date announced: the record date is February 10, 2026.",
    );
    expect(f.isCompletionMention).toBe(false);
    expect(f.recordDateKey).toBe("2026-02-10");
    expect(f.finalSizeCr).toBeNull();
  });

  test("a text that states nothing stays all-null (never guessed)", () => {
    const f = parseBuybackFactsFromText("The board met and discussed various capital matters.");
    expect(f.isCompletionMention).toBe(false);
    expect(f.recordDateKey).toBeNull();
    expect(f.exDateKey).toBeNull();
    expect(f.finalSizeCr).toBeNull();
    expect(f.finalPriceRupees).toBeNull();
    expect(f.tenderedPct).toBeNull();
  });
});

describe("sanitizeBuybackFacts — the T7.6 bands", () => {
  const sane = parseBuybackFactsFromText(`${COMPLETION_TITLE} ${COMPLETION_SNIPPET}`);

  test("a sane fact set passes untouched", () => {
    const { facts, rejects } = sanitizeBuybackFacts(sane);
    expect(rejects).toEqual([]);
    expect(facts.finalSizeCr).toBe(1150);
    expect(facts.finalPriceRupees).toBe(2850);
    expect(facts.tenderedPct).toBe(45);
  });

  test("an out-of-band fact is NULLED + reported; its honest siblings are kept", () => {
    const { facts, rejects } = sanitizeBuybackFacts({
      ...sane,
      finalSizeCr: BUYBACK_FINAL_SIZE_MAX_CR * 10,
      tenderedPct: 250,
    });
    expect(facts.finalSizeCr).toBeNull();
    expect(facts.tenderedPct).toBeNull();
    expect(facts.finalPriceRupees).toBe(2850);
    expect(rejects).toHaveLength(2);
    expect(rejects.map((r) => r.field).sort()).toEqual(["finalSizeCr", "tenderedPct"]);
  });
});

describe("matchBuybackCompletionTarget — the five-rule conservative match", () => {
  const mention = { ticker: "TATASTEEL", dateKey: "2026-02-20" };

  function row(over: Partial<CaRowFixture>): CaRowFixture {
    return {
      id: "x",
      ticker: "TATASTEEL",
      companyName: "Tata Steel Ltd",
      kind: "BUYBACK",
      dateKey: "2026-01-10",
      occurredAt: new Date("2026-01-10T10:00:00Z"),
      createdAt: new Date("2026-01-10T10:05:00Z"),
      valueCr: null,
      recordDateKey: null,
      exDateKey: null,
      finalSizeCr: null,
      finalPriceRupees: null,
      tenderedPct: null,
      title: "Board approves buyback",
      snippet: "a buyback of shares",
      ...over,
    };
  }

  test("a clean open buyback matches; the announced-size row is PREFERRED", () => {
    const noSize = row({ id: "a", dateKey: "2026-01-05" });
    const withSize = row({ id: "b", dateKey: "2026-01-10", valueCr: 2000 });
    expect(matchBuybackCompletionTarget(mention, [noSize, withSize])!.id).toBe("b");
  });

  test("rule by rule: wrong ticker / wrong kind / not-earlier / closed / itself-a-completion never match", () => {
    expect(matchBuybackCompletionTarget(mention, [row({ id: "w", ticker: "OTHERCO" })])).toBeNull();
    expect(matchBuybackCompletionTarget(mention, [row({ id: "w", kind: "DIVIDEND" })])).toBeNull();
    expect(matchBuybackCompletionTarget(mention, [row({ id: "w", dateKey: "2026-02-20" })])).toBeNull();
    expect(matchBuybackCompletionTarget(mention, [row({ id: "w", dateKey: "2026-03-01" })])).toBeNull();
    expect(matchBuybackCompletionTarget(mention, [row({ id: "w", finalSizeCr: 100 })])).toBeNull();
    expect(
      matchBuybackCompletionTarget(mention, [
        row({ id: "w", title: "Buyback completed", snippet: "the buyback has been completed" }),
      ]),
    ).toBeNull();
  });

  test("no size-carrying survivor → the most recent OPEN survivor wins (fully deterministic)", () => {
    const older = row({ id: "old", dateKey: "2026-01-01" });
    const newer = row({ id: "new", dateKey: "2026-01-15" });
    expect(matchBuybackCompletionTarget(mention, [older, newer])!.id).toBe("new");
  });

  test("an empty pool is null — no match is ever guessed", () => {
    expect(matchBuybackCompletionTarget(mention, [])).toBeNull();
  });
});

describe("runBuybackCompletionCatchUp — over the stored rows", () => {
  test("a completion mention lands its facts on the ORIGINAL announcement row (valueCr never touched)", async () => {
    const original = seedCaRow({ id: "orig", dateKey: "2026-01-10", valueCr: 2000 });

    seedCaRow({
      id: "done",
      dateKey: "2026-02-20",
      valueCr: null,
      title: COMPLETION_TITLE,
      snippet: COMPLETION_SNIPPET,
    });

    const res = await runBuybackCompletionCatchUp();
    expect(res.ok).toBe(true);
    expect(res.scanned).toBe(2);
    expect(res.applied).toBe(1);

    expect(original.finalSizeCr).toBe(1150);
    expect(original.finalPriceRupees).toBe(2850);
    expect(original.tenderedPct).toBe(45);
    expect(original.recordDateKey).toBe("2025-12-05");
    expect(original.exDateKey).toBe("2025-12-04");
    expect(original.valueCr).toBe(2000);
  });

  test("a re-run is a silent no-op (the target is closed; already-carried facts never re-alarm)", async () => {
    seedCaRow({ id: "orig", dateKey: "2026-01-10" });
    seedCaRow({ id: "done", dateKey: "2026-02-20", title: COMPLETION_TITLE, snippet: COMPLETION_SNIPPET });

    const first = await runBuybackCompletionCatchUp();
    expect(first.applied).toBe(1);
    const second = await runBuybackCompletionCatchUp();
    expect(second.applied).toBe(0);
    expect(caRows.find((r) => r.id === "orig")!.finalSizeCr).toBe(1150);
  });

  test("a completion mention that matches nothing is an honest abstention (logged, nothing stored)", async () => {

    seedCaRow({ id: "done", dateKey: "2026-02-20", title: COMPLETION_TITLE, snippet: COMPLETION_SNIPPET });

    const res = await runBuybackCompletionCatchUp();
    expect(res.ok).toBe(true);
    expect(res.applied).toBe(0);
    const done = caRows.find((r) => r.id === "done")!;
    expect(done.finalSizeCr).toBeNull();

    expect(verificationRows.some((v) => v.verdict === "UNVERIFIED" && String(v.reason).includes("matched no open BUYBACK row"))).toBe(true);
  });
});
