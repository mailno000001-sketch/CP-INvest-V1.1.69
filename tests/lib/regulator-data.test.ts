import { afterAll, describe, expect, mock, test } from "bun:test";
import type {
  RegulatorMetricDef,
  RegulatorSweepResult,
} from "../../src/lib/market-data/regulator-data";

const fakeDb = {
  regulatorDataPoint: {
    upsert: async (): Promise<never> => {
      throw new Error("pure test — sweep never invoked");
    },
  },
  verificationLog: {
    create: async (): Promise<never> => {
      throw new Error("pure test — sweep never invoked");
    },
    createMany: async (): Promise<never> => {
      throw new Error("pure test — sweep never invoked");
    },
  },
};
mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const SUT_PATH = require.resolve("../../src/lib/market-data/regulator-data");
const UNIVERSAL_PATH = require.resolve("@/lib/ai/universal");
const VERIFICATION_SERVICE_PATH = require.resolve("../../src/lib/market-data/verification-service");
for (const p of [SUT_PATH, UNIVERSAL_PATH, VERIFICATION_SERVICE_PATH]) {
  if (require.cache[p]) delete require.cache[p];
}
const {
  REGULATOR_METRICS,
  REGULATOR_SEARCH_GAP_MS,
  figureVariants,
  figureInEvidence,
  periodLabelOk,
  sourceNameFromUrl,
} = (await import(SUT_PATH + "?iso=regulator-data-test")) as typeof import(
  "../../src/lib/market-data/regulator-data"
);

afterAll(() => {
  mock.restore();
});

