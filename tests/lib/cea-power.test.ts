import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { CeaPowerRow } from "@/lib/market-data/cea-power";

mock.module("@/lib/db", () => ({ db: {} }));
mock.module(require.resolve("@/lib/db"), () => ({ db: {} }));

const SUT_PATH = require.resolve("../../src/lib/market-data/cea-power");

beforeEach(() => {
  globalThis.fetch = (async () => {
    throw new Error("NETWORK POISONED — the leg must never reach the network unstubbed");
  }) as unknown as typeof fetch;
  if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];

  (globalThis as typeof globalThis & { __ccCeaPower?: unknown }).__ccCeaPower = undefined;
});

async function freshSut() {
  const suffix = `?t=${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return import(SUT_PATH + suffix);
}

function expectRow(row: CeaPowerRow | null, dateKey: string, demandMu: number): void {
  expect(row).not.toBeNull();
  expect(row!.dateKey).toBe(dateKey);
  expect(row!.demandMu).toBe(demandMu);
  expect(row!.sourceUrl).toBeNull();
}

const TABLE_FIXTURE = `<html>
<head><title>Daily Report on Power Supply — 30.10.2026</title></head>
<body>
<h2>Daily Power Supply Position as on 30.10.2026</h2>
<table>
<tr><th>Particulars</th><th>All India</th></tr>
<tr><td>Demand&nbsp;Met (MU)</td><td>4,512.7</td></tr>
<tr><td>Peak Demand Met (MW)</td><td>2,15,432</td></tr>
</table>
</body>
</html>`;

const DIV_FIXTURE = `<html>
<head><title>Power Supply Position</title></head>
<body>
<h2>Daily Report 30th October 2026</h2>
<div class="stat"><span class="label">Energy Met</span><span class="value">5,234.6 MU</span></div>
</body>
</html>`;

describe("parseCeaDailyReport — the pure parse (HTML + JSON)", () => {
  test("an HTML table row 'Demand Met (MU)' parses: 4,512.7 for 30.10.2026 (Indian comma grouping tolerated)", async () => {
    const SUT = await freshSut();
    expectRow(SUT.parseCeaDailyReport(TABLE_FIXTURE), "2026-10-30", 4512.7);

    expectRow(SUT.parseCeaDailyReport(`<p>All India demand met: 4512.7 MU (30.10.2026)</p>`), "2026-10-30", 4512.7);
  });

  test("a JSON body parses: keys probed case-insensitively, wrappers unwrapped", async () => {
    const SUT = await freshSut();
    expectRow(SUT.parseCeaDailyReport(`{"date":"2026-10-30","demand_met":4389.2}`), "2026-10-30", 4389.2);
    expectRow(SUT.parseCeaDailyReport(`{"asOf":"2026-10-30","demandMet":4389.2}`), "2026-10-30", 4389.2);
    expectRow(SUT.parseCeaDailyReport(`{"data":{"totalDemand":4102.4,"date":"30.10.2026"}}`), "2026-10-30", 4102.4);
  });

  test("an unreadable date returns the figure with dateKey \"\" — the sync supplies today IST, never a dropped figure", async () => {
    const SUT = await freshSut();
    expectRow(SUT.parseCeaDailyReport(`{"demandMet":4389.2,"asOf":"current"}`), "", 4389.2);
  });

  test("the '30th October 2026' date form → 2026-10-30 (and the 'Energy Met' label + MU-in-value tolerance)", async () => {
    const SUT = await freshSut();
    expectRow(SUT.parseCeaDailyReport(DIV_FIXTURE), "2026-10-30", 5234.6);
  });

  test("out-of-band demand (12, 9000) is REFUSED — India's honest daily band is [500, 8000] MU", async () => {
    const SUT = await freshSut();
    expect(SUT.parseCeaDailyReport(`<table><tr><td>Demand Met (MU)</td><td>12.0</td></tr></table>`)).toBeNull();
    expect(SUT.parseCeaDailyReport(`<table><tr><td>Demand Met (MU)</td><td>9,000.5</td></tr></table>`)).toBeNull();
    expect(SUT.parseCeaDailyReport(`{"date":"2026-10-30","demand_met":9000}`)).toBeNull();
    expect(SUT.parseCeaDailyReport(`{"date":"2026-10-30","demand_met":12}`)).toBeNull();
  });

  test("no MU-labelled figure → null (a GWh/peak-MW figure is never the demand-met row)", async () => {
    const SUT = await freshSut();
    expect(SUT.parseCeaDailyReport(`<table><tr><td>Demand Met</td><td>4512.7 GWh</td></tr></table>`)).toBeNull();
    expect(SUT.parseCeaDailyReport(`<div>Peak Demand 250.3 GW</div>`)).toBeNull();
    expect(SUT.parseCeaDailyReport(`<p>Total consumption rose sharply this week.</p>`)).toBeNull();
  });
});

describe("harvestCeaDailyLinks — the cea.nic.in daily-report link harvest", () => {
  test("dated link first, undated included with null date, unrelated excluded", async () => {
    const SUT = await freshSut();
    const links = SUT.harvestCeaDailyLinks(`<html><body>
<a href="https://cea.nic.in/ftp/daily_report/daily_report_30_10_2026.xls">Daily Report 30-10-2026</a>
<a href="https://cea.nic.in/dashboard/daily-power-supply">Dashboard &mdash; Daily Power Supply</a>
<a href="https://cea.nic.in/about-us.html">About Us</a>
</body></html>`);
    expect(links.length).toBe(2);
    expect(links[0]!.url).toBe("https://cea.nic.in/ftp/daily_report/daily_report_30_10_2026.xls");
    expect(links[0]!.dateKey).toBe("2026-10-30");
    expect(links[1]!.dateKey).toBeNull();
  });

  test("newest-first sort, dedupe by absolute URL, and the cea.nic.in host gate", async () => {
    const SUT = await freshSut();
    const links = SUT.harvestCeaDailyLinks(`<html><body>
<a href="https://cea.nic.in/ftp/daily_report/daily_report_29_10_2026.pdf">Daily Report 29.10.2026</a>
<a href="/ftp/daily_report/daily_report_30_10_2026.xls">Daily Report 30-10-2026</a>
<a href="https://cea.nic.in/ftp/daily_report/daily_report_30_10_2026.xls">duplicate — deduped</a>
<a href="https://grid-india.in/daily-report.pdf">the unreachable mirror — never cea.nic.in</a>
</body></html>`);
    expect(links.length).toBe(2);
    expect(links[0]!.url).toBe("https://cea.nic.in/ftp/daily_report/daily_report_30_10_2026.xls");
    expect(links[0]!.dateKey).toBe("2026-10-30");
    expect(links[1]!.dateKey).toBe("2026-10-29");
  });
});

describe("garbage / empty — the honest degrade", () => {
  test("parseCeaDailyReport and harvestCeaDailyLinks never throw on garbage", async () => {
    const SUT = await freshSut();
    expect(SUT.parseCeaDailyReport("")).toBeNull();
    expect(SUT.parseCeaDailyReport("   ")).toBeNull();
    expect(SUT.parseCeaDailyReport("<<<not html at all>>>")).toBeNull();
    expect(SUT.parseCeaDailyReport("{not json")).toBeNull();
    expect(SUT.parseCeaDailyReport("[]")).toBeNull();
    expect(SUT.parseCeaDailyReport(null as unknown as string)).toBeNull();
    expect(SUT.harvestCeaDailyLinks("")).toEqual([]);
    expect(SUT.harvestCeaDailyLinks("no links, just text")).toEqual([]);
    expect(SUT.harvestCeaDailyLinks("<html><body><p>nothing here</p></body></html>")).toEqual([]);
  });

  test("istDateKeyFrom — the local pure IST helper (the dateKey-\"\" fallback's label)", async () => {
    const SUT = await freshSut();

    expect(SUT.istDateKeyFrom(Date.UTC(2026, 9, 30, 18, 30, 0))).toBe("2026-10-31");
    expect(SUT.istDateKeyFrom(Date.UTC(2026, 9, 30, 18, 29, 59))).toBe("2026-10-30");
  });
});
