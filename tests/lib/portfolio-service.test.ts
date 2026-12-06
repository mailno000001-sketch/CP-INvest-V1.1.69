import { beforeEach, describe, expect, mock, test } from "bun:test";

interface FakeReview { id: string; date: string; status: string }
interface FakeHolding {
  id: string; companyId: string; allocationPct: number; purchasePrice: number;
  purchaseDate: string | null; quantity: number | null; thesis: string;
  createdAt: Date; reviews: FakeReview[];
}
interface FakePortfolio {
  id: string; name: string; type: string; note: string | null;
  createdAt: Date; holdings: FakeHolding[];
}

const db = {
  portfolio: {
    findMany: async (): Promise<FakePortfolio[]> => [...state.portfolios].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
    findUnique: async ({ where }: { where: { id: string } }): Promise<FakePortfolio | null> =>
      state.portfolios.find((p) => p.id === where.id) ?? null,
    create: async ({ data }: { data: { name: string; type: string; note?: string } }) => {
      const p: FakePortfolio = { id: `pf-${++state.seq}`, createdAt: new Date(), holdings: [], ...data, note: data.note ?? null };
      state.portfolios.push(p);
      return p;
    },
  },
  holding: {
    create: async ({ data }: { data: Omit<FakeHolding, "id" | "createdAt" | "reviews"> }) => {
      const h: FakeHolding = { id: `hl-${++state.seq}`, createdAt: new Date(), reviews: [], ...data };
      return h;
    },
    update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => ({ id: where.id, ...data }),
  },
  company: {
    findUnique: async ({ where }: { where: { id: string } }) =>
      state.companies.find((c) => c.id === where.id) ?? null,
  },
};

const state: {
  seq: number;
  portfolios: FakePortfolio[];
  companies: { id: string; ticker: string }[];
  details: Record<string, Record<string, unknown>>;
} = { seq: 0, portfolios: [], companies: [], details: {} };

;(db as Record<string, unknown>).$transaction = async (arg: unknown, _opts?: unknown) => {
  if (typeof arg === "function") return (arg as (tx: unknown) => Promise<unknown>)(db);
  if (Array.isArray(arg)) return Promise.all(arg);
  throw new Error("fake $transaction: unsupported shape");
};
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

const realAnalytics = await import(
  require.resolve("../../src/lib/analytics-service") + "?iso=portfolio-service-test"
);
mock.module("@/lib/analytics-service", () => ({
  ...realAnalytics,
  getStockDetail: async (id: string) => state.details[id] ?? null,
  getScreenerRows: async () => [],
  invalidateCache: () => undefined,
}));
mock.module(require.resolve("../../src/lib/analytics-service"), () => ({
  ...realAnalytics,
  getStockDetail: async (id: string) => state.details[id] ?? null,
  getScreenerRows: async () => [],
  invalidateCache: () => undefined,
}));

for (const poisoned of [
  require.resolve("../../src/lib/analytics-service"),
  require.resolve("../../src/lib/portfolio-service"),
]) {
  if (require.cache[poisoned]) delete require.cache[poisoned];
}
const {
  createPortfolio,
  addHolding,
  updateHolding,
  getPortfolio,
  listPortfolios,
  PORTFOLIO_TYPES,
  PORTFOLIO_TYPE_LABELS,
} = (await import(
  require.resolve("../../src/lib/portfolio-service") + "?iso=portfolio-service-test"
)) as typeof import("../../src/lib/portfolio-service");

beforeEach(() => {
  state.seq = 0;
  state.portfolios = [];
  state.companies = [{ id: "c-1", ticker: "CMPND" }, { id: "c-2", ticker: "BNKSY" }, { id: "c-3", ticker: "CYCLS" }];
  state.details = {};
});

describe("portfolio type vocabulary", () => {
  test("exactly 4 legal types with labels", () => {
    expect(PORTFOLIO_TYPES).toEqual(["coffee-can", "quality", "value", "custom"]);
    expect(PORTFOLIO_TYPE_LABELS["coffee-can"]).toContain("Saurabh Mukherjea");
    expect(PORTFOLIO_TYPE_LABELS.quality).toContain("Quality");
    expect(PORTFOLIO_TYPE_LABELS.value).toContain("Value");
    expect(PORTFOLIO_TYPE_LABELS.custom).toContain("Custom");
  });
});

