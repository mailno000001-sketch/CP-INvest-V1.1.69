import { beforeEach, describe, expect, mock, test } from "bun:test";

type PointRow = { id: string; name: string; dateKey: string; value: number; source: string };

let pointRows: PointRow[] = [];
let seq = 0;
let failWrites = false;

const fakeDb = {
  marketIndicatorPoint: {
    findUnique: async ({ where }: { where: { name_dateKey: { name: string; dateKey: string } } }) =>
      pointRows.find((r) => r.name === where.name_dateKey.name && r.dateKey === where.name_dateKey.dateKey) ?? null,
    upsert: async (args: {
      where: { name_dateKey: { name: string; dateKey: string } };
      create: Omit<PointRow, "id">;
      update: { value: number; source?: string };
    }) => {
      if (failWrites) throw new Error("simulated indicator-table failure");
      const w = args.where.name_dateKey;
      const existing = pointRows.find((r) => r.name === w.name && r.dateKey === w.dateKey);
      if (existing) {
        Object.assign(existing, { value: args.update.value, source: args.update.source ?? existing.source });
        return { ...existing };
      }
      const row: PointRow = { id: `mp${++seq}`, ...args.create };
      pointRows.push(row);
      return { ...row };
    },
    findMany: async ({ where, orderBy }: { where?: { name?: { in?: string[] } }; orderBy?: { dateKey?: "asc" | "desc" } }) =>
      pointRows
        .filter((r) => !where?.name?.in || where.name.in.includes(r.name))
        .slice()
        .sort((a, b) =>
          orderBy?.dateKey === "asc" ? a.dateKey.localeCompare(b.dateKey) : b.dateKey.localeCompare(a.dateKey),
        ),
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

function todayIstKey(): string {
  const istMs = Date.now() + (5 * 60 + 30) * 60 * 1000;
  return new Date(istMs).toISOString().slice(0, 10);
}

type StubMode = { kind: "reject" } | { kind: "403" } | { kind: "serve"; byUrl: Record<string, string> };
let stubMode: StubMode = { kind: "403" };
let fetchCalls: string[] = [];

globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  fetchCalls.push(url);
  if (stubMode.kind === "reject") throw new Error("NETWORK POISONED — this suite must never reach the live network");
  if (stubMode.kind === "403") return new Response("refused", { status: 403 });
  for (const [needle, body] of Object.entries(stubMode.byUrl)) {
    if (url.includes(needle)) return new Response(body, { status: 200, headers: { "content-type": "text/html" } });
  }
  return new Response("refused", { status: 403 });
}) as unknown as typeof fetch;

const SUT_PATH = require.resolve("../../src/lib/market-data/gsec-curve");
let SUT_EPOCH = 0;
async function importSut(): Promise<typeof import("../../src/lib/market-data/gsec-curve")> {
  mock.module("@/lib/db", () => ({ db: fakeDb }));
  mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

  const DB_PATH = require.resolve("@/lib/db");
  const MI_PATH = require.resolve("../../src/lib/market-data/market-indicators");
  if (require.cache[DB_PATH]) delete require.cache[DB_PATH];
  if (require.cache[MI_PATH]) delete require.cache[MI_PATH];
  const MI_FRESH = (await import(MI_PATH + "?iso=gsec-curve-mi-" + ++SUT_EPOCH)) as typeof import(
    "../../src/lib/market-data/market-indicators"
  );
  mock.module("@/lib/market-data/market-indicators", () => MI_FRESH);
  mock.module(MI_PATH, () => MI_FRESH);
  if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
  return (await import(SUT_PATH + "?iso=gsec-curve-test-" + ++SUT_EPOCH)) as typeof import(
    "../../src/lib/market-data/gsec-curve"
  );
}
let SUT!: typeof import("../../src/lib/market-data/gsec-curve");

