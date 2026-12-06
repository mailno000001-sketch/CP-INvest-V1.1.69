import { aiClient, sdkWebSearch, isAiNotConfigured, type SearchHit } from "@/lib/ai/universal";
import { db } from "../db";
import { persistIndicatorPoints } from "./market-indicators";
import { istDateKey } from "@/lib/engine/order-tracking";

export const NIFTY_PE_NAME = "NIFTY50_PE";
export const NIFTY_PB_NAME = "NIFTY50_PB";
export const NIFTY_DY_NAME = "NIFTY50_DY";

const INDEX_VALUATION_SOURCE = "websearch-llm";

const SEARCH_NUM = 6;
const SEARCH_RECENCY_DAYS = 30;

const AS_OF_MAX_AGE_DAYS = 45;

export const NIFTY_PE_BAND = { min: 5, max: 80 } as const;
export const NIFTY_PB_BAND = { min: 0.5, max: 15 } as const;
export const NIFTY_DY_BAND = { min: 0, max: 8 } as const;

export interface IndexValuationSweepResult {
  ok: boolean;
  status:
    | "stored"
    | "skipped"
    | "no-search-results"
    | "no-reading-found"
    | "rejected"
    | "ai-not-configured"
    | "error";

  pe: number | null;
  pb: number | null;
  dy: number | null;
  asOf: string | null;
  sourceUrl: string | null;

  stored: string[];
  reason?: string;
}

interface LlmValuationExtraction {
  found?: boolean;
  pe?: number | null;
  pb?: number | null;
  dy?: number | null;
  asOf?: string | null;
  sourceIdx?: number;
}

function inBand(v: number | null | undefined, band: { min: number; max: number }): boolean {
  return typeof v === "number" && Number.isFinite(v) && v >= band.min && v <= band.max;
}

function parseAsOfKey(raw: string | null | undefined, todayMs: number): string | null {
  if (!raw) return null;
  const t = Date.parse(raw);
  if (Number.isNaN(t)) return null;
  const ms = Date.parse(new Date(t).toISOString().slice(0, 10));
  if (Number.isNaN(ms)) return null;
  const ageDays = Math.abs(todayMs - ms) / 86_400_000;
  if (ageDays > AS_OF_MAX_AGE_DAYS) return null;
  return new Date(t).toISOString().slice(0, 10);
}

async function llmExtractValuation(hits: SearchHit[]): Promise<LlmValuationExtraction | null> {
  const payload = JSON.stringify(
    hits.map((h, i) => ({
      idx: i,
      title: (h.name ?? "").slice(0, 200),
      snippet: (h.snippet ?? "").slice(0, 220),
      date: h.date ?? "",
      url: h.url,
    })),
  );
  const client = await aiClient();
  const completion = await client.chat.completions.create({
    messages: [
      {
        role: "system",
        content:
          "You extract the NIFTY 50 index's current valuation multiples from Indian market snippets. " +
          "Use ONLY the provided text — never invent numbers. Respond with STRICT JSON only, no markdown fences.",
      },
      {
        role: "user",
        content:
          `Items (JSON):\n${payload}\n\n` +
          "Find the most RECENT reading(s) of the NIFTY 50 index's PE ratio, PB ratio and dividend yield. Return ONE JSON object:\n" +
          '{"found": true, "pe": <number or null>, "pb": <number or null>, "dy": <number or null>, ' +
          '"asOf": "<YYYY-MM-DD as stated or the item date>", "sourceIdx": <index of the item the numbers came from>}\n' +
          "Rules: pe/pb/dy are plain numbers (no 'x', no '%', no text). If an item reports only some fields, the others are null. " +
          "If NO item reports any NIFTY 50 valuation reading, return {\"found\": false}.",
      },
    ],
    temperature: 0.1,
    thinking: { type: "disabled" },
  });
  const raw = completion.choices[0]?.message?.content ?? "";
  const objMatch = raw.match(/\{[\s\S]*\}/);
  if (!objMatch) return null;
  return JSON.parse(objMatch[0]) as LlmValuationExtraction;
}

async function logRejection(reason: string, values: Record<string, unknown>): Promise<void> {
  try {
    await db.verificationLog.create({
      data: {
        entityKind: "index-valuation",
        entityKey: "NIFTY 50",
        field: "pe/pb/dy",
        verdict: "REJECTED",
        reason: reason.slice(0, 400),
        valuesJson: JSON.stringify(values).slice(0, 900),
      },
    });
  } catch (err) {
    console.debug("index-valuation log skip:", err);
  }
}

