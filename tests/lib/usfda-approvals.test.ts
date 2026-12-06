import { beforeEach, describe, expect, mock, test } from "bun:test";

type ApprovalRow = {
  id: string;
  applicationNumber: string;
  drugName: string | null;
  applicantName: string | null;
  approvalDateKey: string | null;
  approvalType: string | null;
  dosageForm: string | null;
  note: string | null;
  source: string;
};

let approvalRows: ApprovalRow[] = [];

let fetchResponse: { status: number; body: string } | null = null;

let fetchedUrls: string[] = [];

const fakeDb = {
  fdaApprovalRow: {
    findUnique: async (args: { where: { applicationNumber: string } }) =>
      approvalRows.find((r) => r.applicationNumber === args.where.applicationNumber) ?? null,
    upsert: async (args: {
      where: { applicationNumber: string };
      create: Omit<ApprovalRow, "id">;
      update: Partial<ApprovalRow>;
    }) => {
      const existing = approvalRows.find((r) => r.applicationNumber === args.where.applicationNumber);
      if (existing) {
        Object.assign(existing, args.update);
        return { ...existing };
      }
      const row = { id: `ap${approvalRows.length}`, ...args.create } as ApprovalRow;
      approvalRows.push(row);
      return { ...row };
    },
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const SUT_PATH = require.resolve("../../src/lib/market-data/usfda-approvals");

beforeEach(() => {
  approvalRows = [];
  fetchResponse = null;
  fetchedUrls = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    fetchedUrls.push(String(input));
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

const APPROVED_ANDA = (over: Partial<Record<string, unknown>> = {}): Record<string, unknown> => ({
  application_number: "ANDA-216932",
  sponsor_name: "Somerset Therapeutics LLC",
  products: [{ product_number: "001", brand_name: "HALOPERIDOL DECANOATE", dosage_form: "INJECTION" }],
  submissions: [
    { submission_type: "ORIG", submission_number: "1", submission_status: "TA", submission_status_date: "20260812", review_priority: "STANDARD" },
    { submission_type: "ORIG", submission_number: "1", submission_status: "AP", submission_status_date: "20261015", review_priority: "STANDARD" },
    { submission_type: "SUPPL", submission_number: "2", submission_status: "AP", submission_status_date: "20261101", review_priority: "STANDARD" },
  ],
  ...over,
});

const PENDING_NDA = (over: Partial<Record<string, unknown>> = {}): Record<string, unknown> => ({
  application_number: "NDA-218604",
  sponsor_name: "Novum Pharma Research LLC",
  products: [{ product_number: "001", brand_name: "DERMASPRAY", dosage_form: "SPRAY" }],
  submissions: [
    { submission_type: "ORIG", submission_number: "1", submission_status: "PRO", submission_status_date: "20261102", review_priority: "PRIORITY" },
  ],
  ...over,
});

const MULTI_PRODUCT_NDA = (over: Partial<Record<string, unknown>> = {}): Record<string, unknown> => ({
  application_number: "NDA-215011",
  sponsor_name: "Cipla Ltd",
  products: [
    { product_number: "001", brand_name: "PROTOS", dosage_form: "TABLET" },
    { product_number: "002", brand_name: "PROTOS HYDRO", dosage_form: "CAPSULE" },
  ],
  submissions: [
    { submission_type: "ORIG", submission_number: "1", submission_status: "AP", submission_status_date: "20260920", review_priority: "STANDARD" },
    { submission_type: "ORIG", submission_number: "2", submission_status: "AP", submission_status_date: "20261020", review_priority: "PRIORITY" },
  ],
  ...over,
});

const pageBody = (records: Array<Record<string, unknown>>) =>
  JSON.stringify({ meta: { results: { total: records.length } }, results: records });

describe("the pure halves — quarter window · URL builder · date re-key · mapper", () => {
  test("drugsfdaUrlFor: the ONE URL spelling — the quarter containing the as-of key, limit 100", async () => {
    const SUT = await freshSut();

    expect(SUT.drugsfdaUrlFor("2026-11-15")).toBe(
      "https://api.fda.gov/drug/drugsfda.json?search=submissions.submission_status_date:[2026-10-01+TO+2026-12-31]&limit=100",
    );
    expect(SUT.drugsfdaUrlFor("2026-12-31")).toBe(
      "https://api.fda.gov/drug/drugsfda.json?search=submissions.submission_status_date:[2026-10-01+TO+2026-12-31]&limit=100",
    );

    expect(SUT.quarterBoundsFor("2026-01-01")).toEqual({ start: "2026-01-01", end: "2026-03-31" });
    expect(SUT.quarterBoundsFor("2026-04-15")).toEqual({ start: "2026-04-01", end: "2026-06-30" });
    expect(SUT.quarterBoundsFor("2026-09-30")).toEqual({ start: "2026-07-01", end: "2026-09-30" });
    expect(SUT.drugsfdaUrlFor("2026-07-04")).toBe(
      "https://api.fda.gov/drug/drugsfda.json?search=submissions.submission_status_date:[2026-07-01+TO+2026-09-30]&limit=100",
    );

    expect(SUT.drugsfdaUrlFor("2026-13-01")).toBe("");
    expect(SUT.drugsfdaUrlFor("2026-1-1")).toBe("");
    expect(SUT.drugsfdaUrlFor("20261115")).toBe("");
    expect(SUT.drugsfdaUrlFor("")).toBe("");
    expect(SUT.quarterBoundsFor("2026-13-01")).toBeNull();
  });

  test("submissionDateKey: YYYYMMDD → YYYY-MM-DD; anything else → null (never a guessed date)", async () => {
    const SUT = await freshSut();
    expect(SUT.submissionDateKey("20261015")).toBe("2026-10-15");
    expect(SUT.submissionDateKey("2026101")).toBeNull();
    expect(SUT.submissionDateKey("2026-10-15")).toBeNull();
    expect(SUT.submissionDateKey(20261015)).toBeNull();
    expect(SUT.submissionDateKey(null)).toBeNull();
  });

  test("parseDrugsFdaResults: the 3-result fixture → exactly 2 rows, fields exact (the pending NDA excluded)", async () => {
    const SUT = await freshSut();
    const rows = SUT.parseDrugsFdaResults({ results: [APPROVED_ANDA(), PENDING_NDA(), MULTI_PRODUCT_NDA()] });
    expect(rows.length).toBe(2);
    expect(rows[0]).toEqual({
      applicationNumber: "ANDA-216932",
      drugName: "HALOPERIDOL DECANOATE",
      applicantName: "Somerset Therapeutics LLC",
      approvalDateKey: "2026-10-15",
      approvalType: "ANDA",
      dosageForm: "INJECTION",
      note: "ORIG-1 · STANDARD review",
    });
    expect(rows[1]).toEqual({
      applicationNumber: "NDA-215011",
      drugName: "PROTOS",
      applicantName: "Cipla Ltd",
      approvalDateKey: "2026-10-20",
      approvalType: "NDA",
      dosageForm: "TABLET",
      note: "ORIG-2 · PRIORITY review",
    });
  });

  test("parseDrugsFdaResults: empty results and garbage shapes → fewer rows, never a crash", async () => {
    const SUT = await freshSut();
    expect(SUT.parseDrugsFdaResults({ results: [] })).toEqual([]);
    expect(SUT.parseDrugsFdaResults(null)).toEqual([]);
    expect(SUT.parseDrugsFdaResults("garbage")).toEqual([]);
    expect(SUT.parseDrugsFdaResults(42)).toEqual([]);
    expect(SUT.parseDrugsFdaResults({ results: "not-an-array" })).toEqual([]);
    expect(SUT.parseDrugsFdaResults({ meta: {} })).toEqual([]);

    expect(
      SUT.parseDrugsFdaResults({
        results: [null, 42, "x", [], {}, { application_number: "" }, { application_number: "ANDA-216940", submissions: "not-an-array" }],
      }),
    ).toEqual([]);

    const bare = SUT.parseDrugsFdaResults({
      results: [{ application_number: "ANDA-216941", submissions: [{ submission_type: "ORIG", submission_status: "AP", submission_status_date: "not-a-date" }] }],
    });
    expect(bare.length).toBe(1);
    expect(bare[0]!.approvalDateKey).toBeNull();
    expect(bare[0]!.drugName).toBeNull();
    expect(bare[0]!.applicantName).toBeNull();
    expect(bare[0]!.note).toBe("ORIG");
  });

  test("mapDrugsFdaApplication: not-an-object → null; a bare approval maps whole with null fields", async () => {
    const SUT = await freshSut();
    expect(SUT.mapDrugsFdaApplication(null)).toBeNull();
    expect(SUT.mapDrugsFdaApplication("not an object")).toBeNull();
    expect(SUT.mapDrugsFdaApplication([APPROVED_ANDA()])).toBeNull();
    const bareRow = SUT.mapDrugsFdaApplication({
      application_number: "ANDA-216942",
      submissions: [{ submission_type: "ORIG", submission_status: "AP" }],
    });
    expect(bareRow).not.toBeNull();
    expect(bareRow!.applicationNumber).toBe("ANDA-216942");
    expect(bareRow!.approvalType).toBe("ANDA");
    expect(bareRow!.drugName).toBeNull();
    expect(bareRow!.applicantName).toBeNull();
    expect(bareRow!.dosageForm).toBeNull();
    expect(bareRow!.approvalDateKey).toBeNull();
  });
});

describe("syncFdaApprovals — the honest sync half (network POISONED)", () => {
  test("a fixture response → the 2 approvals upserted by application_number; the pending NDA never stored", async () => {
    fetchResponse = { status: 200, body: pageBody([APPROVED_ANDA(), PENDING_NDA(), MULTI_PRODUCT_NDA()]) };
    const SUT = await freshSut();
    const res = await SUT.syncFdaApprovals("2026-11-15");
    expect(res.ok).toBe(true);
    expect(res.rowsWritten).toBe(2);

    expect(fetchedUrls).toEqual([SUT.drugsfdaUrlFor("2026-11-15")]);
    expect(approvalRows.map((r) => r.applicationNumber).sort()).toEqual(["ANDA-216932", "NDA-215011"]);
    expect(approvalRows.every((r) => r.source === "drugsfda-json")).toBe(true);
    const anda = approvalRows.find((r) => r.applicationNumber === "ANDA-216932");
    expect(anda!.drugName).toBe("HALOPERIDOL DECANOATE");
    expect(anda!.approvalDateKey).toBe("2026-10-15");
    expect(anda!.note).toBe("ORIG-1 · STANDARD review");

    expect(approvalRows.some((r) => r.applicantName === "Cipla Ltd")).toBe(true);

    expect(res.note).toContain("2026-10-01 to 2026-12-31");
    expect(res.note).toContain("limit 100");
    expect(res.note).toContain("consumer side");
  });

  test("an unchanged re-fetch = 0 written; an evolved approval record is a REVISION (the newest state wins)", async () => {
    fetchResponse = { status: 200, body: pageBody([APPROVED_ANDA(), MULTI_PRODUCT_NDA()]) };
    const SUT = await freshSut();
    await SUT.syncFdaApprovals("2026-11-15");

    const same = await SUT.syncFdaApprovals("2026-11-15");
    expect(same.ok).toBe(true);
    expect(same.rowsWritten).toBe(0);
    expect(approvalRows.length).toBe(2);

    fetchResponse = {
      status: 200,
      body: pageBody([
        APPROVED_ANDA({
          submissions: [
            { submission_type: "ORIG", submission_number: "1", submission_status: "AP", submission_status_date: "20261015", review_priority: "STANDARD" },
            { submission_type: "ORIG", submission_number: "3", submission_status: "AP", submission_status_date: "20261120", review_priority: "PRIORITY" },
          ],
        }),
      ]),
    };
    const evolved = await SUT.syncFdaApprovals("2026-11-15");
    expect(evolved.rowsWritten).toBe(1);
    const anda = approvalRows.find((r) => r.applicationNumber === "ANDA-216932");
    expect(anda!.approvalDateKey).toBe("2026-11-20");
    expect(anda!.note).toBe("ORIG-3 · PRIORITY review");
    expect(approvalRows.length).toBe(2);
  });

  test("a network failure → {ok:false, rowsWritten:0, the honest unreachable note} — never a throw", async () => {
    fetchResponse = null;
    const SUT = await freshSut();
    const res = await SUT.syncFdaApprovals("2026-11-15");
    expect(res.ok).toBe(false);
    expect(res.rowsWritten).toBe(0);
    expect(res.note).toContain("api.fda.gov unreachable from this network");
    expect(approvalRows.length).toBe(0);
  });

  test("a refused request (HTTP 403) → {ok:false} — nothing written, never a throw", async () => {
    fetchResponse = { status: 403, body: "forbidden" };
    const SUT = await freshSut();
    const res = await SUT.syncFdaApprovals("2026-11-15");
    expect(res.ok).toBe(false);
    expect(res.rowsWritten).toBe(0);
    expect(res.note).toContain("refused");
    expect(approvalRows.length).toBe(0);
  });

  test("an unparseable body → refused (parse refused rather than mis-stored)", async () => {
    fetchResponse = { status: 200, body: "<html>not json</html>" };
    const SUT = await freshSut();
    const res = await SUT.syncFdaApprovals("2026-11-15");
    expect(res.ok).toBe(false);
    expect(res.note).toContain("unparseable");
    expect(approvalRows.length).toBe(0);
  });

  test("an empty window → an honest empty (ok:true, 0 rows, no guess)", async () => {
    fetchResponse = { status: 200, body: pageBody([]) };
    const SUT = await freshSut();
    const res = await SUT.syncFdaApprovals("2027-01-15");
    expect(res.ok).toBe(true);
    expect(res.rowsWritten).toBe(0);
    expect(res.note).toContain("no application records");
    expect(approvalRows.length).toBe(0);
  });

  test("a missing or invalid as-of key → the window refused (never a guessed quarter, no fetch at all)", async () => {
    fetchResponse = { status: 200, body: pageBody([APPROVED_ANDA()]) };
    const SUT = await freshSut();
    const noKey = await SUT.syncFdaApprovals();
    expect(noKey.ok).toBe(false);
    expect(noKey.rowsWritten).toBe(0);
    expect(noKey.note).toContain("refused rather than guessed");
    const badKey = await SUT.syncFdaApprovals("not-a-date");
    expect(badKey.ok).toBe(false);
    expect(badKey.rowsWritten).toBe(0);
    expect(fetchedUrls).toEqual([]);
    expect(approvalRows.length).toBe(0);
  });
});
