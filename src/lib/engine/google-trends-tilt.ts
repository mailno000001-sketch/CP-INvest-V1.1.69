import { parseStrictDateKeyMs } from "../date-key";

export interface TrendDayObs {

  dateKey: string;

  queries: string[];
}

export interface TrendsTiltResult {

  tilt: number | null;
  verdict: string;

  recentDays: number;
  priorDays: number;

  matchedQueries: string[];
  sampleCount: number;
  notes: string[];
}

export const TRENDS_WINDOW_DAYS = 60;

export const TRENDS_STEP = 0.25;

export const TRENDS_TILT_CAP = 0.75;

export const TRENDS_MIN_HIT_DAYS = 2;

const MS_PER_DAY = 86_400_000;

const parseDateKeyMs = parseStrictDateKeyMs;

function nameWordsOf(companyName: string): string[] {
  return companyName
    .toLowerCase()
    .replace(/\(.*?\)/g, " ")
    .split(/[^a-z0-9&]+/)
    .filter((w) => w.length >= 4);
}

export function googleTrendsTilt(
  companyName: string,
  days: ReadonlyArray<TrendDayObs>,
  asOfKey: string,
): TrendsTiltResult {
  const notes: string[] = [
    "retail attention is froth-adjacent — a heavily-trending name near its highs is crowd excitement, and crowds exit as fast as they enter (the tilt is capped ±0.75 for exactly this reason)",
    "no Granger gate runs here by design: presence is a sparse 0/1 daily dummy and an F-test on ~2 effective events is noise dressed as a gate — the honest gate is the presence floor",
  ];

  const words = nameWordsOf(companyName);
  if (words.length === 0) {
    notes.push(`the company name "${companyName}" carries no word of ≥ 4 characters — nothing matchable`);
    return { tilt: null, verdict: "ABSTAIN — the company name carries no matchable word; the retail-interest read cannot run.", recentDays: 0, priorDays: 0, matchedQueries: [], sampleCount: 0, notes };
  }

  const asOfMs = parseDateKeyMs(asOfKey);
  if (asOfMs === null) {
    notes.push(`the as-of key "${asOfKey}" is not a valid YYYY-MM-DD calendar date — no window could be established`);
    return { tilt: null, verdict: `ABSTAIN — as-of key "${asOfKey}" is not a valid YYYY-MM-DD date; the ${TRENDS_WINDOW_DAYS}-day attention window cannot be formed.`, recentDays: 0, priorDays: 0, matchedQueries: [], sampleCount: 0, notes };
  }

  const recentStartMs = asOfMs - (TRENDS_WINDOW_DAYS / 2) * MS_PER_DAY;
  const priorStartMs = asOfMs - TRENDS_WINDOW_DAYS * MS_PER_DAY;
  let droppedDate = 0;
  let future = 0;
  let outside = 0;
  let recentDays = 0;
  let priorDays = 0;
  const matchedQueries: string[] = [];

  for (const day of days) {
    const ms = parseDateKeyMs(day?.dateKey ?? "");
    if (ms === null) {
      droppedDate++;
      continue;
    }
    if (ms > asOfMs) {
      future++;
      continue;
    }
    if (ms < priorStartMs) {
      outside++;
      continue;
    }
    const hit = (Array.isArray(day.queries) ? day.queries : []).some((q) => {
      const hay = String(q ?? "").toLowerCase();
      return words.some((w) => hay.includes(w));
    });
    if (!hit) continue;
    if (ms >= recentStartMs) recentDays++;
    else priorDays++;
    for (const q of Array.isArray(day.queries) ? day.queries : []) {
      const hay = String(q ?? "").toLowerCase();
      if (words.some((w) => hay.includes(w)) && !matchedQueries.includes(q)) matchedQueries.push(String(q).slice(0, 120));
    }
  }

  if (droppedDate > 0) notes.push(`${droppedDate} day-row(s) had an unparseable dateKey and were dropped entirely`);
  if (future > 0) notes.push(`${future} day-row(s) are dated after the as-of date and were excluded — no look-ahead`);
  if (outside > 0) notes.push(`${outside} day-row(s) predate the ${TRENDS_WINDOW_DAYS}-day window and carry zero weight`);

  const sampleCount = recentDays + priorDays;
  if (sampleCount < TRENDS_MIN_HIT_DAYS) {
    notes.push(`presence floor: the company trended on only ${sampleCount} of the last ${TRENDS_WINDOW_DAYS} days (< ${TRENDS_MIN_HIT_DAYS}) — no attention story to read`);
    return {
      tilt: null,
      verdict: `ABSTAIN — "${companyName}" does not appear in India's stored trending searches often enough (${sampleCount} day(s) in the last ${TRENDS_WINDOW_DAYS}, floor ${TRENDS_MIN_HIT_DAYS}); no retail-attention tilt is invented from silence.`,
      recentDays,
      priorDays,
      matchedQueries: matchedQueries.slice(0, 8),
      sampleCount,
      notes,
    };
  }

  const raw = (recentDays - priorDays) * TRENDS_STEP;
  const tilt = Math.max(-TRENDS_TILT_CAP, Math.min(TRENDS_TILT_CAP, raw));
  const headline =
    tilt > 0
      ? `RETAIL ATTENTION RISING +${tilt.toFixed(2)} — "${companyName}" trended on ${recentDays} of the last 30 days vs ${priorDays} in the 30 before`
      : tilt < 0
        ? `RETAIL ATTENTION FADING ${tilt.toFixed(2)} — "${companyName}" trended on only ${recentDays} of the last 30 days vs ${priorDays} in the 30 before`
        : `RETAIL ATTENTION STEADY 0.00 — "${companyName}" trended ${recentDays} day(s) in each 30-day half of the window`;

  const verdict =
    `${headline} (${matchedQueries.slice(0, 3).map((q) => `"${q}"`).join(", ") || "queries matched by the name-word law"}; Google Trends India daily top-20 RSS, ${TRENDS_WINDOW_DAYS}-day look-back, presence floor ${TRENDS_MIN_HIT_DAYS} day(s)). Each net day of momentum × ${TRENDS_STEP}, capped ±${TRENDS_TILT_CAP}.`;

  return { tilt, verdict, recentDays, priorDays, matchedQueries: matchedQueries.slice(0, 8), sampleCount, notes };
}
