export type InsiderRole = "Promoter" | "Director" | "Officer" | "Other";
export type InsiderTradeType = "BUY" | "SELL";

export interface InsiderTrade {
  id: string;
  ticker: string | null;
  companyName: string;
  person: string;
  role: InsiderRole;
  type: InsiderTradeType;
  valueCr: number | null;
  dateMs: number;
  sharesLakh?: number | null;
  sourceUrl: string;
}

const INSIDER_NOUNS =
  /\b(promoter|promoters|insider|insiders|SAST|KMP|key managerial personnel|designated person|director|whole[- ]time director|chairman|managing director|promoter group)\b/i;
const DEALING_VERBS =
  /\b(bought|buy|buys|buying|purchased|purchase|purchases|purchasing|acquired|acquires|acquiring|acquisition of|sold|sell|sells|selling|sale of|offloaded|offload|offloading|disposed|dispose|disposing|vested[^.]{0,40}(?:shares|stock)|allotted)\b/i;

export function looksLikeInsiderTrade(text: string): boolean {
  if (!text) return false;

  if (NON_TRADE_PATTERN.test(text)) return false;
  return INSIDER_NOUNS.test(text) && DEALING_VERBS.test(text);
}

const NON_TRADE_PATTERN =
  /\b(fine|fines|fined|penalty|penalised|penalized|imposes|imposed|impose|disgorgement|violat(?:ion|ions|ed)|debarred|debarment|show[- ]cause notice)\b/i;

const HONORIFICS = /^(?:mr\.?|mrs\.?|ms\.?|dr\.?|shri|smt\.?|kumari|sri|md\.?|prof\.?)\s+/i;

const ROLE_PATTERNS: Array<{ re: RegExp; role: InsiderRole }> = [
  { re: /\bpromoter(?:\s+group)?\b/i, role: "Promoter" },
  { re: /\bchairman\b/i, role: "Director" },
  { re: /\bmanaging director\b|\b(?:^|\s)MD\b|\bwhole[- ]time director\b|\bexecutive director\b|\b(?:independent\s+)?director(?:s)?\b/i, role: "Director" },
  { re: /\bchief executive officer\b|\bCEO\b|\bchief financial officer\b|\bCFO\b|\bchief operating officer\b|\bCOO\b|\bcompany secretary\b|\bCS\b|\bKMP\b|\bkey managerial personnel\b|\bofficers?\b/i, role: "Officer" },
];

export function parseInsiderPerson(title: string): { person: string | null; role: InsiderRole } {
  let role: InsiderRole = "Other";
  for (const p of ROLE_PATTERNS) {
    if (p.re.test(title)) {
      role = p.role;
      break;
    }
  }
  const person = extractPersonName(title);
  return { person, role };
}

const ROLE_DESCRIPTOR_TOKENS = new Set([
  "promoter", "promoters", "chairman", "managing", "director", "directors",
  "whole", "time", "executive", "independent", "chief", "financial",
  "officer", "officers", "kmp", "key", "managerial", "personnel",
  "designated", "person", "board", "cfo", "ceo", "coo", "cs", "md",
  "the", "of", "and", "its",
]);

