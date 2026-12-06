import { NextResponse } from "next/server";
import {
  getAlertsState,
  markAlertsRead,
  evaluateAndPersistAlerts,
  ALERT_EVAL_MIN_INTERVAL_MS,
} from "@/lib/market-data/alerts-service";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const state = await getAlertsState();
    return NextResponse.json({
      alerts: state.alerts,
      unread: state.unread,
      counts: state.counts,
      watchedCount: state.watchedCount,
      evaluatedAt: state.evaluatedAt,
      evalStale: state.evalStale,
      evalInFlight: state.evalInFlight,
      evalMinIntervalMs: ALERT_EVAL_MIN_INTERVAL_MS,
    });
  } catch (error) {
    console.error("alerts error", error);
    return NextResponse.json({ ok: false, error: "Alert feed failed" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {

    const parsed = await readJsonBody<{ ids?: string[]; all?: boolean; evaluate?: boolean } | null>(request, { fallback: null });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const body = parsed.body;
    let markedRead = 0;
    if (body?.all === true) {
      markedRead = await markAlertsRead();
    } else if (Array.isArray(body?.ids) && body.ids.length > 0) {

      const ids = body.ids.filter((x: unknown): x is string => typeof x === "string");
      if (ids.length !== body.ids.length) {
        return NextResponse.json({ ok: false, error: "ids must be strings" }, { status: 400 });
      }
      markedRead = await markAlertsRead(ids);
    }
    let evaluated: number | undefined;
    if (body?.evaluate === true) {
      evaluated = await evaluateAndPersistAlerts();
    }
    return NextResponse.json({ markedRead, ...(evaluated != null ? { evaluated } : {}) });
  } catch (error) {
    console.error("alerts mark-read error", error);
    return NextResponse.json({ ok: false, error: "Alert update failed" }, { status: 500 });
  }
}
