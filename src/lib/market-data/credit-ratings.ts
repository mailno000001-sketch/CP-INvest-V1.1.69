import { aiClient, sdkWebSearch, isAiNotConfigured, type SearchHit } from "@/lib/ai/universal";
import { istDateKey } from "./market-indicators";
import { db } from "@/lib/db";

export type RatingAction = "ASSIGN" | "UPGRADE" | "DOWNGRADE" | "WATCH" | "REAFFIRM" | "UNKNOWN";

const RATING_ACTIONS: readonly RatingAction[] = ["ASSIGN", "UPGRADE", "DOWNGRADE", "WATCH", "REAFFIRM", "UNKNOWN"];

export type RatingAgency = "CRISIL" | "ICRA" | "CARE" | "INDIA RATINGS" | "ACUITE" | "OTHER";

const AGENCY_ALIASES: Array<{ re: RegExp; canonical: RatingAgency }> = [
  { re: /crisil/i, canonical: "CRISIL" },
  { re: /icra/i, canonical: "ICRA" },
  { re: /\bcare\b|care\s*edge|care\s*ratings/i, canonical: "CARE" },
  { re: /india\s*ratings|india\s*ratings\s*and\s*research/i, canonical: "INDIA RATINGS" },
  { re: /acuit[eé]/i, canonical: "ACUITE" },

  { re: /smera|brickwork|infomerics|moody'?s|standard\s*&?\s*poor|s\s*&\s*p|\bsp\s*global\b|fitch/i, canonical: "OTHER" },
];

export function canonicalAgency(raw: string): RatingAgency | null {
  const s = (raw ?? "").trim();
  if (!s || s.length > 60) return null;
  for (const { re, canonical } of AGENCY_ALIASES) {
    if (re.test(s)) return canonical;
  }
  return null;
}

const RATING_RE =
  /^(?:AAA|AA[+-]?|A[+-]?|BBB[+-]?|BB[+-]?|B[+-]?|C|D|A[1-5][+-]?|WR)(?:\s*\([^)]{1,80}\))?$/;

export function isPlausibleRating(raw: string): boolean {
  const s = (raw ?? "").trim().toUpperCase();
  return s.length > 0 && s.length <= 100 && RATING_RE.test(s);
}

const LEADING_GRADE_RE =
  /^(?:AAA|AA[+-]?|A[+-]?|BBB[+-]?|BB[+-]?|B[+-]?|C|D|A[1-5][+-]?|WR)(?=$|[\s(])/

export function extractLeadingGrade(raw: string): { rating: string; rest: string | null } | null {
  const s = (raw ?? "").trim();
  if (!s || s.length > 100) return null;
  const m = s.toUpperCase().match(LEADING_GRADE_RE);
  if (!m) return null;
  const rest = s
    .slice(m[0].length)
    .trim()
    .replace(/^[(),.:;\s-]+/, "")
    .replace(/[()\s]+$/, "");
  return { rating: m[0], rest: rest ? rest.slice(0, 80) : null };
}

export interface NormalizedRating {

  base: string;

  parenthetical: string | null;
}

export function normalizeRating(raw: string): NormalizedRating | null {
  if (!isPlausibleRating(raw)) return null;
  const s = raw.trim().toUpperCase();
  const m = s.match(/^(AAA|AA[+-]?|A[+-]?|BBB[+-]?|BB[+-]?|B[+-]?|C|D|A[1-5][+-]?|WR)(?:\s*\(([^)]{1,80})\))?$/);
  if (!m) return null;
  return { base: m[1]!, parenthetical: m[2] ? m[2].trim() : null };
}

const LONG_TERM_RANK: Record<string, number> = {
  AAA: 100, "AA+": 92, AA: 90, "AA-": 88, "A+": 82, A: 80, "A-": 78,
  "BBB+": 72, BBB: 70, "BBB-": 68, "BB+": 62, BB: 60, "BB-": 58,
  "B+": 52, B: 50, "B-": 48, C: 40, D: 20,
};
const SHORT_TERM_RANK: Record<string, number> = { "A1+": 15, A1: 14, "A2+": 13, A2: 12, A3: 11, A4: 10, A5: 9 };

