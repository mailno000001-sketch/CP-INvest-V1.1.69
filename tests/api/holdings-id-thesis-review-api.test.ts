import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeTable, type Row } from "../helpers/fake-prisma-table";

const holdings: Row[] = [
  { id: "h-1", companyId: "c-1", holdingId: "h-1" },
];

const reviews: Array<Row & { factorsJson: string }> = [
  {
    id: "tr-1",
    holdingId: "h-1",
    date: "2026-11-04T12:00:00.000Z",
    status: "WATCH",
    notes: "margins dipped",
    factorsJson: JSON.stringify({ thesis: [{ factor: "ROCE", pass: true }] }),
  },
  {
    id: "tr-2",
    holdingId: "h-1",
    date: "2026-12-04T12:00:00.000Z",
    status: "PASS",
    notes: null,
    factorsJson: "corrupt {{",
  },
];

let detailFixture: Record<string, unknown> | null = null;
let createdReviews: Array<Record<string, unknown>> = [];
let reviewIdSeq = 0;
let detailCalls: string[] = [];
let reviewCalls: Array<Record<string, unknown>> = [];
let detailThrows = false;

const db = {
  holding: fakeTable(holdings),
  thesisReview: {
    findMany: async (q?: { where?: Row; orderBy?: unknown }) => {
      let out = reviews.filter((r) => (q?.where?.holdingId != null ? r.holdingId === q.where.holdingId : true));
      if ((q?.orderBy as Record<string, string> | undefined)?.date === "desc") {
        out = [...out].sort((a, b) => (String(a.date) < String(b.date) ? 1 : -1));
      }
      return [...out];
    },
    create: async (q: { data: Record<string, unknown> }) => {
      createdReviews.push({ ...q.data });
      reviewIdSeq++;
      return { id: `tr-new-${reviewIdSeq}` };
    },
  },
};

const realAnalyticsModule = await import("../../src/lib/analytics-service");
const realAnalyticsModuleSnapshot = { ...realAnalyticsModule };
const analyticsModule = () => ({
  ...realAnalyticsModule,
  getStockDetail: async (companyId: string) => {
    detailCalls.push(companyId);
    if (detailThrows) throw new Error("analytics cold");
    return detailFixture ? { ...detailFixture } : null;
  },
});

const realEngineModule = await import("../../src/lib/engine");
const realEngineModuleSnapshot = { ...realEngineModule };
const engineModule = () => ({
  ...realEngineModule,
  buildThesisReview: (detail: Record<string, unknown>) => {
    reviewCalls.push(detail);
    return { status: "WATCH", factors: [{ factor: "ROCE", pass: false }], summary: "one leg slipped" };
  },
});

const realDbModule = await import("../../src/lib/db");
const realDbModuleSnapshot = { ...realDbModule };
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));
mock.module("@/lib/analytics-service", analyticsModule);
mock.module(require.resolve("@/lib/analytics-service"), analyticsModule);
mock.module("@/lib/engine", engineModule);
mock.module(require.resolve("@/lib/engine"), engineModule);

const { GET, POST } = await import("../../src/app/api/holdings/[id]/thesis-review/route");
afterAll(() => {
  mock.module("@/lib/analytics-service", () => ({ ...realAnalyticsModuleSnapshot }));
  mock.module(require.resolve("@/lib/analytics-service"), () => ({ ...realAnalyticsModuleSnapshot }));
  mock.module("@/lib/engine", () => ({ ...realEngineModuleSnapshot }));
  mock.module(require.resolve("@/lib/engine"), () => ({ ...realEngineModuleSnapshot }));
  mock.module("@/lib/db", () => ({ ...realDbModuleSnapshot }));
  mock.module(require.resolve("@/lib/db"), () => ({ ...realDbModuleSnapshot }));
});


const ctx = (id: string): { params: Promise<{ id: string }> } => ({ params: Promise.resolve({ id }) });

const post = (body: unknown): Request =>
  new Request("http://localhost/api/holdings/h-1/thesis-review", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  detailFixture = { profile: { ticker: "AAA", name: "A Ltd" } };
  createdReviews = [];
  reviewIdSeq = 0;
  detailCalls = [];
  reviewCalls = [];
  detailThrows = false;
});

describe("GET /api/holdings/[id]/thesis-review — the review history", () => {
  test("reviews newest-first, factorsJson parsed, corrupt JSON degrades to null", async () => {
    const res = await GET(new Request("http://localhost/api/holdings/h-1/thesis-review"), ctx("h-1"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { reviews: Array<{ id: string; status: string; notes: string | null; factors: unknown }> };
    expect(body.reviews).toHaveLength(2);
    expect(body.reviews[0]).toMatchObject({ id: "tr-2", status: "PASS", notes: null, factors: null });
    expect(body.reviews[1]).toMatchObject({ id: "tr-1", status: "WATCH", notes: "margins dipped" });
    expect(body.reviews[1].factors).toEqual({ thesis: [{ factor: "ROCE", pass: true }] });
  });
});

describe("POST /api/holdings/[id]/thesis-review — the generated review", () => {
  test("unknown holding → honest 404", async () => {
    const res = await POST(post({}), ctx("ghost"));
    expect(res.status).toBe(404);
    expect((await res.json() as { ok: boolean; error: string }).error).toBe("Holding not found");
    expect(detailCalls).toHaveLength(0);
  });

  test("analytics unavailable → honest 404", async () => {
    detailFixture = null;
    const res = await POST(post({}), ctx("h-1"));
    expect(res.status).toBe(404);
    expect((await res.json() as { error: string }).error).toBe("Company analytics unavailable");
  });

  test("save=true (default) → review + savedId, the row persisted with notes capped", async () => {
    const res = await POST(post({ notes: "x".repeat(3000) }), ctx("h-1"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; factors: Array<Record<string, unknown>>; summary: string; savedId: string | null; notes: string };
    expect(body.status).toBe("WATCH");
    expect(body.summary).toBe("one leg slipped");
    expect(body.savedId).toBe("tr-new-1");
    expect(body.notes).toHaveLength(2000);
    expect(createdReviews).toHaveLength(1);
    expect(createdReviews[0].holdingId).toBe("h-1");
    expect(createdReviews[0].status).toBe("WATCH");
    expect(createdReviews[0].factorsJson).toBe(JSON.stringify([{ factor: "ROCE", pass: false }]));
    expect(detailCalls).toEqual(["c-1"]);
    expect(reviewCalls).toEqual([detailFixture] as Array<Record<string, unknown>>);
  });

  test("save=false → the review answers, nothing persisted", async () => {
    const res = await POST(post({ save: false, notes: "peek only" }), ctx("h-1"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { savedId: string | null; notes: string };
    expect(body.savedId).toBeNull();
    expect(body.notes).toBe("peek only");
    expect(createdReviews).toHaveLength(0);
  });

  test("detail failure → honest 500", async () => {
    detailThrows = true;
    const res = await POST(post({}), ctx("h-1"));
    expect(res.status).toBe(500);
    expect((await res.json() as { error: string }).error).toBe("Thesis review failed");
  });
});

