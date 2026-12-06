import { beforeEach, describe, expect, mock, test } from "bun:test";

interface AnnRow {
  id: string;
  ticker: string;
  companyName: string;
  dateKey: string;
  occurredAt: Date;
  category: string;
  title: string;
  snippet: string | null;
  url: string | null;
  source: string;
  sourceRef: string | null;
}

const annRows: AnnRow[] = [];
let seq = 0;

const db = {
  announcement: {
    findMany: async ({ where }: { where: { ticker: { in: string[] } } }) =>
      annRows.filter((r) => where.ticker.in.includes(r.ticker)).map((r) => ({
        ticker: r.ticker,
        dateKey: r.dateKey,
        category: r.category,
        title: r.title,
      })),
    createMany: async ({ data }: { data: Array<Omit<AnnRow, "id">> }) => {
      for (const d of data) annRows.push({ ...d, id: `ann-${++seq}` });
      return { count: data.length };
    },
  },
};

mock.module("@/lib/db", () => ({ db }));

mock.module(require.resolve("@/lib/db"), () => ({ db }));

const ENGINE_PATH = require.resolve("../../src/lib/research/daily-engine");
const ENGINE_FRESH = ENGINE_PATH + "?iso=daily-engine-announcements-test";
for (const p of [ENGINE_PATH]) {
  if (require.cache[p]) delete require.cache[p];
}
const mod = (await import(ENGINE_FRESH)) as typeof import("../../src/lib/research/daily-engine");
const { persistDeltaAnnouncements } = mod;
type MoverRec = import("../../src/lib/research/daily-engine").MoverRec;

function mover(ticker: string, freshFlags: string[], overrides: Partial<MoverRec> = {}): MoverRec {
  return {
    ticker,
    name: `${ticker} Ltd`,
    depth: "snapshot",
    price: 100,
    prevPrice: 100,
    changePct: 0,
    pe: 20,
    prevPe: 20,
    epsChangePct: null,
    verdict: "moderate valuation band",
    prevVerdict: null,
    marketCapCr: 1_000,
    priceChangePct: 0,
    flags: freshFlags,
    freshFlags,
    queued: false,
    ...overrides,
  };
}

beforeEach(() => {
  annRows.length = 0;
  seq = 0;
});

describe("persistDeltaAnnouncements — the seed-day flood guard", () => {
  const DAY = "2026-09-06";
  const AT = new Date("2026-09-06T13:15:00Z");

  test("SEED day (firstRun): the NEW flood is suppressed — thousands of 'new listings' never land in the feed", async () => {

    const movers = Array.from({ length: 500 }, (_, i) => mover(`CO${i}`, ["NEW"]));
    const n = await persistDeltaAnnouncements(movers, DAY, AT, true);
    expect(n).toBe(0);
    expect(annRows).toHaveLength(0);
  });

  test("NORMAL day: a genuine NEW listing IS announced (the guard must not over-suppress)", async () => {
    const n = await persistDeltaAnnouncements([mover("FRESHIPO", ["NEW"])], DAY, AT, false);
    expect(n).toBe(1);
    expect(annRows[0].category).toBe("ipo");
    expect(annRows[0].title).toContain("New listing detected");
    expect(annRows[0].ticker).toBe("FRESHIPO");
  });

  test("seed day does NOT suppress the fundamental categories — earnings/mcap/52w still announce", async () => {
    const movers: MoverRec[] = [
      mover("AAA", ["EARNINGS▲"], { epsChangePct: 12.5, pe: 22, prevPe: 25 }),
      mover("BBB", ["MCAP▼"], { marketCapCr: 900 }),
      mover("CCC", ["52W-LOW"]),
      mover("DDD", ["PROFIT→LOSS"], { pe: -5, prevPe: 20 }),
    ];
    const n = await persistDeltaAnnouncements(movers, DAY, AT, true);
    expect(n).toBe(4);
    expect(annRows.filter((r) => r.category === "ipo")).toHaveLength(0);
    expect(annRows.filter((r) => r.category === "result").length).toBe(2);
    expect(annRows.filter((r) => r.category === "move")).toHaveLength(1);
    expect(annRows.filter((r) => r.category === "52w")).toHaveLength(1);
  });

  test("same-day re-run stays idempotent (unique-key dedupe) — no duplicate rows", async () => {
    const m = mover("AAA", ["EARNINGS▲"], { epsChangePct: 9, pe: 21, prevPe: 23 });
    const first = await persistDeltaAnnouncements([m], DAY, AT, false);
    const second = await persistDeltaAnnouncements([m], DAY, AT, false);
    expect(first).toBe(1);
    expect(second).toBe(0);
    expect(annRows).toHaveLength(1);
  });
});
