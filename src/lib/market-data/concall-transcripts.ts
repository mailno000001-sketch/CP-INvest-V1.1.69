import { aiClient, sdkWebSearch, type SearchHit } from "@/lib/ai/universal";
import { db } from "@/lib/db";
import { valueAppearsInText } from "@/lib/engine/data-verification";
import { logVerificationRowForKind } from "./verification-service";
import { armSlotScheduler, slotSchedulerInfo, type SlotSchedulerSpec } from "./slot-scheduler";
import { dedupeSearchHits } from "@/lib/ai/universal";

export const CONCALL_SOURCES: readonly string[] = [
  "alphastreet",
  "researchbytes",
  "trendlyne",
  "bseindia",
];

export const CONCALL_SEARCH_GAP_MS = 200;

const SEARCH_NUM = 8;
const RECENCY_DAYS = 120;
const DEFAULT_TICKER_LIMIT = 15;
const SUMMARY_MIN_CHARS = 80;
const SUMMARY_MAX_CHARS = 4000;
const LLM_PAYLOAD_CAP = 16_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const gapSleep = () => sleep(CONCALL_SEARCH_GAP_MS + Math.floor(Math.random() * 60));

async function zai() {
  return aiClient();
}

const webSearch = (query: string, num = SEARCH_NUM, recencyDays?: number): Promise<SearchHit[]> =>
  sdkWebSearch(query, num, recencyDays, { tag: "[concall-sweep]", propagateNotConfigured: false });

export function normalizeQuarterLabel(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const m = raw.trim().toUpperCase().match(/^(Q[1-4]|H[12])[\s-]*FY[\s]*(\d{2}|\d{4})$/);
  if (!m || !m[1] || !m[2]) return null;
  let year: number;
  if (m[2].length === 2) year = 2000 + Number(m[2]);
  else if (m[2].length === 4 && m[2].startsWith("20")) year = Number(m[2]);
  else return null;
  if (!Number.isInteger(year) || year < 2000 || year > 2099) return null;
  return `${m[1]} FY${String(year).slice(2)}`;
}

export function detectQuarterLabels(text: string): string[] {
  if (typeof text !== "string" || text.length === 0) return [];
  const found = new Set<string>();
  const re = /\b(Q[1-4]|H[12])[\s-]?FY[\s]?(\d{2}|20\d{2})\b/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const norm = normalizeQuarterLabel(`${m[1]} FY${m[2]}`);
    if (norm != null) found.add(norm);
  }
  return [...found];
}

export function freshestQuarterLabel(labels: readonly string[]): string | null {
  let best: string | null = null;
  let bestScore = -Infinity;
  for (const label of labels) {
    const m = label.match(/^(Q[1-4]|H[12]) FY(\d{2})$/);
    if (!m || !m[1] || !m[2]) continue;
    const year = 2000 + Number(m[2]);
    const rank = m[1].startsWith("Q") ? Number(m[1].slice(1)) : m[1] === "H1" ? 2.5 : 4.5;
    const score = year * 10 + rank;
    if (score > bestScore) {
      bestScore = score;
      best = label;
    }
  }
  return best;
}

export function latestLikelyQuarterLabel(now: Date = new Date()): string {
  const at = new Date(now.getTime() - 45 * 86_400_000);
  const month = at.getMonth() + 1;
  const year = at.getFullYear();
  const fy = month >= 4 ? year + 1 : year;
  const quarter = month >= 4 ? Math.floor((month - 4) / 3) + 1 : 4;
  return `Q${quarter} FY${String(fy).slice(2)}`;
}

export function sourceNameFromUrl(url: string | null | undefined): string {
  if (typeof url !== "string" || url.trim().length === 0) return "ai-web";
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return "ai-web";
  }
  if (host.includes("alphastreet")) return "alphastreet";
  if (host.includes("researchbytes")) return "researchbytes";
  if (host.includes("trendlyne")) return "trendlyne";
  if (host.includes("bseindia")) return "bseindia";
  return "ai-web";
}

function quarterVariants(label: string): string[] {
  const m = label.match(/^(Q[1-4]|H[12]) FY(\d{2})$/);
  if (!m || !m[1] || !m[2]) return [label.toLowerCase()];
  const q = m[1].toLowerCase();
  const yy = m[2];
  const yyyy = `20${yy}`;
  const out = new Set<string>();
  for (const s1 of ["", " ", "-"]) {
    for (const s2 of ["", " "]) {
      out.add(`${q}${s1}fy${s2}${yy}`);
      out.add(`${q}${s1}fy${s2}${yyyy}`);
    }
  }
  return [...out];
}

