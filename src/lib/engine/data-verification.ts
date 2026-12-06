export interface MoneyMention {
  raw: string;
  number: number;
  unit: "crore" | "million" | "billion" | "lakh" | null;
  currency: "INR" | "USD";

  valueCr: number | null;
}

const MONEY_RE =
  /(?:₹|(?<![a-z0-9])rs\.?|(?<![a-z0-9])inr(?![a-z])|(?<![a-z0-9])usd(?![a-z])|\$)\s*((?:\d{1,3}(?:[, ]\d{3})+|\d[\d,]*)(?:\.\d+)?)\s*(?:[-–—]\s*)?(crore|crores|cr\.?|million|mn\.?|mm|billion|bn\.?|lakhs?|lacs?)?\b/gi;

const MONEY_MARKERLESS_RE =
  /(?<![-–—])(?<![a-z0-9₹$])((?:\d{1,3}(?:[, ]\d{3})+|\d[\d,]*)(?:\.\d+)?)\s*(?:[-–—]\s*)?(crore|crores|cr\.?|lakhs?|lacs?)\b(?!\s*(?:shares?|stocks?|units?|equity|stake|beneficiaries|employees|customers|users|subscribers|farmers|households|people|villages))(?![a-z])/gi;

export function parseMoneyText(text: string): MoneyMention[] {
  if (!text) return [];
  const out: MoneyMention[] = [];
  const re = new RegExp(MONEY_RE.source, "gi");
  const spans: Array<[number, number]> = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const n = Number(m[1].replace(/[, ]/g, ""));
    spans.push([m.index, m.index + m[0].length]);
    if (!Number.isFinite(n) || n <= 0) continue;
    const unitRaw = (m[2] ?? "").toLowerCase();

    const currency: "INR" | "USD" = /^[u$]/i.test(m[0]) ? "USD" : "INR";
    let unit: MoneyMention["unit"] = null;
    let valueCr: number | null = null;

    if (/^(?:crore|crores|cr\.?)$/.test(unitRaw)) {
      unit = "crore";
      if (currency === "INR") valueCr = n;
    } else if (/^(?:million|mn\.?|mm)$/.test(unitRaw)) {
      unit = "million";
      if (currency === "INR") valueCr = n * 0.1;
    } else if (/^(?:billion|bn\.?)$/.test(unitRaw)) {
      unit = "billion";
      if (currency === "INR") valueCr = n * 100;
    } else if (/^(?:lakhs?|lacs?)$/.test(unitRaw)) {
      unit = "lakh";
      if (currency === "INR") valueCr = n / 100;
    }
    out.push({ raw: m[0], number: n, unit, currency, valueCr });
  }

  const reMl = new RegExp(MONEY_MARKERLESS_RE.source, "gi");
  while ((m = reMl.exec(text)) !== null) {
    const overlaps = spans.some(([s, e]) => m!.index < e && m!.index + m![0].length > s);
    if (overlaps) continue;
    const n = Number(m[1].replace(/[, ]/g, ""));
    if (!Number.isFinite(n) || n <= 0) continue;
    const unitRaw = (m[2] ?? "").toLowerCase();
    let unit: MoneyMention["unit"] = null;
    let valueCr: number | null = null;
    if (/^(?:crore|crores|cr\.?)$/.test(unitRaw)) {
      unit = "crore";
      valueCr = n;
    } else if (/^(?:lakhs?|lacs?)$/.test(unitRaw)) {
      unit = "lakh";
      valueCr = n / 100;
    }
    if (unit !== null) out.push({ raw: m[0], number: n, unit, currency: "INR", valueCr });
  }
  return out;
}

export function numbersAgree(a: number | null | undefined, b: number | null | undefined, tolPct: number): boolean {
  if (a == null || b == null || !Number.isFinite(a) || !Number.isFinite(b)) return false;
  const denom = Math.max(Math.abs(a), Math.abs(b), 1e-9);
  return (Math.abs(a - b) / denom) * 100 <= tolPct;
}

