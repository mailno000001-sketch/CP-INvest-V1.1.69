import { NextResponse } from "next/server";
import {
  listReports,
  readReport,
  generateWatchlistReports,
  generationRateLimited,
  getLastGenMs,
  REPORTS_RATE_LIMIT_MS,
} from "@/lib/reports/pdf-reports";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const file = (url.searchParams.get("file") ?? "").trim();
    if (file) {
      const bytes = await readReport(file);
      return new NextResponse(new Uint8Array(bytes), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `inline; filename="${file}"`,
          "Cache-Control": "no-store",
        },
      });
    }
    const reports = await listReports();
    return NextResponse.json({
      reports,
      dir: "cp-invest-reports (user home; a legacy saurabh-mukherjea-reports folder is still read)",
      lastGeneratedAt: getLastGenMs() > 0 ? new Date(getLastGenMs()).toISOString() : null,
      rateLimitMs: REPORTS_RATE_LIMIT_MS,
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (/invalid report name/i.test(msg)) {
      return NextResponse.json({ ok: false, error: "Invalid report name" }, { status: 400 });
    }
    if (/ENOENT/i.test(msg)) {
      return NextResponse.json({ ok: false, error: "Report not found" }, { status: 404 });
    }
    console.error("reports error", error);
    return NextResponse.json({ ok: false, error: "Reports listing failed" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    let force = false;
    try {
      const parsed = await readJsonBody<{ force?: boolean } | null>(request);
      if (!parsed.ok) return jsonBodyErrorResponse(parsed);
      const body = parsed.body;
      force = body?.force === true;
    } catch (err) {
      console.debug("reports body defaults:", err);
    }
    if (!force && generationRateLimited()) {
      return NextResponse.json({
        ok: true, started: false, rateLimited: true,
        error: "rate-limited (generated within the last hour)",
        lastGeneratedAt: getLastGenMs() > 0 ? new Date(getLastGenMs()).toISOString() : null,
      });
    }
    void generateWatchlistReports().catch((e: unknown) => {
      console.error("[reports] background generation failed:", (e as Error).message?.slice(0, 140));
    });
    return NextResponse.json({ ok: true, started: true });
  } catch (error) {
    console.error("reports generation error", error);
    return NextResponse.json({ ok: false, error: "Report generation failed" }, { status: 500 });
  }
}