function extractPersonName(title: string): string | null {
  if (!title) return null;
  const t = title.replace(NOISE_PREFIX, "").trim();

  const byMatch = t.match(/\bby\s+(?:promoter\s+)?([A-Z][A-Za-z.\-' ]{2,60}?)(?=[,;:)]|\s+(?:sold|bought|purchased|acquired|disposed|on|in|of)\b|$)/);
  if (byMatch) {
    return cleanPerson(byMatch[1]);
  }
  const verbMatch = t.match(DEALING_VERBS);
  if (!verbMatch) {

    const lead = t.match(/^(?:(?:promoter|promoters)\s+)?([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,3})\b/);
    if (lead) {
      return cleanPerson(lead[1]);
    }
    return null;
  }
  let subject = t.slice(0, verbMatch.index ?? 0);
  subject = subject.replace(HONORIFICS, "");

  const tokens = subject.split(/\s+/).filter(Boolean);
  let i = 0;
  while (i < tokens.length && ROLE_DESCRIPTOR_TOKENS.has(tokens[i].toLowerCase().replace(/[^a-z]/g, ""))) i++;
  const candidate = cleanPerson(tokens.slice(i).join(" "));
  if (candidate && looksLikePersonName(candidate) && !isJunkPerson(candidate)) {
    return candidate;
  }

  const backWords: string[] = [];
  for (let j = tokens.length - 1; j >= 0; j--) {
    const bare = tokens[j].replace(/[^A-Za-z]/g, "");
    const lower = bare.toLowerCase();
    if (bare === "" || ROLE_DESCRIPTOR_TOKENS.has(lower) || JUNK_PERSONS.has(lower)) break;
    if (!/^[A-Z][a-zA-Z'’\u2019-]*$/.test(bare)) break;
    backWords.unshift(tokens[j]);
    if (backWords.length >= 4) break;
  }
  if (backWords.length > 0) {
    const back = cleanPerson(backWords.join(" "));
    if (back && looksLikePersonName(back) && !isJunkPerson(back)) return back;
  }
  return null;
}

function looksLikePersonName(s: string): boolean {
  const words = s.split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > 4) return false;
  return words.every((w) => /^[A-Z][a-z'’-]*$/.test(w) || /^[A-Z]{2,}$/.test(w.replace(/[^A-Z]/g, "")));
}

const NOISE_PREFIX = /^(?:stock\s+(?:radar|in\s+focus|watch)|market\s+watch|buzzing\s+stocks?|corporate\s+action|insider\s+(?:trading|activity|deals?))\s*[:\-–—]\s*/i;

const JUNK_PERSONS = new Set([
  "company", "share", "shares", "stock", "stocks", "stake", "board",
  "results", "qip", "buyback", "market", "promoter", "promoters",
  "chairman", "director", "directors", "managing", "insider", "insiders",
  "officer", "person", "group", "kmp",
]);

function isJunkPerson(s: string): boolean {
  return JUNK_PERSONS.has(s.toLowerCase().replace(/[^a-z ]/g, "").trim());
}

function cleanPerson(raw: string): string | null {
  const p = raw
    .replace(HONORIFICS, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!p || p.length < 3 || p.length > 60) return null;
  if (!/[A-Za-z]/.test(p)) return null;
  return p;
}

export function parseInsiderType(text: string): InsiderTradeType | null {
  if (!text) return null;
  if (/\b(sold|sell|sells|offloaded|offload|disposed|dispose|sale of)\b/i.test(text)) return "SELL";
  if (/\b(bought|buy|buys|purchased|purchase|acquired|acquires)\b/i.test(text)) return "BUY";

  return null;
}

function looksLikeYearCapture(text: string, m: RegExpMatchArray): boolean {
  const digits = m[1].replace(/,/g, "");
  if (!/^\d{4}$/.test(digits)) return false;
  const n = Number(digits);
  if (n < 1900 || n > 2100) return false;

  const capIdx = (m.index ?? 0) + m[0].indexOf(m[1]);
  const before = text.slice(Math.max(0, capIdx - 24), capIdx).toLowerCase();
  if (/\b(?:in|on|of|at|by|since|till|until|fy|year|years|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s*$/.test(before)) {
    return true;
  }
  if (/\d{1,2}\s*,?\s*$/.test(before)) return true;
  const after = text.slice(capIdx + m[1].length, capIdx + m[1].length + 4);
  if (/^[-/]\d/.test(after)) return true;
  return false;
}

export function parseSharesLakh(text: string): number | null {
  if (!text) return null;
  const lakh = text.match(/([\d,]+(?:\.\d+)?)\s*(?:lakh|lakhs|lac|lacs)\b.{0,40}\b(?:shares?|equity shares?|stocks?)\b/i)
    ?? text.match(/\b(?:shares?|equity shares?|stocks?)\b.{0,40}?([\d,]+(?:\.\d+)?)\s*(?:lakh|lakhs|lac|lacs)\b/i);
  if (lakh) {
    const n = Number(lakh[1].replace(/,/g, ""));
    if (Number.isFinite(n) && n > 0 && n < 1_000_000) return n;
  }
  const candidates = [
    text.match(/([\d,]{4,12})\s*(?:equity\s+)?(?:shares?|stocks?)\b/i),
    text.match(/\b(?:shares?|stocks?)\b.{0,20}?([\d,]{4,12})/i),
  ];
  for (const raw of candidates) {
    if (!raw) continue;
    const n = Number(raw[1].replace(/,/g, ""));
    if (!Number.isFinite(n) || n <= 0 || n >= 10_000_000_000) continue;
    if (looksLikeYearCapture(text, raw)) continue;
    return Number((n / 100_000).toFixed(2));
  }
  return null;
}

export function extractInsiderCompany(title: string): string | null {
  if (!title) return null;
  const t = title.replace(NOISE_PREFIX, "").trim();

  const of = t.match(/\b(?:shares?|equity shares?|stake|stock)\s+(?:of|in)\s+([A-Z0-9][A-Za-z0-9&.\-' ]{2,60}?)(?=[,;:)]|\s+(?:worth|for|at|from|via|on|in|pursuant|under)\b|$)/);
  if (of) return cleanCompanyName(of[1]);

  const before = t.match(/^([A-Z0-9][A-Za-z0-9&.\-']+(?:\s+[A-Z0-9][A-Za-z0-9&.\-']+){0,5})\s+(?:equity\s+)?(?:shares?|stock)\b/);
  if (before) return cleanCompanyName(before[1]);

  const lead = t.match(
    /^([A-Z0-9][A-Za-z0-9&.\-']+(?:\s+(?:[A-Z0-9][A-Za-z0-9&.\-']+|Limited|Ltd\.?|Pvt\.?)){0,4})\s+(?:promoter|promoters|chairman|managing director|whole[- ]time director|executive director|independent director|director|CEO|CFO|COO|KMP|key managerial personnel|designated person)\b/,
  );
  if (lead) return cleanCompanyName(lead[1]);
  return null;
}

const COMPANY_NAME_STOP = /\b(ltd|limited|pvt|private|inc|plc|llp)\b\.?$/i;
function cleanCompanyName(raw: string): string | null {
  let s = raw.replace(/\s+/g, " ").replace(/[\s,;:.\-–—'"]+$/, "").trim();
  if (COMPANY_NAME_STOP.test(s)) s = s.replace(COMPANY_NAME_STOP, "").trim();
  if (s.length < 2 || s.length > 80) return null;
  if (!/[A-Za-z]/.test(s)) return null;
  return s;
}

export function classifyInsiderSignificance(
  valueCr: number | null,
  marketCapCr: number | null,
): "MATERIAL" | "NOTABLE" | "MINOR" | "UNKNOWN" {
  if (valueCr == null || marketCapCr == null || marketCapCr <= 0) return "UNKNOWN";
  if (valueCr <= 0) return "UNKNOWN";
  const ratio = valueCr / marketCapCr;
  if (ratio >= 0.001) return "MATERIAL";
  if (ratio >= 0.0001) return "NOTABLE";
  return "MINOR";
}

export interface InsiderNetScore {
  score: number;
  label: string;
  why: string;
}

const NET_SCORE_WINDOW_DAYS = 90;

export function insiderNetScore(trades: InsiderTrade[], nowMs: number): InsiderNetScore {
  const cutoff = nowMs - NET_SCORE_WINDOW_DAYS * 86_400_000;
  const window = trades.filter((t) => t.dateMs >= cutoff && t.dateMs <= nowMs);
  if (window.length === 0) {
    return { score: 0, label: "NO DATA", why: "No insider disclosures in the last 90 days." };
  }
  const buys = window.filter((t) => t.type === "BUY");
  const sells = window.filter((t) => t.type === "SELL");
  const buyVal = sumCr(buys);
  const sellVal = sumCr(sells);
  const hasValue = buyVal != null || sellVal != null;

  let score: number;
  if (hasValue && (buyVal ?? 0) + (sellVal ?? 0) > 0) {
    const valueScore = (((buyVal ?? 0) - (sellVal ?? 0)) / ((buyVal ?? 0) + (sellVal ?? 0))) * 100;

    const countTilt = buys.length + sells.length > 0
      ? ((buys.length - sells.length) / (buys.length + sells.length)) * 10
      : 0;
    score = Math.round(Math.max(-100, Math.min(100, valueScore * 0.9 + countTilt)));
  } else {

    score = Math.round(((buys.length - sells.length) / window.length) * 60);
  }

  const label =
    score >= 50 ? "STRONG NET BUYING"
      : score >= 15 ? "NET BUYING"
      : score > -15 ? "BALANCED OR QUIET"
      : score > -50 ? "NET SELLING"
      : "STRONG NET SELLING";

  const valPart =
    buyVal != null || sellVal != null
      ? ` · ₹${fmtCr(buyVal)} bought vs ₹${fmtCr(sellVal)} sold`
      : " · no ₹ values disclosed";
  const why =
    `Last 90 days: ${buys.length} buy and ${sells.length} sell disclosures${valPart}. ` +
    "Insider buying is conventionally read as conviction; selling is NOT automatically negative — " +
    "check the filing for the reason (tax, estate, ESOP sale, pledge) before concluding anything.";

  return { score, label, why };
}

function sumCr(ts: InsiderTrade[]): number | null {
  const vals = ts.map((t) => t.valueCr).filter((v): v is number => v != null && v > 0);
  if (vals.length === 0) return null;
  return vals.reduce((s, v) => s + v, 0);
}

function fmtCr(v: number | null): string {
  if (v == null) return "—";
  return `${v >= 100 ? Math.round(v).toLocaleString("en-IN") : Number(v.toFixed(1)).toLocaleString("en-IN")} cr`;
}

export interface InsiderStats {
  total: number;
  buys: number;
  sells: number;
  netValueCr: number | null;
  last7d: number;
}

export function computeInsiderStats(trades: InsiderTrade[], nowMs: number): InsiderStats {
  const buys = trades.filter((t) => t.type === "BUY");
  const sells = trades.filter((t) => t.type === "SELL");

  const sideVal = (ts: InsiderTrade[]): number | null => {
    if (ts.length === 0) return 0;
    const unknown = ts.some((t) => t.valueCr == null || t.valueCr <= 0);
    if (unknown) return null;
    return ts.reduce((s, t) => s + (t.valueCr as number), 0);
  };
  const buyVal = sideVal(buys);
  const sellVal = sideVal(sells);
  const netValueCr = buyVal != null && sellVal != null ? buyVal - sellVal : null;
  const cutoff = nowMs - 7 * 86_400_000;
  return {
    total: trades.length,
    buys: buys.length,
    sells: sells.length,
    netValueCr: netValueCr != null ? Number(netValueCr.toFixed(2)) : null,
    last7d: trades.filter((t) => t.dateMs >= cutoff && t.dateMs <= nowMs).length,
  };
}

export const INSIDER_ROLE_WEIGHTS: Record<InsiderRole, number> = {
  Promoter: 1.0,
  Director: 0.75,
  Officer: 0.5,
  Other: 0.25,
};

export interface InsiderSeniorityScore {

  score: number;

  label: string;
  why: string;

  promoterBuys: number;

  weightedBuyValCr: number | null;

  weightedSellValCr: number | null;
}

export function insiderSeniorityScore(trades: InsiderTrade[], nowMs: number): InsiderSeniorityScore {
  const cutoff = nowMs - NET_SCORE_WINDOW_DAYS * 86_400_000;
  const window = trades.filter((t) => t.dateMs >= cutoff && t.dateMs <= nowMs);
  if (window.length === 0) {
    return {
      score: 0,
      label: "NO DATA",
      why: "No insider disclosures in the last 90 days.",
      promoterBuys: 0,
      weightedBuyValCr: null,
      weightedSellValCr: null,
    };
  }
  const buys = window.filter((t) => t.type === "BUY");
  const sells = window.filter((t) => t.type === "SELL");
  const wOf = (t: InsiderTrade): number => INSIDER_ROLE_WEIGHTS[t.role] ?? INSIDER_ROLE_WEIGHTS.Other;
  const wSum = (ts: InsiderTrade[]): number => ts.reduce((s, t) => s + wOf(t), 0);
  const wVal = (ts: InsiderTrade[]): number | null => {
    const known = ts.filter((t) => t.valueCr != null && t.valueCr > 0);
    if (known.length === 0) return null;
    return known.reduce((s, t) => s + (t.valueCr as number) * wOf(t), 0);
  };
  const weightedBuyValCr = wVal(buys);
  const weightedSellValCr = wVal(sells);
  const hasValue = weightedBuyValCr != null || weightedSellValCr != null;

  let score: number;
  if (hasValue && (weightedBuyValCr ?? 0) + (weightedSellValCr ?? 0) > 0) {
    const valueScore =
      (((weightedBuyValCr ?? 0) - (weightedSellValCr ?? 0)) / ((weightedBuyValCr ?? 0) + (weightedSellValCr ?? 0))) * 100;

    const countTilt = window.length > 0 ? ((wSum(buys) - wSum(sells)) / wSum(window)) * 10 : 0;
    score = Math.round(Math.max(-100, Math.min(100, valueScore * 0.9 + countTilt)));
  } else {

    score = Math.round((wSum(buys) - wSum(sells)) / wSum(window) * 60);
  }

  const label =
    score >= 50
      ? "STRONG SENIORITY-WEIGHTED BUYING"
      : score >= 15
        ? "SENIORITY-WEIGHTED NET BUYING"
        : score > -15
          ? "BALANCED OR QUIET"
          : score > -50
            ? "SENIORITY-WEIGHTED NET SELLING"
            : "STRONG SENIORITY-WEIGHTED SELLING";

  const valPart =
    weightedBuyValCr != null || weightedSellValCr != null
      ? ` · weighted ₹${fmtCr(weightedBuyValCr)} bought vs ₹${fmtCr(weightedSellValCr)} sold`
      : " · no ₹ values disclosed";
  const why =
    `Last 90 days, weighted by seniority (Promoter 1.0 / Director 0.75 / Officer 0.5 / Other 0.25 — the app's anchor; the book gives the ordering, not numbers): ` +
    `${buys.length} buy and ${sells.length} sell disclosures${valPart}. Book context [OU-1 R&F-066]: insiders normally sell 2.3 shares for every 1 they buy, ` +
    `and 4:1 buys:sells was the post-1987-crash bullish extreme — so a balanced weighted window is already constructive. ` +
    "Selling is NOT automatically negative (tax, estate, ESOP, pledge can all explain it); buying by ANY echelon is the one signal with a single reason — they think the stock is cheap.";

  return {
    score,
    label,
    why,
    promoterBuys: buys.filter((t) => t.role === "Promoter").length,
    weightedBuyValCr: weightedBuyValCr != null ? Number(weightedBuyValCr.toFixed(2)) : null,
    weightedSellValCr: weightedSellValCr != null ? Number(weightedSellValCr.toFixed(2)) : null,
  };
}