const CLIENT_ACRONYM_EXPANSIONS: Record<string, string> = {
  nhai: "national highways authority of india",
  nhidcl: "national highways infrastructure development corporation",
  ntpc: "national thermal power corporation",
  bhel: "bharat heavy electricals limited",
  sail: "steel authority of india limited",
  hal: "hindustan aeronautics limited",
  bel: "bharat electronics limited",
  iocl: "indian oil corporation limited",
  ongc: "oil and natural gas corporation",
  gail: "gas authority of india limited",
  drdo: "defence research and development organisation",
  isro: "indian space research organisation",
  rvnl: "rail vikas nigam limited",
  dfccil: "dedicated freight corridor corporation of india",
  aai: "airports authority of india",
  bsnl: "bharat sanchar nigam limited",
  morth: "ministry of road transport and highways",
  cpwd: "central public works department",
  krcl: "konkan railway corporation limited",
  ircon: "ircon international limited",
  rites: "rites limited",
};

function normaliseName(s: string): string {
  return s
    .toLowerCase()
    .replace(/['’]s\b/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function rawAcronymTokens(s: string): string[] {
  return (s.match(/\b[A-Z]{2,6}\b/g) ?? []).map((t) => t.toLowerCase());
}

function expandClientTokens(tokens: string[]): string[] {
  const out: string[] = [];
  for (const t of tokens) {
    const exp = CLIENT_ACRONYM_EXPANSIONS[t];
    if (exp) out.push(...exp.split(" "));
    else out.push(t);
  }
  return out;
}

export function namesAgree(a: string | null | undefined, b: string | null | undefined): boolean | null {
  if (!a || !b) return null;
  const acroA = rawAcronymTokens(a);
  const acroB = rawAcronymTokens(b);
  const na = normaliseName(a);
  const nb = normaliseName(b);
  if (!na || !nb) return null;
  if (na === nb) return true;
  if (na.length >= 5 && nb.includes(na)) return true;
  if (nb.length >= 5 && na.includes(nb)) return true;

  const wordsA = new Set(na.split(" "));
  const wordsB = new Set(nb.split(" "));
  for (const t of acroA) if (wordsB.has(t)) return true;
  for (const t of acroB) if (wordsA.has(t)) return true;

  const ta = new Set(expandClientTokens(na.split(" ").filter((w) => w.length > 2)));
  const tb = new Set(expandClientTokens(nb.split(" ").filter((w) => w.length > 2)));
  if (ta.size === 0 || tb.size === 0) return false;
  let shared = 0;
  for (const w of ta) if (tb.has(w)) shared++;
  const overlap = shared / Math.max(ta.size, tb.size);
  return overlap >= 0.6;
}

export type FieldVerdict = "MATCH" | "MISMATCH" | "UNVERIFIED" | "LAG";

export interface FieldCheck {
  field: string;
  primary: number | null;
  secondary: number | null;
  diffPct: number | null;
  verdict: FieldVerdict;
}

export interface QuoteFields {
  price?: number | null;
  marketCapCr?: number | null;
  week52High?: number | null;
  week52Low?: number | null;
}

export interface QuoteCrosscheckTolerance {
  pricePct: number;
  mcapPct: number;
  w52Pct: number;
}

export const DEFAULT_QUOTE_TOLERANCE: QuoteCrosscheckTolerance = { pricePct: 2, mcapPct: 5, w52Pct: 2 };

export interface QuoteCrosscheckResult {
  fields: FieldCheck[];

  accepted: QuoteFields;

  conflicts: string[];

  lagging: string[];

  verdict: "VERIFIED" | "PARTIAL" | "UNVERIFIED" | "CONFLICT";
}

const DERIVED_QUOTE_FIELDS: ReadonlySet<string> = new Set(["marketCapCr", "week52High", "week52Low"]);

function sanitizeQuoteNum(n: number | null | undefined): number | null {
  if (n == null || !Number.isFinite(n) || n <= 0) return null;
  return n;
}

export function crosscheckQuote(
  primary: QuoteFields,
  secondary: QuoteFields,
  tol: QuoteCrosscheckTolerance = DEFAULT_QUOTE_TOLERANCE,
): QuoteCrosscheckResult {
  const specs: Array<{ field: keyof QuoteFields; tolPct: number }> = [
    { field: "price", tolPct: tol.pricePct },
    { field: "marketCapCr", tolPct: tol.mcapPct },
    { field: "week52High", tolPct: tol.w52Pct },
    { field: "week52Low", tolPct: tol.w52Pct },
  ];
  const fields: FieldCheck[] = [];
  const accepted: QuoteFields = {};
  const conflicts: string[] = [];
  const lagging: string[] = [];
  let unverified = 0;
  let matched = 0;

  let priceMatched = false;
  for (const { field, tolPct } of specs) {
    const p = sanitizeQuoteNum(primary[field]);
    const s = sanitizeQuoteNum(secondary[field]);
    let verdict: FieldVerdict;
    if (p == null && s == null) verdict = "UNVERIFIED";
    else if (p == null) verdict = "UNVERIFIED";
    else if (s == null) verdict = "UNVERIFIED";
    else verdict = numbersAgree(p, s, tolPct) ? "MATCH" : "MISMATCH";
    const diffPct =
      p != null && s != null ? (Math.abs(p - s) / Math.max(Math.abs(p), Math.abs(s), 1e-9)) * 100 : null;

    if (verdict === "MISMATCH" && priceMatched && DERIVED_QUOTE_FIELDS.has(field)) {
      verdict = "LAG";
    }
    if (field === "price" && verdict === "MATCH") priceMatched = true;
    fields.push({ field, primary: p, secondary: s, diffPct, verdict });
    if (verdict === "MATCH") {
      accepted[field] = s as number;
      matched++;
    } else if (verdict === "UNVERIFIED") {

      const only = (p ?? s) as number | null;
      if (only != null) {
        accepted[field] = only;
        unverified++;
      }
    } else if (verdict === "LAG") {

      lagging.push(field);
      accepted[field] = p as number;
    } else {

      conflicts.push(field);
      accepted[field] = p as number;
    }
  }

  const verdict: QuoteCrosscheckResult["verdict"] =
    conflicts.length > 0
      ? "CONFLICT"
      : matched > 0
        ? unverified > 0 || lagging.length > 0
          ? "PARTIAL"
          : "VERIFIED"
        : unverified > 0
          ? "PARTIAL"
          : "UNVERIFIED";
  return { fields, accepted, conflicts, lagging, verdict };
}

export function crosscheckNumericField(
  values: Array<{ source: string; value: number | null }>,
  tolPct: number,
): {
  verdict: "AGREE" | "CONFLICT" | "UNVERIFIED";
  spreadPct: number | null;
  consensus: number | null;
  sources: number;

  dissent?: string[];
} {
  const present = values.filter((v) => v.value != null && Number.isFinite(v.value)) as Array<{
    source: string;
    value: number;
  }>;
  if (present.length === 0) return { verdict: "UNVERIFIED", spreadPct: null, consensus: null, sources: 0 };
  if (present.length === 1) {
    return { verdict: "UNVERIFIED", spreadPct: null, consensus: present[0].value, sources: 1 };
  }
  const relDiff = (a: number, b: number): number =>
    (Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b), 1e-9)) * 100;

  let best: number[] = [];
  for (let i = 0; i < present.length; i++) {
    const cluster: number[] = [];
    for (let j = 0; j < present.length; j++) {
      if (relDiff(present[i].value, present[j].value) <= tolPct) cluster.push(j);
    }
    if (cluster.length > best.length) best = cluster;
  }
  const needMajority = present.length / 2;
  if (best.length > needMajority) {
    const clusterValues = [...best].sort((a, b) => present[a].value - present[b].value).map((i) => present[i].value);
    const mid = Math.floor(clusterValues.length / 2);
    const consensus =
      clusterValues.length % 2 === 1
        ? clusterValues[mid]
        : (clusterValues[mid - 1] + clusterValues[mid]) / 2;
    const cMin = clusterValues[0];
    const cMax = clusterValues[clusterValues.length - 1];
    const spreadPct = (Math.abs(cMax - cMin) / Math.max(Math.abs(cMin), Math.abs(cMax), 1e-9)) * 100;
    const inCluster = new Set(best);
    const dissent = present.filter((_, i) => !inCluster.has(i)).map((v) => v.source);
    return { verdict: "AGREE", spreadPct, consensus, sources: present.length, dissent };
  }

  const min = Math.min(...present.map((v) => v.value));
  const max = Math.max(...present.map((v) => v.value));
  const denom = Math.max(Math.abs(min), Math.abs(max), 1e-9);
  const spreadPct = ((max - min) / denom) * 100;
  const consensus = present.reduce((s, v) => s + v.value, 0) / present.length;
  return { verdict: "CONFLICT", spreadPct, consensus, sources: present.length };
}

