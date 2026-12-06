import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

let archiveFixture: { ok?: boolean; openUnits?: number; archivedAt?: string | null } = {};
let archiveCalls: string[] = [];
let archiveError: Error | null = null;

const realFundPositionService = await import("../../src/lib/fund-position-service");
const realFundPositionServiceSnapshot = { ...realFundPositionService };
const fundPositionService = () => ({
  ...realFundPositionService,
  archiveFundPosition: async (id: string) => {
    archiveCalls.push(id);
    if (archiveError) throw archiveError;
    return { ok: true, ...archiveFixture };
  },
});

mock.module("@/lib/fund-position-service", fundPositionService);
mock.module(require.resolve("@/lib/fund-position-service"), fundPositionService);

const { DELETE } = await import("../../src/app/api/fund-positions/[id]/route");
afterAll(() => {
  mock.module("@/lib/fund-position-service", () => ({ ...realFundPositionServiceSnapshot }));
  mock.module(require.resolve("@/lib/fund-position-service"), () => ({ ...realFundPositionServiceSnapshot }));
});


const ctx = (id: string): { params: Promise<{ id: string }> } => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  archiveFixture = { openUnits: 0, archivedAt: "2026-12-04T10:00:00Z" };
  archiveCalls = [];
  archiveError = null;
});

describe("DELETE /api/fund-positions/[id]", () => {
  test("fully-redeemed position → archived note says history is never erased", async () => {
    archiveFixture = { openUnits: 0, archivedAt: "2026-12-04T10:00:00Z" };
    const res = await DELETE(new Request("http://localhost/api/fund-positions/pos-1", { method: "DELETE" }), ctx("pos-1"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; openUnits: number; note: string };
    expect(body.ok).toBe(true);
    expect(body.openUnits).toBe(0);
    expect(body.note).toContain("Archived — the position, its lots and its redemption records stay in the ledger forever");
    expect(archiveCalls).toEqual(["pos-1"]);
  });

  test("position with units still open → the note warns they stay open", async () => {
    archiveFixture = { openUnits: 12.5, archivedAt: "2026-12-04T10:00:00Z" };
    const res = await DELETE(new Request("http://localhost/api/fund-positions/pos-2", { method: "DELETE" }), ctx("pos-2"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { openUnits: number; note: string };
    expect(body.openUnits).toBe(12.5);
    expect(body.note).toContain("Archived with 12.5 units still open");
    expect(body.note).toContain("history is never erased");
  });

  test("unknown position → honest 404", async () => {
    archiveError = new Error("Fund position not found");
    const res = await DELETE(new Request("http://localhost/api/fund-positions/ghost", { method: "DELETE" }), ctx("ghost"));
    expect(res.status).toBe(404);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("Fund position not found");
  });

  test("other service errors → honest 400 with the message", async () => {
    archiveError = new Error("ledger busy");
    const res = await DELETE(new Request("http://localhost/api/fund-positions/pos-3", { method: "DELETE" }), ctx("pos-3"));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("ledger busy");
  });
});