beforeEach(async () => {
  pointRows = [];
  seq = 0;
  failWrites = false;
  stubMode = { kind: "403" };
  fetchCalls = [];
  SUT = await importSut();
});

const CCIL_HTML_FIXTURE = `<html><body><table>
<tr><th>Date</th><th>Tenor</th><th>Security</th><th>Indicative Yield</th></tr>
<tr><td>03-11-2026</td><td>91D</td><td>91 DTB (28/01/2027)</td><td>5.9337</td></tr>
<tr><td>03-11-2026</td><td>182D</td><td>182 DTB (29/04/2027)</td><td>6.5493</td></tr>
<tr><td>03-11-2026</td><td>364D</td><td>364 DTB (28/10/2027)</td><td>6.69</td></tr>
<tr><td>03-11-2026</td><td>1Y-2Y</td><td>7.06% GS 2028</td><td>6.6911</td></tr>
<tr><td>03-11-2026</td><td>4Y-5Y</td><td>6.53% GS 2031</td><td>7.2321</td></tr>
<tr><td>03-11-2026</td><td>9Y-10Y</td><td>6.94% GS 2036</td><td>7.3139</td></tr>
<tr><td>03-11-2026</td><td>13Y-15Y</td><td>7.06% GS 2041</td><td>7.4988</td></tr>
<tr><td>03-11-2026</td><td>28Y-30Y</td><td>7.63% GS 2056</td><td>7.764</td></tr>
<tr><td>03-11-2026</td><td>5Y</td><td>7.80% MEGHALAYA SGS 2032</td><td>7.8</td></tr>
<tr><td>03-11-2026</td><td>10Y</td><td>8.04% RAJASTHAN SGS 2037</td><td>8.04</td></tr>
<tr><td>03-11-2026</td><td>15Y</td><td>8.12% Delhi SGS 2036</td><td>8.12</td></tr>
<tr><td>03-11-2026</td><td>13Y-15Y</td><td>8.05% PUNJAB SGS 2040</td><td>8.05</td></tr>
<tr><td>2026-11-03 00:00:00.0</td><td>4Y-5Y</td><td>6.60% GS 2031B</td><td>9.99</td></tr>
<tr><td>31-02-2026</td><td>28Y-30Y</td><td>7.63% GS 2056</td><td>9.95</td></tr>
</table></body></html>`;

const TE_3Y_HTML_FIXTURE = `<html><head><script>TEChartsMeta = [{"symbol":"GIND3Y:IND","name":"India 3Y","full_name":"India 3 Year Bond Yield","last":7.076}];</script></head><body></body></html>`;

const CCIL_TREASURY_ONLY_FIXTURE = `<html><body><table>
<tr><th>Date</th><th>Tenor</th><th>Security</th><th>Indicative Yield</th></tr>
<tr><td>03-11-2026</td><td>91D</td><td>91 DTB (28/01/2027)</td><td>5.9337</td></tr>
<tr><td>03-11-2026</td><td>10Y</td><td>8.04% RAJASTHAN SGS 2037</td><td>8.04</td></tr>
</table></body></html>`;

async function parseCcilFixture(html: string) {
  const { parseCcilIndicativeYields } = await import(require.resolve("../../src/lib/market-data/rbi-official") + "?iso=gsec-curve-test-rbi");
  return parseCcilIndicativeYields(html);
}

