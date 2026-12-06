import { collectCroreFigures } from "@/lib/market-data/order-tracker";
import { parseStrictDateKeyMs } from "../date-key";

export interface ConcallTranscriptObs {
  ticker: string;

  quarterLabel: string;

  heldOnKey: string | null;

  summary: string;

  toneNote: string | null;
  sourceName: string;
}

export interface GuidanceRead {
  quarterLabel: string;
  heldOnKey: string | null;
  sourceName: string;
  classification: "POSITIVE" | "NEGATIVE" | "NEUTRAL";

  matchedPhrases: Array<{ phrase: string; polarity: "positive" | "negative" }>;

  croreFigures: number[];

  growthPcts: number[];
}

export interface ConcallGuidanceResult {

  rows: GuidanceRead[];

  latest: GuidanceRead | null;

  tilt: number | null;
  verdict: string;
  sampleCount: number;
  notes: string[];
}

export const GUIDANCE_WINDOW_DAYS = 456;

export const GUIDANCE_TILT_UNIT = 0.75;

const POSITIVE_PATTERNS: RegExp[] = [
  /\bwe (?:expect|target|aim|anticipate|foresee)\b[^.]{0,80}?\b(?:growth|increase|expansion|improvement|stronger|higher|recovery|uptick)\b/i,
  /\bwe (?:are|remain) confident\b/i,
  /\bguidance of\b/i,
  /\b(?:we )?maintain (?:our )?guidance\b/i,
  /\b(?:strong|positive|robust|healthy|improving) outlook\b/i,
  /\boutlook (?:is|remains) (?:strong|positive|robust|healthy|improving)\b/i,
  /\b(?:revenue |earnings |profit |volume )?growth of [+-]?\d+(?:\.\d+)?\s?%/i,
  /\bgrow(?:ing)? by [+-]?\d+(?:\.\d+)?\s?%/i,
  /\bcapex of [^.;]{0,40}?(?:₹|rs\.?|inr)\s?[\d,.]+\s?(?:cr|crore)/i,
  /\bwe expect\b[^.]{0,80}?\b(?:to (?:grow|expand|increase|improve|deliver))\b/i,
];

const NEGATIVE_PATTERNS: RegExp[] = [
  /\bguidance (?:cut|reduced|lowered|withdrawn)\b/i,
  /\b(?:cut|lower|reduce|withdraw) (?:our )?guidance\b/i,
  /\bwe (?:expect|anticipate|foresee)\b[^.]{0,80}?\b(?:decline|fall|drop|de-?growth|contraction|weakness|slower|moderation)\b/i,
  /\bheadwinds?\b[^.]{0,60}?\b(?:margin|demand|growth|revenue|profit)\b/i,
  /\b(?:margin|demand|growth|revenue|profit)s? (?:are )?(?:under pressure|compress(?:ing|ed)?)\b/i,
  /\bchallenging (?:environment|macro?s?|demand|conditions?|operating)\b/i,
  /\bslowdown\b/i,
  /\bde-?growth\b/i,
  /\b(?:we expect|expecting) (?:a )?(?:weak|soft|subdued|tepid)\b/i,
];

const GROWTH_PCT_RE = /(?:growth of|grow(?:ing)? by|growth rate of)\s+([+-]?\d+(?:\.\d+)?)\s?%/gi;

const CAPEX_CR_RE = /capex of\s+(?:₹|rs\.?|inr)\s?([\d,.]+)\s?(?:cr|crore)s?/gi;

const parseDateKey = parseStrictDateKeyMs;

