import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { regime3States } from "@/lib/engine/regime-3state";

export const dynamic = "force-dynamic";

const MIN_CLOSES = 400;

const CACHE_TTL_MS = 30 * 60 * 1000;

const NIFTY_50_NAME = "NIFTY_50";

const ABSTAIN_NOTE = "needs ≥ 400 stored NIFTY 50 closes — run FETCH ALL DATA first";

interface Regime3Meta {
  firstDateKey: string | null;
  lastDateKey: string | null;
  nCloses: number;
}

interface Regime3Response {
  ok: boolean;
  note?: string;
  states?: ReturnType<typeof regime3States>["states"];
  transition?: ReturnType<typeof regime3States>["transition"];
  currentStateProbs?: ReturnType<typeof regime3States>["currentStateProbs"];
  currentState?: ReturnType<typeof regime3States>["currentState"];
  path?: ReturnType<typeof regime3States>["path"];
  logLik?: ReturnType<typeof regime3States>["logLik"];
  n?: number;
  converged?: boolean;
  iterations?: number;
  meta: Regime3Meta;
  routeNote?: string;
  error?: string;
}

let cache: { at: number; payload: Regime3Response } | null = null;

export async function GET() {
  try {

    if (cache && Date.now() - cache.at < CACHE_TTL_MS) {
      return NextResponse.json(cache.payload);
    }

    const rows = await db.marketIndicatorPoint.findMany({
      where: { name: NIFTY_50_NAME },
      orderBy: { dateKey: "asc" },
      select: { dateKey: true, value: true },
    });

    const closes = rows.filter(
      (r) => typeof r.value === "number" && Number.isFinite(r.value) && r.value > 0,
    );
    const meta: Regime3Meta = {
      firstDateKey: closes.length > 0 ? closes[0]!.dateKey : null,
      lastDateKey: closes.length > 0 ? closes[closes.length - 1]!.dateKey : null,
      nCloses: closes.length,
    };

    if (closes.length < MIN_CLOSES) {
      return NextResponse.json({
        ok: false,
        note: ABSTAIN_NOTE,
        meta,
        routeNote: `${closes.length} usable NIFTY 50 close${closes.length === 1 ? "" : "s"} stored so far${meta.firstDateKey && meta.lastDateKey ? ` (${meta.firstDateKey} → ${meta.lastDateKey})` : ""} — the 3-state read abstains rather than fit noise.`,
      } satisfies Regime3Response);
    }

    const returns: number[] = [];
    for (let i = 1; i < closes.length; i++) {
      const prev = closes[i - 1]!.value;
      const cur = closes[i]!.value;
      returns.push(cur / prev - 1);
    }

    const fit = regime3States(returns);
    const payload: Regime3Response = {
      ok: true,
      ...fit,
      meta,
      routeNote:
        "Pure local read: the stored NIFTY 50 daily closes (MarketIndicatorPoint, name NIFTY_50 — fetched by FETCH ALL DATA, never by this route). Daily simple returns over consecutive stored closes; means annualized ×252, vols ×√252. Fitted in-process and cached for 30 minutes (the fit is deterministic — the cached answer is the same answer).",
    };
    cache = { at: Date.now(), payload };
    return NextResponse.json(payload);
  } catch (error) {
    console.error("regime-3state error", error);
    return NextResponse.json(
      {
        ok: false,
        note: "the stored NIFTY 50 series could not be read — the 3-state read abstains",
        meta: { firstDateKey: null, lastDateKey: null, nCloses: 0 },
      } satisfies Regime3Response,
      { status: 500 },
    );
  }
}