export function ratingRank(base: string): number | null {
  if (base in LONG_TERM_RANK) return LONG_TERM_RANK[base]!;
  if (base in SHORT_TERM_RANK) return SHORT_TERM_RANK[base]!;
  return null;
}

function ratingScale(base: string): "LONG" | "SHORT" | null {
  if (base in LONG_TERM_RANK) return "LONG";
  if (base in SHORT_TERM_RANK) return "SHORT";
  return null;
}

const RATING_ACTION_KIND_TO_SNAPSHOT: Record<string, RatingAction> = {
  DOWNGRADE: "DOWNGRADE",
  UPGRADE: "UPGRADE",
  RETAIN: "REAFFIRM",
  WATCH: "WATCH",
  WITHDRAW: "UNKNOWN",
};

const baseFetchFail = (t: string): CreditRatingFetchResult => ({ ok: false, status: "error", ticker: t });

interface RatingActionRowInput {
  ticker: string;
  agency: string;
  action: string;
  rating: string;
  outlook?: string | null;
  dateKey: string;
  sourceUrl?: string | null;
  rationale?: string | null;
}

async function deterministicRatingRow(t: string): Promise<CreditRatingFetchResult | null> {
  let rows: RatingActionRowInput[];
  try {
    rows = (await db.ratingActionRow.findMany({
      where: { ticker: t },
      orderBy: { dateKey: "desc" },
      take: 20,
    })) as RatingActionRowInput[];
  } catch {
    return null;
  }
  if (!Array.isArray(rows) || rows.length === 0) return null;

  const now = Date.now();
  for (const row of rows) {

    const agency = canonicalAgency(row.agency ?? "");
    if (agency == null) continue;
    const rating = (row.rating ?? "").trim().slice(0, 100);
    if (!rating || !isPlausibleRating(rating)) continue;
    const action = RATING_ACTION_KIND_TO_SNAPSHOT[(row.action ?? "").toUpperCase()] ?? "UNKNOWN";
    const dateMs = Date.parse(row.dateKey ?? "");
    if (!Number.isFinite(dateMs)) continue;
    if (dateMs > now + RATING_DATE_FUTURE_SLACK_MS) continue;
    if (dateMs < now - RATING_DATE_MAX_AGE_MS) continue;
    if (!row.sourceUrl) continue;

    try {
      const ratingDate = new Date(dateMs);
      const existing = await db.creditRatingSnapshot.findFirst({ where: { ticker: t, agency, ratingDate } });
      if (existing) {
        return {
          ok: true,
          status: "duplicate",
          ticker: t,
          row: {
            agency: existing.agency,
            rating: existing.rating,
            action: existing.action,
            ratingDate: existing.ratingDate ? existing.ratingDate.toISOString() : null,
            note: existing.note,
            sourceUrl: existing.sourceUrl,
            createdAt: existing.createdAt.toISOString(),
          },
          reason: "This rating action is already on record (same agency + date) — nothing re-written.",
        };
      }
      const outlookSuffix = row.outlook ? ` · outlook ${row.outlook.toUpperCase()}` : "";
      const created = await db.creditRatingSnapshot.create({
        data: {
          ticker: t,
          agency,
          rating,
          action,
          ratingDate,
          note:
            (row.rationale ? row.rationale.trim().slice(0, 300) : null) ??
            (action === "UNKNOWN" && (row.action ?? "").toUpperCase() === "WITHDRAW" ? "Rating withdrawn" : null),
          sourceUrl: row.sourceUrl,
        },
      });
      return {
        ok: true,
        status: "stored",
        ticker: t,
        row: {
          agency: created.agency,
          rating: created.rating,
          action: created.action,
          ratingDate: created.ratingDate ? created.ratingDate.toISOString() : null,
          note: created.note ? `${created.note}${outlookSuffix}`.slice(0, 300) : outlookSuffix ? outlookSuffix.slice(3) : null,
          sourceUrl: created.sourceUrl,
          createdAt: created.createdAt.toISOString(),
        },
        reason: "Stored from the deterministic rating-action lane (official BSE/agency feeds, zero AI) — the AI search runs only as the fallback when this table holds nothing for the company.",
      };
    } catch (err) {
      return { ...baseFetchFail(t), reason: `persist failed: ${(err as Error).message?.slice(0, 140)}` };
    }
  }
  return null;
}

