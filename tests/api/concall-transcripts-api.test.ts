import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeTable, type Row } from "../helpers/fake-prisma-table";

const CONCALL_SOURCES = ["bse attachments", "sc tag"];

const transcripts: Row[] = [
  { ticker: "RELIANCE", verified: true, createdAt: new Date("2026-12-02T10:00:00Z") },
  { ticker: "RELIANCE", verified: false, createdAt: new Date("2026-11-28T10:00:00Z") },
  { ticker: "INFY", verified: true, createdAt: new Date("2026-11-20T10:00:00Z") },
];

let scheduleFixture: Record<string, unknown> = {};
let sweepCalls: Array<{ tickers?: string[]; limit?: number }> = [];
let findThrows = false;

const db = {
  concallTranscript: {
    ...fakeTable(transcripts),
    count: async (q?: { where?: Row }) => {
      if (findThrows) throw new Error("count failed");
      return transcripts.filter((t) => {
        const w = q?.where as Row | undefined;
        if (w?.verified != null && t.verified !== w.verified) return false;
        return true;
      }).length;
    },
    groupBy: async (q: { by: string[] }) => {
      if (findThrows) throw new Error("groupBy failed");
      const map = new Map<string, number>();
      for (const t of transcripts) map.set(String(t[q.by[0]!]), (map.get(String(t[q.by[0]!])) ?? 0) + 1);
      return [...map.entries()].map(([ticker, n]) => ({ ticker, _count: { _all: n } }));
    },
  },
};

const realTranscriptsModule = await import("../../src/lib/market-data/concall-transcripts");
const realTranscriptsModuleSnapshot = { ...realTranscriptsModule };
const transcriptsModule = () => ({
  ...realTranscriptsModule,
  CONCALL_SOURCES,
  getConcallSchedule: () => ({ ...scheduleFixture }),
  sweepConcallTranscripts: async (opts: { tickers?: string[]; limit?: number }) => {
    sweepCalls.push(opts);
    return { found: 1 };
  },
});

const realDbModule = await import("../../src/lib/db");
const realDbModuleSnapshot = { ...realDbModule };
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));
mock.module("@/lib/market-data/concall-transcripts", transcriptsModule);
mock.module(require.resolve("@/lib/market-data/concall-transcripts"), transcriptsModule);

const { GET, POST } = await import("../../src/app/api/concall-transcripts/route");
afterAll(() => {
  mock.module("@/lib/market-data/concall-transcripts", () => ({ ...realTranscriptsModuleSnapshot }));
  mock.module(require.resolve("@/lib/market-data/concall-transcripts"), () => ({ ...realTranscriptsModuleSnapshot }));
  mock.module("@/lib/db", () => ({ ...realDbModuleSnapshot }));
  mock.module(require.resolve("@/lib/db"), () => ({ ...realDbModuleSnapshot }));
});


const req = (url: string): Request => new Request(url);
const post = (body: unknown): Request =>
  new Request("http://localhost/api/concall-transcripts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  scheduleFixture = { nextRunAt: "2026-12-05T21:50:00Z" };
  sweepCalls = [];
  findThrows = false;
});

describe("GET /api/concall-transcripts", () => {
  test("transcripts + total/verified/company stats + sources + schedule", async () => {
    const res = await GET(req("http://localhost/api/concall-transcripts"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { transcripts: Array<Row>; stats: { total: number; verified: number; companies: number }; sources: string[]; schedule: Record<string, unknown> };
    expect(body.transcripts).toHaveLength(3);
    expect(body.transcripts[0].ticker).toBe("RELIANCE");
    expect(body.stats).toEqual({ total: 3, verified: 2, companies: 2 });
    expect(body.sources).toEqual(CONCALL_SOURCES);
    expect(body.schedule).toEqual(scheduleFixture);
  });

  test("?ticker filters rows, stats stay global; ?limit floors at 5", async () => {
    const res = await GET(req("http://localhost/api/concall-transcripts?ticker=reliance&limit=1"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { transcripts: Array<Row>; stats: { total: number } };
    expect(body.transcripts).toHaveLength(2);
    expect(body.stats.total).toBe(3);
  });

  test("db failure → honest 500", async () => {
    findThrows = true;
    const res = await GET(req("http://localhost/api/concall-transcripts"));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("Concall transcript tracker failed");
  });
});

describe("POST /api/concall-transcripts", () => {
  test("sweep opts normalized (uppercased tickers, limit clamp) and started in background", async () => {
    const res = await POST(post({ tickers: ["reliance", "  ", 5], limit: 99 }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; started: boolean; schedule: Record<string, unknown> };
    expect(body.ok).toBe(true);
    expect(body.started).toBe(true);
    expect(body.schedule).toEqual(scheduleFixture);
    await new Promise((r) => setTimeout(r, 10));
    expect(sweepCalls).toEqual([{ tickers: ["RELIANCE"], limit: 40 }]);
  });

  test("empty body → sweep started with no tickers", async () => {
    const res = await POST(post({}));
    expect(res.status).toBe(200);
    await new Promise((r) => setTimeout(r, 10));
    expect(sweepCalls).toEqual([{ tickers: undefined, limit: undefined }]);
  });
});

