import { NextResponse } from "next/server";
import { cacheStats, cacheApproxBytes } from "@/lib/market-data/cache";

export const dynamic = "force-dynamic";

export async function GET() {
  const mu = process.memoryUsage();
  return NextResponse.json({
    ok: true,
    rssMb: Math.round(mu.rss / 1048576),
    heapUsedMb: Math.round(mu.heapUsed / 1048576),
    heapTotalMb: Math.round(mu.heapTotal / 1048576),
    externalMb: Math.round(mu.external / 1048576),
    arrayBuffersMb: Math.round(mu.arrayBuffers / 1048576),
    uptimeSec: Math.round(process.uptime()),
    marketDataCache: { ...cacheStats(), approxBytes: cacheApproxBytes() },
    nodeOptionsConfigured: (process.env.NODE_OPTIONS ?? "").length > 0,
  });
}
