import { beforeEach, describe, expect, mock, test } from "bun:test";

interface VlRow {
  id: string;
  entityKind: string;
  entityKey: string;
  field: string | null;
  verdict: string;
  reason: string | null;
  valuesJson: string | null;
  createdAt: Date;
}

const vlRows: VlRow[] = [];
let vlSeq = 0;

let failWrites = false;

const verdictFilter = (rows: VlRow[], v: unknown): VlRow[] => {
  const allowed = typeof v === "string" ? [v] : ((v as { in?: string[] }).in ?? []);
  return rows.filter((r) => allowed.includes(r.verdict));
};

const db = {
  verificationLog: {
    create: async ({ data }: { data: Omit<VlRow, "id" | "createdAt"> }) => {
      if (failWrites) throw new Error("db down");
      vlRows.push({ ...data, id: `vl-${++vlSeq}`, createdAt: new Date(Date.now() + vlSeq) } as VlRow);
      return data;
    },
    createMany: async ({ data }: { data: Array<Omit<VlRow, "id" | "createdAt">> }) => {
      if (failWrites) throw new Error("db down");
      for (const d of data) vlRows.push({ ...d, id: `vl-${++vlSeq}`, createdAt: new Date(Date.now() + vlSeq) } as VlRow);
      return { count: data.length };
    },
    count: async (args?: { where?: Record<string, unknown> }) => {
      const w = (args?.where ?? {}) as Record<string, unknown>;
      let rows = [...vlRows];
      if (w.verdict) rows = verdictFilter(rows, w.verdict);
      if (typeof w.entityKind === "string") rows = rows.filter((r) => r.entityKind === w.entityKind);
      return rows.length;
    },
    groupBy: async ({ where }: { by: string[]; _count: unknown; where?: Record<string, unknown> }) => {
      let rows = [...vlRows];
      const w = (where ?? {}) as Record<string, unknown>;
      if (w.verdict) rows = verdictFilter(rows, w.verdict);
      const kinds = [...new Set(rows.map((r) => r.entityKind))];
      return kinds.map((entityKind) => ({ entityKind, _count: { _all: rows.filter((r) => r.entityKind === entityKind).length } }));
    },
    findMany: async (args?: { where?: Record<string, unknown>; orderBy?: unknown; skip?: number; take?: number; select?: unknown }) => {
      let rows = [...vlRows];
      const w = (args?.where ?? {}) as Record<string, unknown>;
      if (w.verdict) rows = verdictFilter(rows, w.verdict);

      rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      if (args?.skip) rows = rows.slice(args.skip);
      if (args?.take) rows = rows.slice(0, args.take);
      return rows;
    },
    deleteMany: async (args?: { where?: { createdAt?: { lt?: Date } } }) => {
      const lt = args?.where?.createdAt?.lt;
      const before = vlRows.length;
      if (lt) {
        for (let i = vlRows.length - 1; i >= 0; i--) if (vlRows[i].createdAt < lt) vlRows.splice(i, 1);
      }
      return { count: before - vlRows.length };
    },
  },
};

mock.module("@/lib/db", () => ({ db }));

mock.module(require.resolve("@/lib/db"), () => ({ db }));

const VERIFICATION_SERVICE_PATH = require.resolve("../../src/lib/market-data/verification-service");
if (require.cache[VERIFICATION_SERVICE_PATH]) delete require.cache[VERIFICATION_SERVICE_PATH];
const {
  logVerification,
  logVerificationBatch,
  getVerificationStats,
  pruneVerificationLogs,
} = (await import(VERIFICATION_SERVICE_PATH + "?iso=verification-service-test")) as typeof import("../../src/lib/market-data/verification-service");

beforeEach(() => {
  vlRows.length = 0;
  vlSeq = 0;
  failWrites = false;
});

