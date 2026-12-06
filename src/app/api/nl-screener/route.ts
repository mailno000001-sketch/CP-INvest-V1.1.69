import { NextResponse } from "next/server";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";
import { getMeta } from "@/lib/analytics-service";
import { applyFilters } from "@/lib/engine";
import type { ScreenFilters } from "@/lib/engine/types";

import { getWholeMarketRows, sanitizeScreenFilters } from "@/lib/screener-universe";

import { aiClient, isAiNotConfigured } from "@/lib/ai/universal";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const SYSTEM_PROMPT = `You convert natural-language stock-screening requests into a strict JSON filter object for an Indian equity research terminal (long-term, Defensive Strength / Saurabh Mukherjea discipline — never trading signals).

Return ONLY valid JSON (no markdown fences, no prose outside JSON):
{"filters": { ... }, "interpretation": "one short paragraph explaining how you translated the request"}

Available filter fields (use ONLY these):
- sectors: string[] (sector names, e.g. ["Consumer","Information Technology"])
- companyType: "industrial" | "financial"
- marketCapCr, revenueCagr3y, revenueCagr5y, revenueCagr10y, epsCagr3y, epsCagr5y, epsCagr10y, patCagr3y, patCagr5y, patCagr10y, fcfCagr3y, fcfCagr5y: {min?, max?} — CAGR values are PERCENT (10 = 10%/yr)
- roe, roce, roic, ebitdaMargin, ebitMargin: {min?, max?} — percent
- cfoToPat: {min?, max?} — RATIO (1.0 = 100%)
- debtToEquity, netDebtToEbitda: {min?, max?} — RATIO (low debt = debtToEquity max 0.5)
- interestCoverage: {min?, max?} — ratio
- promoterHolding, promoterPledge, pe, evEbitda, pFcf, fcfYield: {min?, max?} — percent or multiple as labelled (pe = P/E multiple, fcfYield = percent)
- iiScore, bqScore, compounderScore: {min?, max?} — 0-100 scores
- marginOfSafetyPct: {min?, max?} — percent (positive = cheap vs intrinsic estimate)
- peVs5yPct: {min?, max?} — percent; NEGATIVE means the P/E has fallen vs the company's own 5-year median ("valuation has fallen")
- pbVs5yPct: {min?, max?} — percent; the book-value twin of peVs5yPct for lenders (banks/NBFC) — NEGATIVE means the P/B has fallen vs the company's own 5-year median
- classification: string[] — any of "Exceptional Compounder","Quality Compounder","Saurabh Mukherjea Candidate","Quality at Reasonable Price","Value Opportunity","Watchlist","High Risk","Insufficient Data"
- coffeeCanPassOnly: true (strict Saurabh Mukherjea: PASS or NEAR PASS)
- maxRedFlagHigh: number
- search: string (name/ticker fragment)

Translation conventions:
- "low debt" → debtToEquity max 0.5; "very low debt / net cash" → max 0.1
- "reasonable valuation" → pe max 30; "cheap" → classification ["Value Opportunity"] or marginOfSafetyPct min 15
- "quality companies" → bqScore min 60; "great businesses" → compounderScore min 60
- "strong free cash flow" → cfoToPat min 0.8 AND fcfYield min 2
- "high ROCE" → roce min 20; ROCE above X% → roce min X
- "10 years of revenue growth above 10%" → revenueCagr10y min 10 (the terminal applies the same year-by-year strictness via coffeeCanPassOnly only if the user says "Saurabh Mukherjea" or "Coffee Can")
- "valuation has fallen / de-rated" → peVs5yPct max -10; "banks have de-rated / cheap book" → pbVs5yPct max -10
- numbers like "above 15%", ">15", "15%+" → min 15; "below/under 20" → max 20
- never invent fields, never return buy/sell advice. If the request is ambiguous, choose the most standard interpretation and say so in "interpretation".`;

interface NlResult {
  filters: ScreenFilters;
  interpretation: string;
  interpretedBy: "llm" | "fallback";

  aiNote?: string;
  appliedFilterSummary: string[];
  rows: ReturnType<typeof applyFilters>["rows"];
  matched: number;
  totalUniverse: number;
}