describe("regulator-data — the metric registry (pure shape)", () => {
  test("exactly fifteen metrics: the seven Wave-A entries + the eight ROUND-2 Wave 5 lanes (owner-approved 2026-11-02)", () => {
    expect(REGULATOR_METRICS.length).toBe(15);
    expect(REGULATOR_METRICS.map((m) => `${m.regulator}/${m.metricKey}`).sort()).toEqual(
      [
        "CEA/POWER_PLF_PCT",
        "DGCA/DGCA_AIR_PASSENGERS",
        "EPFO/PIB/EPFO_NET_PAYROLL_ADDITIONS",
        "FADA/FADA_AUTO_RETAIL_TOTAL",
        "GSTN/PIB/GST_GROSS_COLLECTIONS_CR",
        "IRDAI/PREMIUM_GROWTH_PCT",
        "MoSPI/OEA/WPI_YOY",
        "NPCI/UPI_VOLUME_CR",
        "RBI/RBI_WSS_BANK_CREDIT_GROWTH",
        "RBI/RBI_WSS_BANK_DEPOSIT_GROWTH",
        "SIAM/COMMERCIAL_VEHICLES_DISPATCHES",
        "SIAM/PASSENGER_VEHICLES_DISPATCHES",
        "S&P Global/INDIA_MFG_PMI",
        "TRAI/WIRELESS_VLR_SUBSCRIBERS",
        "USFDA/FDA_483_OBSERVATIONS_INDIA",
      ].sort(),
    );
  });

  test("every (regulator, metricKey) pair is unique", () => {
    const keys = REGULATOR_METRICS.map((m) => `${m.regulator}|${m.metricKey}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  test("sane bands (min < max, both finite) and non-empty unit / label / searchQuery / sourceHint", () => {
    for (const m of REGULATOR_METRICS) {
      expect(Number.isFinite(m.min)).toBe(true);
      expect(Number.isFinite(m.max)).toBe(true);
      expect(m.min).toBeLessThan(m.max);
      expect(m.unit.trim().length).toBeGreaterThan(0);
      expect(m.label.trim().length).toBeGreaterThan(3);
      expect(m.searchQuery.trim().length).toBeGreaterThan(10);
      expect(m.sourceHint.trim().length).toBeGreaterThan(3);
    }
  });

  test("the owner-specified bands and units are pinned", () => {
    const by = (key: string): RegulatorMetricDef => REGULATOR_METRICS.find((m) => m.metricKey === key)!;
    expect(by("PASSENGER_VEHICLES_DISPATCHES").min).toBe(0);
    expect(by("PASSENGER_VEHICLES_DISPATCHES").max).toBe(500000);
    expect(by("PASSENGER_VEHICLES_DISPATCHES").unit).toBe("units");
    expect(by("COMMERCIAL_VEHICLES_DISPATCHES").min).toBe(0);
    expect(by("COMMERCIAL_VEHICLES_DISPATCHES").max).toBe(150000);
    expect(by("COMMERCIAL_VEHICLES_DISPATCHES").unit).toBe("units");
    const trai = by("WIRELESS_VLR_SUBSCRIBERS");
    expect(trai.min).toBe(80);
    expect(trai.max).toBe(125);
    expect(trai.unit).toBe("Cr");
    const irdai = by("PREMIUM_GROWTH_PCT");
    expect(irdai.min).toBe(-15);
    expect(irdai.max).toBe(40);
    expect(irdai.unit).toBe("%");
    const cea = by("POWER_PLF_PCT");
    expect(cea.min).toBe(30);
    expect(cea.max).toBe(90);
    expect(cea.unit).toBe("%");
    const fda = by("FDA_483_OBSERVATIONS_INDIA");
    expect(fda.min).toBe(0);
    expect(fda.max).toBe(3000);
    expect(fda.unit).toBe("count");
    const npci = by("UPI_VOLUME_CR");
    expect(npci.min).toBe(0);
    expect(npci.max).toBe(400);
    expect(npci.unit).toBe("Cr");
  });

  test("the ROUND-2 Wave 5 owner-specified regulators, units, bands and query angles are pinned (owner-approved 2026-11-02)", () => {
    const by = (key: string): RegulatorMetricDef => REGULATOR_METRICS.find((m) => m.metricKey === key)!;
    const credit = by("RBI_WSS_BANK_CREDIT_GROWTH");
    expect(credit.regulator).toBe("RBI");
    expect(credit.unit).toBe("%");
    expect(credit.min).toBe(0);
    expect(credit.max).toBe(25);
    expect(credit.searchQuery).toContain("bank credit growth");
    expect(credit.searchQuery).toContain("RBI weekly statistical supplement");
    const deposit = by("RBI_WSS_BANK_DEPOSIT_GROWTH");
    expect(deposit.regulator).toBe("RBI");
    expect(deposit.unit).toBe("%");
    expect(deposit.min).toBe(0);
    expect(deposit.max).toBe(20);
    expect(deposit.searchQuery).toContain("bank deposit growth");
    expect(deposit.searchQuery).toContain("RBI weekly statistical supplement");
    const gst = by("GST_GROSS_COLLECTIONS_CR");
    expect(gst.regulator).toBe("GSTN/PIB");
    expect(gst.unit).toBe("Cr");
    expect(gst.min).toBe(50000);
    expect(gst.max).toBe(250000);
    expect(gst.searchQuery).toContain("gross GST collections");
    expect(gst.searchQuery).toContain("PIB");
    const epfo = by("EPFO_NET_PAYROLL_ADDITIONS");
    expect(epfo.regulator).toBe("EPFO/PIB");
    expect(epfo.unit).toBe("members");
    expect(epfo.min).toBe(500000);
    expect(epfo.max).toBe(2000000);
    expect(epfo.searchQuery).toContain("net new payroll additions");
    const fada = by("FADA_AUTO_RETAIL_TOTAL");
    expect(fada.regulator).toBe("FADA");
    expect(fada.unit).toBe("units");
    expect(fada.min).toBe(1000000);
    expect(fada.max).toBe(2500000);
    expect(fada.searchQuery).toContain("FADA vehicle retail registrations");

    expect(fada.sourceHint).toContain("SIAM-wholesale complement");
    const dgca = by("DGCA_AIR_PASSENGERS");
    expect(dgca.regulator).toBe("DGCA");
    expect(dgca.unit).toBe("pax");
    expect(dgca.min).toBe(5000000);
    expect(dgca.max).toBe(20000000);
    expect(dgca.searchQuery).toContain("domestic air passengers carried");
    const wpi = by("WPI_YOY");
    expect(wpi.regulator).toBe("MoSPI/OEA");
    expect(wpi.unit).toBe("%");
    expect(wpi.min).toBe(-5);
    expect(wpi.max).toBe(15);
    expect(wpi.searchQuery).toContain("WPI wholesale price index");
    expect(wpi.searchQuery).toContain("Office of Economic Adviser");
    const pmi = by("INDIA_MFG_PMI");
    expect(pmi.regulator).toBe("S&P Global");
    expect(pmi.unit).toBe("index");
    expect(pmi.min).toBe(40);
    expect(pmi.max).toBe(65);
    expect(pmi.searchQuery).toContain("manufacturing PMI");
    expect(pmi.searchQuery).toContain("S&P Global");
  });

  test("the SIAM passenger-vehicle query is the owner-specified site-scoped angle, verbatim", () => {
    expect(REGULATOR_METRICS.find((m) => m.metricKey === "PASSENGER_VEHICLES_DISPATCHES")!.searchQuery).toBe(
      "SIAM monthly passenger vehicle domestic sales units India site:siam.in",
    );
  });
});

describe("regulator-data — pacing + the honest result shapes (type-level sanity)", () => {
  test("REGULATOR_SEARCH_GAP_MS — the politeness gap is a positive number", () => {
    expect(typeof REGULATOR_SEARCH_GAP_MS).toBe("number");
    expect(REGULATOR_SEARCH_GAP_MS).toBeGreaterThan(0);
  });

  test("RegulatorMetricDef: the full definition shape compiles and carries every field", () => {
    const sample: RegulatorMetricDef = {
      regulator: "X",
      metricKey: "SOME_METRIC",
      label: "a label",
      unit: "units",
      min: 0,
      max: 1,
      searchQuery: "a query",
      sourceHint: "a hint",
    };
    expect(Object.keys(sample).sort()).toEqual(
      ["label", "max", "metricKey", "min", "regulator", "searchQuery", "sourceHint", "unit"].sort(),
    );
  });

  test("RegulatorSweepResult: ok · metricsScanned · pointsWritten · failed[] · notes[]", () => {
    const sample: RegulatorSweepResult = {
      ok: true,
      metricsScanned: 7,
      pointsWritten: 5,
      failed: [{ metricKey: "UPI_VOLUME_CR", reason: "figure not evidenced" }],
      notes: [],
    };
    expect(sample.ok).toBe(true);
    expect(sample.metricsScanned).toBe(7);
    expect(sample.pointsWritten).toBe(5);
    expect(sample.failed[0]!.metricKey).toBe("UPI_VOLUME_CR");
    expect(sample.failed[0]!.reason).toBe("figure not evidenced");
    expect(Array.isArray(sample.notes)).toBe(true);
    expect(Object.keys(sample).sort()).toEqual(
      ["failed", "metricsScanned", "notes", "ok", "pointsWritten"].sort(),
    );
  });
});

describe("regulator-data — the figure-evidence gate (pure)", () => {
  test("figureVariants: plain, Indian and Western groupings, lakh/crore spellings; NaN → []", () => {
    expect(figureVariants(335000)).toContain("335000");
    expect(figureVariants(335000)).toContain("335,000");
    expect(figureVariants(335000)).toContain("3,35,000");
    expect(figureVariants(335000)).toContain("3.35 lakh");
    expect(figureVariants(1_800_000_000)).toContain("180 crore");
    expect(figureVariants(116.3)).toContain("116.3");
    expect(figureVariants(-4.2)).toContain("-4.2");
    expect(figureVariants(-4.2)).toContain("4.2");
    expect(figureVariants(Number.NaN)).toEqual([]);
  });

  test("figureInEvidence: the literal digit forms in the quote match", () => {
    expect(figureInEvidence(335000, "SIAM reported 3,35,000 passenger vehicles dispatched in September 2026")).toBe(true);
    expect(figureInEvidence(335000, "SIAM reported 3.35 lakh passenger vehicles in the month")).toBe(true);
    expect(figureInEvidence(335000, "domestic passenger vehicle sales stood at 335,000 units")).toBe(true);
    expect(figureInEvidence(116.3, "wireless VLR subscribers stood at 116.3 crore")).toBe(true);
    expect(figureInEvidence(-4.2, "gross direct premium declined 4.2 per cent year-on-year")).toBe(true);
    expect(figureInEvidence(72.4, "the all-India thermal PLF was 72.4% in the month")).toBe(true);
  });

  test("figureInEvidence: an absent figure never passes (the honest rejection)", () => {
    expect(figureInEvidence(335000, "passenger vehicle sales rose 12 per cent year-on-year")).toBe(false);
    expect(figureInEvidence(335000, "")).toBe(false);
    expect(figureInEvidence(335000, "   ")).toBe(false);
    expect(figureInEvidence(Number.NaN, "any text at all")).toBe(false);
  });

  test("periodLabelOk: non-empty, at most 24 chars", () => {
    expect(periodLabelOk("2026-09")).toBe(true);
    expect(periodLabelOk("Q2 FY26")).toBe(true);
    expect(periodLabelOk("April 2026")).toBe(true);
    expect(periodLabelOk("")).toBe(false);
    expect(periodLabelOk("   ")).toBe(false);
    expect(periodLabelOk(null)).toBe(false);
    expect(periodLabelOk(undefined)).toBe(false);
    expect(periodLabelOk("the very long period label of 2026-09")).toBe(false);
  });

  test("sourceNameFromUrl: host (www stripped) with the honest ai-web-search fallback", () => {
    expect(sourceNameFromUrl("https://www.siam.in/?page-id=42")).toBe("siam.in");
    expect(sourceNameFromUrl("https://trai.gov.in/notifications/press-release")).toBe("trai.gov.in");
    expect(sourceNameFromUrl("https://economictimes.indiatimes.com/industry/xyz/ articles")).toBe(
      "economictimes.indiatimes.com",
    );
    expect(sourceNameFromUrl(null)).toBe("ai-web-search");
    expect(sourceNameFromUrl("")).toBe("ai-web-search");
    expect(sourceNameFromUrl("not a url")).toBe("ai-web-search");
  });
});

function wave5InBand(def: RegulatorMetricDef, value: number): boolean {
  return !(value < def.min || value > def.max);
}

describe("regulator-data — the ROUND-2 Wave 5 lanes through the same figureInEvidence + sanity-band gates (pure)", () => {
  const by = (key: string): RegulatorMetricDef => REGULATOR_METRICS.find((m) => m.metricKey === key)!;

  test("RBI_WSS_BANK_CREDIT_GROWTH: evidenced in-band passes both gates; out-of-band / unquoted figures are refused", () => {
    const def = by("RBI_WSS_BANK_CREDIT_GROWTH");
    const quote =
      "Non-food bank credit of scheduled commercial banks grew 11.3 per cent year-on-year in the latest reporting fortnight, the RBI weekly statistical supplement showed.";
    expect(figureInEvidence(11.3, quote)).toBe(true);
    expect(wave5InBand(def, 11.3)).toBe(true);
    const hot = "Bank credit growth printed at an implausibly hot 26.5 per cent year-on-year in the month.";
    expect(figureInEvidence(26.5, hot)).toBe(true);
    expect(wave5InBand(def, 26.5)).toBe(false);
    expect(figureInEvidence(12.7, quote)).toBe(false);
  });

  test("RBI_WSS_BANK_DEPOSIT_GROWTH: evidenced in-band passes both gates; out-of-band / unquoted figures are refused", () => {
    const def = by("RBI_WSS_BANK_DEPOSIT_GROWTH");
    const quote =
      "Aggregate deposits of scheduled commercial banks rose 9.8 per cent year-on-year in the latest fortnight, per the RBI weekly statistical supplement.";
    expect(figureInEvidence(9.8, quote)).toBe(true);
    expect(wave5InBand(def, 9.8)).toBe(true);
    const hot = "Deposit growth printed at 24 per cent year-on-year in the month.";
    expect(figureInEvidence(24, hot)).toBe(true);
    expect(wave5InBand(def, 24)).toBe(false);
    expect(figureInEvidence(10.4, quote)).toBe(false);
  });

  test("GST_GROSS_COLLECTIONS_CR: evidenced in-band passes both gates; out-of-band / unquoted figures are refused", () => {
    const def = by("GST_GROSS_COLLECTIONS_CR");
    const quote =
      "Gross GST collections stood at ₹1,84,000 crore in the month, the finance ministry's press release announced.";
    expect(figureInEvidence(184000, quote)).toBe(true);
    expect(wave5InBand(def, 184000)).toBe(true);
    const bloated = "Gross GST collections were an impossible ₹3,00,000 crore in the month.";
    expect(figureInEvidence(300000, bloated)).toBe(true);
    expect(wave5InBand(def, 300000)).toBe(false);
    expect(figureInEvidence(172000, quote)).toBe(false);
  });

  test("EPFO_NET_PAYROLL_ADDITIONS: evidenced in-band passes both gates; out-of-band / unquoted figures are refused", () => {
    const def = by("EPFO_NET_PAYROLL_ADDITIONS");
    const quote = "EPFO added 15.12 lakh net new members in the month, the official payroll data release stated.";
    expect(figureInEvidence(1512000, quote)).toBe(true);
    expect(wave5InBand(def, 1512000)).toBe(true);
    const bloated = "EPFO added an impossible 24 lakh net new members in the month.";
    expect(figureInEvidence(2400000, bloated)).toBe(true);
    expect(wave5InBand(def, 2400000)).toBe(false);
    expect(figureInEvidence(1600000, quote)).toBe(false);
  });

  test("FADA_AUTO_RETAIL_TOTAL: evidenced in-band passes both gates; out-of-band / unquoted figures are refused", () => {
    const def = by("FADA_AUTO_RETAIL_TOTAL");
    const quote =
      "Total vehicle retail registrations across categories stood at 17.25 lakh units in the month, FADA reported.";
    expect(figureInEvidence(1725000, quote)).toBe(true);
    expect(wave5InBand(def, 1725000)).toBe(true);
    const bloated = "Vehicle retail registrations were an impossible 30 lakh units in the month, FADA reported.";
    expect(figureInEvidence(3000000, bloated)).toBe(true);
    expect(wave5InBand(def, 3000000)).toBe(false);
    expect(figureInEvidence(1800000, quote)).toBe(false);
  });

  test("DGCA_AIR_PASSENGERS: evidenced in-band passes both gates; out-of-band / unquoted figures are refused", () => {
    const def = by("DGCA_AIR_PASSENGERS");
    const quote = "Domestic airlines carried 1.31 crore passengers in the month, DGCA's traffic statistics showed.";
    expect(figureInEvidence(13100000, quote)).toBe(true);
    expect(wave5InBand(def, 13100000)).toBe(true);
    const bloated = "Domestic airlines carried an impossible 2.3 crore passengers in the month.";
    expect(figureInEvidence(23000000, bloated)).toBe(true);
    expect(wave5InBand(def, 23000000)).toBe(false);
    expect(figureInEvidence(14500000, quote)).toBe(false);
  });

  test("WPI_YOY: evidenced in-band passes both gates (deflation included); out-of-band / unquoted figures are refused", () => {
    const def = by("WPI_YOY");
    const quote =
      "Wholesale price inflation stood at 2.1 per cent year-on-year in the month, the Office of the Economic Adviser said.";
    expect(figureInEvidence(2.1, quote)).toBe(true);
    expect(wave5InBand(def, 2.1)).toBe(true);

    const deflation = "Wholesale prices declined 0.3 per cent year-on-year in the month.";
    expect(figureInEvidence(-0.3, deflation)).toBe(true);
    expect(wave5InBand(def, -0.3)).toBe(true);
    const spike = "Wholesale price inflation spiked to an impossible 18.9 per cent in the month.";
    expect(figureInEvidence(18.9, spike)).toBe(true);
    expect(wave5InBand(def, 18.9)).toBe(false);
    expect(figureInEvidence(1.7, quote)).toBe(false);
  });

  test("INDIA_MFG_PMI: evidenced in-band passes both gates; out-of-band / unquoted figures are refused", () => {
    const def = by("INDIA_MFG_PMI");
    const quote = "The India manufacturing PMI headline came in at 57.6 in the month, S&P Global said.";
    expect(figureInEvidence(57.6, quote)).toBe(true);
    expect(wave5InBand(def, 57.6)).toBe(true);
    const slump = "The India manufacturing PMI headline collapsed to 38.2 in the month, S&P Global said.";
    expect(figureInEvidence(38.2, slump)).toBe(true);
    expect(wave5InBand(def, 38.2)).toBe(false);
    expect(figureInEvidence(54.3, quote)).toBe(false);
  });
});
