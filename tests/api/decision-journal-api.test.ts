import { beforeEach, describe, expect, mock, test } from "bun:test";
import { istDateKey } from "@/lib/engine/order-tracking";

interface DbJournalRow {
  id: string;
  ticker: string;
  action: string;
  dateKey: string;
  qty: number | null;
  price: number | null;
  conviction: number;
  thesisNote: string;
  predictionMethod: string | null;
  predictionDateKey: string | null;
  predictionBasePct: number | null;
  predictionConfidence: string | null;
  outcomeGrade: string;
  outcomeNote: string | null;
  reviewedAt: Date | null;
  createdAt: Date;
}

interface DbSnapshotRow {
  ticker: string;
  method: string;
  dateKey: string;
  basePct: number | null;
  confidence: string;
  driversJson: string;
  createdAt: Date;
}

let journalRows: DbJournalRow[] = [];
let snapshotRows: DbSnapshotRow[] = [];
let priceRows: Array<{ ticker: string; dateKey: string; close: number }> = [];
let seq = 0;

const DAY = 86_400_000;

const dateKeyOf = istDateKey;
const todayKey = dateKeyOf(Date.now());

const db = {
  decisionJournalEntry: {
    findMany: async () =>
      [...journalRows].sort((a, b) => (a.dateKey < b.dateKey ? 1 : a.dateKey > b.dateKey ? -1 : b.createdAt.getTime() - a.createdAt.getTime())),
    create: async ({ data }: { data: Omit<DbJournalRow, "id" | "createdAt"> }) => {

      const row: DbJournalRow = { ...data, outcomeGrade: data.outcomeGrade ?? "PENDING", id: `j${++seq}`, createdAt: new Date() } as DbJournalRow;
      journalRows.push(row);
      return row;
    },
    findUnique: async ({ where }: { where: { id: string } }) => journalRows.find((r) => r.id === where.id) ?? null,
    update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
      const row = journalRows.find((r) => r.id === where.id);
      if (!row) throw Object.assign(new Error("not found"), { code: "P2025" });
      Object.assign(row, data);
      return row;
    },
  },
  predictionSnapshot: {
    findMany: async ({
      where,
    }: {
      where: { ticker: string; method: string; dateKey: { gte: string; lte: string } };
    }) =>
      snapshotRows
        .filter(
          (s) =>
            s.ticker === where.ticker &&
            s.method === where.method &&
            s.dateKey >= where.dateKey.gte &&
            s.dateKey <= where.dateKey.lte,
        )
        .sort((a, b) => (a.dateKey < b.dateKey ? 1 : -1)),
  },
  stockPricePoint: {
    findMany: async ({ where }: { where: { ticker: { in: string[] } } }) =>
      priceRows.filter((p) => where.ticker.in.includes(p.ticker)).sort((a, b) => (a.dateKey < b.dateKey ? -1 : 1)),

    findFirst: async ({ where, orderBy }: { where: { ticker?: string; dateKey?: { lte?: string } }; orderBy?: { dateKey?: "asc" | "desc" } }) => {
      let rows = priceRows.filter(
        (p) => (!where?.ticker || p.ticker === where.ticker) && (!where?.dateKey?.lte || p.dateKey <= where.dateKey.lte!),
      );
      rows = rows.sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0));
      return orderBy?.dateKey === "desc" ? (rows[rows.length - 1] ?? null) : (rows[0] ?? null);
    },
  },
};

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

const ROUTE_PATH = require.resolve("../../src/app/api/decision-journal/route");
const { GET, POST, PATCH } = (await import(ROUTE_PATH + "?iso=decision-journal-api-test")) as {
  GET: () => Promise<Response>;
  POST: (req: Request) => Promise<Response>;
  PATCH: (req: Request) => Promise<Response>;
};

const json = async (r: Promise<Response> | Response) => {
  const res = await r;
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};
const post = (body: unknown) => POST(new Request("http://x/api/decision-journal", { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }));
const patch = (body: unknown) => PATCH(new Request("http://x/api/decision-journal", { method: "PATCH", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }));

const machineCall = (dateKey: string, basePct: number, confidence = "HIGH", driversJson = "{}"): DbSnapshotRow => ({
  ticker: "TCS",
  method: "forward-prediction",
  dateKey,
  basePct,
  confidence,
  driversJson,
  createdAt: new Date(),
});

