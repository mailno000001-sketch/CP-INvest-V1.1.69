import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { ShareholdingSeries } from "../../src/lib/market-data/screener";

const LIVE_STYLE_SECTION = `
<section id="shareholding" class="card">
  <div class="flex flex-space-between flex-wrap margin-bottom-8 flex-align-center">
    <div>
      <h2 class="margin-0">Shareholding Pattern</h2>
      <p class="sub">Numbers in percentages</p>
    </div>
    <div class="flex">
      <div class="options small margin-0">
        <button onclick="Utils.setActiveTab(event)" class="active" data-tab-id="quarterly-shp" type="button">Quarterly</button>
        <button onclick="Utils.setActiveTab(event)" data-tab-id="yearly-shp" type="button">Yearly</button>
      </div>
    </div>
  </div>
  <div id="quarterly-shp">
    <div class="responsive-holder fill-card-width">
      <table class="data-table">
        <thead>
          <tr>
            <th class="text"></th>
            <th>Dec 2024</th><th>Mar 2025</th><th>Jun 2026</th>
          </tr>
        </thead>
        <tbody>
          <tr class="stripe">
            <td class="text">
              <button class="button-plain plausible-event-name=View+Shareholders plausible-event-user=unregistered plausible-event-classification=promoters plausible-event-period=quarterly"
                      onclick="Company.showShareholders('promoters', 'quarterly', this)">
                Promoters&nbsp;<span class="blue-icon">+</span>
              </button>
            </td>
            <td>50.13%</td><td>50.10%</td><td>50.48%</td>
          </tr>
          <tr class="">
            <td class="text">
              <button class="button-plain plausible-event-classification=foreign_institutions plausible-event-period=quarterly"
                      onclick="Company.showShareholders('foreign_institutions', 'quarterly', this)">
                FIIs&nbsp;<span class="blue-icon">+</span>
              </button>
            </td>
            <td>19.16%</td><td>19.07%</td><td>17.19%</td>
          </tr>
          <tr class="stripe">
            <td class="text">
              <button class="button-plain plausible-event-classification=domestic_institutions plausible-event-period=quarterly"
                      onclick="Company.showShareholders('domestic_institutions', 'quarterly', this)">
                DIIs&nbsp;<span class="blue-icon">+</span>
              </button>
            </td>
            <td>19.02%</td><td>19.36%</td><td>21.10%</td>
          </tr>
          <tr class="">
            <td class="text">
              <button class="button-plain plausible-event-classification=government plausible-event-period=quarterly"
                      onclick="Company.showShareholders('government', 'quarterly', this)">
                Government&nbsp;<span class="blue-icon">+</span>
              </button>
            </td>
            <td>0.18%</td><td>0.17%</td><td>0.17%</td>
          </tr>
          <tr class="stripe">
            <td class="text">
              <button class="button-plain plausible-event-classification=public plausible-event-period=quarterly"
                      onclick="Company.showShareholders('public', 'quarterly', this)">
                Public&nbsp;<span class="blue-icon">+</span>
              </button>
            </td>
            <td>11.52%</td><td>11.29%</td><td>11.05%</td>
          </tr>
          <tr class="sub">
            <td class="text">No. of Shareholders</td>
            <td>47,14,959</td><td>47,65,728</td><td>46,51,863</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
  <div id="yearly-shp" class="hidden">
    <div class="responsive-holder fill-card-width">
      <table class="data-table">
        <thead>
          <tr>
            <th class="text"></th>
            <th>Mar 2017</th><th>Mar 2018</th>
          </tr>
        </thead>
        <tbody>
          <tr class="stripe">
            <td class="text"><button>Promoters&nbsp;<span class="blue-icon">+</span></button></td>
            <td>49.80%</td><td>50.00%</td>
          </tr>
          <tr class="sub">
            <td class="text">No. of Shareholders</td>
            <td>25,01,302</td><td>22,66,000</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
  <p class="sub small">* The classifications might have changed from Sep'2022 onwards.</p>
</section>`;

