import { beforeEach, describe, expect, mock, test } from "bun:test";
import { parseFeedDateMs } from "../../src/lib/market-data/exchange-feeds";
import {
  parseOrderValueCr,
  looksLikeOrderWin,
  looksLikeCompletion,
  extractCompanyFromCompletionTitle,
  extractCompanyFromTitle,
  extractClientFromTitle,
  normalizeCompanyName,
  nameMatchScore,
  isGenericDescriptor,
  istDateKey,
  winLifecycle,
} from "../../src/lib/market-data/order-tracker";

describe("parseOrderValueCr — ₹-crore extraction", () => {
  test("₹ symbol with commas", () => {
    expect(parseOrderValueCr("Wins ₹1,200 crore order")).toBe(1200);
  });
  test("Rs prefix, cr abbreviation", () => {
    expect(parseOrderValueCr("Secures Rs 250 cr contract")).toBe(250);
  });
  test("INR prefix, crores plural", () => {
    expect(parseOrderValueCr("INR 300 crores deal")).toBe(300);
  });
  test("Rs. with decimals", () => {
    expect(parseOrderValueCr("Bags Rs. 1,234.5 crore order")).toBe(1234.5);
  });
  test("hyphenated ₹2,700-crore form", () => {
    expect(parseOrderValueCr("₹2,700-crore order from Railways")).toBe(2700);
  });
  test("multiple figures → the largest (the prize)", () => {
    expect(parseOrderValueCr("wins ₹100 crore and ₹500 crore orders")).toBe(500);
  });
  test("no crore figure → null (never guessed)", () => {
    expect(parseOrderValueCr("bags large order for supply")).toBeNull();
  });
  test("million without crore → null", () => {
    expect(parseOrderValueCr("wins $2 million contract")).toBeNull();
  });
  test("absurd magnitude → null (guard)", () => {
    expect(parseOrderValueCr("wins ₹99999999 crore order")).toBeNull();
  });
  test("empty/null-ish input → null", () => {
    expect(parseOrderValueCr("")).toBeNull();
  });

  test("'5 years 1,200 crore' → null (no real marker)", () => {
    expect(parseOrderValueCr("order book grows for 5 years 1,200 crore total")).toBeNull();
  });
  test("'IRB wins orders 1,200 crore' → null", () => {
    expect(parseOrderValueCr("IRB wins orders 1,200 crore")).toBeNull();
  });
  test("'directors approve 2,000 crore' → null", () => {
    expect(parseOrderValueCr("directors approve 2,000 crore expansion")).toBeNull();
  });
  test("real markers unaffected by the boundary fix", () => {
    expect(parseOrderValueCr("Secures Rs 250 cr contract")).toBe(250);
    expect(parseOrderValueCr("INR1,234.5 crore order")).toBe(1234.5);
  });

  test("TEGA CASE: order + m-cap in one headline → the ORDER value, never the mcap", () => {
    expect(parseOrderValueCr("Tega Industries wins Rs 126 crore order; m-cap Rs 15,931.58 crore")).toBe(126);
  });
  test("TEGA CASE variants: market cap / market value / enterprise value introducers", () => {
    expect(parseOrderValueCr("Tega Industries (market cap of Rs 15,931.58 crore) bags Rs 126 crore order")).toBe(126);
    expect(parseOrderValueCr("Tega Industries wins Rs 126 crore order, market value Rs 15,931.58 crore")).toBe(126);
    expect(parseOrderValueCr("Tega Industries bags Rs 126 crore order; enterprise value Rs 15,931.58 crore")).toBe(126);
    expect(parseOrderValueCr("Tega Industries, valued at Rs 15,931.58 crore, wins Rs 126 crore order")).toBe(126);
  });
  test("company-describer after the figure sizes the FIRM, not the order", () => {
    expect(parseOrderValueCr("₹42,000-crore company IRB wins ₹1,200-crore order")).toBe(1200);
    expect(parseOrderValueCr("IRB, a ₹42,000-crore firm, wins ₹1,200 crore order")).toBe(1200);
  });
  test("only company-size figures → honest null (never the mcap)", () => {
    expect(parseOrderValueCr("Tega Industries, a Rs 15,931.58-crore company, in focus")).toBeNull();
    expect(parseOrderValueCr("market cap ₹2,50,000 crore")).toBeNull();
  });
  test("multi-order headlines still take the prize (largest real order)", () => {
    expect(parseOrderValueCr("wins ₹100 crore and ₹500 crore orders, market cap ₹80,000 crore")).toBe(500);
  });
  test("British 'capitalisation' spelling and 'm cap' form excluded too", () => {
    expect(parseOrderValueCr("wins Rs 300 crore order; market capitalisation Rs 45,000 crore")).toBe(300);
    expect(parseOrderValueCr("wins Rs 300 crore order (m cap Rs 45,000 crore)")).toBe(300);
  });
});