function msToDateKey(ms: number): string {
  const dt = new Date(ms);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

function phrasesOf(text: string, re: RegExp): string[] {
  const out: string[] = [];
  const rx = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
  let m: RegExpExecArray | null;
  while ((m = rx.exec(text)) !== null && out.length < 6) {
    const phrase = m[0].trim().replace(/\s+/g, " ");
    if (phrase.length > 0) out.push(phrase.slice(0, 120));
    if (m.index === rx.lastIndex) rx.lastIndex++;
  }
  return out;
}

function growthPctsOf(text: string): number[] {
  const out: number[] = [];
  GROWTH_PCT_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = GROWTH_PCT_RE.exec(text)) !== null && out.length < 6) {
    const v = Number(m[1]);
    if (Number.isFinite(v)) out.push(v);
  }
  return out;
}

function croreFiguresOf(text: string): number[] {
  const out: number[] = [];
  CAPEX_CR_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = CAPEX_CR_RE.exec(text)) !== null && out.length < 6) {
    const v = Number(m[1]!.replace(/,/g, ""));
    if (Number.isFinite(v) && v > 0) out.push(v);
  }
  if (out.length === 0) {
    for (const f of collectCroreFigures(text).slice(0, 4)) {
      if (Number.isFinite(f.n) && f.n > 0) out.push(f.n);
    }
  }
  return out;
}

function classifyTranscript(summary: string, toneNote: string | null): Omit<GuidanceRead, "quarterLabel" | "heldOnKey" | "sourceName"> {
  const text = `${summary}\n${toneNote ?? ""}`;
  const matchedPhrases: GuidanceRead["matchedPhrases"] = [];
  let positives = 0;
  let negatives = 0;
  for (const re of POSITIVE_PATTERNS) {
    for (const phrase of phrasesOf(text, re)) {
      matchedPhrases.push({ phrase, polarity: "positive" });
      positives++;
    }
  }
  for (const re of NEGATIVE_PATTERNS) {
    for (const phrase of phrasesOf(text, re)) {
      matchedPhrases.push({ phrase, polarity: "negative" });
      negatives++;
    }
  }
  const classification: GuidanceRead["classification"] =
    positives > negatives ? "POSITIVE" : negatives > positives ? "NEGATIVE" : "NEUTRAL";
  return {
    classification,
    matchedPhrases: matchedPhrases.slice(0, 10),
    croreFigures: croreFiguresOf(text),
    growthPcts: growthPctsOf(text),
  };
}