describe("createPortfolio — type coercion and discipline notes", () => {
  test("valid type passes through; an explicit note is honoured verbatim", async () => {
    const p = await createPortfolio({ name: "Core", type: "coffee-can", note: "  My own mandate  " });
    expect(p.type).toBe("coffee-can");
    expect(p.note).toBe("My own mandate");
  });
  test("an UNKNOWN type is coerced to custom (never stored as junk)", async () => {
    const p = await createPortfolio({ name: "Odd", type: "meme-stonks" });
    expect(p.type).toBe("custom");
  });
  test("each type carries its default discipline note when none is given", async () => {
    const cc = await createPortfolio({ name: "A", type: "coffee-can" });
    expect(cc.note).toContain("Strict Saurabh Mukherjea discipline");
    const q = await createPortfolio({ name: "B", type: "quality" });
    expect(q.note).toContain("Quality at a fair price");
    const v = await createPortfolio({ name: "C", type: "value" });
    expect(v.note).toContain("margin of safety");
    const cust = await createPortfolio({ name: "D", type: "custom" });
    expect(cust.note).toContain("Custom mandate");
  });
  test("a blank note falls back to the type default", async () => {
    const p = await createPortfolio({ name: "E", type: "value", note: "   " });
    expect(p.note).toContain("margin of safety");
  });
});

function seedTargetPortfolio(): void {
  state.portfolios.push({
    id: "pf-1", name: "Core", type: "custom", note: null, createdAt: new Date("2026-01-01"), holdings: [],
  });
}

describe("addHolding — NO THESIS, NO HOLDING", () => {
  test("rejects an unknown company (companies are never silently created)", async () => {
    await expect(
      addHolding("pf-1", { companyId: "ghost", allocationPct: 10, purchasePrice: 100, thesis: "This is a long thesis of at least 20 characters" }),
    ).rejects.toThrow("Company not found");
  });
  test("rejects an unknown portfolio (a bogus portfolio id is refused, never a silent 500)", async () => {
    await expect(
      addHolding("pf-ghost", { companyId: "c-1", allocationPct: 10, purchasePrice: 100, thesis: "This is a long thesis of at least 20 characters" }),
    ).rejects.toThrow("Portfolio not found");
  });
  test("rejects a missing thesis", async () => {
    await expect(
      addHolding("pf-x", { companyId: "c-1", allocationPct: 10, purchasePrice: 100, thesis: "" }),
    ).rejects.toThrow(/thesis/i);
  });
  test("rejects a too-short thesis (< 20 characters)", async () => {
    await expect(
      addHolding("pf-x", { companyId: "c-1", allocationPct: 10, purchasePrice: 100, thesis: "too short" }),
    ).rejects.toThrow(/20/);
  });
  test("a 20-character thesis is exactly legal", async () => {
    seedTargetPortfolio();
    const h = await addHolding("pf-1", { companyId: "c-1", allocationPct: 10, purchasePrice: 100, thesis: "12345678901234567890" });
    expect(h.thesis).toBe("12345678901234567890");
  });
  test("the thesis is stored trimmed", async () => {
    seedTargetPortfolio();
    const h = await addHolding("pf-1", {
      companyId: "c-1", allocationPct: 10, purchasePrice: 100,
      thesis: "   A long and considered investment thesis   ",
    });
    expect(h.thesis).toBe("A long and considered investment thesis");
  });
  test("v4.16.5: out-of-range allocation is REFUSED (a 201 storing a different number than typed hides the mistake)", async () => {
    seedTargetPortfolio();
    await expect(addHolding("pf-1", { companyId: "c-1", allocationPct: 150, purchasePrice: 100, thesis: "x".repeat(30) })).rejects.toThrow(/0 and 100/);
    await expect(addHolding("pf-1", { companyId: "c-1", allocationPct: -20, purchasePrice: 100, thesis: "x".repeat(30) })).rejects.toThrow(/0 and 100/);
    await expect(addHolding("pf-1", { companyId: "c-1", allocationPct: Number.NaN, purchasePrice: 100, thesis: "x".repeat(30) })).rejects.toThrow(/0 and 100/);

    const negPrice = await addHolding("pf-1", { companyId: "c-1", allocationPct: 10, purchasePrice: -50, thesis: "x".repeat(30) });
    expect(negPrice.purchasePrice).toBe(0);
  });
  test("v4.16.5: purchaseDate must be a real ISO calendar date (free text used to blank 'Held for N days')", async () => {
    seedTargetPortfolio();
    await expect(addHolding("pf-1", { companyId: "c-1", allocationPct: 10, purchasePrice: 100, thesis: "x".repeat(30), purchaseDate: "asap" })).rejects.toThrow(/ISO calendar date/);
    await expect(addHolding("pf-1", { companyId: "c-1", allocationPct: 10, purchasePrice: 100, thesis: "x".repeat(30), purchaseDate: "05-01-2024" })).rejects.toThrow(/ISO calendar date/);
    await expect(addHolding("pf-1", { companyId: "c-1", allocationPct: 10, purchasePrice: 100, thesis: "x".repeat(30), purchaseDate: "2024-02-30" })).rejects.toThrow(/ISO calendar date/);
    const ok = await addHolding("pf-1", { companyId: "c-1", allocationPct: 10, purchasePrice: 100, thesis: "x".repeat(30), purchaseDate: "2024-02-29" });
    expect(ok.purchaseDate).toBe("2024-02-29");
    const none = await addHolding("pf-1", { companyId: "c-1", allocationPct: 10, purchasePrice: 100, thesis: "x".repeat(30) });
    expect(none.purchaseDate).toBeNull();
  });
});

