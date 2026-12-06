import { aiClient, sdkWebSearch, isAiNotConfigured, type SearchHit } from "@/lib/ai/universal";
import { db } from "../db";

const SEARCH_NUM = 6;
const SEARCH_RECENCY_DAYS = 365;
const EXIT_LOAD_MAX_LEN = 400;
const BENCHMARK_MAX_LEN = 120;

export interface FundTermsResult {
  ok: boolean;
  status: "stored" | "no-search-results" | "no-terms-found" | "rejected" | "ai-not-configured" | "error";
  fundId: string;
  exitLoadNote: string | null;
  benchmarkLabel: string | null;
  managerNames: string | null;
  sourceUrl: string | null;
  reason?: string;
}

interface LlmTermsExtraction {
  found?: boolean;
  exitLoad?: string | null;
  benchmark?: string | null;
  managers?: string[] | null;
  sourceIdx?: number;
}

function gateExitLoad(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const t = raw.trim();
  if (!t || t.length > EXIT_LOAD_MAX_LEN) return null;

  if (!/\d/.test(t)) return null;
  if (!/%|per ?cent|month|year|day|yr/i.test(t)) return null;
  return t;
}

function gateBenchmark(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const t = raw.trim();
  if (!t || t.length > BENCHMARK_MAX_LEN) return null;
  if (!/(nifty|bse|sensex|crisil|tri|50|100|150|250|500|multicap|flexicap|debt| gilt|liquid|index)/i.test(t)) return null;
  return t;
}

export function parseExitLoadPct(note: string | null | undefined): number | null {
  if (note == null) return null;
  const t = String(note).trim();
  if (!t) return null;

  if (/^(nil|none|no exit load|zero)\b/i.test(t) && !/(\d+(?:\.\d+)?)\s*(?:%|per\s?cent)/i.test(t)) return 0;

  const m = /(\d+(?:\.\d+)?)\s*(?:%|per\s?cent)/i.exec(t);
  if (m == null) return null;
  const v = Number(m[1]);
  if (!Number.isFinite(v) || v < 0 || v > 5) return null;
  return Math.round(v * 100) / 100;
}

function gateManagers(raw: string[] | null | undefined): string | null {
  if (!raw || !Array.isArray(raw)) return null;
  const names = raw.map((n) => String(n ?? "").trim()).filter((n) => n.length > 2 && n.length < 80);
  if (!names.length) return null;
  return names.slice(0, 4).join(", ");
}

async function llmExtractTerms(schemeName: string, hits: SearchHit[]): Promise<LlmTermsExtraction | null> {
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
          "You extract Indian mutual-fund scheme terms from public pages (AMC factsheets, ValueResearch, Groww, ET Money…). " +
          "Use ONLY the provided text — never invent terms. Respond with STRICT JSON only, no markdown fences.",
      },
      {
        role: "user",
        content:
          `Scheme: ${schemeName}\nItems (JSON):\n${payload}\n\n` +
          "Find this scheme's (1) EXIT LOAD rule, (2) BENCHMARK index, (3) FUND MANAGER name(s). Return ONE JSON object:\n" +
          '{"found": true, "exitLoad": "<the load rule as a short phrase, e.g. 1% if redeemed within 1 year, else nil>", ' +
          '"benchmark": "<the stated benchmark, e.g. NIFTY 50 TRI>", "managers": ["<name>", …], ' +
          '"sourceIdx": <index of the item the facts came from>}\n' +
          "Rules: quote the load rule's numbers exactly as written. If the items carry only some fields, the others are null. " +
          "If the items are about a DIFFERENT scheme (name mismatch), return {\"found\": false}.",
      },
    ],
    temperature: 0.1,
    thinking: { type: "disabled" },
  });
  const raw = completion.choices[0]?.message?.content ?? "";
  const objMatch = raw.match(/\{[\s\S]*\}/);
  if (!objMatch) return null;
  return JSON.parse(objMatch[0]) as LlmTermsExtraction;
}

export async function fetchFundTerms(fundId: string): Promise<FundTermsResult> {
  const base = { fundId, exitLoadNote: null as string | null, benchmarkLabel: null as string | null, managerNames: null as string | null, sourceUrl: null as string | null };
  try {
    const fund = await db.mutualFund.findUnique({
      where: { id: fundId },
      select: { id: true, schemeName: true, fundManager: true },
    });
    if (!fund) {
      return { ...base, ok: false, status: "error", reason: "fund not found" };
    }
    let hits: SearchHit[];
    try {
      hits = await sdkWebSearch(`${fund.schemeName} exit load benchmark index direct plan`, SEARCH_NUM, SEARCH_RECENCY_DAYS, {
        tag: "[fund-terms]",
      });
    } catch (err) {
      if (isAiNotConfigured(err)) {
        return { ...base, ok: false, status: "ai-not-configured", reason: "AI keys not configured — the extraction cannot run" };
      }
      throw err;
    }
    if (!hits.length) return { ...base, ok: false, status: "no-search-results", reason: "the search returned no hits" };

    const extraction = await llmExtractTerms(fund.schemeName, hits);
    if (!extraction || extraction.found === false) {
      return { ...base, ok: false, status: "no-terms-found", reason: "no terms for THIS scheme in the snippets" };
    }

    const exitLoadNote = gateExitLoad(extraction.exitLoad);
    const benchmarkLabel = gateBenchmark(extraction.benchmark);
    const managerNames = gateManagers(extraction.managers);
    if (!exitLoadNote && !benchmarkLabel && !managerNames) {
      try {
        await db.verificationLog.create({
          data: {
            entityKind: "fund-terms",
            entityKey: fund.schemeName.slice(0, 180),
            field: "exitLoad/benchmark/managers",
            verdict: "REJECTED",
            reason: "every extracted field failed its gate — nothing written".slice(0, 400),
            valuesJson: JSON.stringify({ exitLoad: extraction.exitLoad, benchmark: extraction.benchmark }).slice(0, 900),
          },
        });
      } catch {  }
      return { ...base, ok: false, status: "rejected", reason: "every extracted field failed its sanity gate" };
    }
    const sourceUrl =
      typeof extraction.sourceIdx === "number" && hits[extraction.sourceIdx]?.url ? hits[extraction.sourceIdx].url : null;

    await db.mutualFund.update({
      where: { id: fund.id },
      data: {
        ...(exitLoadNote ? { exitLoadNote } : {}),
        ...(benchmarkLabel ? { benchmarkLabel } : {}),
        ...(managerNames && !fund.fundManager ? { fundManager: managerNames } : {}),
        termsSourceUrl: sourceUrl,
        termsUpdatedAt: new Date(),
      },
    });
    console.log(`[fund-terms] ${fund.schemeName}: exitLoad ${exitLoadNote ? "✓" : "—"} · benchmark ${benchmarkLabel ? "✓" : "—"} · managers ${managerNames ? "✓" : "—"}`);
    return { ...base, ok: true, status: "stored", exitLoadNote, benchmarkLabel, managerNames, sourceUrl };
  } catch (err) {
    const reason = (err as Error).message?.slice(0, 160) ?? "unknown error";
    console.warn("[fund-terms] fetch failed:", reason);
    return { ...base, ok: false, status: "error", reason };
  }
}
