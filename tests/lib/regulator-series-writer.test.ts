import { describe, test, expect } from "bun:test";
import { validateRegulatorSeriesRow, type RegulatorSeriesRow } from "@/lib/market-data/regulator-series-writer";

const good: RegulatorSeriesRow = {
  regulator: "NPCI",
  metricKey: "UPI_VOLUME_MN",
  periodLabel: "2026-09",
  value: 18234.5,
  unit: "Mn",
  band: [1000, 40000],
  sourceName: "npci.org.in",
};

describe("regulator-series-writer — the honesty gates (pure)", () => {
  test("a sane row passes", () => {
    expect(validateRegulatorSeriesRow(good)).toEqual({ ok: true });
  });

  test("non-finite values are rejected, never written", () => {
    expect(validateRegulatorSeriesRow({ ...good, value: Number.NaN }).ok).toBe(false);
    expect(validateRegulatorSeriesRow({ ...good, value: Number.POSITIVE_INFINITY }).ok).toBe(false);
  });

  test("out-of-band values are rejected WITH the reason naming the band", () => {
    const v = validateRegulatorSeriesRow({ ...good, value: 999999 });
    expect(v.ok).toBe(false);
    expect(v.reason).toContain("outside sanity band [1000, 40000]");
    expect(v.reason).toContain("UPI_VOLUME_MN");
  });

  test("band edges are inclusive", () => {
    expect(validateRegulatorSeriesRow({ ...good, value: 1000 }).ok).toBe(true);
    expect(validateRegulatorSeriesRow({ ...good, value: 40000 }).ok).toBe(true);
  });

  test("empty / whitespace / over-long fields are rejected", () => {
    expect(validateRegulatorSeriesRow({ ...good, regulator: " " }).ok).toBe(false);
    expect(validateRegulatorSeriesRow({ ...good, metricKey: "" }).ok).toBe(false);
    expect(validateRegulatorSeriesRow({ ...good, unit: "" }).ok).toBe(false);
    expect(validateRegulatorSeriesRow({ ...good, sourceName: "" }).ok).toBe(false);
    expect(validateRegulatorSeriesRow({ ...good, periodLabel: "" }).ok).toBe(false);
    expect(validateRegulatorSeriesRow({ ...good, periodLabel: "2026-09-really-extra-long-label" }).ok).toBe(false);
  });

  test("a degenerate band is rejected as the fetcher's own bug", () => {
    expect(validateRegulatorSeriesRow({ ...good, band: [100, 100] }).ok).toBe(false);
    expect(validateRegulatorSeriesRow({ ...good, band: [200, 100] }).ok).toBe(false);
  });

  test("negative values are legal when the band honestly allows them (net flows)", () => {
    const net: RegulatorSeriesRow = {
      regulator: "AMFI",
      metricKey: "MONTHLY_NETFLOW_CR",
      periodLabel: "2026-02",
      value: -41250.7,
      unit: "Cr",
      band: [-200000, 200000],
      sourceName: "amfiindia.com",
    };
    expect(validateRegulatorSeriesRow(net)).toEqual({ ok: true });
  });
});