export interface OrderRecordInput {
  title: string;
  snippet?: string | null;
  companyName: string;

  valueCr: number | null;

  occurredMs: number;

  marketCapCr?: number | null;

  clientName?: string | null;

  clientFromTitle?: string | null;

  nowMs: number;
}

export interface OrderCheck {
  name: string;
  pass: boolean;

  hard: boolean;
  detail: string;
}

export interface OrderValidation {
  verdict: "VERIFIED" | "REJECTED";
  checks: OrderCheck[];
  rejectReason: string | null;
}

const DAY_MS = 86_400_000;

const ORDER_MAX_AGE_DAYS = 1095;
const ORDER_MAX_FUTURE_DAYS = 45;

const MAX_VALUE_TO_MCAP_PCT = 500;

const MAX_DATE_DISAGREEMENT_DAYS = 45;

const VALUE_MATCH_TOL_PCT = 1;

export function valueAppearsInText(
  valueCr: number | null,
  text: string,
  tolPct: number = VALUE_MATCH_TOL_PCT,
): { pass: boolean; detail: string } {
  if (valueCr == null) return { pass: true, detail: "no ₹ value extracted — nothing to verify" };
  const mentions = parseMoneyText(text);
  const inrCandidates = mentions.filter((m) => m.currency === "INR" && m.valueCr != null).map((m) => m.valueCr as number);
  const pass = inrCandidates.some((c) => numbersAgree(valueCr, c, tolPct));
  if (pass) {
    return { pass, detail: `₹${valueCr} crore matches a figure written in the text (${inrCandidates.length} INR figure(s) found)` };
  }
  const usdMatch = mentions.some((m) => m.currency === "USD" && numbersAgree(m.number, valueCr, tolPct));
  return {
    pass,
    detail: usdMatch
      ? `₹${valueCr} matches only a USD figure — foreign-currency values are never stored as ₹ crore`
      : `₹${valueCr} crore does NOT match any figure written in the text (found: ${inrCandidates.join(", ") || "none"}) — extraction cannot be trusted`,
  };
}

