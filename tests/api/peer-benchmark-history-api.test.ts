import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

const HISTORY_READ_CAP = 52;

let historyFixture: Record<string, unknown> = {};
let historyCalls: string[] = [];
let reportFixture: Record<string, unknown> = {};
let passCalls: string[] = [];
let runningFlag = false;
let completedWeek = "2026-W48";
let historyThrows = false;
let passThrows = false;

const realHistoryModule = await import("../../src/lib/market-data/peer-benchmark-history-service");
const realHistoryModuleSnapshot = { ...realHistoryModule };
const historyModule = () => ({
  ...realHistoryModule,
  HISTORY_READ_CAP,
  getPeerBenchmarkHistory: async (ticker: string) => {
    historyCalls.push(ticker);
    if (historyThrows) throw new Error("history table locked");
    return { ...historyFixture };
  },
  runWeeklySnapshotPass: async (reason: string) => {
    passCalls.push(reason);
    if (passThrows) throw new Error("pass crashed");
    return { ...reportFixture };
  },
  isWeeklySnapshotPassRunning: () => runningFlag,
  getCompletedWeek: async () => completedWeek,
});

mock.module("@/lib/market-data/peer-benchmark-history-service", historyModule);
mock.module(require.resolve("@/lib/market-data/peer-benchmark-history-service"), historyModule);

const { GET, POST } = await import("../../src/app/api/peer-benchmark/history/route");
afterAll(() => {
  mock.module("@/lib/market-data/peer-benchmark-history-service", () => ({ ...realHistoryModuleSnapshot }));
  mock.module(require.resolve("@/lib/market-data/peer-benchmark-history-service"), () => ({ ...realHistoryModuleSnapshot }));
});


const req = (url: string): Request => new Request(url);
const post = (body: unknown): Request =>
  new Request("http://localhost/api/peer-benchmark/history", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  historyFixture = { weeks: [{ weekKey: "2026-W48", peers: 18 }], coverageWeeks: 12 };
  historyCalls = [];
  reportFixture = { snapshots: 5, written: 5 };
  passCalls = [];
  runningFlag = false;
  completedWeek = "2026-W48";
  historyThrows = false;
  passThrows = false;
});

describe("GET /api/peer-benchmark/history", () => {
  test("missing ?ticker → honest 400", async () => {
    const res = await GET(req("http://localhost/api/peer-benchmark/history"));
    expect(res.status).toBe(400);
    expect((await res.json() as { ok: boolean; error: string }).error).toBe("Missing ?ticker");
  });

  test("ticker normalized; payload + cap + completed week + pass flag in one read", async () => {
    runningFlag = true;
    const res = await GET(req("http://localhost/api/peer-benchmark/history?ticker=aaa"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { weeks: Array<Record<string, unknown>>; coverageWeeks: number; historyCapWeeks: number; completedWeek: string; passRunning: boolean };
    expect(body.weeks).toEqual(historyFixture.weeks as Array<Record<string, unknown>>);
    expect(body.coverageWeeks).toBe(12);
    expect(body.historyCapWeeks).toBe(52);
    expect(body.completedWeek).toBe("2026-W48");
    expect(body.passRunning).toBe(true);
    expect(historyCalls).toEqual(["AAA"]);
  });

  test("read failure → honest 500", async () => {
    historyThrows = true;
    const res = await GET(req("http://localhost/api/peer-benchmark/history?ticker=AAA"));
    expect(res.status).toBe(500);
    expect((await res.json() as { ok: boolean; error: string }).error).toBe("Peer benchmark history read failed");
  });
});

describe("POST /api/peer-benchmark/history — the weekly pass", () => {
  test("empty body defaults to action run → manual pass report", async () => {
    const res = await POST(post({}));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; report: Record<string, unknown> };
    expect(body.ok).toBe(true);
    expect(body.report).toEqual(reportFixture);
    expect(passCalls).toEqual(["manual"]);
  });

  test("unknown action → honest 400, pass never starts", async () => {
    const res = await POST(post({ action: "destroy" }));
    expect(res.status).toBe(400);
    expect((await res.json() as { ok: boolean; error: string }).error).toBe('unknown action "destroy"');
    expect(passCalls).toHaveLength(0);
  });

  test("invalid JSON body → the 400 from jsonBodyErrorResponse", async () => {
    const res = await POST(
      new Request("http://localhost/api/peer-benchmark/history", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "not json {{",
      }),
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("request body is not valid JSON");
    expect(passCalls).toHaveLength(0);
  });

  test("pass crash → honest 500", async () => {
    passThrows = true;
    const res = await POST(post({}));
    expect(res.status).toBe(500);
    expect((await res.json() as { ok: boolean; error: string }).error).toBe("Weekly snapshot pass failed");
  });
});