describe("GET /api/decision-journal", () => {
  beforeEach(() => {
    journalRows = [];
    snapshotRows = [];
    priceRows = [];
    seq = 0;
  });

  test("an empty journal → the HONEST empty state (HTTP 200, never an error)", async () => {
    const { status, body } = await json(GET());
    expect(status).toBe(200);
    expect(body.entries).toEqual([]);
    expect(body.counts).toMatchObject({ total: 0, pending: 0, right: 0, wrong: 0, mixed: 0, reviewDue: 0 });
    expect(String(body.note)).toContain("No decisions logged yet");
  });

  test("a matured PENDING entry → the PENDING REVIEW hint + the realized move + the machine's tape-read SUGGESTION (never an auto-grade)", async () => {
    const decisionKey = dateKeyOf(Date.now() - 400 * DAY);
    journalRows.push({
      id: "j1", ticker: "TCS", action: "BUY", dateKey: decisionKey, qty: 10, price: null, conviction: 4,
      thesisNote: "compounding intact, buying the dip the thesis explains",
      predictionMethod: "forward-prediction", predictionDateKey: decisionKey, predictionBasePct: 14, predictionConfidence: "HIGH",
      outcomeGrade: "PENDING", outcomeNote: null, reviewedAt: null, createdAt: new Date(),
    });
    priceRows.push(
      { ticker: "TCS", dateKey: decisionKey, close: 100 },
      { ticker: "TCS", dateKey: todayKey, close: 123.4 },
    );
    const { status, body } = await json(GET());
    expect(status).toBe(200);
    const e = (body.entries as Array<Record<string, unknown>>)[0];
    expect(e.reviewHint).toBe("PENDING REVIEW");
    expect(e.realizedPct).toBe(23.4);
    expect(String(e.realizedNote)).toContain("the stored close on/before");
    expect(e.suggested).toMatchObject({ grade: "RIGHT" });
    expect(String((e.suggested as { reason: string }).reason)).toContain("+23.4%");
    expect(e.outcomeGrade).toBe("PENDING");
    expect(body.counts).toMatchObject({ total: 1, pending: 1, reviewDue: 1 });
  });

  test("an immature PENDING entry → no review hint and no suggestion (the window is still running)", async () => {
    journalRows.push({
      id: "j2", ticker: "INFY", action: "ADD", dateKey: todayKey, qty: null, price: 1500, conviction: 3,
      thesisNote: "adding on strength", predictionMethod: null, predictionDateKey: null, predictionBasePct: null, predictionConfidence: null,
      outcomeGrade: "PENDING", outcomeNote: null, reviewedAt: null, createdAt: new Date(),
    });
    priceRows.push({ ticker: "INFY", dateKey: todayKey, close: 1600 });
    const { body } = await json(GET());
    const e = (body.entries as Array<Record<string, unknown>>)[0];
    expect(e.reviewHint).toBeNull();
    expect(e.suggested).toBeNull();
    expect(e.realizedPct).toBeCloseTo(6.7, 1);
    expect(String(e.realizedNote)).toContain("the logged decision price");
  });
});

describe("POST /api/decision-journal — validation", () => {
  beforeEach(() => {
    journalRows = [];
    snapshotRows = [];
    priceRows = [];
    seq = 0;
  });

  test("action must be one of BUY/SELL/ADD/REDUCE (Rule 9: a delivery journal)", async () => {
    const { status, body } = await json(post({ ticker: "TCS", action: "SHORT", conviction: 3, thesisNote: "x" }));
    expect(status).toBe(400);
    expect(String(body.error)).toContain("BUY / SELL / ADD / REDUCE");
  });

  test("conviction must be an integer 1–5 and the thesis is REQUIRED (the habit is the point)", async () => {
    expect((await json(post({ ticker: "TCS", action: "BUY", conviction: 0, thesisNote: "x" }))).status).toBe(400);
    expect((await json(post({ ticker: "TCS", action: "BUY", conviction: 6, thesisNote: "x" }))).status).toBe(400);
    expect((await json(post({ ticker: "TCS", action: "BUY", conviction: 3, thesisNote: "   " }))).status).toBe(400);
    expect((await json(post({ action: "BUY", conviction: 3, thesisNote: "x" }))).status).toBe(400);
  });

  test("a future decision date is refused (the journal records decisions, not intentions)", async () => {
    const { status, body } = await json(
      post({ ticker: "TCS", action: "BUY", conviction: 3, thesisNote: "x", dateKey: dateKeyOf(Date.now() + 5 * DAY) }),
    );
    expect(status).toBe(400);
    expect(String(body.error)).toContain("future");
  });
});