export function validateOrderRecord(rec: OrderRecordInput): OrderValidation {
  const checks: OrderCheck[] = [];
  const text = `${rec.title} ${rec.snippet ?? ""}`.trim();

  const winLike = looksLikeOrderWinText(text);
  checks.push({
    name: "language",
    pass: winLike,
    hard: true,
    detail: winLike ? "text reads like an order win" : "no order keyword + win verb together in the text",
  });

  const hasCompany = typeof rec.companyName === "string" && rec.companyName.trim().length >= 2;
  checks.push({
    name: "company",
    pass: hasCompany,
    hard: true,
    detail: hasCompany ? `company "${rec.companyName}" present` : "no company name extracted",
  });

  const valueCheck = valueAppearsInText(rec.valueCr, text);
  checks.push({ name: "value-in-text", pass: valueCheck.pass, hard: true, detail: valueCheck.detail });

  let sanityPass = true;
  let sanityDetail = "no value to bound-check";
  if (rec.valueCr != null) {
    const inRange = rec.valueCr > 0 && rec.valueCr < 1_000_000;
    const ratioOk =
      rec.marketCapCr == null || rec.marketCapCr <= 0
        ? true
        : (rec.valueCr / rec.marketCapCr) * 100 <= MAX_VALUE_TO_MCAP_PCT;
    sanityPass = inRange && ratioOk;
    if (!inRange) {
      sanityDetail = `₹${rec.valueCr} crore outside the sane 0–10,00,000 crore band`;
    } else if (!ratioOk) {
      sanityDetail = `order ₹${rec.valueCr} crore is >${MAX_VALUE_TO_MCAP_PCT}% of the company's ₹${rec.marketCapCr} crore market cap — implausible, likely a wrong extraction or wrong company match`;
    } else {
      sanityDetail = rec.marketCapCr != null
        ? `₹${rec.valueCr} crore within sanity bands (mcap ₹${rec.marketCapCr} crore)`
        : `₹${rec.valueCr} crore within the sane band`;
    }
  }
  checks.push({ name: "value-sanity", pass: sanityPass, hard: true, detail: sanityDetail });

  const ageDays = (rec.nowMs - rec.occurredMs) / DAY_MS;
  const dateWindowPass = ageDays >= -ORDER_MAX_FUTURE_DAYS && ageDays <= ORDER_MAX_AGE_DAYS;
  checks.push({
    name: "date-window",
    pass: dateWindowPass,
    hard: true,
    detail: dateWindowPass
      ? `order date is ${ageDays >= 0 ? `${Math.round(ageDays)}d old` : `${Math.round(-ageDays)}d ahead`}`
      : `order date ${Math.round(ageDays)}d from now — outside the honest [−${ORDER_MAX_FUTURE_DAYS}d, +${ORDER_MAX_AGE_DAYS}d] window`,
  });

  const textDateMs = extractTextDateMs(text, rec.nowMs);
  let dateVsTextPass = true;
  let dateVsTextDetail = "no explicit date written in the text — single-source date accepted";
  if (textDateMs != null) {
    const diffDays = Math.abs(textDateMs - rec.occurredMs) / DAY_MS;
    dateVsTextPass = diffDays <= MAX_DATE_DISAGREEMENT_DAYS;
    dateVsTextDetail = dateVsTextPass
      ? `text date agrees with the stored date (Δ ${Math.round(diffDays)}d)`
      : `explicit text date contradicts the stored date by ${Math.round(diffDays)} days — one of them is wrong, so the record is not written`;
  }
  checks.push({ name: "date-vs-text", pass: dateVsTextPass, hard: true, detail: dateVsTextDetail });

  const clientAgree = namesAgree(rec.clientName, rec.clientFromTitle);
  const clientPass = clientAgree !== false;
  checks.push({
    name: "client-agreement",
    pass: clientPass,
    hard: true,
    detail:
      clientAgree === null
        ? "only one source names the client (or none) — nothing to contradict"
        : clientAgree
          ? `client names agree: "${rec.clientName}" ≈ "${rec.clientFromTitle}"`
          : `LLM client "${rec.clientName}" contradicts the headline client "${rec.clientFromTitle}" — extraction cannot be trusted`,
  });

  const firstFail = checks.find((c) => c.hard && !c.pass);
  return {
    verdict: firstFail ? "REJECTED" : "VERIFIED",
    checks,
    rejectReason: firstFail ? `${firstFail.name}: ${firstFail.detail}` : null,
  };
}

