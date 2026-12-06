import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { PpacPriceRow } from "@/lib/market-data/ppac-fuel";

mock.module("@/lib/db", () => ({ db: {} }));
mock.module(require.resolve("@/lib/db"), () => ({ db: {} }));

const SUT_PATH = require.resolve("../../src/lib/market-data/ppac-fuel");

beforeEach(() => {
  globalThis.fetch = (async () => {
    throw new Error("NETWORK POISONED — the leg must never reach the network unstubbed");
  }) as unknown as typeof fetch;
  if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];

  (globalThis as typeof globalThis & { __ccPpacFuel?: unknown }).__ccPpacFuel = undefined;
});

async function freshSut() {
  const suffix = `?t=${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return import(SUT_PATH + suffix);
}

const rowOf = (rows: PpacPriceRow[], city: string, fuel: "PETROL" | "DIESEL"): PpacPriceRow =>
  rows.find((r) => r.city === city && r.fuel === fuel)!;

const TABLE_FIXTURE = `<html>
<head><title>RSP of Petrol and Diesel w.e.f. 30.10.2026</title></head>
<body>
<h1>RSP of Petrol and Diesel w.e.f. 30.10.2026</h1>
<table>
<tr><th>City</th><th>Petrol (Rs/Litre)</th><th>Diesel (Rs/Litre)</th></tr>
<tr><td>Delhi</td><td>&#8377; 94.77</td><td>87.67</td></tr>
<tr><td>Mumbai</td><td>103.50</td><td>90.35 Rs/Ltr</td></tr>
<tr><td>Chennai</td><td>Rs. 100.75</td><td>92.43</td></tr>
<tr><td>Kolkata</td><td>104.95</td><td>&#8377;91.71</td></tr>
</table>
</body>
</html>`;

const CARD_FIXTURE = `<html>
<head><title>PPAC — Daily Price Revision</title></head>
<body>
<h2>Daily Price Revision of RSP of Petrol &amp; Diesel</h2>
<div class="price-card">
  <div class="city-name">Delhi</div>
  <div class="fuel-label">Petrol</div>
  <div class="rate">&#8377; 94.77 / Litre</div>
  <div class="fuel-label">Diesel</div>
  <div class="rate">&#8377; 87.67 / Litre</div>
</div>
<div class="price-card">
  <div class="city-name">Mumbai</div>
  <div class="fuel-label">Petrol</div>
  <div class="rate">&#8377; 103.50 / Litre</div>
  <div class="fuel-label">Diesel</div>
  <div class="rate">&#8377; 90.35 / Litre</div>
</div>
<div class="price-card">
  <div class="city-name">Chennai</div>
  <div class="fuel-label">Petrol</div>
  <div class="rate">&#8377; 100.75 / Litre</div>
  <div class="fuel-label">Diesel</div>
  <div class="rate">&#8377; 92.43 / Litre</div>
</div>
<div class="price-card">
  <div class="city-name">Kolkata</div>
  <div class="fuel-label">Petrol</div>
  <div class="rate">&#8377; 104.95 / Litre</div>
  <div class="fuel-label">Diesel</div>
  <div class="rate">&#8377; 91.71 / Litre</div>
</div>
</body>
</html>`;

const TEXTUAL_DATE_FIXTURE = `<html>
<head><title>RSP of Petrol and Diesel w.e.f. 30th October 2026</title></head>
<body><table>
<tr><th>City</th><th>Petrol</th><th>Diesel</th></tr>
<tr><td>Delhi</td><td>94.77</td><td>87.67</td></tr>
<tr><td>Mumbai</td><td>103.50</td><td>90.35</td></tr>
</table></body></html>`;

const UNDATED_FIXTURE = `<html>
<head><title>RSP of Petrol and Diesel</title></head>
<body><table>
<tr><th>City</th><th>Petrol</th><th>Diesel</th></tr>
<tr><td>Delhi</td><td>94.77</td><td>87.67</td></tr>
</table></body></html>`;

const LANDING_FIXTURE = `<html><body>
<main>
<a href="/retail-selling-price-rsp-of-petrol-diesel-and-domestic-lpg/rsp-of-petrol-and-diesel-at-delhi-up-to-15-6-2017">RSP of petrol and diesel at Delhi up to 15.6.2017</a>
<a href="https://ppac.gov.in/retail-selling-price-rsp-of-petrol-diesel-and-domestic-lpg/rsp-of-petrol-and-diesel-wef-28-10-2026">RSP of Petrol and Diesel w.e.f. 28.10.2026</a>
<a href="https://ppac.gov.in/wholesale-price">Wholesale price</a>
<a href="/retail-selling-price-rsp-of-petrol-diesel-and-domestic-lpg/rsp-of-petrol-and-diesel-wef-30-10-2026">RSP of Petrol and Diesel w.e.f. 30.10.2026</a>
</main>
</body></html>`;

const NO_LINKS_FIXTURE = `<html><body><a href="https://ppac.gov.in/about-us">About PPAC</a></body></html>`;

const UNDATED_LINKS_FIXTURE = `<html><body>
<a href="/retail-selling-price-rsp-of-petrol-diesel-and-domestic-lpg/current-rsp">Current RSP</a>
<a href="/retail-selling-price-rsp-of-petrol-diesel-and-domestic-lpg/older-rsp">Older RSP</a>
</body></html>`;

const OUT_OF_BAND_FIXTURE = `<html>
<head><title>RSP of Petrol and Diesel w.e.f. 30.10.2026</title></head>
<body><table>
<tr><th>City</th><th>Petrol</th><th>Diesel</th></tr>
<tr><td>Delhi</td><td>94.77</td><td>87.67</td></tr>
<tr><td>Mumbai</td><td>947.7</td><td>0.87</td></tr>
</table></body></html>`;

describe("parsePpacPriceTable — the <table> variant (pure)", () => {
  test("City/Petrol/Diesel headers + 4 metro rows → 8 rows, prices exact, dateKey from the w.e.f. 30.10.2026 title", async () => {
    const SUT = await freshSut();
    const rows = SUT.parsePpacPriceTable(TABLE_FIXTURE);
    expect(rows.length).toBe(8);
    expect(rowOf(rows, "Delhi", "PETROL").pricePerLitre).toBe(94.77);
    expect(rowOf(rows, "Delhi", "DIESEL").pricePerLitre).toBe(87.67);
    expect(rowOf(rows, "Mumbai", "PETROL").pricePerLitre).toBe(103.5);
    expect(rowOf(rows, "Mumbai", "DIESEL").pricePerLitre).toBe(90.35);
    expect(rowOf(rows, "Chennai", "PETROL").pricePerLitre).toBe(100.75);
    expect(rowOf(rows, "Chennai", "DIESEL").pricePerLitre).toBe(92.43);
    expect(rowOf(rows, "Kolkata", "PETROL").pricePerLitre).toBe(104.95);
    expect(rowOf(rows, "Kolkata", "DIESEL").pricePerLitre).toBe(91.71);

    expect(rows.every((r: PpacPriceRow) => r.dateKey === "2026-10-30")).toBe(true);
  });
});

describe("parsePpacPriceTable — the div/card variant (pure)", () => {
  test("city label + fuel-labelled price elements → 8 rows parsed (an undated page → TODAY's IST fallback)", async () => {
    const SUT = await freshSut();
    const before = SUT.istDateKeyFrom(Date.now());
    const rows = SUT.parsePpacPriceTable(CARD_FIXTURE);
    const after = SUT.istDateKeyFrom(Date.now());
    expect(rows.length).toBe(8);
    expect(new Set(rows.map((r: PpacPriceRow) => r.city)).size).toBe(4);
    expect(rowOf(rows, "Delhi", "PETROL").pricePerLitre).toBe(94.77);
    expect(rowOf(rows, "Delhi", "DIESEL").pricePerLitre).toBe(87.67);
    expect(rowOf(rows, "Mumbai", "PETROL").pricePerLitre).toBe(103.5);
    expect(rowOf(rows, "Kolkata", "PETROL").pricePerLitre).toBe(104.95);
    expect(rowOf(rows, "Kolkata", "DIESEL").pricePerLitre).toBe(91.71);

    expect(rows.every((r: PpacPriceRow) => r.dateKey === before || r.dateKey === after)).toBe(true);
  });
});

describe("parsePpacPriceTable — the effective-date forms (pure)", () => {
  test("'w.e.f. 30th October 2026' → 2026-10-30; an undated page → today's IST fallback shape", async () => {
    const SUT = await freshSut();
    const textual = SUT.parsePpacPriceTable(TEXTUAL_DATE_FIXTURE);
    expect(textual.length).toBe(4);
    expect(textual.every((r: PpacPriceRow) => r.dateKey === "2026-10-30")).toBe(true);

    const before = SUT.istDateKeyFrom(Date.now());
    const undated = SUT.parsePpacPriceTable(UNDATED_FIXTURE);
    const after = SUT.istDateKeyFrom(Date.now());
    expect(undated.length).toBe(2);
    expect(undated.every((r: PpacPriceRow) => r.dateKey === before || r.dateKey === after)).toBe(true);
  });

  test("istDateKeyFrom — the pure fixed +5:30 mapping, pinned on fixed instants", async () => {
    const SUT = await freshSut();

    expect(SUT.istDateKeyFrom(Date.UTC(2026, 9, 30, 18, 30, 0))).toBe("2026-10-31");

    expect(SUT.istDateKeyFrom(Date.UTC(2026, 9, 30, 18, 29, 59))).toBe("2026-10-30");
    expect(SUT.istDateKeyFrom(Date.UTC(2026, 0, 1, 0, 0, 0))).toBe("2026-01-01");
    expect(SUT.istDateKeyFrom(0)).toBe("1970-01-01");
  });
});

describe("pickLatestRspLink — the landing-page link ranking (pure)", () => {
  test("the NEWEST dated /retail-selling-price…/ href wins, wherever it sits in the page", async () => {
    const SUT = await freshSut();
    expect(SUT.pickLatestRspLink(LANDING_FIXTURE)).toBe(
      "/retail-selling-price-rsp-of-petrol-diesel-and-domestic-lpg/rsp-of-petrol-and-diesel-wef-30-10-2026",
    );
  });

  test("no matching hrefs → null; empty/garbage → null", async () => {
    const SUT = await freshSut();
    expect(SUT.pickLatestRspLink(NO_LINKS_FIXTURE)).toBeNull();
    expect(SUT.pickLatestRspLink("")).toBeNull();
    expect(SUT.pickLatestRspLink("<div>no links here</div>")).toBeNull();
  });

  test("RSP links with no parseable date → the first one, tolerantly", async () => {
    const SUT = await freshSut();
    expect(SUT.pickLatestRspLink(UNDATED_LINKS_FIXTURE)).toBe(
      "/retail-selling-price-rsp-of-petrol-diesel-and-domestic-lpg/current-rsp",
    );
  });
});

describe("honest degrade — garbage pages, and the 40–150 pre-filter (pure)", () => {
  test("garbage/empty HTML → [] (never a throw)", async () => {
    const SUT = await freshSut();
    expect(() => SUT.parsePpacPriceTable("")).not.toThrow();
    expect(SUT.parsePpacPriceTable("")).toEqual([]);
    expect(SUT.parsePpacPriceTable("<html><body><p>site maintenance</p></body></html>")).toEqual([]);
    expect(SUT.parsePpacPriceTable("<<<not-html>>> %% 94.77")).toEqual([]);
  });

  test("out-of-band figures (947.7, 0.87) are kept OUT by the parser's own 40–150 pre-filter", async () => {
    const SUT = await freshSut();
    const rows = SUT.parsePpacPriceTable(OUT_OF_BAND_FIXTURE);
    expect(rows.length).toBe(2);
    expect(rowOf(rows, "Delhi", "PETROL").pricePerLitre).toBe(94.77);
    expect(rowOf(rows, "Delhi", "DIESEL").pricePerLitre).toBe(87.67);
    expect(rows.some((r: PpacPriceRow) => r.city === "Mumbai")).toBe(false);
    expect(rows.every((r: PpacPriceRow) => r.pricePerLitre >= 40 && r.pricePerLitre <= 150)).toBe(true);
  });
});

describe("syncPpacFuelPrices — the honest-degrade sync half (network POISONED)", () => {
  test("a dead network → { ok:false, rowsWritten:0 }, never a throw", async () => {
    const SUT = await freshSut();
    const res = await SUT.syncPpacFuelPrices();
    expect(res.ok).toBe(false);
    expect(res.rowsWritten).toBe(0);
    expect(typeof res.note).toBe("string");
    expect(res.note.length).toBeGreaterThan(0);
  });
});

describe("ppac-fuel — parsePpacPdfText (the metro-history PDF)", () => {
  test("the live-captured row shape parses into 8 dated rows", async () => {
    const SUT = await freshSut();
    const text = [
      "                                            Petroleum Planning & Analysis Cell",
      "",
      "Table Posted:      30-Oct-26",
      "                Retail Selling Price of Petrol                                          Retail Selling Price of Diesel",
      "",
      "                    Delhi      Mumbai      Chennai        Kolkata                           Delhi      Mumbai      Chennai      Kolkata",
      "Date of Revision                                                     Date of Revision",
      "",
      "",
      "30-Oct-26            102.12      111.21          107.77     113.51   30-Oct-26                 95.20      97.83         99.55      99.82",
      "29-Oct-26            102.12      111.21          107.77     113.51   29-Oct-26                 95.20      97.83         99.55      99.82",
    ].join("\n");
    const rows = SUT.parsePpacPdfText(text);
    expect(rows.length).toBe(16);
    const d = rows.filter((r: { dateKey: string }) => r.dateKey === "2026-10-30");
    expect(d.length).toBe(8);
    const pd = d.find((r: { city: string; fuel: string }) => r.city === "DELHI" && r.fuel === "PETROL");
    expect(pd?.pricePerLitre).toBe(102.12);
    const dk = d.find((r: { city: string; fuel: string }) => r.city === "KOLKATA" && r.fuel === "DIESEL");
    expect(dk?.pricePerLitre).toBe(99.82);
    const mc = d.find((r: { city: string; fuel: string }) => r.city === "CHENNAI" && r.fuel === "PETROL");
    expect(mc?.pricePerLitre).toBe(107.77);
  });

  test("DD.MM.YYYY date form and the out-of-band pre-filter", async () => {
    const SUT = await freshSut();
    const text = "28.10.2026            102.12      111.21          107.77     113.51   28.10.2026                 95.20      97.83         99.55      99.82";
    const rows = SUT.parsePpacPdfText(text);
    expect(rows.length).toBe(8);
    expect(rows[0]!.dateKey).toBe("2026-10-28");

    const bad = "28.10.2026            947.70      111.21          107.77     113.51   28.10.2026                 95.20      97.83         99.55      99.82";
    const badRows = SUT.parsePpacPdfText(bad);
    expect(badRows.filter((r: { city: string; fuel: string }) => r.city === "DELHI" && r.fuel === "PETROL").length).toBe(0);
    expect(badRows.length).toBe(7);
  });

  test("garbage/empty text → [] (never throws)", async () => {
    const SUT = await freshSut();
    expect(SUT.parsePpacPdfText("")).toEqual([]);
    expect(SUT.parsePpacPdfText("no numbers here at all")).toEqual([]);
  });
});
