import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeTable, type Row } from "../helpers/fake-prisma-table";

const companies: Row[] = [{ ticker: "XYZCO", name: "XYZ Industries" }];
const proceedings: Row[] = [
  { ticker: "XYZCO", body: "SAT order", stage: "FINAL", caseNumber: "SAT/101", dateKey: "2026-11-20", summary: "dismissed", partyName: "XYZ Industries", sourceUrl: "https://sat.gov.in/1", sourceName: "SAT", createdAt: new Date("2026-11-20T10:00:00Z") },
  { ticker: "XYZCO", body: "NCLT notice", stage: "PENDING", caseNumber: "NCLT/55", dateKey: "2026-12-01", summary: "admitted", partyName: "XYZ Industries", sourceUrl: null, sourceName: "NCLT", createdAt: new Date("2026-12-01T10:00:00Z") },
];

let dbThrows = false;

const db = {
  company: fakeTable(companies),
  legalProceedingRow: {
    findMany: async (q?: { where?: Row; orderBy?: unknown; take?: number }) => {
      if (dbThrows) throw new Error("SELECT failed");
      let rows = proceedings.filter((r) => matches(r, q?.where));
      rows = [...rows].sort((a, b) => (String(a.dateKey) < String(b.dateKey) ? 1 : String(a.dateKey) > String(b.dateKey) ? -1 : Number(b.createdAt) - Number(a.createdAt)));
      if (q?.take != null) rows = rows.slice(0, q.take);
      return rows.map((r) => ({ ...r }));
    },
  },
};

function matches(row: Row, where: Row | undefined): boolean {
  for (const [k, v] of Object.entries(where ?? {})) {
    if (row[k] !== v) return false;
  }
  return true;
}

const realDbModule = await import("../../src/lib/db");
const realDbModuleSnapshot = { ...realDbModule };
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

const { GET } = await import("../../src/app/api/legal-proceedings/route");
afterAll(() => {
  mock.module("@/lib/db", () => ({ ...realDbModuleSnapshot }));
  mock.module(require.resolve("@/lib/db"), () => ({ ...realDbModuleSnapshot }));
});


const req = (url: string): Request => new Request(url);

beforeEach(() => {
  dbThrows = false;
});

describe("GET /api/legal-proceedings", () => {
  test("missing ?ticker → honest 400", async () => {
    const res = await GET(req("http://localhost/api/legal-proceedings"));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("Missing ?ticker");
  });

  test("unknown ticker → honest 404 naming the ticker", async () => {
    const res = await GET(req("http://localhost/api/legal-proceedings?ticker=NOSUCH"));
    expect(res.status).toBe(404);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("Unknown ticker: NOSUCH — no company stored locally.");
  });

  test("known ticker → rows projected, newest first, capped at 40", async () => {
    const res = await GET(req("http://localhost/api/legal-proceedings?ticker=xyzco"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ticker: string; count: number; rows: Array<{ body: string; stage: string; caseNumber: string; dateKey: string; sourceUrl: string | null }>; note: string };
    expect(body.ticker).toBe("XYZCO");
    expect(body.count).toBe(2);
    expect(body.rows[0]).toMatchObject({ caseNumber: "NCLT/55", stage: "PENDING", dateKey: "2026-12-01", sourceUrl: null });
    expect(body.rows[1]).toMatchObject({ caseNumber: "SAT/101", stage: "FINAL", dateKey: "2026-11-20" });
    expect(body.note).toContain("LegalProceedingRow table");
    expect(body.note).toContain("Zero rows = no stored order names this company");
  });

  test("db failure → honest 500", async () => {
    dbThrows = true;
    const res = await GET(req("http://localhost/api/legal-proceedings?ticker=XYZCO"));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("Legal proceedings read failed");
  });
});