function validDateKey(iso: string | null): string | null {
  if (typeof iso !== "string") return null;
  const m = iso.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m || !m[1] || !m[2] || !m[3]) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${m[1]}-${m[2]}-${m[3]}`;
}

const CRORE_FIGURE_RE = /(?:₹|rs\.?|inr)\s*([\d,]+(?:\.\d+)?)\s*(?:crore|cr)\b/i;
function firstCroreFigure(text: string): number | null {
  const m = text.match(CRORE_FIGURE_RE);
  if (!m || !m[1]) return null;
  const n = Number(m[1].replace(/,/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
}

function serializeHits(hits: SearchHit[], snippetCap: number): string {
  return JSON.stringify(
    hits.map((h) => ({
      title: (h.name ?? "").slice(0, 200),
      snippet: (h.snippet ?? "").slice(0, snippetCap),
      url: (h.url ?? "").slice(0, 200),
    })),
  );
}
function searchPayload(hits: SearchHit[]): string {
  let snippetCap = 320;
  let payload = serializeHits(hits, snippetCap);
  while (payload.length > LLM_PAYLOAD_CAP && snippetCap > 80) {
    snippetCap = Math.floor(snippetCap / 2);
    payload = serializeHits(hits, snippetCap);
  }
  return payload;
}

function preferredSourceUrl(hits: SearchHit[]): string | null {
  for (const h of hits) {
    if ((h.url ?? "").length === 0) continue;
    if (sourceNameFromUrl(h.url) !== "ai-web") return h.url;
  }
  return hits[0]?.url || null;
}

interface ConcallExtraction {
  quarterLabel?: unknown;
  heldOnIso?: unknown;
  sourceName?: unknown;
  sourceUrl?: unknown;
  summary?: unknown;
  toneNote?: unknown;
  evidenceQuotes?: unknown;
}

async function llmExtractConcall(
  ticker: string,
  companyName: string,
  hits: SearchHit[],
  targetQuarter: string,
): Promise<ConcallExtraction | null> {
  if (hits.length === 0) return null;
  const payload = searchPayload(hits);
  try {
    const client = await zai();
    const completion = await client.chat.completions.create({
      messages: [
        {
          role: "system",
          content:
            "You extract earnings-call (concall) transcript key points for Indian listed companies from search-result headlines and snippets. " +
            "Use ONLY the provided text — never invent numbers, names or quotes. Respond with STRICT JSON only, no markdown fences.",
        },
        {
          role: "user",
          content:
            `Company: ${companyName} (ticker ${ticker}).\n` +
            `Freshest quarter seen in the results: ${targetQuarter}.\n` +
            `Search results (JSON):\n${payload}\n\n` +
            "If these results contain coverage of a REAL earnings call / concall transcript for this company, return STRICT JSON with EXACTLY these keys:\n" +
            '{"quarterLabel": "<the quarter the call belongs to, as written, e.g. Q2 FY26>", ' +
            '"heldOnIso": "<YYYY-MM-DD the call was held, or null>", ' +
            '"sourceName": "<alphastreet | researchbytes | trendlyne | bseindia | ai-web>", ' +
            '"sourceUrl": "<URL of the best transcript result, or null>", ' +
            '"summary": "<5-9 bullet key points, each starting with \'- \', covering management\'s OWN claims: demand, margins, capex, guidance — ONLY claims present in the text>", ' +
            '"toneNote": "<one line on management tone, ending with a short verbatim evidence quote>", ' +
            '"evidenceQuotes": ["<2-4 snippets copied EXACTLY, character-for-character, from the search results>"]}\n\n' +
            "HARD RULES:\n" +
            "- Use ONLY text present in the search results — no invented numbers, no outside knowledge, no paraphrased quotes.\n" +
            "- Every number and quote must be findable in the provided text.\n" +
            "- If the results do NOT contain real earnings-call / concall coverage for this company, return {} — never guess.",
        },
      ],
      temperature: 0.1,
      thinking: { type: "disabled" },
    });
    const raw = completion.choices[0]?.message?.content ?? "";
    const objMatch = raw.match(/\{[\s\S]*\}/);
    if (!objMatch) return null;
    const parsed: unknown = JSON.parse(objMatch[0]);
    if (parsed == null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    if (Object.keys(record).length === 0) return null;
    return record as ConcallExtraction;
  } catch (err) {
    console.error("[concall-sweep] LLM extraction failed:", (err as Error).message?.slice(0, 120));
    return null;
  }
}

export interface ConcallSweepResult {
  ok: boolean;
  tickersScanned: number;
  transcriptsWritten: number;

  skipped: string[];

  notes: string[];
}

const CONCALL_GLOBAL = globalThis as typeof globalThis & {
  __ccConcallSweepInFlight?: Promise<ConcallSweepResult> | null;
};

async function defaultTickers(): Promise<{ tickers: string[]; namesByTicker: Map<string, string> }> {
  const [watchItems, holdings] = await Promise.all([
    db.watchlistItem.findMany({ where: { kind: "STOCK" }, select: { ticker: true, name: true } }),
    db.holding.findMany({ select: { company: { select: { ticker: true, name: true } } } }),
  ]);
  const namesByTicker = new Map<string, string>();
  const tickers: string[] = [];
  const add = (ticker: string | null | undefined, name: string | null | undefined) => {
    const t = (ticker ?? "").trim().toUpperCase();
    if (!t || tickers.includes(t)) return;
    tickers.push(t);
    const n = (name ?? "").trim();
    if (n.length > 0 && !namesByTicker.has(t)) namesByTicker.set(t, n);
  };
  for (const w of watchItems) add(w.ticker, w.name);
  for (const h of holdings) add(h.company.ticker, h.company.name);
  return { tickers, namesByTicker };
}

export async function sweepConcallTranscripts(options?: {
  tickers?: string[];
  limit?: number;
}): Promise<ConcallSweepResult> {
  if (CONCALL_GLOBAL.__ccConcallSweepInFlight) return CONCALL_GLOBAL.__ccConcallSweepInFlight;
  const run = (async (): Promise<ConcallSweepResult> => {
    const result: ConcallSweepResult = { ok: true, tickersScanned: 0, transcriptsWritten: 0, skipped: [], notes: [] };
    try {

      let requested: string[] = [];
      let namesByTicker = new Map<string, string>();
      if (options?.tickers != null && options.tickers.length > 0) {
        requested = options.tickers.map((t) => t.trim().toUpperCase()).filter((t) => t.length > 0);
      } else {
        const d = await defaultTickers();
        requested = d.tickers;
        namesByTicker = d.namesByTicker;
        const cap = options?.limit != null && options.limit > 0 ? options.limit : DEFAULT_TICKER_LIMIT;
        if (requested.length > cap) {
          requested = requested.slice(0, cap);
          result.notes.push(`default ticker list capped at ${cap} (watchlist ∪ holdings order kept)`);
        }
      }
      const tickers = [...new Set(requested)];
      if (tickers.length === 0) {
        result.notes.push("no tickers to scan (empty watchlist + holdings — add a company first)");
        return result;
      }
      const companies =
        tickers.length > 0
          ? await db.company.findMany({ where: { ticker: { in: tickers } }, select: { id: true, ticker: true, name: true } })
          : [];
      const companyByTicker = new Map(companies.map((c) => [c.ticker, c]));
      const targetQuarter = latestLikelyQuarterLabel();

      for (let i = 0; i < tickers.length; i++) {
        const ticker = tickers[i]!;
        result.tickersScanned++;
        try {
          const company = companyByTicker.get(ticker);
          const companyName = (company?.name ?? namesByTicker.get(ticker) ?? "").trim() || ticker;

          const qScoped = `${ticker} ${companyName} latest earnings call transcript highlights India site:alphastreet.com`;
          const qOpen = `${companyName} ${targetQuarter} concall transcript key points management commentary India`;
          const hitsScoped = await webSearch(qScoped);
          if (hitsScoped.length > 0) await gapSleep();
          const hitsOpen = await webSearch(qOpen, SEARCH_NUM, RECENCY_DAYS);
          const hits = dedupeSearchHits([...hitsScoped, ...hitsOpen]);
          if (hits.length === 0) {
            result.skipped.push(`${ticker}: no search results surfaced (AI key missing or nothing indexed)`);
            continue;
          }
          const rawText = hits.map((h) => `${h.name} ${h.snippet}`).join("\n");
          const rawLengthChars = rawText.length;

          const detected = detectQuarterLabels(rawText);
          if (detected.length === 0) {
            result.skipped.push(`${ticker}: no current-quarter transcript surfaced`);
            continue;
          }
          const freshest = freshestQuarterLabel(detected) ?? targetQuarter;

          const extracted = await llmExtractConcall(ticker, companyName, hits, freshest);
          if (extracted == null) {
            result.skipped.push(`${ticker}: LLM extraction failed or honestly returned no transcript (see server log)`);
            continue;
          }

          const quarterLabel = typeof extracted.quarterLabel === "string" ? normalizeQuarterLabel(extracted.quarterLabel) : null;
          if (quarterLabel == null) {
            result.skipped.push(`${ticker}: extraction carried no valid Q[1-4] FY20xx / H[12] FYxx quarter label — nothing written`);
            continue;
          }
          const summary = typeof extracted.summary === "string" ? extracted.summary.trim() : "";
          if (summary.length < SUMMARY_MIN_CHARS || summary.length > SUMMARY_MAX_CHARS) {
            result.skipped.push(
              `${ticker}: summary length ${summary.length} outside ${SUMMARY_MIN_CHARS}..${SUMMARY_MAX_CHARS} chars — nothing written`,
            );
            continue;
          }
          const evidenceQuotes = Array.isArray(extracted.evidenceQuotes)
            ? extracted.evidenceQuotes
                .filter((q): q is string => typeof q === "string" && q.trim().length >= 12)
                .map((q) => q.trim().slice(0, 600))
            : [];
          const tickerLower = ticker.toLowerCase();
          const companyNameLower = companyName.toLowerCase();
          const nameInEvidence = evidenceQuotes.some((q) => {
            const low = q.toLowerCase();
            return low.includes(tickerLower) || (companyNameLower.length >= 3 && low.includes(companyNameLower));
          });
          if (!nameInEvidence) {
            result.skipped.push(
              `${ticker}: ticker/company name not found in any evidence quote — extraction not trusted, nothing written`,
            );
            continue;
          }

          const toneNote =
            typeof extracted.toneNote === "string" && extracted.toneNote.trim().length > 0
              ? extracted.toneNote.trim().slice(0, 500)
              : null;
          const heldOnKey = validDateKey(typeof extracted.heldOnIso === "string" ? extracted.heldOnIso : null);
          const claimedUrl = typeof extracted.sourceUrl === "string" ? extracted.sourceUrl.trim() : "";
          const sourceUrl = /^https?:\/\//i.test(claimedUrl) ? claimedUrl : preferredSourceUrl(hits);
          const sourceName = sourceNameFromUrl(sourceUrl);

          const rawLower = rawText.toLowerCase();
          const quarterInText = quarterVariants(quarterLabel).some((v) => rawLower.includes(v));
          const dateInText = heldOnKey != null && rawLower.includes(heldOnKey.toLowerCase());
          const croreClaim = firstCroreFigure(summary);
          const croreClaimOk = croreClaim == null || valueAppearsInText(croreClaim, rawText).pass;
          const verified = (quarterInText || dateInText) && croreClaimOk;

          await db.concallTranscript.upsert({
            where: { ticker_quarterLabel_sourceName: { ticker, quarterLabel, sourceName } },
            create: {
              ticker,
              companyId: company?.id ?? null,
              quarterLabel,
              heldOnKey,
              sourceName,
              sourceUrl,
              summary,
              toneNote,
              rawLengthChars,
              verified,
            },
            update: {
              companyId: company?.id ?? null,
              heldOnKey,
              sourceUrl,
              summary,
              toneNote,
              rawLengthChars,
              verified,
            },
          });
          result.transcriptsWritten++;
          result.notes.push(
            `${ticker} ${quarterLabel} (${sourceName}): ${verified ? "verified — quarter/date figure literally present in the source text" : "single-source unverified"}`,
          );

          await logVerificationRowForKind(
            "concall-transcript",
            {
              entityKey: `${ticker} | ${quarterLabel} | ${sourceName}`,
              verdict: verified ? "VERIFIED" : "UNVERIFIED",
              reason: verified
                ? "single-source literal-evidence gate passed — the quarter/date figure (and any ₹-crore claim) literally appears in the search text"
                : "single-source unverified — the quarter/date figure could not be literally located in the search text",
              values: { quarterLabel, heldOnKey, sourceUrl, rawLengthChars, evidenceQuotes: evidenceQuotes.length },
            },
            "[concall-sweep]",
          );
        } catch (err) {
          result.skipped.push(`${ticker}: item failed — ${(err as Error).message?.slice(0, 140) ?? "unknown error"}`);
        }
        if (i < tickers.length - 1) await gapSleep();
      }
    } catch (err) {
      result.ok = false;
      result.notes.push(`sweep aborted: ${(err as Error).message?.slice(0, 160) ?? "unknown error"}`);
    }
    return result;
  })();
  CONCALL_GLOBAL.__ccConcallSweepInFlight = run;
  try {
    return await run;
  } finally {
    if (CONCALL_GLOBAL.__ccConcallSweepInFlight === run) CONCALL_GLOBAL.__ccConcallSweepInFlight = null;
  }
}

const CONCALL_SLOT: SlotSchedulerSpec = {
  label: "concall-sweep",
  slotMinutesIst: 21 * 60 + 15,
  windowMinutes: 120,
  tickMs: 15 * 60_000,
  bootGraceMs: 480_000,
  job: async () => {
    const res = await sweepConcallTranscripts();
    return {
      ok: res.ok,
      summary: `${res.tickersScanned} ticker(s) scanned · ${res.transcriptsWritten} transcript(s) written${res.skipped.length > 0 ? ` · ${res.skipped.length} skipped` : ""}${res.notes.length > 0 ? ` · ${res.notes[0]}` : ""}`,
    };
  },
};

export function ensureConcallScheduler(): void {
  armSlotScheduler(CONCALL_SLOT);
}

export function getConcallSchedule(): ReturnType<typeof slotSchedulerInfo> {
  return slotSchedulerInfo(CONCALL_SLOT);
}
