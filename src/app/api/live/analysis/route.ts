import { NextResponse } from "next/server";
import { buildLiveEngineBundle } from "@/lib/market-data/live-import";
import { ScreenerRateLimitedError } from "@/lib/market-data/screener";
import { buildAnalytics } from "@/lib/engine";
import { getSectorCtxBySector } from "@/lib/analytics-service";
import type { SectorCtx } from "@/lib/engine";

export const dynamic = "force-dynamic";

const SECTOR_ALIASES: Record<string, string[]> = {
  Financials: ["financial services", "financial", "banking", "insurance"],
  IT: ["technology", "information technology", "it", "software"],
  Consumer: ["consumer cyclical", "consumer defensive", "consumer staples", "consumer"],
  Industrials: ["industrial", "industrials"],
  Energy: ["energy", "oil & gas", "oil and gas"],
  Materials: ["basic materials", "materials", "metals & mining"],
  Metals: ["metals", "metals & mining"],
  Pharma: ["pharmaceuticals", "pharma", "healthcare"],
  Automobiles: ["auto", "automobile", "automotive"],
  Power: ["utilities", "power"],
  Telecom: ["telecom", "telecommunication", "communication services"],
};

function seedSectorFor(sector: string | null): string | null {
  if (!sector) return null;
  const n = sector.trim().toLowerCase();

  if (Object.hasOwn(SECTOR_ALIASES, sector)) return sector;
  for (const [seed, aliases] of Object.entries(SECTOR_ALIASES)) {
    if (aliases.includes(n)) return seed;
  }
  return null;
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const ticker = (searchParams.get("ticker") ?? "").trim().toUpperCase();
    if (!ticker) {
      return NextResponse.json({ ok: false, error: "ticker query parameter required" }, { status: 400 });
    }

    const bundle = await buildLiveEngineBundle(ticker);
    if (!bundle) {
      return NextResponse.json(
        { ok: false, error: `No live statements could be imported for ${ticker}` },
        { status: 404 },
      );
    }

    let sectorCtx: SectorCtx = { peers: [] };
    const seedSector = seedSectorFor(bundle.profile.sector);
    if (seedSector) {
      sectorCtx = await getSectorCtxBySector(seedSector);
    }

    const detail = buildAnalytics(bundle, sectorCtx, {});
    return NextResponse.json({
      ...detail,
      liveImport: {
        ticker: bundle.profile.ticker,
        fiscalYears: bundle.financials.length,
        latestFy: bundle.financials[bundle.financials.length - 1]?.fiscalYear ?? null,
        asOf: bundle.profile.dataProvenance.asOf,
        source: bundle.profile.dataProvenance.source,
      },
    });
  } catch (error) {
    console.error("live analysis error", error);

    const msg = error instanceof ScreenerRateLimitedError
      ? "screener.in is temporarily throttling this server (live import traffic) — retry in a few minutes"
      : "Live analysis could not be built for this ticker right now";
    return NextResponse.json({ ok: false, error: msg }, { status: error instanceof ScreenerRateLimitedError ? 503 : 500 });
  }
}