const LIVE_PAGE = `<!doctype html><html><body>${LIVE_STYLE_SECTION}</body></html>`;

const PLEDGE_SECTION = LIVE_STYLE_SECTION.replace(
  `<tr class="sub">
            <td class="text">No. of Shareholders</td>`,
  `<tr class="sub">
            <td class="text">Promoters pledge %</td>
            <td>1.20%</td><td>1.10%</td><td>0.90%</td>
          </tr>
          <tr class="sub">
            <td class="text">No. of Shareholders</td>`,
);

const PLEDGE_PAGE = `<!doctype html><html><body>${PLEDGE_SECTION}</body></html>`;

const MF_BESIDE_DII_SECTION = LIVE_STYLE_SECTION.replace(
  `<td>19.02%</td><td>19.36%</td><td>21.10%</td>
          </tr>`,
  `<td>19.02%</td><td>19.36%</td><td>21.10%</td>
          </tr>
          <tr class="sub">
            <td class="text">Mutual Funds</td>
            <td>7.50%</td><td>7.80%</td><td>8.20%</td>
          </tr>`,
);
const MF_BESIDE_DII_PAGE = `<!doctype html><html><body>${MF_BESIDE_DII_SECTION}</body></html>`;

const MF_ONLY_PAGE = `<!doctype html><html><body>${LIVE_STYLE_SECTION.replace(
  `                DIIs&nbsp;<span class="blue-icon">+</span>`,
  `                Mutual Funds&nbsp;<span class="blue-icon">+</span>`,
).replace(`<td>19.02%</td><td>19.36%</td><td>21.10%</td>`, `<td>7.50%</td><td>7.80%</td><td>8.20%</td>`)}</body></html>`;

describe("parseShareholding (pure, live fixture)", () => {
  test("parses the quarterly table: periods, all holder rows, shareholders count", () => {
    const sh = parseShareholding(LIVE_PAGE);
    expect(sh).not.toBeNull();
    expect(sh!.periods).toEqual(["Dec 2024", "Mar 2025", "Jun 2026"]);
    expect(sh!.promoter).toEqual([50.13, 50.1, 50.48]);
    expect(sh!.fii).toEqual([19.16, 19.07, 17.19]);
    expect(sh!.dii).toEqual([19.02, 19.36, 21.1]);
    expect(sh!.government).toEqual([0.18, 0.17, 0.17]);
    expect(sh!.publicPct).toEqual([11.52, 11.29, 11.05]);

    expect(sh!.shareholdersCount).toEqual([4_714_959, 4_765_728, 4_651_863]);
  });

  test("the hidden YEARLY table never wins — quarterly is parsed first", () => {
    const sh = parseShareholding(LIVE_PAGE);
    expect(sh!.periods).not.toContain("Mar 2017");
    expect(sh!.promoter).not.toContain(49.8);
  });

  test("no pledge row on a real page → pledge stays honestly null (never guessed)", () => {
    const sh = parseShareholding(LIVE_PAGE);
    expect(sh!.pledge).toEqual([null, null, null]);
  });

  test("a defensive pledge row parses when the page serves one", () => {
    const sh = parseShareholding(PLEDGE_PAGE);
    expect(sh!.pledge).toEqual([1.2, 1.1, 0.9]);
    expect(sh!.shareholdersCount).toEqual([4_714_959, 4_765_728, 4_651_863]);
  });

  test("no shareholding section → null", () => {
    expect(parseShareholding("<html><body><section id='quarters'></section></body></html>")).toBeNull();
  });

  test("Wave 4 L: a Mutual Funds row beside the DIIs aggregate → BOTH parse, each into its OWN series (never merged)", () => {
    const sh = parseShareholding(MF_BESIDE_DII_PAGE)!;

    expect(sh.dii).toEqual([19.02, 19.36, 21.1]);

    expect(sh.mutualFunds).toEqual([7.5, 7.8, 8.2]);

    expect(sh.promoter).toEqual([50.13, 50.1, 50.48]);
    expect(sh.shareholdersCount).toEqual([4_714_959, 4_765_728, 4_651_863]);
  });

  test("Wave 4 L: a page with ONLY a Mutual Funds row (no DIIs aggregate) → dii stays honestly null, MF carries the values", () => {
    const sh = parseShareholding(MF_ONLY_PAGE)!;

    expect(sh.dii).toEqual([null, null, null]);

    expect(sh.mutualFunds).toEqual([7.5, 7.8, 8.2]);
  });

  test("Wave 4 L: a real page with NO Mutual Funds row → mutualFunds all-null (byte-identical dii, no invented series)", () => {
    const sh = parseShareholding(LIVE_PAGE)!;
    expect(sh.mutualFunds).toEqual([null, null, null]);
    expect(sh.dii).toEqual([19.02, 19.36, 21.1]);
  });
});