describe("logVerification / logVerificationBatch — best-effort audit writes", () => {
  test("one row is written with the verdict/field/reason/values", async () => {
    await logVerification({
      entityKind: "stock-quote",
      entityKey: "KPIT",
      verdict: "PARTIAL",
      field: "marketCapCr (source lag)",
      reason: "price cross-verified Δ 0.3%; mcap kept from screener",
      values: { marketCapCr: { screener: 42000, yahoo: 44000, diffPct: 4.6 } },
    });
    expect(vlRows).toHaveLength(1);
    expect(vlRows[0].entityKind).toBe("stock-quote");
    expect(vlRows[0].verdict).toBe("PARTIAL");
    expect(vlRows[0].field).toContain("source lag");
    expect(JSON.parse(vlRows[0].valuesJson as string).marketCapCr.screener).toBe(42000);
  });

  test("long entityKey / reason / values are truncated to their honest bounds", async () => {
    await logVerification({
      entityKind: "order",
      entityKey: "X".repeat(500),
      verdict: "REJECTED",
      reason: "R".repeat(600),
      values: { key: "V".repeat(2000) },
    });
    expect(vlRows[0].entityKey.length).toBe(180);
    expect(vlRows[0].reason?.length).toBe(400);
    expect(vlRows[0].valuesJson?.length).toBeLessThanOrEqual(900);
  });

  test("a batch writes every entry (order sweeps log many at once)", async () => {
    await logVerificationBatch([
      { entityKind: "order", entityKey: "A | order 1", verdict: "REJECTED", reason: "value-in-text failed" },
      { entityKind: "order", entityKey: "A | order 2", verdict: "REJECTED", reason: "value-in-text failed" },
      { entityKind: "order", entityKey: "sweep 2026-09-08", verdict: "VERIFIED", reason: "1 record implemented" },
    ]);
    expect(vlRows).toHaveLength(3);
    expect(vlRows.filter((r) => r.verdict === "REJECTED")).toHaveLength(2);
  });

  test("v4.14: the new sibling kinds (insider / corporate-action / ipo) log through the same path", async () => {
    await logVerification({
      entityKind: "insider",
      entityKey: "Delta Corp | Rajiv Singh",
      verdict: "REJECTED",
      field: "valueCr",
      reason: "₹10 crore does NOT match any figure written in the text — the value was NOT implemented (trade kept, value nulled)",
    });
    expect(vlRows[0].entityKind).toBe("insider");
  });

  test("BEST-EFFORT: a failing log write never throws (the data pipeline must not break)", async () => {
    failWrites = true;
    await expect(
      logVerification({ entityKind: "order", entityKey: "X", verdict: "VERIFIED" }),
    ).resolves.toBeUndefined();
    await expect(
      logVerificationBatch([{ entityKind: "order", entityKey: "X", verdict: "VERIFIED" }]),
    ).resolves.toBeUndefined();
  });

  test("an empty batch is a no-op", async () => {
    await logVerificationBatch([]);
    expect(vlRows).toHaveLength(0);
  });
});

describe("getVerificationStats — the v4.13 aggregation the Settings tiles show", () => {
  test("verified counts VERIFIED + PARTIAL together, with the partial split visible", async () => {
    await logVerificationBatch([
      { entityKind: "stock-quote", entityKey: "KPIT", verdict: "VERIFIED" },
      { entityKind: "stock-quote", entityKey: "TITAN", verdict: "VERIFIED" },
      { entityKind: "stock-quote", entityKey: "RUPA", verdict: "PARTIAL", field: "marketCapCr (source lag)" },
      { entityKind: "stock-quote", entityKey: "LT", verdict: "REJECTED", field: "price" },
      { entityKind: "stock-quote", entityKey: "RVNL", verdict: "UNVERIFIED" },
      { entityKind: "order", entityKey: "sweep A", verdict: "VERIFIED" },
      { entityKind: "order", entityKey: "row B", verdict: "REJECTED" },
    ]);
    const s = await getVerificationStats();
    expect(s.total).toBe(7);

    expect(s.verified).toBe(4);
    expect(s.partial).toBe(1);
    expect(s.rejected).toBe(2);
    expect(s.unverified).toBe(1);

    const quote = s.byKind.find((k) => k.entityKind === "stock-quote");
    expect(quote?.verified).toBe(3);
    expect(quote?.partial).toBe(1);
    expect(quote?.rejected).toBe(1);
    expect(quote?.unverified).toBe(1);
    const order = s.byKind.find((k) => k.entityKind === "order");
    expect(order?.verified).toBe(1);
    expect(order?.rejected).toBe(1);
  });

  test("recentRejected: newest first, take 25, ISO createdAt, honest fields", async () => {
    for (let i = 0; i < 30; i++) {
      await logVerification({
        entityKind: "order",
        entityKey: `row ${i}`,
        verdict: "REJECTED",
        reason: `reason ${i}`,
      });
    }
    const s = await getVerificationStats();
    expect(s.recentRejected).toHaveLength(25);

    expect(s.recentRejected[0].entityKey).toBe("row 29");
    expect(s.recentRejected[24].entityKey).toBe("row 5");

    expect(() => new Date(s.recentRejected[0].createdAt).toISOString()).not.toThrow();
  });
});

describe("pruneVerificationLogs — keep the audit trail bounded", () => {
  test("under the keep limit: nothing is deleted", async () => {
    for (let i = 0; i < 5; i++) {
      await logVerification({ entityKind: "order", entityKey: `r${i}`, verdict: "VERIFIED" });
    }
    await pruneVerificationLogs(5000);
    expect(vlRows).toHaveLength(5);
  });

  test("over the limit: the OLDEST rows are pruned down to the bound", async () => {
    for (let i = 0; i < 12; i++) {
      await logVerification({ entityKind: "order", entityKey: `r${i}`, verdict: "VERIFIED" });
    }
    await pruneVerificationLogs(10);

    expect(vlRows).toHaveLength(11);
    expect(vlRows.map((r) => r.entityKey)).not.toContain("r0");
    expect(vlRows.map((r) => r.entityKey)).toContain("r11");
  });
});