const SEARCH_NUM = 10;
const SEARCH_RECENCY_DAYS = 180;

const RATING_DATE_MAX_AGE_MS = 1095 * 86_400_000;
const RATING_DATE_FUTURE_SLACK_MS = 2 * 86_400_000;

export interface CreditRatingEcho {
  agency: string;
  rating: string;
  action: string;
  ratingDate: string | null;
  note: string | null;
  sourceUrl: string | null;
  createdAt: string;
}

export interface CreditRatingFetchResult {
  ok: boolean;
  status:
    | "stored"
    | "duplicate"
    | "no-search-results"
    | "no-rating-found"
    | "rejected"
    | "ai-not-configured"
    | "error";
  ticker: string;
  row?: CreditRatingEcho;

  reason?: string;
}

interface LlmRatingExtraction {
  found?: boolean;
  agency?: string;
  rating?: string;
  action?: string;
  ratingDate?: string;
  note?: string;
  sourceIdx?: number;
}

async function llmExtractRating(hits: SearchHit[]): Promise<LlmRatingExtraction | null> {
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
          "You extract credit-rating actions for Indian listed companies from news headlines and rating-agency press releases. " +
          "Use ONLY the provided text — never invent agencies, grades, dates or rationales. Respond with STRICT JSON only, no markdown fences.",
      },
      {
        role: "user",
        content:
          `Company: (the target company — items about OTHER companies are irrelevant)\nItems (JSON):\n${payload}\n\n` +
          "Find the SINGLE MOST RECENT credit-rating action on the TARGET company by an Indian rating agency (CRISIL, ICRA, CARE, India Ratings, Acuité…). Return ONE JSON object:\n" +
          '{"found": true, "agency": "<agency name as written>", "rating": "<the grade token ONLY, e.g. AA+ or BBB- or A1+ — no outlook words, no sentences; an optional bracketed note like (downgraded from A-) is allowed>", ' +
          '"action": "ASSIGN"|"UPGRADE"|"DOWNGRADE"|"WATCH"|"REAFFIRM"|"UNKNOWN", "ratingDate": "YYYY-MM-DD", ' +
          '"note": "<one-line rationale/amount if stated, else null>", "sourceIdx": <index of the item the fact came from>}\n' +
          "Rules: rating must START with the grade exactly as written — outlook words like 'stable' belong in note, never in rating. " +
          "ratingDate: the date the agency acted as written (use the item date when the text carries no explicit date). " +
          "action: ASSIGN for a first-time rating, UPGRADE/DOWNGRADE for a change, WATCH for credit watch / outlook revision to watch, REAFFIRM for a maintained rating, UNKNOWN when unclear. " +
          "If NO item reports a rating action on the target company, return {\"found\": false}.",
      },
    ],
    temperature: 0.1,
    thinking: { type: "disabled" },
  });
  const raw = completion.choices[0]?.message?.content ?? "";
  const objMatch = raw.match(/\{[\s\S]*\}/);
  if (!objMatch) return null;
  return JSON.parse(objMatch[0]) as LlmRatingExtraction;
}

async function logRejection(
  ticker: string,
  reason: string,
  values: Record<string, unknown>,
): Promise<void> {
  try {
    await db.verificationLog.create({
      data: {
        entityKind: "credit-rating",
        entityKey: ticker.slice(0, 180),
        field: "rating",
        verdict: "REJECTED",
        reason: reason.slice(0, 400),
        valuesJson: JSON.stringify(values).slice(0, 900),
      },
    });
  } catch (err) {
    console.warn("[credit-rating] rejection log write failed:", (err as Error).message?.slice(0, 120));
  }
}

