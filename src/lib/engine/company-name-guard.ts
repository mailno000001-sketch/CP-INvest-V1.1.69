const NEWS_FRAGMENT_WORDS: ReadonlySet<string> = new Set([
  "share", "shares", "price", "jumps", "jump", "jumped", "after",
  "surges", "surge", "surged", "rises", "rise", "rose", "falls", "fall",
  "fell", "dips", "dip", "dipped", "gains", "gain", "gained", "stock",
  "stocks", "hits", "rallies", "rally", "soars", "soared", "slides",
  "slips", "slipped", "drops", "dropped", "quintuples", "doubles",
]);

const SINGLE_WORD_JUNK: ReadonlySet<string> = new Set([
  "the", "a", "an", "board", "company", "companies", "corporate",
  "inc", "group", "india", "market", "markets", "stock", "stocks",
  "share", "shares", "results", "qip", "buyback", "dividend", "bonus",
  "split", "rights", "delisting", "firm", "firms",

  "of", "at", "for", "with", "on", "in", "to", "from", "and", "its",
]);

const TRAILING_JUNK_TOKENS: ReadonlySet<string> = new Set([
  "announced", "announces", "declared", "declares", "said", "says",
  "reports", "reported", "proposes", "proposed", "approved", "approves",
  "gets", "gets'", "wins", "bags", "receives", "received", "secures",
  "secured", "awarded", "signs", "signed", "enters", "enters'", "hits",
  "to", "from", "for", "with", "and", "on", "in", "at", "of", "as",
  "buying", "selling", "buys", "sells", "after", "amid", "over",
]);

export interface CompanyNameValidation {
  ok: boolean;

  name: string;

  reason: string | null;
}

function junkWord(w: string): string {
  return (w ?? "").toLowerCase().replace(/['’`]s\b/, "").replace(/[^a-z]/g, "");
}

export function validateReportedCompany(raw: string): CompanyNameValidation {
  let s = (raw ?? "").replace(/\s+/g, " ").trim();
  s = s.replace(/^["'([{\s]+/, "").replace(/[ "'(){}\].,;:–—-]+$/, "").trim();

  for (let i = 0; i < 2; i++) {
    const words = s.split(" ");
    const last = junkWord(words[words.length - 1] ?? "");
    if (words.length > 1 && TRAILING_JUNK_TOKENS.has(last)) {
      s = words.slice(0, -1).join(" ").trim();
    } else {
      break;
    }
  }
  if (s.length < 3 || !/[A-Za-z]/.test(s)) {
    return { ok: false, name: s, reason: `company name too short / not a name ("${s.slice(0, 40)}")` };
  }
  const words = s.split(" ");
  if (words.length === 1 && SINGLE_WORD_JUNK.has(junkWord(words[0]))) {
    return { ok: false, name: s, reason: `"${s}" is a headline descriptor, not a company name` };
  }

  const allGeneric = words.every((w) => SINGLE_WORD_JUNK.has(junkWord(w)) || junkWord(w) === "");
  if (words.length >= 2 && allGeneric) {
    return { ok: false, name: s, reason: `"${s.slice(0, 60)}" contains only generic descriptor words — no company named` };
  }
  const lastWord = junkWord(words[words.length - 1]);
  if (NEWS_FRAGMENT_WORDS.has(lastWord)) {
    return { ok: false, name: s, reason: `"${s.slice(0, 60)}" ends in a news-fragment word ("${words[words.length - 1]}") — headline tail, not a company` };
  }

  const fragmentHits = words.filter((w) => NEWS_FRAGMENT_WORDS.has(junkWord(w))).length;
  if (fragmentHits >= 2) {
    return { ok: false, name: s, reason: `"${s.slice(0, 60)}" contains ${fragmentHits} news-fragment words — headline phrase, not a company` };
  }
  if (s.length > 120) {
    return { ok: false, name: s, reason: `company name implausibly long (${s.length} chars)` };
  }
  return { ok: true, name: s, reason: null };
}

const COMPANY_MARKERS =
  /\b(ltd|ltd\.|limited|pvt|pvt\.|private|corp|corp\.|corporation|plc|llp|technologies|technology|industries|industry|solutions|systems|labs|laboratories|enterprises|holdings|ventures|capital|finance|financial|bank|pharma|steels|textiles|chemicals|energy|power|motors|telecom|software|digital|analytics|biotech|infrastructure)\b/i;

function norm(s: string): string {
  return (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function looksLikeCompanyName(s: string): boolean {
  if (!s) return false;
  if (COMPANY_MARKERS.test(s)) return true;
  const words = s.trim().split(/\s+/).filter(Boolean);
  return words.length >= 3;
}

export function looksLikePersonName(s: string): boolean {
  if (!s) return false;
  if (COMPANY_MARKERS.test(s)) return false;
  const words = s.trim().split(/\s+/).filter(Boolean);
  if (words.length < 2 || words.length > 4) return false;
  return words.every((w) => /^[A-Z][A-Za-z'’.-]*$/.test(w));
}

export function looksLikeCompanyInPerson(person: string, company: string): boolean {
  const p = norm(person);
  const c = norm(company);
  if (!p || !c) return false;
  if (p === c) return true;
  if (c.length >= 4 && p.includes(c)) return true;
  if (p.length >= 4 && c.includes(p)) return true;
  if (COMPANY_MARKERS.test(person)) return true;
  return false;
}

export interface InsiderPersonCompanyGuard {

  person: string | null;

  company: string;

  swapped: boolean;

  note: string | null;
}

export function guardInsiderPersonCompany(person: string, company: string): InsiderPersonCompanyGuard {
  const p = (person ?? "").trim();
  const c = (company ?? "").trim();

  if (p && c && looksLikeCompanyName(p) && !looksLikeCompanyName(c) && looksLikePersonName(c)) {
    return {
      person: c,
      company: p,
      swapped: true,
      note: `fields swapped — extraction had company "${p.slice(0, 40)}" in the person field and person "${c.slice(0, 40)}" in the company field`,
    };
  }
  if (p && looksLikeCompanyInPerson(p, c)) {
    return {
      person: null,
      company: c,
      swapped: false,
      note: `person field held the company name ("${p.slice(0, 40)}") — no honest person attribution, row dropped`,
    };
  }
  return { person: p, company: c, swapped: false, note: null };
}