describe("updateHolding — the thesis discipline is NEVER relaxable", () => {
  test("tightening below 20 characters is refused", async () => {
    await expect(updateHolding("h-1", { thesis: "short again" })).rejects.toThrow(/20/);
    await expect(updateHolding("h-1", { thesis: "" })).rejects.toThrow(/thesis/i);
  });
  test("v4.16.5: out-of-range allocation patches are refused like creation", async () => {
    await expect(updateHolding("h-1", { allocationPct: 500 })).rejects.toThrow(/0 and 100/);
    await expect(updateHolding("h-1", { allocationPct: -1 })).rejects.toThrow(/0 and 100/);
    expect((await updateHolding("h-1", { purchasePrice: -5 })).purchasePrice).toBe(0);
    await expect(updateHolding("h-1", { purchaseDate: "whenever" })).rejects.toThrow(/ISO calendar date/);
  });
  test("non-numeric fields pass through untouched (null allowed)", async () => {
    const h = await updateHolding("h-1", { purchaseDate: null, quantity: 25 });
    expect(h.purchaseDate).toBeNull();
    expect(h.quantity).toBe(25);
  });
  test("a valid ISO purchaseDate patch round-trips", async () => {
    const h = await updateHolding("h-1", { purchaseDate: "2025-06-15" });
    expect(h.purchaseDate).toBe("2025-06-15");
  });
});

function detail(over: {
  price?: number | null;
  bq?: number | null;
  compounder?: number | null;
  riskLevel?: number | null;
  classification?: string | null;
  verdict?: string | null;
}): Record<string, unknown> {
  return {
    profile: { ticker: "CMPND", name: "Compounder Industries", sector: "Information Technology", price: over.price ?? null },
    businessQuality: { total: over.bq ?? null },
    compounder: { total: over.compounder ?? null },
    intelligentInvestor: { total: 70 },
    redFlags: { highCount: over.riskLevel ?? null },
    coffeeCan: { status: "SAURABH MUKHERJEA PASS" },
    marginOfSafety: { mosBasePct: 15 },
    finalReport: { classification: over.classification ?? null, valuationVerdict: over.verdict ?? null },
  };
}

function seedPortfolio(): FakePortfolio {
  const p: FakePortfolio = {
    id: "pf-1", name: "Core", type: "coffee-can", note: null, createdAt: new Date("2026-01-01"),
    holdings: [
      {
        id: "h-1", companyId: "c-1", allocationPct: 40.25, purchasePrice: 100, purchaseDate: "2025-01-01",
        quantity: 10, thesis: "Compounder discipline, held through noise", createdAt: new Date("2025-01-02"),
        reviews: [
          { id: "r-1", date: "2025-06-30", status: "HOLD" },
          { id: "r-2", date: "2026-06-30", status: "REVIEW" },
        ],
      },
      {
        id: "h-2", companyId: "c-2", allocationPct: 59.5, purchasePrice: 200, purchaseDate: null,
        quantity: null, thesis: "Bank licence moat, ROE story intact", createdAt: new Date("2025-02-02"),
        reviews: [],
      },
    ],
  };
  state.portfolios.push(p);
  return p;
}