export async function fetchCreditRating(ticker: string, companyName: string): Promise<CreditRatingFetchResult> {
  const t = ticker.trim().toUpperCase();
  const q = (companyName || t).replace(/\s*\(.*\)\s*/g, " ").trim() || t;
  const base: CreditRatingFetchResult = { ok: false, status: "error", ticker: t };

  const deterministic = await deterministicRatingRow(t);
  if (deterministic) return deterministic;

  let hits: SearchHit[];
  try {
    hits = await sdkWebSearch(`${q} credit rating CRISIL ICRA CARE upgrade downgrade ${istDateKey(new Date()).slice(0, 4)}`, SEARCH_NUM, SEARCH_RECENCY_DAYS, {
      tag: "[credit-rating]",
    });
  } catch (err) {
    if (isAiNotConfigured(err)) {
      return { ...base, status: "ai-not-configured", reason: "AI service not configured — paste any provider's key in Settings → AI API key to search rating actions." };
    }
    return { ...base, reason: `search failed: ${(err as Error).message?.slice(0, 140)}` };
  }
  hits = hits.filter((h) => h.url);
  if (!hits.length) {
    return { ...base, status: "no-search-results", reason: `No search results for "${q}" credit rating (possibly rate-limited — retry in a moment).` };
  }

  let ex: LlmRatingExtraction | null;
  try {
    ex = await llmExtractRating(hits);
  } catch (err) {
    if (isAiNotConfigured(err)) {
      return { ...base, status: "ai-not-configured", reason: "AI service not configured — paste any provider's key in Settings → AI API key to search rating actions." };
    }
    return { ...base, reason: `LLM extraction failed: ${(err as Error).message?.slice(0, 140)}` };
  }
  if (!ex || ex.found === false) {
    return { ...base, status: "no-rating-found", reason: `No credit-rating action found for ${q} in the latest search results.` };
  }

  const gate = (reason: string): CreditRatingFetchResult => {
    void logRejection(t, reason, { agency: ex?.agency ?? null, rating: ex?.rating ?? null, action: ex?.action ?? null, ratingDate: ex?.ratingDate ?? null });
    return { ...base, status: "rejected", reason };
  };

  const agency = typeof ex.agency === "string" ? canonicalAgency(ex.agency) : null;
  if (agency == null) return gate(`agency "${ex.agency}" is not a known rating agency`);

  if (typeof ex.rating !== "string" || !ex.rating.trim()) {
    return gate(`rating "${ex.rating}" is missing`);
  }

  let rating = ex.rating.trim().slice(0, 100);
  let ratingSuffix: string | null = null;
  if (!isPlausibleRating(rating)) {
    const led = extractLeadingGrade(rating);
    if (!led) {
      return gate(`rating "${ex.rating}" does not match the Indian grade pattern (AAA/AA+/A1+/BBB-/… with optional parenthetical)`);
    }
    rating = led.rating;
    ratingSuffix = led.rest;
  }

  const action = RATING_ACTIONS.includes((ex.action ?? "") as RatingAction) ? ((ex.action ?? "") as RatingAction) : null;
  if (action == null) return gate(`action "${ex.action}" is not one of ${RATING_ACTIONS.join(" / ")}`);

  const dateMs = typeof ex.ratingDate === "string" ? Date.parse(ex.ratingDate) : Number.NaN;
  if (!Number.isFinite(dateMs)) return gate(`ratingDate "${ex.ratingDate}" is not a parseable date`);
  const now = Date.now();
  if (dateMs > now + RATING_DATE_FUTURE_SLACK_MS) return gate(`ratingDate ${ex.ratingDate} is in the future`);

  if (dateMs < now - RATING_DATE_MAX_AGE_MS) {
    return {
      ...base,
      status: "no-rating-found",
      reason: `The only rating action found is dated ${ex.ratingDate} — older than the 3-year watch window. Nothing stored (the search asks for recent actions; older history may exist on the agency sites).`,
    };
  }

  const srcIdx = typeof ex.sourceIdx === "number" && Number.isInteger(ex.sourceIdx) ? ex.sourceIdx : -1;
  const sourceHit = srcIdx >= 0 && srcIdx < hits.length ? hits[srcIdx] : null;
  if (!sourceHit) return gate(`sourceIdx ${ex.sourceIdx} does not point at a real search hit — no verifiable source URL`);

  try {
    const ratingDate = new Date(dateMs);
    const existing = await db.creditRatingSnapshot.findFirst({
      where: { ticker: t, agency, ratingDate },
    });
    if (existing) {
      return {
        ok: true,
        status: "duplicate",
        ticker: t,
        row: {
          agency: existing.agency,
          rating: existing.rating,
          action: existing.action,
          ratingDate: existing.ratingDate ? existing.ratingDate.toISOString() : null,
          note: existing.note,
          sourceUrl: existing.sourceUrl,
          createdAt: existing.createdAt.toISOString(),
        },
        reason: "This rating action is already on record (same agency + date) — nothing re-written.",
      };
    }
    const created = await db.creditRatingSnapshot.create({
      data: {
        ticker: t,
        agency,
        rating: rating.slice(0, 100),
        action,
        ratingDate,
        note:
          typeof ex.note === "string" && ex.note.trim()
            ? ex.note.trim().slice(0, 300)
            : ratingSuffix
              ? `Outlook/context: ${ratingSuffix}`.slice(0, 300)
              : null,
        sourceUrl: sourceHit.url,
      },
    });
    return {
      ok: true,
      status: "stored",
      ticker: t,
      row: {
        agency: created.agency,
        rating: created.rating,
        action: created.action,
        ratingDate: created.ratingDate ? created.ratingDate.toISOString() : null,
        note: created.note,
        sourceUrl: created.sourceUrl,
        createdAt: created.createdAt.toISOString(),
      },
    };
  } catch (err) {
    return { ...base, reason: `persist failed: ${(err as Error).message?.slice(0, 140)}` };
  }
}