describe("looksLikeOrderWin — pre-filter", () => {
  test("verb + order noun", () => {
    expect(looksLikeOrderWin("KPIT bags ₹250 crore order")).toBe(true);
  });
  test("contract + secures", () => {
    expect(looksLikeOrderWin("Titagarh secures contract from Indian Railways")).toBe(true);
  });
  test("LoA + receives", () => {
    expect(looksLikeOrderWin("RVNL receives LoA for new project")).toBe(true);
  });
  test("results news is NOT an order win", () => {
    expect(looksLikeOrderWin("Q3 results announced today, PAT up 18%")).toBe(false);
  });
  test("random market chatter → false", () => {
    expect(looksLikeOrderWin("Nifty closes higher led by banks")).toBe(false);
  });
  test("empty → false", () => {
    expect(looksLikeOrderWin("")).toBe(false);
  });
});

describe("extractCompanyFromTitle — winning company subject", () => {
  test("plain subject before the verb", () => {
    expect(extractCompanyFromTitle("KPIT Technologies bags order worth ₹250 crore from Bosch")).toBe("KPIT Technologies");
  });
  test("noise prefix stripped", () => {
    expect(extractCompanyFromTitle("Stock radar: Deep Industries bags order worth ₹1,200 crore")).toBe("Deep Industries");
  });
  test("'Order win:' headline style", () => {
    expect(extractCompanyFromTitle("Order win: Titagarh Rail Systems wins ₹500 crore contract")).toBe("Titagarh Rail Systems");
  });
  test("'Shares of' wrapper stripped", () => {
    expect(extractCompanyFromTitle("Shares of RVNL receives order worth Rs 400 crore")).toBe("RVNL");
  });
  test("parenthetical segment dropped", () => {
    expect(extractCompanyFromTitle("KEC Industries (India) bags order")).toBe("KEC Industries");
  });
  test("no subject before the verb → null", () => {
    expect(extractCompanyFromTitle("Bags order worth ₹250 crore")).toBeNull();
  });
  test("pure digits subject → null", () => {
    expect(extractCompanyFromTitle("1234 wins order")).toBeNull();
  });
});

describe("extractClientFromTitle — counterparty", () => {
  test("simple 'from X'", () => {
    expect(extractClientFromTitle("wins order worth ₹250 crore from Bosch")).toBe("Bosch");
  });
  test("multi-word client", () => {
    expect(extractClientFromTitle("secures contract from Indian Railways")).toBe("Indian Railways");
  });
  test("'from the …' filler → null", () => {
    expect(extractClientFromTitle("wins order from the Government of India")).toBeNull();
  });
  test("no from/for → null", () => {
    expect(extractClientFromTitle("bags ₹250 crore order")).toBeNull();
  });
  test("v4.22.0: money-garbage capture → null (the live Ceigall blind-spot)", () => {

    expect(extractClientFromTitle("Ceigall India JV Emerges L1 Bidder for Rs 705 Crore")).toBeNull();

    expect(extractClientFromTitle("Firm bags order for ₹1,200 crore")).toBeNull();
    expect(extractClientFromTitle("Wins EPC contract for 250 crore project")).toBeNull();

    expect(extractClientFromTitle("order for 250 500000 x")).toBeNull();

    expect(extractClientFromTitle("wins order worth ₹250 crore from Bosch")).toBe("Bosch");
    expect(extractClientFromTitle("JV emerges L1 bidder for MoRTH project")).toBe("MoRTH project");
  });
});

