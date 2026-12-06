import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { assessFeatureDrift, type FeatureDriftRow } from "@/lib/engine/feature-drift";

export const dynamic = "force-dynamic";

const DRIFT_FEATURES: readonly string[] = [
  "earningsCagrPct",
  "revenueCagrPct",
  "pe",
  "sectorMedianPe",
  "iiScore",
  "qualityScore",
  "momentumScore",
  "technicalMomentumPct",
  "consensusForwardGrowthPct",
  "orderMomentumPct",
];

const DRIFT_MIN_VALUES = 16;

const DRIFT_READ_CAP = 1500;

export async function GET() {
  try {
    const raw = await db.predictionSnapshot.findMany({
      where: { method: "forward-prediction" },
      orderBy: { createdAt: "desc" },
      take: DRIFT_READ_CAP,
      select: { createdAt: true, driversJson: true },
    });
    const chronological = [...raw].reverse();
    const series = new Map<string, Array<{ atMs: number; value: number | null }>>();
    for (const row of chronological) {
      let echo: Record<string, unknown> = {};
      try {
        echo = JSON.parse(row.driversJson || "{}") as Record<string, unknown>;
      } catch {
        continue;
      }
      const atMs = row.createdAt instanceof Date ? row.createdAt.getTime() : Date.parse(String(row.createdAt));
      if (!Number.isFinite(atMs)) continue;
      for (const key of DRIFT_FEATURES) {
        const v = echo[key];
        if (typeof v === "number" && Number.isFinite(v)) {
          const list = series.get(key) ?? [];
          list.push({ atMs, value: v });
          series.set(key, list);
        }
      }
    }
    const features: FeatureDriftRow[] = [];
    const skipped: string[] = [];
    for (const key of DRIFT_FEATURES) {
      const s = series.get(key) ?? [];
      if (s.length < DRIFT_MIN_VALUES) {
        if (s.length > 0) skipped.push(`${key} (${s.length} value(s))`);
        continue;
      }
      features.push(assessFeatureDrift(s, key));
    }
    return NextResponse.json({
      features,
      rowsRead: chronological.length,
      skipped,
      note:
        "PSI (population stability index) between the older and newer halves of each driver's chronological series — < 0.1 STABLE · 0.1–0.25 MODERATE · > 0.25 SEVERE (the industry-standard breakpoints) — plus the CUSUM change detector (slack 0.5, threshold 4) over the standardized run. Degradation alarms watched hit-rates only; this panel watches whether the INPUTS moved first",
    });
  } catch (error) {
    console.error("feature-drift error", error);
    return NextResponse.json({ ok: false, error: "The feature-drift monitors failed" }, { status: 500 });
  }
}