describe("POST /api/decision-journal — the AUTO-LINK", () => {
  beforeEach(() => {
    journalRows = [];
    snapshotRows = [];
    priceRows = [];
    seq = 0;
  });

  test("the same-day forward-prediction call links with its base + confidence (what the machine said the day you decided)", async () => {
    snapshotRows.push(machineCall(todayKey, 14, "HIGH"));
    const { status, body } = await json(post({ ticker: "tcs", action: "BUY", conviction: 4, thesisNote: "compounding intact" }));
    expect(status).toBe(200);
    const entry = body.entry as Record<string, unknown>;
    expect(entry.ticker).toBe("TCS");
    expect(entry.dateKey).toBe(todayKey);
    expect(entry.predictionMethod).toBe("forward-prediction");
    expect(entry.predictionDateKey).toBe(todayKey);
    expect(entry.predictionBasePct).toBe(14);
    expect(entry.predictionConfidence).toBe("HIGH");
    expect(entry.outcomeGrade).toBe("PENDING");
    expect(String(body.note)).toContain("Logged with the machine's call");
  });

  test("the 7-day route cutoff: an 8-day-old machine call never links (the entry stands on its written thesis)", async () => {
    snapshotRows.push(machineCall(dateKeyOf(Date.now() - 8 * DAY), 14, "HIGH"));
    const { status, body } = await json(post({ ticker: "TCS", action: "BUY", conviction: 4, thesisNote: "x" }));
    expect(status).toBe(200);
    expect((body.entry as Record<string, unknown>).predictionMethod).toBeNull();
    expect(String(body.note)).toContain("without a linked prediction");
  });

  test("linkPrediction: false skips the link entirely (the owner's choice)", async () => {
    snapshotRows.push(machineCall(todayKey, 14, "HIGH"));
    const { status, body } = await json(
      post({ ticker: "TCS", action: "SELL", conviction: 2, thesisNote: "trimming into strength", linkPrediction: false }),
    );
    expect(status).toBe(200);
    expect((body.entry as Record<string, unknown>).predictionMethod).toBeNull();
    expect(body.linked).toBeNull();
  });
});

describe("PATCH /api/decision-journal — the owner's grade", () => {
  beforeEach(() => {
    journalRows = [];
    snapshotRows = [];
    priceRows = [];
    seq = 0;
    journalRows.push({
      id: "j9", ticker: "TCS", action: "BUY", dateKey: dateKeyOf(Date.now() - 400 * DAY), qty: null, price: null,
      conviction: 4, thesisNote: "the reason", predictionMethod: null, predictionDateKey: null,
      predictionBasePct: null, predictionConfidence: null, outcomeGrade: "PENDING", outcomeNote: null,
      reviewedAt: null, createdAt: new Date(),
    });
  });

  test("grading RIGHT stamps reviewedAt and keeps the note", async () => {
    const { status, body } = await json(patch({ id: "j9", outcomeGrade: "RIGHT", outcomeNote: "thesis played out" }));
    expect(status).toBe(200);
    const entry = body.entry as Record<string, unknown>;
    expect(entry.outcomeGrade).toBe("RIGHT");
    expect(entry.outcomeNote).toBe("thesis played out");
    expect(entry.reviewedAt).toBeTruthy();
  });

  test("grading back to PENDING clears reviewedAt (a re-open decision)", async () => {
    await json(patch({ id: "j9", outcomeGrade: "WRONG" }));
    const { body } = await json(patch({ id: "j9", outcomeGrade: "PENDING" }));
    const entry = body.entry as Record<string, unknown>;
    expect(entry.outcomeGrade).toBe("PENDING");
    expect(entry.reviewedAt).toBeNull();
  });

  test("an invalid grade, a missing id and an unknown id answer honestly (400 / 400 / 404)", async () => {
    expect((await json(patch({ id: "j9", outcomeGrade: "GREAT" }))).status).toBe(400);
    expect((await json(patch({ outcomeGrade: "RIGHT" }))).status).toBe(400);
    expect((await json(patch({ id: "nope", outcomeGrade: "RIGHT" }))).status).toBe(404);
    expect((await json(patch({ id: "j9" }))).status).toBe(400);
  });
});