export function concallGuidance(
  obs: ReadonlyArray<ConcallTranscriptObs>,
  asOfKey: string,
): ConcallGuidanceResult {
  const notes: string[] = [
    "guidance language is management's own claim, not a forecast — a matched phrase is evidence of a VIEW, never a promise of the number",
  ];

  const asOfMs = parseDateKey(asOfKey);
  if (asOfMs === null) {
    notes.push(`the as-of key "${asOfKey}" is not a valid YYYY-MM-DD calendar date — no window could be established`);
    return {
      rows: [],
      latest: null,
      tilt: null,
      verdict: `ABSTAIN — as-of key "${asOfKey}" is not a valid YYYY-MM-DD date; the ${GUIDANCE_WINDOW_DAYS}-day guidance window cannot be formed.`,
      sampleCount: 0,
      notes,
    };
  }
  const cutoffMs = asOfMs - GUIDANCE_WINDOW_DAYS * 86_400_000;
  const cutoffKey = msToDateKey(cutoffMs);
  notes.push(`window: ${cutoffKey} to ${asOfKey} inclusive (${GUIDANCE_WINDOW_DAYS} calendar days, by heldOnKey)`);

  let emptySummary = 0;
  let undated = 0;
  let tooOld = 0;
  let future = 0;
  const rows: Array<GuidanceRead & { heldMs: number | null }> = [];

  for (const o of obs) {
    const summary = typeof o?.summary === "string" ? o.summary : "";
    if (summary.trim().length === 0) {
      emptySummary++;
      continue;
    }
    const heldMs = parseDateKey(o.heldOnKey);
    if (heldMs === null) {
      undated++;
    } else if (heldMs > asOfMs) {
      future++;
      continue;
    } else if (heldMs < cutoffMs) {
      tooOld++;
      continue;
    }
    const read = classifyTranscript(summary, o.toneNote ?? null);
    rows.push({
      quarterLabel: o.quarterLabel,
      heldOnKey: o.heldOnKey ?? null,
      sourceName: o.sourceName,
      ...read,
      heldMs,
    });
  }

  if (emptySummary > 0) notes.push(`${emptySummary} transcript(s) carry an empty summary — nothing to scan, skipped whole`);
  if (undated > 0) notes.push(`${undated} transcript(s) state no held-on date — classified but never the "latest" (an undated row cannot claim to be the freshest view)`);
  if (tooOld > 0) notes.push(`${tooOld} transcript(s) predate ${cutoffKey} (outside the ${GUIDANCE_WINDOW_DAYS}-day window) and carry zero weight`);
  if (future > 0) notes.push(`${future} transcript(s) are dated after the as-of date and were excluded — no look-ahead`);

  const indexed = rows.map((r, i) => ({ r, i }));
  indexed.sort((a, b) => {
    const am = a.r.heldMs;
    const bm = b.r.heldMs;
    if (am === null && bm === null) return a.i - b.i;
    if (am === null) return 1;
    if (bm === null) return -1;
    return bm - am !== 0 ? bm - am : a.i - b.i;
  });
  const ordered = indexed.map(({ r }) => r);
  const sampleCount = ordered.length;

  const latest = ordered.find((r) => r.heldMs !== null) ?? null;
  let tilt: number | null = null;
  if (latest !== null && latest.classification !== "NEUTRAL") {
    tilt = latest.classification === "POSITIVE" ? GUIDANCE_TILT_UNIT : -GUIDANCE_TILT_UNIT;
  }
  if (latest !== null && latest.classification === "NEUTRAL") {
    notes.push("the latest dated transcript matched no net guidance language — no guidance signal (never a fake zero tilt)");
  }
  if (latest === null && sampleCount > 0) {
    notes.push(`${sampleCount} transcript(s) classified but none carries a held-on date — the freshest-view tilt needs a dated read`);
  }

  const citeLatest = (r: GuidanceRead): string => {
    const phrases = r.matchedPhrases.slice(0, 3).map((p) => `"${p.phrase}" (${p.polarity})`).join(", ");
    const figs = [
      ...r.growthPcts.slice(0, 2).map((g) => `${g >= 0 ? "+" : ""}${g}% growth`),
      ...r.croreFigures.slice(0, 2).map((c) => `₹${c} cr`),
    ].join(", ");
    return `${r.quarterLabel}${r.heldOnKey !== null ? ` (held ${r.heldOnKey})` : " (undated)"}: ${r.classification}${phrases.length > 0 ? ` — matched ${phrases}` : " — no guidance phrases matched"}${figs.length > 0 ? ` · figures cited: ${figs}` : ""}`;
  };

  const verdict =
    tilt === null
      ? `CONCALL GUIDANCE — no signal: ${
          latest === null
            ? `no dated transcript in the ${GUIDANCE_WINDOW_DAYS}-day window${sampleCount > 0 ? ` (${sampleCount} undated row(s) classified, never the freshest view)` : ""}`
            : `the latest read (${latest.quarterLabel}) is NEUTRAL — no net guidance language matched`
        }.`
      : `CONCALL GUIDANCE ${tilt > 0 ? "+" : ""}${tilt.toFixed(2)} (${latest!.classification}) — ${citeLatest(latest!)}; ${sampleCount} transcript(s) scanned in the ${GUIDANCE_WINDOW_DAYS}-day window, the latest DATED read drives the tilt (a quarter's guidance supersedes the prior one's).`;

  return {
    rows: ordered.map(({ heldMs: _heldMs, ...rest }) => rest),
    latest: latest === null ? null : (() => {
      const { heldMs: _heldMs, ...rest } = latest;
      return rest;
    })(),
    tilt,
    verdict,
    sampleCount,
    notes,
  };
}
