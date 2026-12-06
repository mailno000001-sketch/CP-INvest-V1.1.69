import { NextResponse } from "next/server";
import {
  runImprovementPass,
  getImprovementStatus,
  dismissSuggestion,
  restoreSuggestion,
  isImprovementPassRunning,
  APP_IMPROVEMENT_DESCRIPTION,
} from "@/lib/market-data/app-improvement-service";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";
import { adminGateOk } from "@/lib/admin-gate";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET() {
  try {
    const status = await getImprovementStatus();
    return NextResponse.json({
      ...status,
      description: APP_IMPROVEMENT_DESCRIPTION,
      passRunning: isImprovementPassRunning(),
    });
  } catch (err) {
    console.error("[api/app-improvement] GET failed:", (err as Error).message);
    return NextResponse.json({ ok: false, error: (err as Error).message.slice(0, 200) }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const parsed = await readJsonBody<{ action?: string; id?: string }>(req, { fallback: {} });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const body = parsed.body;
    const action = body.action ?? "run";
    if (action === "dismiss") {
      if (!body.id) return NextResponse.json({ ok: false, error: "id required for dismiss" }, { status: 400 });
      const ok = await dismissSuggestion(body.id);
      return NextResponse.json({ ok, message: ok ? "suggestion dismissed — it stays dismissed even if re-detected" : "suggestion not found" });
    }
    if (action === "restore") {
      if (!body.id) return NextResponse.json({ ok: false, error: "id required for restore" }, { status: 400 });
      const ok = await restoreSuggestion(body.id);
      return NextResponse.json({ ok, message: ok ? "suggestion restored — it is back in the open list (the next pass may refresh it)" : "no dismissed suggestion with that id" });
    }
    if (action !== "run") return NextResponse.json({ ok: false, error: `unknown action "${action}"` }, { status: 400 });
    if (!adminGateOk(req.headers)) {
      return NextResponse.json({ ok: false, error: "admin token required (x-admin-token) for the run action — CP_INVEST_ADMIN_TOKEN is set" }, { status: 403 });
    }
    const pass = await runImprovementPass({ reason: "manual" });
    const status = await getImprovementStatus();
    return NextResponse.json({ ok: true, pass, status });
  } catch (err) {
    console.error("[api/app-improvement] POST failed:", (err as Error).message);
    return NextResponse.json({ ok: false, error: (err as Error).message.slice(0, 200) }, { status: 500 });
  }
}