describe("normalizeCompanyName / nameMatchScore — resolution math", () => {
  test("Ltd suffix stripped", () => {
    expect(normalizeCompanyName("KPIT Technologies Ltd.")).toBe("kpit technologies");
  });
  test("parens + Limited + India suffix stripped", () => {
    expect(normalizeCompanyName("IRB Infrastructure (India) Limited")).toBe("irb infrastructure");
  });
  test("plain name kept", () => {
    expect(normalizeCompanyName("HDFC Bank")).toBe("hdfc bank");
  });
  test("exact-after-normalization scores 1", () => {
    expect(nameMatchScore("KPIT Technologies", "KPIT Technologies Ltd")).toBe(1);
  });
  test("disjoint names score 0", () => {
    expect(nameMatchScore("KPIT Technologies", "Bosch Ltd")).toBe(0);
  });
  test("subset expansion keeps a high score with penalty", () => {
    const s = nameMatchScore("IRB Infrastructure", "IRB Infrastructure Developers");
    expect(s).toBeGreaterThanOrEqual(0.8);
    expect(s).toBeLessThan(1);
  });
});

describe("istDateKey — IST calendar boundary", () => {
  test("18:29 UTC = 23:59 IST same day", () => {
    expect(istDateKey(Date.parse("2026-03-30T18:29:00Z"))).toBe("2026-03-30");
  });
  test("18:31 UTC = 00:01 IST next day", () => {
    expect(istDateKey(Date.parse("2026-03-30T18:31:00Z"))).toBe("2026-03-31");
  });
});

describe("isGenericDescriptor — anti false-attribution guard", () => {
  test("pure common-noun descriptor is rejected", () => {
    expect(isGenericDescriptor("Civil construction company")).toBe(true);
  });
  test("descriptor variants rejected", () => {
    expect(isGenericDescriptor("Power Transmission Company")).toBe(true);
    expect(isGenericDescriptor("Rail infrastructure firm")).toBe(false);
  });
  test("real names with common-noun tokens survive", () => {
    expect(isGenericDescriptor("Chennai Petroleum Company")).toBe(false);
    expect(isGenericDescriptor("Texmaco Rail & Engineering")).toBe(false);
    expect(isGenericDescriptor("Sharika Enterprises")).toBe(false);
    expect(isGenericDescriptor("NBCC (India)")).toBe(false);
  });
  test("single-token names never rejected (handled by length)", () => {
    expect(isGenericDescriptor("BHEL")).toBe(false);
  });
  test("empty → false", () => {
    expect(isGenericDescriptor("")).toBe(false);
  });
});

describe("normalizeCompanyName — all-suffix names normalise to NOTHING (live-sweep bug guard)", () => {

  test("'India Inc' normalises to empty (both tokens are suffixes)", () => {
    expect(normalizeCompanyName("India Inc")).toBe("");
  });
  test("more all-suffix shapes normalise to empty", () => {
    expect(normalizeCompanyName("Corp Ltd")).toBe("");
    expect(normalizeCompanyName("India Pvt")).toBe("");
    expect(normalizeCompanyName("India Limited")).toBe("");
    expect(normalizeCompanyName("Industries Inc")).toBe("");
  });
  test("a real name keeps signal after suffix stripping", () => {
    expect(normalizeCompanyName("20 Microns Ltd")).toBe("20 microns");
    expect(normalizeCompanyName("KPIT Technologies Ltd")).not.toBe("");
  });
});