describe("buildShareholdingSnapshots (pure)", () => {
  test("one snapshot per quarter, values carried, nulls preserved", () => {
    const sh = parseShareholding(LIVE_PAGE)!;
    const rows = buildShareholdingSnapshots(sh);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toEqual({
      quarterLabel: "Dec 2024",
      promoterPct: 50.13,
      fiiPct: 19.16,
      diiPct: 19.02,
      mutualFundsPct: null,
      govtPct: 0.18,
      publicPct: 11.52,
      pledgePct: null,
      shareholdersCount: 4_714_959,
    });
    expect(rows[2]!.pledgePct).toBeNull();
  });

  test("a series built WITHOUT the optional fields → pledge/count null (fixture-compat)", () => {
    const series: ShareholdingSeries = {
      periods: ["Mar 2025"],
      promoter: [75],
      fii: [10],
      dii: [5],
      publicPct: [10],
      government: [null],
    };
    const rows = buildShareholdingSnapshots(series);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({
      quarterLabel: "Mar 2025",
      promoterPct: 75,
      fiiPct: 10,
      diiPct: 5,
      mutualFundsPct: null,
      govtPct: null,
      publicPct: 10,
      pledgePct: null,
      shareholdersCount: null,
    });
  });

  test("Wave 4 L: an MF-only page persists diiPct = null — the snapshot NEVER carries a mutual-funds value dressed as DII", () => {
    const sh = parseShareholding(MF_ONLY_PAGE)!;
    const rows = buildShareholdingSnapshots(sh);

    expect(rows.map((r) => r.diiPct)).toEqual([null, null, null]);
    expect(rows.map((r) => r.mutualFundsPct)).toEqual([7.5, 7.8, 8.2]);
    expect(rows[0]).toEqual({
      quarterLabel: "Dec 2024",
      promoterPct: 50.13,
      fiiPct: 19.16,
      diiPct: null,
      mutualFundsPct: 7.5,
      govtPct: 0.18,
      publicPct: 11.52,
      pledgePct: null,
      shareholdersCount: 4_714_959,
    });

    const both = buildShareholdingSnapshots(parseShareholding(MF_BESIDE_DII_PAGE)!);
    expect(both.map((r) => r.diiPct)).toEqual([19.02, 19.36, 21.1]);
  });
});

interface FakeShRow {
  id: string;
  ticker: string;
  quarterLabel: string;
  promoterPct: number | null;
  fiiPct: number | null;
  diiPct: number | null;
  govtPct: number | null;
  publicPct: number | null;
  pledgePct: number | null;
  shareholdersCount: number | null;
  sourceUrl: string | null;
  capturedAt: Date;
}

interface FakeFyRow {
  id: string;
  companyId: string;
  year: number;
  promoterPledge: number | null;
}