export async function sweepIndexValuation(): Promise<IndexValuationSweepResult> {
  const base: Omit<IndexValuationSweepResult, "status" | "reason"> = {
    ok: false, pe: null, pb: null, dy: null, asOf: null, sourceUrl: null, stored: [],
  };
  try {

    const todayKey = istDateKey(Date.now());
    const existing = await db.marketIndicatorPoint.findUnique({
      where: { name_dateKey: { name: NIFTY_PE_NAME, dateKey: todayKey } },
      select: { value: true },
    });
    if (existing) {
      const [pb, dy] = await Promise.all([
        db.marketIndicatorPoint.findUnique({ where: { name_dateKey: { name: NIFTY_PB_NAME, dateKey: todayKey } }, select: { value: true } }),
        db.marketIndicatorPoint.findUnique({ where: { name_dateKey: { name: NIFTY_DY_NAME, dateKey: todayKey } }, select: { value: true } }),
      ]);
      return {
        ...base, ok: true, status: "skipped",
        pe: existing.value, pb: pb?.value ?? null, dy: dy?.value ?? null,
        reason: "today's valuation point already stored (first observation of the day wins)",
      };
    }

    let hits: SearchHit[];
    try {
      hits = await sdkWebSearch("NIFTY 50 PE ratio PB dividend yield current", SEARCH_NUM, SEARCH_RECENCY_DAYS, {
        tag: "[index-valuation]",
      });
    } catch (err) {
      if (isAiNotConfigured(err)) {
        return { ...base, status: "ai-not-configured", reason: "AI keys not configured — the extraction cannot run" };
      }
      throw err;
    }
    if (!hits.length) return { ...base, status: "no-search-results", reason: "the search returned no hits" };

    const extraction = await llmExtractValuation(hits);
    if (!extraction || extraction.found === false) {
      return { ...base, status: "no-reading-found", reason: "no NIFTY 50 valuation reading in the snippets" };
    }

    const todayMs = Date.now();
    const asOfKey = parseAsOfKey(extraction.asOf, todayMs);
    const sourceUrl =
      typeof extraction.sourceIdx === "number" && hits[extraction.sourceIdx]?.url ? hits[extraction.sourceIdx].url : null;

    const peOk = inBand(extraction.pe, NIFTY_PE_BAND);
    const pbOk = inBand(extraction.pb, NIFTY_PB_BAND);
    const dyOk = inBand(extraction.dy, NIFTY_DY_BAND);
    if (!peOk && !pbOk && !dyOk) {
      const reason = "every extracted field failed its sanity band — nothing stored";
      await logRejection(reason, { pe: extraction.pe, pb: extraction.pb, dy: extraction.dy, asOf: extraction.asOf });
      return { ...base, status: "rejected", reason };
    }
    if (!peOk && extraction.pe != null) await logRejection("PE outside band — field dropped", { pe: extraction.pe });
    if (!pbOk && extraction.pb != null) await logRejection("PB outside band — field dropped", { pb: extraction.pb });
    if (!dyOk && extraction.dy != null) await logRejection("DY outside band — field dropped", { dy: extraction.dy });

    const toStore: Array<{ name: string; value: number | null; source?: string }> = [];
    if (peOk) toStore.push({ name: NIFTY_PE_NAME, value: extraction.pe ?? null, source: INDEX_VALUATION_SOURCE });
    if (pbOk) toStore.push({ name: NIFTY_PB_NAME, value: extraction.pb ?? null, source: INDEX_VALUATION_SOURCE });
    if (dyOk) toStore.push({ name: NIFTY_DY_NAME, value: extraction.dy ?? null, source: INDEX_VALUATION_SOURCE });
    const persisted = await persistIndicatorPoints(toStore);
    const stored = persisted.filter((p) => p.ok).map((p) => p.name);

    console.log(
      `[index-valuation] NIFTY 50 PE${peOk ? " " + extraction.pe : " —"} · PB${pbOk ? " " + extraction.pb : " —"} · DY${dyOk ? " " + extraction.dy + "%" : " —"} · asOf ${asOfKey ?? "unparsed"} → stored [${stored.join(", ") || "nothing new"}]`,
    );
    return {
      ...base,
      ok: stored.length > 0,
      status: stored.length > 0 ? "stored" : "error",
      pe: peOk ? (extraction.pe ?? null) : null,
      pb: pbOk ? (extraction.pb ?? null) : null,
      dy: dyOk ? (extraction.dy ?? null) : null,
      asOf: asOfKey,
      sourceUrl,
      stored,
      reason: stored.length > 0 ? undefined : "persist failed for every gated field",
    };
  } catch (err) {
    const reason = (err as Error).message?.slice(0, 160) ?? "unknown error";
    console.warn("[index-valuation] sweep failed:", reason);
    return { ...base, status: "error", reason };
  }
}

export interface ValuationHistoryPoint {
  dateKey: string;
  pe: number | null;
  pb: number | null;
}

export async function getIndexValuationHistory(limit = 2000): Promise<ValuationHistoryPoint[]> {
  try {
    const [peRows, pbRows] = await Promise.all([
      db.marketIndicatorPoint.findMany({ where: { name: NIFTY_PE_NAME }, orderBy: { dateKey: "asc" }, take: limit, select: { dateKey: true, value: true } }),
      db.marketIndicatorPoint.findMany({ where: { name: NIFTY_PB_NAME }, orderBy: { dateKey: "asc" }, take: limit, select: { dateKey: true, value: true } }),
    ]);
    const pbByDate = new Map(pbRows.map((r) => [r.dateKey, r.value]));
    const days = new Set<string>([...peRows.map((r) => r.dateKey), ...pbRows.map((r) => r.dateKey)]);
    return [...days].sort().map((dateKey) => ({
      dateKey,
      pe: peRows.find((r) => r.dateKey === dateKey)?.value ?? null,
      pb: pbByDate.get(dateKey) ?? null,
    }));
  } catch {
    return [];
  }
}