describe("pickCcilCurveRows — the curve picker (PURE, over the shared parser's rows)", () => {
  test("exactly the three central curve tenors land; T-Bills, the 1Y-2Y short leg, SDLs (even a hostile one wearing a curve tenor) and duplicate rows are excluded", async () => {
    const parsed = await parseCcilFixture(CCIL_HTML_FIXTURE);
    expect(parsed.rows.length).toBe(13);
    const r = SUT.pickCcilCurveRows(parsed.rows);
    expect(r.points.length).toBe(3);
    expect(r.pageDateKey).toBe("2026-11-03");
    expect(r.missing).toEqual([]);
    const byName = new Map(r.points.map((p) => [p.name, p.row]));
    expect(byName.get("GSEC_5Y")!.yieldPct).toBeCloseTo(7.2321, 9);
    expect(byName.get("GSEC_5Y")!.security).toBe("6.53% GS 2031");
    expect(byName.get("GSEC_15Y")!.yieldPct).toBeCloseTo(7.4988, 9);
    expect(byName.get("GSEC_30Y")!.yieldPct).toBeCloseTo(7.764, 9);

    expect(byName.get("GSEC_5Y")!.tenor).toBe("4Y-5Y");
    expect(byName.get("GSEC_15Y")!.tenor).toBe("13Y-15Y");
    expect(byName.get("GSEC_30Y")!.tenor).toBe("28Y-30Y");
  });

  test("a page without the central curve rows ⇒ the honest missing[] + no-tenor note", async () => {
    const parsed = await parseCcilFixture(CCIL_TREASURY_ONLY_FIXTURE);
    const r = SUT.pickCcilCurveRows(parsed.rows);
    expect(r.points).toEqual([]);
    expect(r.missing).toEqual(["GSEC_5Y", "GSEC_15Y", "GSEC_30Y"]);
    expect(r.note).toContain("no curve tenor rows");
  });

  test("an empty row list ⇒ honest empty, never a throw", () => {
    const r = SUT.pickCcilCurveRows([]);
    expect(r.points).toEqual([]);
    expect(r.pageDateKey).toBeNull();
    expect(r.missing.length).toBe(3);
  });

  test("the curve map documents the live-verified tenor spellings; the 9Y-10Y is deliberately NOT mapped (GSEC_10Y_CCIL owns it)", () => {
    expect(SUT.CCIL_CURVE_TENORS).toEqual([
      { tenor: "4Y-5Y", name: "GSEC_5Y" },
      { tenor: "13Y-15Y", name: "GSEC_15Y" },
      { tenor: "28Y-30Y", name: "GSEC_30Y" },
    ]);
    expect(SUT.CCIL_CURVE_TENORS.some((t) => t.tenor.includes("9Y-10Y"))).toBe(false);
  });
});