const state: {
  seq: number;
  rows: FakeShRow[];
  fyRows: FakeFyRow[];
  updates: Array<{ id: string; data: Record<string, unknown> }>;
  fyUpdates: number;
  failRead: boolean;
  failWrite: boolean;
} = { seq: 0, rows: [], fyRows: [], updates: [], fyUpdates: 0, failRead: false, failWrite: false };

const db = {
  shareholdingSnapshot: {
    findMany: async ({ where }: { where?: { ticker?: string } }) => {
      if (state.failRead) throw new Error("simulated shareholding-table failure");
      return state.rows.filter((r) => !where?.ticker || r.ticker === where.ticker).map((r) => ({ ...r }));
    },
    upsert: async ({
      where,
      create,
    }: {
      where: { ticker_quarterLabel: { ticker: string; quarterLabel: string } };
      create: Record<string, unknown>;
    }) => {
      if (state.failWrite) throw new Error("simulated write failure");
      const row: FakeShRow = {
        id: `sh-${++state.seq}`,
        ticker: where.ticker_quarterLabel.ticker,
        quarterLabel: where.ticker_quarterLabel.quarterLabel,
        promoterPct: (create.promoterPct as number | null) ?? null,
        fiiPct: (create.fiiPct as number | null) ?? null,
        diiPct: (create.diiPct as number | null) ?? null,
        govtPct: (create.govtPct as number | null) ?? null,
        publicPct: (create.publicPct as number | null) ?? null,
        pledgePct: (create.pledgePct as number | null) ?? null,
        shareholdersCount: (create.shareholdersCount as number | null) ?? null,
        sourceUrl: (create.sourceUrl as string | null) ?? null,
        capturedAt: new Date(),
      };
      state.rows.push(row);
      return row;
    },
    update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
      if (state.failWrite) throw new Error("simulated write failure");
      state.updates.push({ id: where.id, data });
      const row = state.rows.find((r) => r.id === where.id);
      if (row) Object.assign(row, data);
      return row;
    },
  },
  company: {
    findFirst: async () => ({ id: "cmp-1" }),
  },
  financialYear: {
    updateMany: async ({ where, data }: { where: { companyId: string; year: number }; data: { promoterPledge: number } }) => {
      state.fyUpdates++;
      for (const r of state.fyRows) {
        if (r.companyId === where.companyId && r.year === where.year) r.promoterPledge = data.promoterPledge;
      }
      return { count: state.fyRows.filter((r) => r.companyId === where.companyId && r.year === where.year).length };
    },
  },
};

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

const SUT_PATH = require.resolve("../../src/lib/market-data/screener");
const SUT_FRESH = SUT_PATH + "?iso=shareholding-parse-test";
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const { parseShareholding, buildShareholdingSnapshots, persistShareholdingSnapshots } = (await import(
  SUT_FRESH
)) as typeof import("../../src/lib/market-data/screener");

beforeEach(() => {
  state.seq = 0;
  state.rows.length = 0;
  state.fyRows.length = 0;
  state.updates.length = 0;
  state.fyUpdates = 0;
  state.failRead = false;
  state.failWrite = false;
});