function fallbackParse(query: string): { filters: ScreenFilters; interpretation: string } {
  const q = query.toLowerCase();
  const f: ScreenFilters = {};
  const notes: string[] = [];

  if (/(coffee\s*can|mukherjea)/.test(q)) {
    f.coffeeCanPassOnly = true;
    notes.push("Saurabh Mukherjea candidates → strict year-by-year test (PASS or NEAR PASS)");
  }
  const pct = (re: RegExp): number | null => {
    const m = q.match(re);
    if (!m) return null;
    const v = parseFloat(m[1]);
    return Number.isFinite(v) ? v : null;
  };
  const growthNum = pct(/(?:growth|cagr)[^%]{0,20}?(\d+(?:\.\d+)?)/);
  if (growthNum !== null) {
    if (/revenue/.test(q) || /10\s*(?:year|yr)/.test(q)) {
      (f as Record<string, unknown>).revenueCagr10y = { min: growthNum };
      notes.push(`Revenue CAGR 10Y ≥ ${growthNum}%`);
    } else if (/eps|earnings/.test(q)) {
      (f as Record<string, unknown>).epsCagr10y = { min: growthNum };
      notes.push(`EPS CAGR 10Y ≥ ${growthNum}%`);
    } else {
      (f as Record<string, unknown>).revenueCagr10y = { min: growthNum };
      notes.push(`Revenue CAGR 10Y ≥ ${growthNum}%`);
    }
  }
  const roceNum = pct(/roce[^%]{0,12}?(\d+(?:\.\d+)?)/) ?? (/high\s*roce/.test(q) ? 20 : null);
  if (roceNum !== null) {
    (f as Record<string, unknown>).roce = { min: roceNum };
    notes.push(`ROCE ≥ ${roceNum}%`);
  }
  const roeNum = pct(/roe[^%]{0,12}?(\d+(?:\.\d+)?)/);
  if (roeNum !== null) {
    (f as Record<string, unknown>).roe = { min: roeNum };
    notes.push(`ROE ≥ ${roeNum}%`);
  }
  if (/(low|minimal|little|no)\s*debt/.test(q) || /debt[- ]?free/.test(q)) {
    (f as Record<string, unknown>).debtToEquity = { max: 0.5 };
    notes.push("Debt/Equity ≤ 0.5× (low debt)");
  }
  if (/reasonable valuation|fairly valued|not expensive/.test(q)) {
    (f as Record<string, unknown>).pe = { max: 30 };
    notes.push("P/E ≤ 30× (reasonable valuation)");
  }
  if (/\bcheap\b|bargain|undervalued|value/.test(q)) {
    if (/(great|quality|good|strong)\s+(?:business|company|companies)/.test(q)) {
      f.compounderScore = { min: 50 };
      f.classification = ["Value Opportunity"];
      notes.push("Compounder ≥ 50 AND classification 'Value Opportunity' (quality at a price with margin of safety)");
    } else {
      f.classification = ["Value Opportunity"];
      notes.push("Classification 'Value Opportunity'");
    }
  }
  if (/quality|wonderful|great (?:business|company)/.test(q) && !f.classification) {
    f.bqScore = { min: 60 };
    notes.push("Business Quality score ≥ 60");
  }
  if (/(strong|high|good)\s*(?:free\s*)?cash\s*(?:flow|flows)/.test(q) || /\bfcf\b/.test(q)) {
    f.cfoToPat = { min: 0.8 };
    (f as Record<string, unknown>).fcfYield = { min: 2 };
    notes.push("CFO/PAT ≥ 0.8× and FCF yield ≥ 2%");
  }
  if (/(valuation|multiple|rating|pe|p\/e)\s*(?:has\s*)?(fallen|dropped|de-?rated|declined|compressed)/.test(q)) {
    (f as Record<string, unknown>).peVs5yPct = { max: -10 };
    notes.push("P/E at least 10% below the company's own 5-year median (de-rated vs history)");
    if (/great|quality/.test(q)) {
      f.compounderScore = { min: 50 };
      notes.push("Compounder ≥ 50 (great businesses only)");
    }
  }
  if (/large[- ]?cap|big(?:gest)?/.test(q)) {
    f.marketCapCr = { min: 100000 };
    notes.push("Market cap ≥ ₹1,00,000 cr");
  }
  if (/small[- ]?cap/.test(q)) {
    f.marketCapCr = { max: 20000 };
    notes.push("Market cap ≤ ₹20,000 cr");
  }
  if (/dividend/.test(q)) {
    (f as Record<string, unknown>).fcfYield = { min: 2 };
    notes.push("FCF yield ≥ 2% (capacity to pay)");
  }
  if (/red flag|clean|safe/.test(q)) {
    f.maxRedFlagHigh = 0;
    notes.push("No high-severity red flags");
  }

  const interpretation = notes.length
    ? `Rule-based interpretation: ${notes.join("; ")}. Verify each filter — the words of a request can hide assumptions (e.g. 'low debt' became D/E ≤ 0.5).`
    : "No recognizable filters in this request — showing the full universe. Try mentioning growth, ROCE, debt, valuation, Saurabh Mukherjea, cash flow or quality.";
  return { filters: f, interpretation };
}

