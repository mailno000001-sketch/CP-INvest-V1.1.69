import { db } from "../db";
import { istDateKey } from "./market-indicators";
import { httpFetch, readBodyBounded } from "./http";

const ASM_URL = "https://www.nseindia.com/reports/asm";
const GSM_URL = "https://www.nseindia.com/reports/gsm";

export const SURVEILLANCE_HISTORY_DAYS = 180;

const READER_ATTEMPTS = 5;
const READER_BACKOFF_MS = (() => {
  const v = Number(process.env.SURVEILLANCE_READER_BACKOFF_MS);
  return Number.isFinite(v) && v >= 0 ? v : 4_000;
})();

const MIN_HTML_BYTES = 1_000;

export interface SurveillanceParseRow {
  ticker: string;
  framework: "ASM" | "GSM";
  stage: string;
  direction: "LONG";
  effectiveDate: null;
}

export interface SurveillanceParseResult {
  rows: SurveillanceParseRow[];
  skipped: number;
  frameworks: Array<"ASM" | "GSM">;
}

export function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec) => {
      try {
        return String.fromCodePoint(parseInt(dec, 10));
      } catch {
        return _m;
      }
    })
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

export function rowCells(trHtml: string): string[] {
  const cells: string[] = [];
  for (const c of trHtml.matchAll(/<(td|th)[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const text = c[2]
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    cells.push(decodeHtmlEntities(text));
  }
  return cells;
}

export function normalizeStage(cell: string): string | null {
  const beforeParen = cell.split("(")[0].trim();
  return beforeParen || null;
}

export function parseNseSurveillanceHtml(html: string): SurveillanceParseResult {
  const rows: SurveillanceParseRow[] = [];
  const frameworks = new Set<"ASM" | "GSM">();
  let skipped = 0;

  for (const table of html.matchAll(/<table[^>]*>([\s\S]*?)<\/table>/gi)) {
    const trs = [...table[1].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];
    if (!trs.length) continue;
    const header = rowCells(trs[0][1]);
    if (!header.some((h) => h.toUpperCase() === "SYMBOL")) continue;
    const stageHeader = header.find((h) => /STAGE/i.test(h));
    if (!stageHeader) continue;
    const framework: "ASM" | "GSM" = /GSM/i.test(stageHeader) ? "GSM" : "ASM";
    const symbolIdx = header.findIndex((h) => h.toUpperCase() === "SYMBOL");
    const stageIdx = header.indexOf(stageHeader);

    for (let i = 1; i < trs.length; i++) {
      const cells = rowCells(trs[i][1]);
      const ticker = (cells[symbolIdx] ?? "").trim().toUpperCase();
      const stage = normalizeStage(cells[stageIdx] ?? "");
      if (!ticker || !stage) {
        skipped++;
        continue;
      }
      rows.push({ ticker, framework, stage, direction: "LONG", effectiveDate: null });
    }
    frameworks.add(framework);
  }

  return { rows, skipped, frameworks: [...frameworks] };
}

export interface SurveillanceSweepResult {
  ok: boolean;
  written: number;
  deleted: number;
  frameworks: string[];
  note: string;

  historyWritten: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function readWithRetry(url: string): Promise<string | null> {
  for (let attempt = 1; attempt <= READER_ATTEMPTS; attempt++) {
    try {

      const res = await httpFetch(url, {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36",
          Accept: "text/html,application/xhtml+xml,*/*",
          "Accept-Language": "en-IN,en;q=0.9",
        },
        timeoutMs: 25_000,
        cache: "no-store",
      });
      if (res.ok) {
        const html = await readBodyBounded(res, 25_000);
        if (html.length >= MIN_HTML_BYTES) return html;

      }

    } catch {
    }
    if (attempt < READER_ATTEMPTS) await sleep(READER_BACKOFF_MS);
  }
  return null;
}

export async function sweepSurveillance(): Promise<SurveillanceSweepResult> {
  try {
    const jobs: Array<{ url: string; label: "ASM" | "GSM" }> = [
      { url: ASM_URL, label: "ASM" },
      { url: GSM_URL, label: "GSM" },
    ];
    const parsedByFramework = new Map<"ASM" | "GSM", SurveillanceParseRow[]>();
    let skippedRows = 0;
    const failedPages: string[] = [];

    for (const job of jobs) {
      const html = await readWithRetry(job.url);
      if (!html) {
        failedPages.push(job.label);
        continue;
      }
      const parsed = parseNseSurveillanceHtml(html);
      const rows = parsed.rows.filter((r) => r.framework === job.label);
      if (!rows.length) {

        failedPages.push(`${job.label} (no surveillance tables parsed)`);
        continue;
      }
      parsedByFramework.set(job.label, rows);
      skippedRows += parsed.skipped;
    }

    if (!parsedByFramework.size) {
      const note = `both NSE pages failed after ${READER_ATTEMPTS} attempts each (${failedPages.join("; ")})`;
      console.warn(`[surveillance] ${note}`);
      return { ok: false, written: 0, deleted: 0, frameworks: [], note, historyWritten: 0 };
    }

    const seen = new Set<string>();
    const deduped: SurveillanceParseRow[] = [];
    for (const rows of parsedByFramework.values()) {
      for (const r of rows) {
        const key = `${r.ticker}|${r.framework}|${r.stage}|${r.direction}`;
        if (seen.has(key)) continue;
        seen.add(key);
        deduped.push(r);
      }
    }
    const frameworks = [...parsedByFramework.keys()];

    const { written, deleted } = await db.$transaction(async (tx) => {
      let del = 0;
      let wr = 0;
      for (const fw of frameworks) {
        del += (await tx.surveillanceFlag.deleteMany({ where: { framework: fw } })).count;
      }
      if (deduped.length) {
        wr = (await tx.surveillanceFlag.createMany({ data: deduped })).count;
      }
      return { written: wr, deleted: del };
    });

    const todayKey = istDateKey(new Date());
    let historyWritten = 0;
    for (const r of deduped) {
      try {
        const before = await db.surveillanceFlagHistory.findUnique({
          where: {
            ticker_framework_stage_direction: {
              ticker: r.ticker,
              framework: r.framework,
              stage: r.stage,
              direction: r.direction,
            },
          },
          select: { timesSeen: true },
        });
        await db.surveillanceFlagHistory.upsert({
          where: {
            ticker_framework_stage_direction: {
              ticker: r.ticker,
              framework: r.framework,
              stage: r.stage,
              direction: r.direction,
            },
          },
          create: {
            ticker: r.ticker,
            framework: r.framework,
            stage: r.stage,
            direction: r.direction,
            firstSeenKey: todayKey,
            lastSeenKey: todayKey,
            timesSeen: 1,
          },
          update: {
            lastSeenKey: todayKey,
            timesSeen: (before?.timesSeen ?? 0) + 1,
          },
        });
        historyWritten++;
      } catch (err) {
        console.warn("surveillance history skip:", err);
      }
    }

    const note = failedPages.length
      ? `${failedPages.join("; ")} — previous flags for that framework were KEPT (no silent wipe)`
      : "";
    console.log(
      `[surveillance] ${frameworks.join("+")} replaced: ${written} flag(s) written, ${deleted} removed` +
        (skippedRows ? `, ${skippedRows} malformed row(s) skipped` : "") +
        `, history ${historyWritten} archived (keep-forever — manual retention buttons only)` +
        (note ? ` — ${note}` : ""),
    );
    return { ok: true, written, deleted, frameworks, note, historyWritten };
  } catch (err) {
    const note = (err as Error).message?.slice(0, 160) ?? "unknown error";
    console.warn("[surveillance] sweep failed:", note);
    return { ok: false, written: 0, deleted: 0, frameworks: [], note, historyWritten: 0 };
  }
}
