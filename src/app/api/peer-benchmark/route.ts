import { NextResponse } from "next/server";
import { cached, cacheDelete } from "@/lib/market-data/cache";
import {
  computeSectorBenchmarkForTicker,
  MIN_PEERS_FOR_BENCHMARK,
} from "@/lib/market-data/sector-benchmark-compute";

export const dynamic = "force-dynamic";

const CACHE_TTL_MS = 30 * 60 * 1000;

interface Payload {
  httpStatus: number;
  body: Record<string, unknown>;
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const ticker = (url.searchParams.get("ticker") ?? "").trim().toUpperCase();
    if (!ticker) {
      return NextResponse.json({ ok: false, error: "Missing ?ticker" }, { status: 400 });
    }

    const { value: payload } = await cached<Payload>(`peer-benchmark:${ticker}`, CACHE_TTL_MS, async (): Promise<Payload> => {
      const computed = await computeSectorBenchmarkForTicker(ticker);

      if (computed.status === "not-found") {
        return {
          httpStatus: 404,
          body: {
            status: "not-found",
            error: `No company on record for ${ticker} — nothing to benchmark (never guessed).`,
          },
        };
      }

      if (computed.status === "insufficient-peers") {
        return {
          httpStatus: 200,
          body: {
            status: "insufficient-peers",
            ticker,
            sector: computed.sector,
            peerCount: computed.peerCount,
            minimumPeers: MIN_PEERS_FOR_BENCHMARK,
            message: `Only ${computed.peerCount} listed same-sector peer${computed.peerCount === 1 ? "" : "s"} on record — a sector benchmark needs at least ${MIN_PEERS_FOR_BENCHMARK} to be meaningful. Nothing is approximated.`,
          },
        };
      }

      const b = computed.benchmark;
      const result = b.result;
      return {
        httpStatus: 200,
        body: {
          status: "ok",
          ticker,
          name: b.name,
          sector: b.sector,
          sectorKey: b.sectorKey,
          peerCount: result.peerCount,
          returnLens: b.returnLens,
          metrics: result.metrics,
          overallPercentile: result.overallPercentile,
          metricsAvailable: result.metricsAvailable,
          beats: result.beats,
          engineStatus: result.status,
          summary: result.summary,
          why: result.why,
          computedAt: new Date().toISOString(),
        },
      };
    });

    if (payload.httpStatus !== 200 || payload.body.status !== "ok") cacheDelete(`peer-benchmark:${ticker}`);
    return NextResponse.json(payload.body, { status: payload.httpStatus });
  } catch (error) {
    console.error("peer-benchmark error", error);
    return NextResponse.json({ ok: false, error: "Sector peer benchmark failed" }, { status: 500 });
  }
}