const AI_NOT_CONFIGURED_NOTE =
  "AI interpretation is not configured — used the built-in rule-based interpreter instead. To enable LLM screening, add zai-config.json to the app data folder (see README) and restart.";

async function llmInterpret(
  query: string,
): Promise<{ status: "ok"; filters: ScreenFilters; interpretation: string } | { status: "config-missing" } | { status: "failed" }> {
  try {

    const zai = await aiClient();
    const completion = await zai.chat.completions.create({
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: `Translate this screening request into the JSON filter object:\n\n"${query}"` },
      ],
      thinking: { type: "disabled" },
    });
    const text = completion.choices[0]?.message?.content ?? "";

    const match = text.match(/\{[\s\S]*\}/);
    if (!match) return { status: "failed" };
    const parsed = JSON.parse(match[0]) as { filters?: unknown; interpretation?: unknown };
    const filters = sanitizeScreenFilters(parsed.filters);
    if (!filters) return { status: "failed" };
    const interpretation =
      typeof parsed.interpretation === "string" && parsed.interpretation.trim().length > 0
        ? parsed.interpretation.trim()
        : "The request was translated into the filters below — review them before trusting the result.";
    return { status: "ok", filters, interpretation };
  } catch (error) {
    if (isAiNotConfigured(error)) return { status: "config-missing" };
    console.error("nl-screener LLM error", error);
    return { status: "failed" };
  }
}

export async function POST(request: Request) {
  try {
    const parsed = await readJsonBody<Record<string, unknown>>(request, { fallback: {} });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const body = parsed.body;
    const query = typeof body?.query === "string" ? body.query.trim() : "";
    if (!query) return NextResponse.json({ ok: false, error: "query string required" }, { status: 400 });
    if (query.length > 600) return NextResponse.json({ ok: false, error: "Query too long (600 char max)" }, { status: 400 });

    const llm = await llmInterpret(query);
    const fallback = fallbackParse(query);
    const chosen = llm.status === "ok" ? llm : fallback;
    const interpretedBy: "llm" | "fallback" = llm.status === "ok" ? "llm" : "fallback";

    const aiNote = llm.status === "config-missing" ? AI_NOT_CONFIGURED_NOTE : undefined;
    if (aiNote) chosen.interpretation = `${chosen.interpretation}\n\n${aiNote}`;

    const rows = await getWholeMarketRows();
    const result = applyFilters(rows, chosen.filters);

    const meta = await getMeta();
    const payload: NlResult & { sectorsUniverse?: string[] } = {
      filters: chosen.filters,
      interpretation: chosen.interpretation,
      interpretedBy,
      ...(aiNote ? { aiNote } : {}),
      appliedFilterSummary: result.appliedFilterSummary,
      rows: result.rows,
      matched: result.matched,
      totalUniverse: result.totalUniverse,
      sectorsUniverse: meta.sectors,
    };
    return NextResponse.json(payload);
  } catch (error) {
    console.error("nl-screener error", error);
    return NextResponse.json({ ok: false, error: "Natural-language screening failed" }, { status: 500 });
  }
}
