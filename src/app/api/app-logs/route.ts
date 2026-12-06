import { NextResponse } from "next/server";
import { bootInfo, tailAppLog, tailTerminalLog, appendClientError } from "@/lib/app-log";
import { readJsonBody } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";


export async function GET(request: Request) {
  try {
    const raw = Number(new URL(request.url).searchParams.get("lines"));
    const lines = Math.min(500, Math.max(1, Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : 200));
    const boot = bootInfo();
    return NextResponse.json({
      ok: true,
      boot,
      appLog: tailAppLog(lines),
      terminalLog: tailTerminalLog(lines),
      note:
        "newest at the bottom · terminal.log is the Rust shell's boot trace (sidecar spawn, DB seed, updater, fatal launch errors) · app.log is this server's event log — both live next to the database, so they survive reinstalls and updates",
    });
  } catch (err) {
    return NextResponse.json({ ok: false, error: (err as Error).message.slice(0, 200) }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const parsed = await readJsonBody<{ message?: string; digest?: string; stack?: string; view?: string }>(request, {
      fallback: {},
    });
    if (!parsed.ok) {
      return NextResponse.json({ ok: false, error: "unreadable body" }, { status: 400 });
    }
    const body = parsed.body;
    if (typeof body.message !== "string" || body.message.trim().length === 0) {
      return NextResponse.json({ ok: false, error: "message is required" }, { status: 400 });
    }
    const recorded = appendClientError({
      message: body.message,
      digest: typeof body.digest === "string" ? body.digest : null,
      stack: typeof body.stack === "string" ? body.stack : null,
      view: typeof body.view === "string" ? body.view : null,
    });
    return NextResponse.json({ ok: true, recorded });
  } catch (err) {
    return NextResponse.json({ ok: false, error: (err as Error).message.slice(0, 200) }, { status: 500 });
  }
}