export interface RatingRowInput {
  agency: string;
  rating: string;
  action: string;
  ratingDate: Date | string | null;
  createdAt: Date | string;
}

export interface RatingChange {
  latest: RatingRowInput | null;
  previous: RatingRowInput | null;
  direction: "UPGRADE" | "DOWNGRADE" | "STABLE" | "UNKNOWN";

  daysSince: number | null;
}

export function detectRatingChange(rows: RatingRowInput[], nowMs: number = Date.now()): RatingChange {
  if (!rows.length) return { latest: null, previous: null, direction: "UNKNOWN", daysSince: null };
  const ms = (d: Date | string | null): number | null => {
    if (d == null) return null;
    const v = d instanceof Date ? d.getTime() : Date.parse(d);
    return Number.isFinite(v) ? v : null;
  };
  const ordered = [...rows].sort((a, b) => {
    const am = ms(a.ratingDate) ?? ms(a.createdAt) ?? 0;
    const bm = ms(b.ratingDate) ?? ms(b.createdAt) ?? 0;
    return bm - am;
  });
  const latest = ordered[0]!;
  const previous = ordered[1] ?? null;

  let direction: RatingChange["direction"] = "UNKNOWN";
  if (previous) {
    const ln = normalizeRating(latest.rating);
    const pn = normalizeRating(previous.rating);
    if (ln && pn) {
      const lr = ratingRank(ln.base);
      const pr = ratingRank(pn.base);

      if (lr != null && pr != null && ratingScale(ln.base) === ratingScale(pn.base)) {
        direction = lr > pr ? "UPGRADE" : lr < pr ? "DOWNGRADE" : "STABLE";
      } else if (latest.action === "UPGRADE" || latest.action === "DOWNGRADE" || latest.action === "REAFFIRM") {

        direction = latest.action === "UPGRADE" ? "UPGRADE" : latest.action === "DOWNGRADE" ? "DOWNGRADE" : "STABLE";
      }
    }
  }

  const latestMs = ms(latest.ratingDate);
  const daysSince = latestMs != null ? Math.floor((nowMs - latestMs) / 86_400_000) : null;
  return { latest, previous, direction, daysSince };
}
