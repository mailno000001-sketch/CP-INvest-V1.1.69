import { NextResponse } from "next/server";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";
import { startRebuild, getRebuildStatus, REBUILD_NOTE } from "@/lib/market-data/rebuild-service";
import { adminGateOk } from "@/lib/admin-gate";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    const status = await getRebuildStatus();
    return NextResponse.json({ ok: true, note: REBUILD_NOTE, status });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message.slice(0, 200) }, { status: 500 });
  }
}

export async function POST(req: Request) {
  if (!adminGateOk(req.headers)) {
    return NextResponse.json({ ok: false, error: "admin token required (x-admin-token) — CP_INVEST_ADMIN_TOKEN is set" }, { status: 403 });
  }
  try {
    const parsed = await readJsonBody<{ confirm?: string }>(req, { fallback: {} });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const body = parsed.body;
    const status = startRebuild({ confirm: String(body.confirm ?? "") });
    return NextResponse.json({ ok: true, note: REBUILD_NOTE, status });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message.slice(0, 200) }, { status: 400 });
  }
}