describe("getPortfolio — live hydration", () => {
  test("returns null for a missing portfolio", async () => {
    expect(await getPortfolio("ghost")).toBeNull();
  });

  test("hydrates every documented live field from the engine output", async () => {
    seedPortfolio();
    state.details["c-1"] = detail({ price: 150, bq: 74, compounder: 76, riskLevel: 0, classification: "Quality Compounder", verdict: "Reasonable" });
    state.details["c-2"] = detail({ price: 180, bq: 68, compounder: 65, riskLevel: 2, classification: "Watchlist", verdict: "Rich" });

    const pf = await getPortfolio("pf-1")!;
    const h1 = pf!.holdings.find((h) => h.id === "h-1")!;
    const h2 = pf!.holdings.find((h) => h.id === "h-2")!;

    expect(pf!.typeLabel).toBe("Saurabh Mukherjea portfolio");
    expect(h1.currentPrice).toBe(150);
    expect(h1.priceChangePct).toBeCloseTo(50, 6);
    expect(h1.qualityScore).toBe(74);
    expect(h1.classification).toBe("Quality Compounder");
    expect(h1.coffeeCanStatus).toBe("SAURABH MUKHERJEA PASS");

    expect(h1.latestReview!.id).toBe("r-2");
    expect(h1.latestReview!.status).toBe("REVIEW");
    expect(h2.latestReview).toBeNull();
    expect(h2.priceChangePct).toBeCloseTo(-10, 6);
  });

  test("missing engine output degrades to honest nulls (never zero scores)", async () => {
    seedPortfolio();

    const pf = await getPortfolio("pf-1")!;
    const h1 = pf!.holdings[0]!;
    expect(h1.currentPrice).toBeNull();
    expect(h1.priceChangePct).toBeNull();
    expect(h1.qualityScore).toBeNull();
    expect(h1.ticker).toBe("c-1");
    expect(h1.sector).toBe("—");
  });

  test("totals aggregate honestly — nulls excluded, never counted as zero", async () => {
    seedPortfolio();
    state.details["c-1"] = detail({ price: 150, bq: 74, compounder: 76, riskLevel: 0 });
    state.details["c-2"] = detail({ price: 180, bq: null, compounder: null, riskLevel: 3 });

    const pf = await getPortfolio("pf-1")!;
    expect(pf!.totals.holdingsCount).toBe(2);
    expect(pf!.totals.allocationSum).toBeCloseTo(99.8, 6);
    expect(pf!.totals.avgQuality).toBe(74);
    expect(pf!.totals.avgCompounder).toBe(76);
    expect(pf!.totals.highRiskCount).toBe(1);
    expect(pf!.totals.latestReviewStatuses).toEqual({ REVIEW: 1 });
  });

  test("the price-discipline note ships with every hydrated portfolio", async () => {
    seedPortfolio();
    const pf = await getPortfolio("pf-1")!;
    expect(pf!.noteOnPrice).toContain("never flagged for sale");
    expect(pf!.noteOnPrice).toContain("thesis review");
  });
});

describe("listPortfolios — ordering and shape", () => {
  test("returns portfolios newest-first with hydrated totals", async () => {
    seedPortfolio();
    state.portfolios.push({
      id: "pf-2", name: "Second", type: "value", note: null, createdAt: new Date("2026-03-01"), holdings: [],
    });
    const list = await listPortfolios();
    expect(list.map((p) => p.id)).toEqual(["pf-2", "pf-1"]);
    expect(list[1].totals.holdingsCount).toBe(2);
    expect(list[0].typeLabel).toBe("Value portfolio");
  });
  test("empty table → empty list (no fabrication)", async () => {
    expect(await listPortfolios()).toEqual([]);
  });
});

describe("addHolding/updateHolding — quantity is validated, not just stored (v4.16.4)", () => {
  test("addHolding rejects a negative quantity", async () => {
    seedTargetPortfolio();
    await expect(
      addHolding("pf-1", { companyId: "c-1", allocationPct: 10, purchasePrice: 100, quantity: -50, thesis: "x".repeat(30) }),
    ).rejects.toThrow(/non-negative number of shares/);
  });
  test("addHolding rejects a NaN quantity", async () => {
    seedTargetPortfolio();
    await expect(
      addHolding("pf-1", { companyId: "c-1", allocationPct: 10, purchasePrice: 100, quantity: Number.NaN, thesis: "x".repeat(30) }),
    ).rejects.toThrow(/non-negative number of shares/);
  });
  test("addHolding accepts quantity 0 and null (legal states)", async () => {
    seedTargetPortfolio();
    const zero = await addHolding("pf-1", { companyId: "c-1", allocationPct: 10, purchasePrice: 100, quantity: 0, thesis: "x".repeat(30) });
    expect(zero.quantity).toBe(0);
    const unknown = await addHolding("pf-1", { companyId: "c-1", allocationPct: 10, purchasePrice: 100, quantity: null, thesis: "x".repeat(30) });
    expect(unknown.quantity).toBeNull();
  });
  test("updateHolding rejects a negative quantity (the PATCH path)", async () => {
    await expect(updateHolding("hl-1", { quantity: -5 })).rejects.toThrow(/non-negative number of shares/);
  });
  test("updateHolding rejects a NaN quantity", async () => {
    await expect(updateHolding("hl-1", { quantity: Number.NaN })).rejects.toThrow(/non-negative number of shares/);
  });
  test("updateHolding still accepts a legal quantity and null (clearing)", async () => {
    const up = await updateHolding("hl-1", { quantity: 25 });
    expect((up as { quantity?: number | null }).quantity).toBe(25);
    const cleared = await updateHolding("hl-1", { quantity: null });
    expect((cleared as { quantity?: number | null }).quantity).toBeNull();
  });
});
