import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";
import { adminGateOk } from "@/lib/admin-gate";
import { clearAppLogs } from "@/lib/app-log";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const CLEAR_LOGS_CONFIRM_WORD = "CLEAR LOGS";

const CLEAR_LOGS_NOTE =
  "Clears every stored log so new errors stand out: all ProblemLog rows (the self-heal engine's intake), all HealAction rows (the repair history), and the on-disk app.log / terminal.log (plus any rotated copy). One marker line is written to app.log so you can see where the fresh window starts. Nothing else is touched — companies, funds, prices, research, verification rows, settings and improvement suggestions all stay.";

export async function GET() {
  return NextResponse.json({
    ok: true,
    confirmWord: CLEAR_LOGS_CONFIRM_WORD,
    note: CLEAR_LOGS_NOTE,
  });
}

export async function POST(request: Request) {
  if (!adminGateOk(request.headers)) {
    return NextResponse.json(
      { ok: false, error: "admin token required (x-admin-token) — CP_INVEST_ADMIN_TOKEN is set" },
      { status: 403 },
    );
  }
  try {
    const parsed = await readJsonBody<{ confirm?: string }>(request, { fallback: {} });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const confirm = (parsed.body.confirm ?? "").trim().toUpperCase();
    if (confirm !== CLEAR_LOGS_CONFIRM_WORD) {
      return NextResponse.json(
        {
          ok: false,
          error: `Refused: confirm must be exactly "${CLEAR_LOGS_CONFIRM_WORD}" — a full log wipe must never start by accident`,
          confirmWord: CLEAR_LOGS_CONFIRM_WORD,
        },
        { status: 400 },
      );
    }

    const problemsCleared = await db.problemLog
      .deleteMany({})
      .then((r) => r.count)
      .catch(() => -1);
    const healActionsCleared = await db.healAction
      .deleteMany({})
      .then((r) => r.count)
      .catch(() => -1);
    const files = clearAppLogs();

    return NextResponse.json({
      ok: true,
      cleared: {
        problemRows: problemsCleared,
        healActionRows: healActionsCleared,
        appLogFile: files.appLogCleared,
        rotatedAppLog: files.rotatedCleared,
        terminalLogFile: files.terminalLogCleared,
      },
      note: "every log store is empty now — new errors land on a clean slate and stand out immediately (a marker line in app.log marks the boundary)",
    });
  } catch (err) {
    return NextResponse.json({ ok: false, error: (err as Error).message.slice(0, 200) }, { status: 500 });
  }
}