describe("winLifecycle — V2 order lifecycle (fresh at read time)", () => {
  const DAY = 86_400_000;
  test("disclosed period → EXECUTING with a derived due date", () => {
    const now = Date.now();
    const lc = winLifecycle({ occurredAt: new Date(now - 2 * 30.44 * DAY), executionMonths: 18 });
    expect(lc.status).toBe("EXECUTING");
    expect(lc.monthsRemaining).toBeGreaterThan(15);
    expect(lc.dueOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
  test("undisclosed period → PERIOD UNDISCLOSED, null due date", () => {
    const lc = winLifecycle({ occurredAt: new Date(), executionMonths: null });
    expect(lc.status).toBe("PERIOD UNDISCLOSED");
    expect(lc.dueOn).toBeNull();
    expect(lc.monthsRemaining).toBeNull();
  });
  test("past deadline → OVERDUE (completion never assumed)", () => {
    const now = Date.now();
    const lc = winLifecycle({ occurredAt: new Date(now - 14 * 30.44 * DAY), executionMonths: 12 });
    expect(lc.status).toBe("OVERDUE");
    expect(lc.monthsRemaining).toBe(0);
  });
});

describe("extractCompanyFromCompletionTitle — completion headlines", () => {
  test("subject before the completion verb", () => {
    expect(extractCompanyFromCompletionTitle("Texmaco Rail commissions ₹500-crore wagon plant")).toBe("Texmaco Rail");
  });
  test("completes form", () => {
    expect(extractCompanyFromCompletionTitle("KEC International completes transmission project")).toBe("KEC International");
  });
  test("noise prefix stripped", () => {
    expect(extractCompanyFromCompletionTitle("Stock radar: RVNL completes bridge project on time")).toBe("RVNL");
  });
  test("no completion verb → null", () => {
    expect(extractCompanyFromCompletionTitle("KPIT bags ₹250 crore order")).toBeNull();
  });
  test("no subject before the verb → null", () => {
    expect(extractCompanyFromCompletionTitle("Commissions plant ahead of schedule")).toBeNull();
  });
});

describe("looksLikeCompletion — re-export from the order-impact engine", () => {
  test("available through the sweep module (completion + order context)", () => {
    expect(looksLikeCompletion("Texmaco Rail commissions ₹500-crore plant")).toBe(true);
    expect(looksLikeCompletion("Nifty closes higher led by banks")).toBe(false);
  });
});

describe("SWEEP_QUERIES battery — regression pin (the v4.15 CA drop made this class of loss real)", () => {
  test("no accidental duplicates", async () => {
    const { SWEEP_QUERIES } = await import("../../src/lib/market-data/order-tracker");
    expect(new Set(SWEEP_QUERIES).size).toBe(SWEEP_QUERIES.length);
  });

  test("the official exchange + tender-portal angles are present (the owner's priority ordering)", async () => {
    const { SWEEP_QUERIES } = await import("../../src/lib/market-data/order-tracker");
    const q = SWEEP_QUERIES.join(" | ");
    expect(q).toContain("site:bseindia.com");
    expect(q).toContain("site:gem.gov.in");
    expect(q).toContain("site:eprocure.gov.in");
    expect(q).toContain("site:ipindiaservices.gov.in");
  });
});

interface WinRow {
  id: string;
  ticker: string | null;
  companyName: string;
  dateKey: string;
  title: string;
  valueCr: number | null;
  occurredAt: Date;
  createdAt: string;
  [k: string]: unknown;
}

const winRows: WinRow[] = [];
const annRows: Array<Record<string, unknown>> = [];
const verificationRows: Array<Record<string, unknown>> = [];
let winSeq = 0;

const db = {
  orderWin: {

    findMany: async (args?: { where?: Record<string, unknown>; select?: unknown; take?: number }) => {
      const where = (args?.where ?? {}) as Record<string, unknown>;
      let rows = [...winRows] as Array<Record<string, unknown>>;
      if (where.importedAt && typeof where.importedAt === "object") {
        const gte = (where.importedAt as { gte?: Date }).gte;
        if (gte) rows = rows.filter((r) => new Date(r.createdAt as string) >= gte);
      }
      if (where.companyName && typeof where.companyName === "object") {
        const names = new Set((where.companyName as { in?: string[] }).in ?? []);
        rows = rows.filter((r) => names.has(r.companyName as string));
      }
      if (where.dateKey && typeof where.dateKey === "object") {
        const keys = new Set((where.dateKey as { in?: string[] }).in ?? []);
        rows = rows.filter((r) => keys.has(r.dateKey as string));
      }

      if (where.occurredAt && typeof where.occurredAt === "object") {
        const { gte, lte } = where.occurredAt as { gte?: Date; lte?: Date };
        if (gte) rows = rows.filter((r) => new Date(r.occurredAt as string) >= gte);
        if (lte) rows = rows.filter((r) => new Date(r.occurredAt as string) <= lte);
      }
      if (where.completedAt === null) {
        rows = rows.filter((r) => r.completedAt == null);
      }
      if (where.OR) {
        const clauses = where.OR as Array<Record<string, { contains?: string }>>;
        rows = rows.filter((r) => clauses.some((c) => String(r.title ?? "").includes(c.title?.contains ?? "\u0000")));
      }
      const select = (args?.select ?? {}) as Record<string, true>;
      const out = rows.map((r) => (Object.keys(select).length > 0 ? Object.fromEntries(Object.entries(r).filter(([k]) => k in select)) : r));
      return (args?.take != null ? out.slice(0, args.take) : out) as WinRow[];
    },
    createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => {
      for (const d of data) winRows.push({ ...d, id: `w-${winSeq++}`, createdAt: new Date().toISOString() } as unknown as WinRow);
      return { count: data.length };
    },
    count: async () => winRows.length,
    update: async (args: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      const row = winRows.find((r) => r.id === (args.where.id as string));
      if (row) Object.assign(row, args.data);
      return row as WinRow;
    },
  },
  announcement: {
    findMany: async (args?: { where?: Record<string, unknown>; take?: number }) => {
      const where = (args?.where ?? {}) as Record<string, unknown>;
      let rows = [...annRows] as Array<Record<string, unknown>>;
      if (where.category) rows = rows.filter((r) => r.category === where.category);
      if (where.occurredAt && typeof where.occurredAt === "object") {
        const gte = (where.occurredAt as { gte?: Date }).gte;
        if (gte) rows = rows.filter((r) => new Date(r.occurredAt as string) >= gte);
      }
      return (args?.take != null ? rows.slice(0, args.take) : rows) as never[];
    },
    createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => {
      for (const d of data) annRows.push({ ...d, id: `a-${annRows.length}` });
      return { count: data.length };
    },

    create: async ({ data }: { data: Record<string, unknown> }) => {
      const row = { ...data, id: `a-${annRows.length}` };
      annRows.push(row);
      return row as never;
    },
    count: async () => annRows.length,
    deleteMany: async () => ({ count: 0 }),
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
    deleteMany: async () => ({ count: 0 }),
  },
  company: {
    findMany: async () => [],
  },

  liveStock: {
    findMany: async () => [
      { ticker: "DELTA", name: "Delta Corp Ltd", sector: "Consumer", marketCapCr: 4_000, type: "stock" },
    ],
  },

  appSetting: {
    findUnique: async ({ where }: { where: { key: string } }) =>
      Object.prototype.hasOwnProperty.call(settingStore, where.key) ? { key: where.key, value: settingStore[where.key] } : null,
    upsert: async ({ where, create }: { where: { key: string }; create: { key: string; value: string } }) => {
      settingStore[where.key] = create.value;
      return { key: where.key, value: create.value };
    },
  },
};

const settingStore: Record<string, string> = {};

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

const realExchangeFeeds = await import(
  require.resolve("@/lib/market-data/exchange-feeds") + "?iso=order-tracker-window-test"
);
mock.module("@/lib/market-data/exchange-feeds", () => ({
  ...realExchangeFeeds,
  tryExchangeAnnouncements: async () => ({
    bse: null,
    note: "BSE direct feed unreachable (mocked off) · NSE direct feed: not attempted",
  }),
}));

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

const SERVICE_PATH = require.resolve("../../src/lib/market-data/order-tracker");
const RESOLVER_PATH = require.resolve("../../src/lib/market-data/company-resolver");
const CACHE_PATH = require.resolve("../../src/lib/market-data/cache");
const VERIFICATION_SERVICE_PATH = require.resolve("../../src/lib/market-data/verification-service");

const ANNOUNCEMENT_MIRROR_PATH = require.resolve("../../src/lib/market-data/announcement-mirror");

const HISTORY_BACKFILL_PATH = require.resolve("../../src/lib/market-data/history-backfill");
const FRESH_HISTORY_BACKFILL = await import(HISTORY_BACKFILL_PATH + "?iso=order-tracker-window-test-hb");
mock.module(HISTORY_BACKFILL_PATH, () => FRESH_HISTORY_BACKFILL);
mock.module("@/lib/market-data/history-backfill", () => FRESH_HISTORY_BACKFILL);
if (require.cache[HISTORY_BACKFILL_PATH]) delete require.cache[HISTORY_BACKFILL_PATH];
const UNIVERSAL_PATH = require.resolve("@/lib/ai/universal");
for (const p of [SERVICE_PATH, RESOLVER_PATH, CACHE_PATH, VERIFICATION_SERVICE_PATH, ANNOUNCEMENT_MIRROR_PATH, HISTORY_BACKFILL_PATH, UNIVERSAL_PATH]) {
  if (require.cache[p]) delete require.cache[p];
}
try {
  (await import(CACHE_PATH)).cacheClear();
} catch {

}

const freshOTResolver = (await import(RESOLVER_PATH + "?iso=order-tracker-resolver")) as typeof import("../../src/lib/market-data/company-resolver");
freshOTResolver.resetResolverCacheForTests();
mock.module(RESOLVER_PATH, () => ({ ...freshOTResolver }));
mock.module("@/lib/market-data/company-resolver", () => ({ ...freshOTResolver }));

const UNIVERSAL_SPREAD = await import(
  require.resolve("@/lib/ai/universal") + "?iso=order-tracker-universal-spread"
);
const victimAiClient = async () => ({
  chat: {
    completions: {
      create: async () => {
        const next = llmQueue.shift();
        if (next == null) throw new Error("LLM queue empty");
        return { choices: [{ message: { content: next } }] };
      },
    },
  },
  functions: {
    invoke: async (_fn: string, args: { query: string; num: number; recency_days?: number }) => {
      invokeCalls.push(args);
      return searchHits;
    },
  },
});
const victimUniversalFactory = () => ({
  ...UNIVERSAL_SPREAD,
  aiClient: victimAiClient,
  sdkWebSearch: async (query: string, num = 8, recencyDays?: number): Promise<Hit[]> => {
    const args: { query: string; num: number; recency_days?: number } = { query, num };
    if (recencyDays) args.recency_days = recencyDays;
    const client = await victimAiClient();
    return (await client.functions.invoke("web_search", args)) as Hit[];
  },
});
mock.module(require.resolve("@/lib/ai/universal"), victimUniversalFactory);
mock.module("@/lib/ai/universal", victimUniversalFactory);

const { sweepOrderWins, ORDER_SWEEP_RECENCY_DAYS, reResolveUnresolvedOrderWins } = (await import(
  SERVICE_PATH + "?iso=order-tracker-window-test"
)) as typeof import("../../src/lib/market-data/order-tracker");

const DAY = 86_400_000;
const HEADLINE = "Deep Industries wins order worth ₹1,200 crore from Indian Railways";
const SNIPPET = "Deep Industries secured the contract; the order is worth ₹1,200 crore.";

beforeEach(() => {
  winRows.length = 0;
  annRows.length = 0;
  verificationRows.length = 0;
  winSeq = 0;
  searchHits = [];
  llmQueue = [];
  invokeCalls.length = 0;
  for (const k of Object.keys(settingStore)) delete settingStore[k];
});

describe("sweepOrderWins — the owner's 3-year history window (Task 17 #19, order 2026-10-03)", () => {

  const T = 60_000;

  test("ORDER_SWEEP_RECENCY_DAYS is exported at 90 and EVERY search asks for it (num 8 — was a fixed 6-day recency)", async () => {
    expect(ORDER_SWEEP_RECENCY_DAYS).toBe(90);
    expect(invokeCalls).toHaveLength(0);
    const res = await sweepOrderWins({ force: true });
    expect(res.ok).toBe(true);

    expect(res.searches).toBeGreaterThanOrEqual(1);
    expect(invokeCalls.length).toBe(res.searches);
    for (const c of invokeCalls) {
      expect(c.num).toBe(8);
      expect(c.recency_days).toBe(90);
    }
  }, T);

  test("hit dated 1000 days ago → ACCEPTED: the row persists WITH the article date (< 1095 — the 3-year window)", async () => {
    const hitMs = Date.now() - 1000 * DAY;
    searchHits = [
      { url: "https://news.example.com/deep-old", name: HEADLINE, snippet: SNIPPET, host_name: "news.example.com", date: new Date(hitMs).toISOString() },
    ];
    llmQueue = [JSON.stringify([{ idx: 0, company: "Deep Industries", valueCrore: 1200, client: "Indian Railways", executionMonths: null, announcedDate: null, completed: false }])];
    const res = await sweepOrderWins({ force: true });
    expect(res.ok).toBe(true);
    expect(res.llm).toBe("used");
    expect(res.candidates).toBe(1);
    expect(res.persisted).toBe(1);
    expect(res.rejected).toBe(0);
    expect(winRows).toHaveLength(1);

    expect(winRows[0].dateKey).toBe(istDateKey(hitMs));
    const parsedHitMs = parseFeedDateMs(new Date(hitMs).toISOString());
    expect(parsedHitMs).toBe(hitMs);
    expect(winRows[0].occurredAt.getTime()).toBe(hitMs);
    expect(winRows[0].companyName).toBe("Deep Industries");
    expect(winRows[0].valueCr).toBe(1200);
  }, T);

  test("hit dated 1150 days ago → date REJECTED (> 1095): the win is WITHHELD, never stamped with the import date (a wrong date is wrong data — owner order 2026-12-02)", async () => {
    const hitMs = Date.now() - 1150 * DAY;
    searchHits = [
      { url: "https://news.example.com/deep-ancient", name: HEADLINE, snippet: SNIPPET, host_name: "news.example.com", date: new Date(hitMs).toISOString() },
    ];
    llmQueue = [JSON.stringify([{ idx: 0, company: "Deep Industries", valueCrore: 1200, client: "Indian Railways", executionMonths: null, announcedDate: null, completed: false }])];
    const res = await sweepOrderWins({ force: true });
    expect(res.ok).toBe(true);

    expect(res.persisted).toBe(0);
    expect(winRows).toHaveLength(0);

    expect(verificationRows.length).toBeGreaterThanOrEqual(1);
    const dateReject = verificationRows.find((v) => v.verdict === "REJECTED");
    expect(dateReject).toBeTruthy();
    expect(String(dateReject?.reason)).toContain("WITHHELD");
  }, T);
});

describe("reResolveUnresolvedOrderWins — v1.7.7 stored-row heal", () => {

  const HT = 20_000;
  test("a NULL-ticker win heals from the current index (ticker + mcap + valueToMcapPct)", async () => {

    winRows.push({
      id: "w-heal-1",
      ticker: null,
      companyName: "Delta Corp",
      dateKey: "2026-10-03",
      title: "Delta Corp bags order worth Rs 100 crore",
      valueCr: 100,
      occurredAt: new Date(),
      createdAt: new Date().toISOString(),
      sector: null,
      marketCapCr: null,
      valueToMcapPct: null,
    });
    const healed = await reResolveUnresolvedOrderWins();
    expect(healed).toBe(1);
    expect(winRows[0].ticker).toBe("DELTA");
    expect(winRows[0].marketCapCr).toBe(4_000);
    expect(winRows[0].sector).toBe("Consumer");
    expect(winRows[0].valueToMcapPct).toBeCloseTo(2.5, 6);
  }, HT);

  test("a genuinely-unresolvable name stays NULL (never fabricated) + no-ticker wins with no value keep valueToMcapPct null", async () => {
    winRows.push({
      id: "w-heal-2",
      ticker: null,
      companyName: "Cable manufacturer",
      dateKey: "2026-10-03",
      title: "Cable manufacturer bags new order worth Rs 3,009.99 crore",
      valueCr: 3_009.99,
      occurredAt: new Date(),
      createdAt: new Date().toISOString(),
    });
    winRows.push({
      id: "w-heal-3",
      ticker: null,
      companyName: "Delta Corp",
      dateKey: "2026-10-03",
      title: "Delta Corp wins order (value undisclosed)",
      valueCr: null,
      occurredAt: new Date(),
      createdAt: new Date().toISOString(),
    });
    const healed = await reResolveUnresolvedOrderWins();
    expect(healed).toBe(1);
    expect(winRows[0].ticker).toBeNull();
    expect(winRows[1].ticker).toBe("DELTA");
    expect(winRows[1].valueToMcapPct).toBeNull();
  }, HT);
});

describe("sweepOrderWins — the history-backfill leg (owner's 2026-10-12 old-data order)", () => {
  const T = 90_000;

  test("backfill:true → date-anchored searches for EVERY pending month (no recency — the month carries the period), then the regular battery", async () => {
    searchHits = [];
    llmQueue = ["[]"];
    const res = await sweepOrderWins({ force: true, backfill: true });
    expect(res.ok).toBe(true);
    expect(res.backfill).not.toBeNull();
    expect(res.backfill!.months).toBe(36);

    const anchored = invokeCalls.filter((c) => c.query.includes(" 202") && /order|commissioned/.test(c.query));
    expect(anchored.length).toBe(72);
    for (const c of anchored) expect(c.recency_days).toBeUndefined();
    for (const c of anchored) expect(c.num).toBe(8);

    expect(anchored.some((c) => c.query.includes("March 2025"))).toBe(true);
    expect(anchored.some((c) => c.query.includes("January 2024"))).toBe(true);

    expect(invokeCalls.some((c) => c.recency_days === 90)).toBe(true);
  }, T);

  test("a second backfill sweep finds NOTHING pending (months are progress-marked, never re-searched)", async () => {

    const { monthBuckets, BACKFILL_STORE_KEYS } = await import("../../src/lib/market-data/history-backfill");
    settingStore[BACKFILL_STORE_KEYS.orders] = JSON.stringify({
      done: monthBuckets(1095).map((b) => b.key),
      lastRunAt: new Date().toISOString(),
      lastResult: { searches: 72, hits: 0 },
      persistedTotal: 0,
    });
    searchHits = [];
    llmQueue = ["[]"];
    const before = invokeCalls.length;
    const res = await sweepOrderWins({ force: true, backfill: true });
    expect(res.ok).toBe(true);
    expect(res.backfill).toBeNull();

    expect(invokeCalls.length - before).toBeLessThanOrEqual(21);
    expect(invokeCalls.slice(before).every((c) => c.recency_days === 90)).toBe(true);
  }, T);

  test("backfill:false (the default) never runs the history leg", async () => {
    searchHits = [];
    llmQueue = ["[]"];
    const res = await sweepOrderWins({ force: true });
    expect(res.ok).toBe(true);
    expect(res.backfill).toBeNull();
    expect(invokeCalls.every((c) => c.recency_days === 90)).toBe(true);
  }, T);
});

describe("applyCompletions — re-anchored to the COMPLETION's own date (2026-10-12 fix)", () => {
  const T = 30_000;

  test("a 2025 completion article closes a 2024 win at the DISCLOSED date (not the sweep time, not now-anchored)", async () => {

    const winMs = Date.now() - 900 * DAY;
    winRows.push({
      id: "w-old-1",
      ticker: "DELTA",
      companyName: "Delta Corp",
      dateKey: istDateKey(winMs),
      occurredAt: new Date(winMs).toISOString(),
      createdAt: new Date().toISOString(),
      title: "Delta Corp bags order worth Rs 100 crore",
      valueCr: 100,
      completedAt: null,
    } as unknown as WinRow);

    const completionMs = Date.now() - 550 * DAY;
    searchHits = [
      { url: "https://bseindia.com/completed", name: "Delta Corp project commissioned", snippet: "Delta Corp announced the project is completed and commissioned", host_name: "bseindia.com", date: new Date(completionMs).toISOString() },
    ];
    llmQueue = [
      JSON.stringify([{ idx: 0, company: "Delta Corp", valueCrore: null, client: null, executionMonths: null, announcedDate: istDateKey(completionMs), completed: true }]),
    ];
    const res = await sweepOrderWins({ force: true });
    expect(res.ok).toBe(true);
    expect(res.completions).toBe(1);

    expect(winRows[0].completedAt).not.toBeNull();
    const closedMs = new Date(String(winRows[0].completedAt)).getTime();
    expect(istDateKey(closedMs)).toBe(istDateKey(completionMs));
    expect(closedMs).toBeLessThan(Date.now() - 400 * DAY);

    const mirror = annRows.find((a) => String(a.title).startsWith("COMPLETED:")) as Record<string, unknown> | undefined;
    expect(mirror).toBeDefined();
    expect(istDateKey(new Date(String(mirror!.occurredAt)).getTime())).toBe(istDateKey(completionMs));
  }, T);

  test("a completion dated BEFORE the win cannot close it (the win must precede the completion)", async () => {
    const winMs = Date.now() - 100 * DAY;
    winRows.push({
      id: "w-new-1",
      ticker: "DELTA",
      companyName: "Delta Corp",
      dateKey: istDateKey(winMs),
      occurredAt: new Date(winMs).toISOString(),
      createdAt: new Date().toISOString(),
      title: "Delta Corp bags order worth Rs 100 crore",
      valueCr: 100,
      completedAt: null,
    } as unknown as WinRow);

    const completionMs = Date.now() - 500 * DAY;
    searchHits = [
      { url: "https://bseindia.com/too-early", name: "Delta Corp project commissioned", snippet: "Delta Corp announced the project is completed", host_name: "bseindia.com", date: new Date(completionMs).toISOString() },
    ];
    llmQueue = [
      JSON.stringify([{ idx: 0, company: "Delta Corp", valueCrore: null, client: null, executionMonths: null, announcedDate: istDateKey(completionMs), completed: true }]),
    ];
    const res = await sweepOrderWins({ force: true });
    expect(res.ok).toBe(true);
    expect(res.completions).toBe(0);
    expect(winRows[0].completedAt).toBeNull();
  }, T);
});