const WIN_KEYWORDS_RE =
  /\b(order|orders|contract|contracts|LoA|letter of intent|purchase order|work order|project|EPC|turnkey)\b/i;
const WIN_VERBS_RE =
  /\b(wins?|won|bags?|bagged|secures?|secured|receives?|received|gets?|got|awarded?|lands?|landed|clinches?|clinched|snaps?|emerges?|garners?)\b/i;

export function looksLikeOrderWinText(text: string): boolean {
  if (!text) return false;
  return WIN_KEYWORDS_RE.test(text) && WIN_VERBS_RE.test(text);
}

const DATE_RE_ISO = /\b(\d{4})-(\d{2})-(\d{2})\b/;
const DATE_RE_DAY_MONTH_YEAR = /\b(\d{1,2})\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{4})\b/i;
const DATE_RE_MONTH_DAY_YEAR = /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{1,2}),?\s+(\d{4})\b/i;

const MONTHS: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

function utcDateOrNone(year: number, monthIdx: number, day: number): number | null {
  const d = new Date(Date.UTC(year, monthIdx, day));
  if (
    Number.isNaN(d.getTime()) ||
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== monthIdx ||
    d.getUTCDate() !== day
  ) {
    return null;
  }
  return d.getTime();
}

export function extractTextDateMs(text: string, _nowMs: number): number | null {
  if (!text) return null;
  let m = text.match(DATE_RE_ISO);
  if (m) {
    const t = utcDateOrNone(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    if (t !== null) return t;
  }
  m = text.match(DATE_RE_DAY_MONTH_YEAR);
  if (m) {
    const month = text.slice(m.index ?? 0).toLowerCase().match(/(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/);
    if (month) {
      const t = utcDateOrNone(Number(m[2]), MONTHS[month[0]], Number(m[1]));
      if (t !== null) return t;
    }
  }
  m = text.match(DATE_RE_MONTH_DAY_YEAR);
  if (m) {
    const month = text.slice(m.index ?? 0).toLowerCase().match(/(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/);
    if (month) {
      const t = utcDateOrNone(Number(m[2]), MONTHS[month[0]], Number(m[1]));
      if (t !== null) return t;
    }
  }
  return null;
}

export interface ScreenerRatiosLeg {
  stockPE: number | null;
  currentPrice: number | null;
  bookValue: number | null;
  dividendYieldPct: number | null;
}

export interface YahooRatiosLeg {
  trailingPE: number | null;
  priceToBook: number | null;
  dividendYieldPct: number | null;
}

export interface ScreenerRatioCheckRow {
  entityKey: string;
  field: string;
  verdict: "VERIFIED" | "PARTIAL";
  reason: string;
  values: Record<string, unknown>;
}

export function crosscheckScreenerRatios(input: {
  ticker: string;
  screener: ScreenerRatiosLeg;
  yahoo: YahooRatiosLeg;
}): ScreenerRatioCheckRow[] {
  const rows: ScreenerRatioCheckRow[] = [];
  const screenerPb =
    input.screener.currentPrice != null && input.screener.bookValue != null && input.screener.bookValue > 0
      ? input.screener.currentPrice / input.screener.bookValue
      : null;
  const checks: Array<{ field: string; screener: number | null; yahoo: number | null; tolPct: number; note: string }> = [
    {
      field: "stockPE",
      screener: input.screener.stockPE,
      yahoo: input.yahoo.trailingPE,
      tolPct: 20,
      note: "P/E: screener's ratios strip vs Yahoo's trailingPE (20% tol — the FY-vs-TTM definitional gap)",
    },
    {
      field: "priceToBook",
      screener: screenerPb,
      yahoo: input.yahoo.priceToBook,
      tolPct: 20,
      note: "P/B: screener price ÷ book value vs Yahoo's priceToBook (20% tol — different price/book vintages)",
    },
    {
      field: "dividendYieldPct",
      screener: input.screener.dividendYieldPct,
      yahoo: input.yahoo.dividendYieldPct,
      tolPct: 40,
      note: "dividend yield: screener's strip vs Yahoo's summaryDetail (40% tol — tiny yields carry only both sites' rounding; a sub-half-point yield is skipped, never called a conflict)",
    },
  ];
  for (const c of checks) {
    if (c.screener == null || c.yahoo == null) continue;
    if (c.field === "dividendYieldPct" && (c.screener < 0.5 || c.yahoo < 0.5)) continue;
    const xc = crosscheckNumericField(
      [
        { source: "screener.in", value: c.screener },
        { source: "yahoo", value: c.yahoo },
      ],
      c.tolPct,
    );
    if (xc.verdict === "UNVERIFIED") continue;
    const spread = xc.spreadPct != null ? Math.round(xc.spreadPct * 10) / 10 : null;
    rows.push({
      entityKey: input.ticker,
      field: c.field,
      verdict: xc.verdict === "AGREE" ? "VERIFIED" : "PARTIAL",
      reason:
        xc.verdict === "AGREE"
          ? `${c.note} — the two sources agree within tolerance (spread ${spread ?? "?"}%)`
          : `${c.note} — the two sources DISAGREE beyond tolerance (spread ${spread ?? "?"}%): the ratio stays screener-sourced and the conflict is logged (never silently overwritten)`,
      values: { screener: c.screener, yahoo: c.yahoo },
    });
  }
  return rows;
}