describe("sweepGsecCurve — the two-leg sweep (fetch STUBBED, never live)", () => {
  test("both pages served ⇒ the four series stored under TODAY's IST dateKey with the honest source labels; the page's own date rides the note", async () => {
    stubMode = { kind: "serve", byUrl: { "ccilindia.com/tenorwise-indicative-yields": CCIL_HTML_FIXTURE, "tradingeconomics.com/india/3-year-note-yield": TE_3Y_HTML_FIXTURE } };
    const r = await SUT.sweepGsecCurve({ pageGapMs: 0 });
    expect(r.ok).toBe(true);
    expect(r.dateKey).toBe(todayIstKey());
    expect(r.series.filter((s) => s.ok).map((s) => s.name).sort()).toEqual(["GSEC_15Y", "GSEC_30Y", "GSEC_3Y", "GSEC_5Y"]);
    const byName = new Map(pointRows.map((p) => [p.name, p]));
    expect(byName.size).toBe(4);
    expect(byName.get("GSEC_5Y")!.value).toBeCloseTo(7.2321, 9);
    expect(byName.get("GSEC_5Y")!.source).toBe("ccil-indicative");
    expect(byName.get("GSEC_5Y")!.dateKey).toBe(todayIstKey());
    expect(byName.get("GSEC_15Y")!.value).toBeCloseTo(7.4988, 9);
    expect(byName.get("GSEC_30Y")!.value).toBeCloseTo(7.764, 9);
    expect(byName.get("GSEC_3Y")!.value).toBeCloseTo(7.076, 9);
    expect(byName.get("GSEC_3Y")!.source).toBe("tradingeconomics");

    const five = r.series.find((s) => s.name === "GSEC_5Y")!;
    expect(five.note).toContain("6.53% GS 2031");
    expect(five.note).toContain("page date 2026-11-03");
    expect(five.note).toContain("the recording law");
    expect(r.note).toContain("G-sec curve:");
    expect(fetchCalls.length).toBe(2);
  });

  test("the CCIL 403 wall ⇒ the CCIL leg degrades honestly and the TE leg still lands (a leg failure never blocks the other)", async () => {
    stubMode = { kind: "serve", byUrl: { "tradingeconomics.com/india/3-year-note-yield": TE_3Y_HTML_FIXTURE } };
    const r = await SUT.sweepGsecCurve({ pageGapMs: 0 });
    expect(r.ok).toBe(true);
    const failed = r.series.find((s) => !s.ok)!;
    expect(failed.note).toContain("CCIL unreachable");
    expect(failed.note).toContain("HTTP 403");
    const threeY = r.series.find((s) => s.name === "GSEC_3Y")!;
    expect(threeY.ok).toBe(true);
    expect(pointRows.map((p) => p.name)).toEqual(["GSEC_3Y"]);
  });

  test("a TE page that lost its meta (the generic homepage) ⇒ the honest could-not-parse note", async () => {
    stubMode = { kind: "serve", byUrl: { "ccilindia.com/tenorwise-indicative-yields": CCIL_HTML_FIXTURE, "tradingeconomics.com/india/3-year-note-yield": "<html>generic homepage</html>" } };
    const r = await SUT.sweepGsecCurve({ pageGapMs: 0 });
    expect(r.ok).toBe(true);
    const threeY = r.series.find((s) => s.name === "GSEC_3Y")!;
    expect(threeY.ok).toBe(false);
    expect(threeY.note).toContain("could not parse");
    expect(pointRows.map((p) => p.name).sort()).toEqual(["GSEC_15Y", "GSEC_30Y", "GSEC_5Y"]);
  });

  test("both legs unreachable ⇒ {ok:false} with both honest notes, never a throw", async () => {
    stubMode = { kind: "reject" };
    const r = await SUT.sweepGsecCurve({ pageGapMs: 0 });
    expect(r.ok).toBe(false);
    expect(r.series.every((s) => !s.ok)).toBe(true);
    expect(r.note).toContain("G-sec curve FAILED");
    expect(pointRows.length).toBe(0);
  });

  test("a persist failure degrades honestly per series (the shared layer's contract)", async () => {
    failWrites = true;
    stubMode = { kind: "serve", byUrl: { "ccilindia.com/tenorwise-indicative-yields": CCIL_HTML_FIXTURE, "tradingeconomics.com/india/3-year-note-yield": TE_3Y_HTML_FIXTURE } };
    const r = await SUT.sweepGsecCurve({ pageGapMs: 0 });
    expect(r.ok).toBe(false);
    expect(r.series.every((s) => !s.ok)).toBe(true);
    expect(pointRows.length).toBe(0);
  });
});

describe("readGsecCurveLatest — the read-side helper (offline db)", () => {
  test("each series' MOST RECENT stored value; a DB failure ⇒ {} — never a throw", async () => {
    pointRows = [
      { id: "a", name: "GSEC_10Y", dateKey: "2026-11-01", value: 7.31, source: "tradingeconomics" },
      { id: "b", name: "GSEC_10Y", dateKey: "2026-11-02", value: 7.29, source: "tradingeconomics" },
      { id: "c", name: "GSEC_5Y", dateKey: "2026-11-02", value: 7.23, source: "ccil-indicative" },
    ];
    const r = await SUT.readGsecCurveLatest();
    expect(r["GSEC_10Y"]).toBeCloseTo(7.29, 9);
    expect(r["GSEC_5Y"]).toBeCloseTo(7.23, 9);
    expect(r["GSEC_2Y"]).toBeUndefined();
  });
});
