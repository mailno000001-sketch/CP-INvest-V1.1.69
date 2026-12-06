import { NextResponse } from "next/server";
import { openSync, readSync, fstatSync, closeSync } from "node:fs";
import { resolve } from "node:path";

export const dynamic = "force-dynamic";

const TAIL_BYTE_BUDGET = 512 * 1024;

function tailLines(file: string, lines: number): string[] {
  const fd = openSync(file, "r");
  try {
    const size = fstatSync(fd).size;
    const readLen = Math.min(size, TAIL_BYTE_BUDGET);
    const buf = Buffer.alloc(readLen);
    readSync(fd, buf, 0, readLen, size - readLen);
    const all = buf.toString("utf-8").split("\n");
    if (all.length > 0 && all[all.length - 1] === "") all.pop();
    if (readLen < size && all.length > 0) all.shift();
    return all.slice(-lines);
  } finally {
    closeSync(fd);
  }
}

export async function GET(request: Request) {
  try {
    const raw = Number(new URL(request.url).searchParams.get("lines"));
    const lines = Math.min(500, Math.max(1, Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : 200));
    try {

      const file = (process.env.CC_DEV_LOG_FILE ?? "").trim() || resolve(process.cwd(), "dev.log");
      const tail = tailLines(file, lines);
      return NextResponse.json({
        lines: tail,
        note: `last ${tail.length} line(s) of the dev server's dev.log (read-only tail — newest at the bottom; the dev server writes, this route only reads)`,
      });
    } catch {
      return NextResponse.json({
        lines: [],
        note: "dev.log is not readable right now — the log tail abstains (nothing fabricated).",
      });
    }
  } catch {
    return NextResponse.json({
      lines: [],
      note: "dev.log is not readable right now — the log tail abstains (nothing fabricated).",
    });
  }
}
