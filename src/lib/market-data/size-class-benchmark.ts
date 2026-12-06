export type SizeClassBenchmarkSymbol = "NIFTY_50_TRI" | "NIFTY_MIDCAP_150_TRI" | "NIFTY_SMALLCAP_250_TRI";

export function sizeClassBenchmarkSymbol(marketCapCr: number | null | undefined): SizeClassBenchmarkSymbol {
  const mcap =
    typeof marketCapCr === "number" && Number.isFinite(marketCapCr) && marketCapCr > 0
      ? marketCapCr
      : null;
  if (mcap === null) return "NIFTY_50_TRI";
  if (mcap >= 100_000) return "NIFTY_50_TRI";
  if (mcap >= 25_000) return "NIFTY_MIDCAP_150_TRI";
  return "NIFTY_SMALLCAP_250_TRI";
}