describe("persistShareholdingSnapshots (house merge convention)", () => {
  test("first run inserts one row per quarter with the source URL", async () => {
    const sh = parseShareholding(LIVE_PAGE)!;
    const out = await persistShareholdingSnapshots("RELIANCE", sh, "https://www.screener.in/company/RELIANCE/");
    expect(out.ok).toBe(true);
    expect(out.written).toBe(3);
    expect(out.updated).toBe(0);
    expect(state.rows).toHaveLength(3);
    expect(state.rows[0]!.sourceUrl).toBe("https://www.screener.in/company/RELIANCE/");
    expect(state.rows[0]!.shareholdersCount).toBe(4_714_959);
  });

  test("identical replay writes nothing (idempotent)", async () => {
    const sh = parseShareholding(LIVE_PAGE)!;
    await persistShareholdingSnapshots("RELIANCE", sh, null);
    const out = await persistShareholdingSnapshots("RELIANCE", sh, null);
    expect(out.ok).toBe(true);
    expect(out.written).toBe(0);
    expect(out.updated).toBe(0);
    expect(out.unchanged).toBe(3);
    expect(state.rows).toHaveLength(3);
  });

  test("a changed value refreshes stored; a fresh null never clears a stored value", async () => {
    const sh = parseShareholding(LIVE_PAGE)!;
    await persistShareholdingSnapshots("RELIANCE", sh, null);

    sh.fii = [null, 19.07, 17.19];
    sh.promoter = [50.13, 50.1, 51.5];
    const out = await persistShareholdingSnapshots("RELIANCE", sh, null);
    expect(out.updated).toBe(1);
    expect(out.unchanged).toBe(2);
    const dec = state.rows.find((r) => r.quarterLabel === "Dec 2024")!;
    expect(dec.fiiPct).toBe(19.16);
    const jun = state.rows.find((r) => r.quarterLabel === "Jun 2026")!;
    expect(jun.promoterPct).toBe(51.5);
  });

  test("a parsed pledge writes FinancialYear.promoterPledge for the right FYs (Apr–Mar mapping)", async () => {
    const sh = parseShareholding(PLEDGE_PAGE)!;
    state.fyRows.push(
      { id: "fy-26", companyId: "cmp-1", year: 2026, promoterPledge: null },
      { id: "fy-25", companyId: "cmp-1", year: 2025, promoterPledge: null },
    );
    const out = await persistShareholdingSnapshots("RELIANCE", sh, null);
    expect(out.ok).toBe(true);
    expect(out.promoterPledgeApplied).toBe(0.9);

    const fy25 = state.fyRows.find((r) => r.year === 2025)!;
    expect(fy25.promoterPledge).toBe(1.1);
    expect(state.fyUpdates).toBeGreaterThanOrEqual(3);
  });

  test("no pledge parsed → FinancialYear.promoterPledge stays untouched", async () => {
    const sh = parseShareholding(LIVE_PAGE)!;
    state.fyRows.push({ id: "fy-26", companyId: "cmp-1", year: 2026, promoterPledge: null });
    const out = await persistShareholdingSnapshots("RELIANCE", sh, null);
    expect(out.promoterPledgeApplied).toBeNull();
    expect(state.fyUpdates).toBe(0);
    expect(state.fyRows[0]!.promoterPledge).toBeNull();
  });

  test("a DB failure is swallowed (ok: false) — never a throw", async () => {
    state.failWrite = true;
    const sh = parseShareholding(LIVE_PAGE)!;
    const out = await persistShareholdingSnapshots("RELIANCE", sh, null);
    expect(out.ok).toBe(false);
    expect(out.written).toBe(0);
  });

  test("empty series → no-op result", async () => {
    const out = await persistShareholdingSnapshots("X", { periods: [], promoter: [], fii: [], dii: [], publicPct: [], government: [] }, null);
    expect(out).toEqual({ ok: true, written: 0, updated: 0, unchanged: 0, promoterPledgeApplied: null });
  });

  test("Wave 4 L: an MF-only page stores diiPct null on every quarter — no mutual-funds value ever written into the DII column", async () => {
    const sh = parseShareholding(MF_ONLY_PAGE)!;
    const out = await persistShareholdingSnapshots("MFCO", sh, null);
    expect(out.ok).toBe(true);
    expect(out.written).toBe(3);
    for (const row of state.rows) {
      expect(row.diiPct).toBeNull();
    }

    state.rows.length = 0;
    const both = parseShareholding(MF_BESIDE_DII_PAGE)!;
    await persistShareholdingSnapshots("MFCO", both, null);
    expect(state.rows.map((r) => r.diiPct)).toEqual([19.02, 19.36, 21.1]);
  });
});
