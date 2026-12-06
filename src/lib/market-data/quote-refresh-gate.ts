export interface QuoteRefreshInput {
  price: number | null;
  marketCapCr?: number | null;
  week52High?: number | null;
  week52Low?: number | null;

  sourceTier?: "yahoo" | "tradingview" | "google-finance" | null;
}

export interface QuoteRefreshStored {
  price: number | null;
  mcap: number | null;
  w52H: number | null;
  w52L: number | null;
}

export function applyQuoteRefresh(
  stored: QuoteRefreshStored,
  fresh: QuoteRefreshInput,
): QuoteRefreshStored {

  const servedPrice =
    fresh.price != null && Number.isFinite(fresh.price) && fresh.price > 0 ? fresh.price : null;
  if (servedPrice == null) return { ...stored };

  const primary = fresh.sourceTier == null || fresh.sourceTier === "yahoo";
  const derived = (freshV: number | null | undefined, storedV: number | null): number | null => {
    if (primary) return freshV != null ? freshV : storedV;
    return storedV != null ? storedV : (freshV ?? null);
  };
  return {
    price: servedPrice,
    mcap: derived(fresh.marketCapCr, stored.mcap),
    w52H: derived(fresh.week52High, stored.w52H),
    w52L: derived(fresh.week52Low, stored.w52L),
  };
}
