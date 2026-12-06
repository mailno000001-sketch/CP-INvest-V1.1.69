import { NextResponse } from "next/server";
import {
  startDeleteAllData,
  startFetchAllData,
  getDeleteAllStatus,
  getFetchAllStatus,
} from "@/lib/market-data/data-actions-service";
import { DELETE_ALL_NOTE, FETCH_ALL_NOTE, DELETE_ALL_CONFIRM_WORD } from "@/lib/engine/data-actions-plan";
import { adminGateOk, adminGateEnabled } from "@/lib/admin-gate";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    const [deleteAll, fetchAll] = await Promise.all([getDeleteAllStatus(), getFetchAllStatus()]);
    return NextResponse.json({
      ok: true,
      notes: { deleteAll: DELETE_ALL_NOTE, fetchAll: FETCH_ALL_NOTE, confirmWord: DELETE_ALL_CONFIRM_WORD },

      adminGate: adminGateEnabled() ? "on" : "off",
      deleteAll,
      fetchAll,
    });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message.slice(0, 200) }, { status: 500 });
  }
}

export async function POST(req: Request) {
  if (!adminGateOk(req.headers)) {
    return NextResponse.json({ ok: false, error: "admin token required (x-admin-token) — CP_INVEST_ADMIN_TOKEN is set" }, { status: 403 });
  }
  try {
    const parsed = await readJsonBody<{ action?: string; confirm?: string }>(req, { fallback: {} });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const body = parsed.body;
    if (body.action === "delete-all") {
      const status = startDeleteAllData({ confirm: String(body.confirm ?? "") });
      return NextResponse.json({ ok: true, note: DELETE_ALL_NOTE, deleteAll: status });
    }
    if (body.action === "fetch-all") {
      const status = startFetchAllData();
      return NextResponse.json({ ok: true, note: FETCH_ALL_NOTE, fetchAll: status });
    }
    return NextResponse.json({ ok: false, error: "Nothing to do — send {action: \"delete-all\"|\"fetch-all\"}." }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message.slice(0, 200) }, { status: 400 });
  }
}
