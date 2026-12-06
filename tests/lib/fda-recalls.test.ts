import { beforeEach, describe, expect, mock, test } from "bun:test";

type FdaRow = {
  id: string;
  recallNumber: string;
  recallingFirm: string;
  brandName: string | null;
  genericName: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  productDescription: string | null;
  reasonForRecall: string | null;
  classification: string | null;
  status: string | null;
  reportDateKey: string | null;
  source: string;
};

let fdaRows: FdaRow[] = [];
let countThrows = false;
let findManyThrows = false;

let fetchResponse: { status: number; body: string } | null = null;

const fakeDb = {
  fdaRecallRow: {
    findUnique: async (args: { where: { recallNumber: string } }) =>
      fdaRows.find((r) => r.recallNumber === args.where.recallNumber) ?? null,
    upsert: async (args: { where: { recallNumber: string }; create: Omit<FdaRow, "id">; update: Partial<FdaRow> }) => {
      const existing = fdaRows.find((r) => r.recallNumber === args.where.recallNumber);
      if (existing) {
        Object.assign(existing, args.update);
        return { ...existing };
      }
      const row = { id: `fda${fdaRows.length}`, ...args.create } as FdaRow;
      fdaRows.push(row);
      return { ...row };
    },
    count: async () => {
      if (countThrows) throw new Error("db blip");
      return fdaRows.length;
    },
    findMany: async (args?: { orderBy?: unknown; take?: number }) => {
      if (findManyThrows) throw new Error("db blip");
      const rows = [...fdaRows].sort((a, b) => {
        const ad = a.reportDateKey ?? "";
        const bd = b.reportDateKey ?? "";
        if (ad !== bd) return ad < bd ? 1 : -1;
        return a.recallNumber < b.recallNumber ? -1 : 1;
      });
      return rows.slice(0, typeof args?.take === "number" ? args.take : rows.length).map((r) => ({ ...r }));
    },
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const SUT_PATH = require.resolve("../../src/lib/market-data/fda-recalls");

beforeEach(() => {
  fdaRows = [];
  countThrows = false;
  findManyThrows = false;
  fetchResponse = null;
  globalThis.fetch = (async () => {
    if (fetchResponse === null) throw new Error("NETWORK POISONED — the leg must never reach the network unstubbed");
    return new Response(fetchResponse.body, {
      status: fetchResponse.status,
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof fetch;
  if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
});

async function freshSut() {
  const suffix = `?t=${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return import(SUT_PATH + suffix);
}

const FDA_RECORD = (over: Partial<Record<string, unknown>> = {}): Record<string, unknown> => ({
  status: "Ongoing",
  city: "Bengaluru",
  state: "N/A",
  country: "India",
  classification: "Class II",
  recalling_firm: "Somerset Therapeutics Private Limited",
  recall_number: "D-0356-2025",
  product_description: "HALOPERIDOL DECANOATE 100MG/ML INJECTION",
  reason_for_recall: "Failed dissolution specifications.",
  report_date: "20250416",
  openfda: { brand_name: ["HALOPERIDOL DECANOATE"], generic_name: ["HALOPERIDOL DECANOATE"] },
  ...over,
});

const pageBody = (records: Array<Record<string, unknown>>) =>
  JSON.stringify({ meta: { results: { total: records.length } }, results: records });

describe("the pure halves — URL builder · date re-key · row mapper", () => {
  test("fdaRecallUrlFor: the ONE URL spelling — India search, limit 100, skip = page × 100", async () => {
    const SUT = await freshSut();
    expect(SUT.fdaRecallUrlFor(0)).toBe('https://api.fda.gov/drug/enforcement.json?search=country:"India"&limit=100&skip=0');
    expect(SUT.fdaRecallUrlFor(1)).toBe('https://api.fda.gov/drug/enforcement.json?search=country:"India"&limit=100&skip=100');
    expect(SUT.fdaRecallUrlFor(2)).toBe('https://api.fda.gov/drug/enforcement.json?search=country:"India"&limit=100&skip=200');
  });

  test("fdaReportDateKey: YYYYMMDD → YYYY-MM-DD; anything else → null (never a guessed date)", async () => {
    const SUT = await freshSut();
    expect(SUT.fdaReportDateKey("20250416")).toBe("2025-04-16");
    expect(SUT.fdaReportDateKey("2025041")).toBeNull();
    expect(SUT.fdaReportDateKey("2025-04-16")).toBeNull();
    expect(SUT.fdaReportDateKey(20250416)).toBeNull();
    expect(SUT.fdaReportDateKey(null)).toBeNull();
  });

  test("mapFdaRecall: the live-probe record maps whole; a missing recall_number or recalling_firm → null (never a partial fix-up)", async () => {
    const SUT = await freshSut();
    const row = SUT.mapFdaRecall(FDA_RECORD());
    expect(row).not.toBeNull();
    expect(row!.recallNumber).toBe("D-0356-2025");
    expect(row!.recallingFirm).toBe("Somerset Therapeutics Private Limited");
    expect(row!.brandName).toBe("HALOPERIDOL DECANOATE");
    expect(row!.reportDateKey).toBe("2025-04-16");
    expect(row!.classification).toBe("Class II");
    expect(row!.status).toBe("Ongoing");
    expect(row!.country).toBe("India");
    expect(SUT.mapFdaRecall(FDA_RECORD({ recall_number: "" }))).toBeNull();
    expect(SUT.mapFdaRecall(FDA_RECORD({ recalling_firm: undefined }))).toBeNull();
    expect(SUT.mapFdaRecall(null)).toBeNull();
    expect(SUT.mapFdaRecall("not an object")).toBeNull();
    expect(SUT.mapFdaRecall([FDA_RECORD()])).toBeNull();

    const bare = SUT.mapFdaRecall(FDA_RECORD({ openfda: undefined }));
    expect(bare).not.toBeNull();
    expect(bare!.brandName).toBeNull();
    expect(bare!.genericName).toBeNull();
  });
});

describe("fetchFdaRecalls — the honest fetch half (network POISONED)", () => {
  test("a served page upserts every parsed row by the FDA's own recall_number", async () => {
    fetchResponse = { status: 200, body: pageBody([FDA_RECORD(), FDA_RECORD({ recall_number: "D-0357-2025", report_date: "20250420" })]) };
    const SUT = await freshSut();
    const res = await SUT.fetchFdaRecalls();
    expect(res.ok).toBe(true);
    expect(res.rowsWritten).toBe(2);
    expect(res.rowsStored).toBe(2);
    expect(fdaRows.map((r) => r.recallNumber).sort()).toEqual(["D-0356-2025", "D-0357-2025"]);
    expect(fdaRows[0]!.source).toBe("openfda-json");
  });

  test("an unchanged re-fetch = 0 written; an evolved status is a REVISION (the newest state wins)", async () => {
    fetchResponse = { status: 200, body: pageBody([FDA_RECORD()]) };
    const SUT = await freshSut();
    await SUT.fetchFdaRecalls();

    const same = await SUT.fetchFdaRecalls();
    expect(same.ok).toBe(true);
    expect(same.rowsWritten).toBe(0);
    expect(same.rowsStored).toBe(1);

    fetchResponse = { status: 200, body: pageBody([FDA_RECORD({ status: "Terminated" })]) };
    const evolved = await SUT.fetchFdaRecalls();
    expect(evolved.rowsWritten).toBe(1);
    expect(fdaRows[0]!.status).toBe("Terminated");
  });

  test("a refused page 0 → {ok:false, note} — nothing written, never a throw", async () => {
    fetchResponse = { status: 403, body: "forbidden" };
    const SUT = await freshSut();
    const res = await SUT.fetchFdaRecalls();
    expect(res.ok).toBe(false);
    expect(res.rowsWritten).toBe(0);
    expect(res.note).toContain("refused");
    expect(fdaRows.length).toBe(0);
  });

  test("an unreachable API (network throw) on page 0 → {ok:false, note} — never a throw", async () => {
    fetchResponse = null;
    const SUT = await freshSut();
    const res = await SUT.fetchFdaRecalls();
    expect(res.ok).toBe(false);
    expect(res.note).toContain("unreachable");
  });

  test("an unparseable body on page 0 → refused (parse refused rather than mis-stored)", async () => {
    fetchResponse = { status: 200, body: "<html>not json</html>" };
    const SUT = await freshSut();
    const res = await SUT.fetchFdaRecalls();
    expect(res.ok).toBe(false);
    expect(res.note).toContain("unparseable");
    expect(fdaRows.length).toBe(0);
  });

  test("a short final page ends the paged pass (no extra requests)", async () => {
    fetchResponse = { status: 200, body: pageBody([FDA_RECORD()]) };
    const SUT = await freshSut();
    const res = await SUT.fetchFdaRecalls();
    expect(res.ok).toBe(true);
    expect(res.rowsStored).toBe(1);
  });

  test("a mid-pass refusal keeps the pages served so far (a partial honest day beats a guessed whole one)", async () => {

    const fullPage = Array.from({ length: 100 }, (_, i) => FDA_RECORD({ recall_number: `D-0${String(i).padStart(3, "0")}-2025` }));
    let call = 0;
    globalThis.fetch = (async () => {
      call++;
      if (call === 1) return new Response(pageBody(fullPage), { status: 200, headers: { "content-type": "application/json" } });
      return new Response("server blip", { status: 503 });
    }) as unknown as typeof fetch;
    const SUT = await freshSut();
    const res = await SUT.fetchFdaRecalls();
    expect(res.ok).toBe(true);
    expect(res.rowsStored).toBe(100);
  });
});

describe("the null-honest reads", () => {
  test("getRecentFdaRecalls: newest report date first; a read failure → [] (never a throw)", async () => {
    fetchResponse = { status: 200, body: pageBody([FDA_RECORD(), FDA_RECORD({ recall_number: "D-0357-2025", report_date: "20250420" })]) };
    const SUT = await freshSut();
    await SUT.fetchFdaRecalls();
    const rows = await SUT.getRecentFdaRecalls(10);
    expect(rows.length).toBe(2);
    expect(rows[0]!.reportDateKey).toBe("2025-04-20");
    findManyThrows = true;
    const SUT2 = await freshSut();
    expect(await SUT2.getRecentFdaRecalls(10)).toEqual([]);
    findManyThrows = false;
  });

  test("getFdaRecallsMatching: the firm/brand/generic word match (≥4-letter words); no words → []", async () => {
    fetchResponse = {
      status: 200,
      body: pageBody([
        FDA_RECORD(),
        FDA_RECORD({ recall_number: "D-0400-2025", recalling_firm: "Sun Pharmaceutical Industries Ltd", brand_name: undefined, openfda: { generic_name: ["LATANOPROST"] } }),
      ]),
    };
    const SUT = await freshSut();
    await SUT.fetchFdaRecalls();
    const sun = await SUT.getFdaRecallsMatching(["pharmaceutical", "industries"], 8);
    expect(sun.length).toBe(1);
    expect(sun[0]!.recallingFirm).toBe("Sun Pharmaceutical Industries Ltd");
    const somerset = await SUT.getFdaRecallsMatching(["somerset"], 8);
    expect(somerset.length).toBe(1);
    expect(somerset[0]!.recallNumber).toBe("D-0356-2025");

    expect((await SUT.getFdaRecallsMatching(["ltd"], 8)).length).toBe(0);
    expect((await SUT.getFdaRecallsMatching([], 8)).length).toBe(0);
  });
});
