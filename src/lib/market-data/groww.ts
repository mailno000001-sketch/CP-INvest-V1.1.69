import { cached, TTL } from "./cache";
import { httpFetch, readBodyBounded, logFetchFailure } from "./http";

export interface GrowwAnalystRatings {
  buy: number | null;
  hold: number | null;
  sell: number | null;
  targetPrice: number | null;
}

export interface GrowwProfile {
  ticker: string;
  growwId: string | null;
  about: string | null;
  sector: string | null;
  analystRatings: GrowwAnalystRatings;
  peers: string[];
  marketCapCr: number | null;
  pe: number | null;
  source: "groww";
  fetchedAt: string;
  degraded: string | null;
}

class GrowwUnreachableError extends Error {}

const GROWW_BASE = "https://groww.in";
const SEARCH_URL = (q: string) => `${GROWW_BASE}/v1/api/stocks_data/v1/search?q=${encodeURIComponent(q)}`;
const PAGE_URL = (slug: string) => `${GROWW_BASE}/stocks/${slug}`;
const ANALYST_RATINGS_URL = (id: string) => `${GROWW_BASE}/v1/api/stocks_data/v1/company/${encodeURIComponent(id)}/analyst_ratings`;

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

async function fetchJson(url: string, timeoutMs = 12_000): Promise<{ ok: boolean; status: number; body: unknown } | null> {
  try {
    const res = await httpFetch(url, {
      timeoutMs,
      headers: {
        "User-Agent": BROWSER_UA,
        Accept: "application/json, text/plain, */*",
        "Accept-Language": "en-US,en;q=0.9",
        Referer: `${GROWW_BASE}/`,
      },
    });
    const text = await readBodyBounded(res, timeoutMs);
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    return { ok: res.ok, status: res.status, body };
  } catch {
    return null;
  }
}

async function fetchGrowwPageState(slug: string, timeoutMs = 12_000): Promise<GrowwPageState | null> {
  try {
    const res = await httpFetch(PAGE_URL(slug), {
      timeoutMs,
      headers: {
        "User-Agent": BROWSER_UA,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        Referer: `${GROWW_BASE}/`,
      },
    });
    if (!res.ok) return null;
    const html = await readBodyBounded(res, timeoutMs);
    return extractPageState(html);
  } catch {
    return null;
  }
}

interface GrowwPageState {
  header: {
    searchId?: string;
    isin?: string | null;
    displayName?: string;
    growwCompanyId?: string;
    industryName?: string | null;
    nseScriptCode?: string | null;
    bseScriptCode?: string | null;
  };
  details: { businessSummary?: string | null };
  fundamentals: Array<{ name?: string; shortName?: string; value?: string | number | null }>;
  peers: Array<{ nseScriptCode?: string | null; bseScriptCode?: string | null }>;
}

function extractPageState(html: string): GrowwPageState | null {

  const re = /<script[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    try {
      const parsed = JSON.parse(m[1]) as {
        props?: { pageProps?: { stockData?: Record<string, unknown> } };
      };
      const sd = parsed.props?.pageProps?.stockData;
      if (sd) return normalizePageState(sd);
    } catch (err) {
      console.debug("groww page-state skip:", err);
    }
  }
  return null;
}

function normalizePageState(sd: Record<string, unknown>): GrowwPageState {
  const header = (sd.header ?? {}) as GrowwPageState["header"];
  const details = (sd.details ?? {}) as GrowwPageState["details"];
  const fundamentals = Array.isArray(sd.fundamentals)
    ? (sd.fundamentals as GrowwPageState["fundamentals"])
    : [];
  const peerList =
    ((sd.similarAssets as { peerList?: unknown[] } | undefined)?.peerList ?? []) as Array<
      { companyHeader?: { nseScriptCode?: string | null; bseScriptCode?: string | null } } | undefined
    >;
  return {
    header,
    details,
    fundamentals,
    peers: peerList
      .map((p) => p?.companyHeader)
      .filter((c): c is { nseScriptCode?: string | null; bseScriptCode?: string | null } => !!c),
  };
}

function pageMatchesTicker(state: GrowwPageState, ticker: string): boolean {
  const nse = (state.header.nseScriptCode ?? "").trim().toUpperCase();
  const bse = (state.header.bseScriptCode ?? "").trim().toUpperCase();
  return nse === ticker || bse === ticker;
}

interface GrowwSearchCandidate {
  id: string | null;
  slug: string | null;
  nseScriptCode: string | null;
  bseScriptCode: string | null;
  name: string | null;
}

interface SearchHitLike {
  id?: string | number;
  searchId?: string;
  slug?: string;
  symbol?: string;
  nseScriptCode?: string;
  nse_script_code?: string;
  nseCode?: string;
  bseScriptCode?: string;
  bse_script_code?: string;
  bseCode?: string;
  name?: string;
  displayName?: string;
  companyName?: string;
}

function harvestSearchCandidates(node: unknown, out: SearchHitLike[], depth = 0): void {
  if (depth > 4 || node === null || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) harvestSearchCandidates(item, out, depth + 1);
    return;
  }
  const obj = node as Record<string, unknown>;
  const hasCode = ["symbol", "nseScriptCode", "nse_script_code", "nseCode", "bseScriptCode", "bse_script_code", "bseCode"].some(
    (k) => typeof obj[k] === "string" && (obj[k] as string).length > 0,
  );
  if (hasCode) out.push(obj as SearchHitLike);
  else for (const v of Object.values(obj)) harvestSearchCandidates(v, out, depth + 1);
}

async function searchGroww(query: string): Promise<GrowwSearchCandidate[] | null> {
  const res = await fetchJson(SEARCH_URL(query), 12_000);

  if (!res) return null;
  if (!res.ok && (res.status === 403 || res.status === 502)) return null;
  const hits: SearchHitLike[] = [];
  harvestSearchCandidates(res.body, hits);
  return hits.slice(0, 25).map((h) => ({
    id: h.id != null ? String(h.id) : null,
    slug: h.searchId ?? h.slug ?? null,
    nseScriptCode: h.nseScriptCode ?? h.nse_script_code ?? h.nseCode ?? h.symbol ?? null,
    bseScriptCode: h.bseScriptCode ?? h.bse_script_code ?? h.bseCode ?? null,
    name: h.name ?? h.displayName ?? h.companyName ?? null,
  }));
}

function pickNumber(obj: Record<string, unknown>, keys: string[]): number | null {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v.replace(/[₹,\s]/g, "")))) {
      return Number(v.replace(/[₹,\s]/g, ""));
    }
  }
  return null;
}

async function fetchAnalystRatings(growwId: string): Promise<GrowwAnalystRatings> {
  const empty: GrowwAnalystRatings = { buy: null, hold: null, sell: null, targetPrice: null };
  const res = await fetchJson(ANALYST_RATINGS_URL(growwId), 8_000);
  if (!res || !res.ok || !res.body || typeof res.body !== "object") return empty;
  const obj = res.body as Record<string, unknown>;
  return {
    buy: pickNumber(obj, ["buy", "buyCount", "noOfBuys", "buy_count", "strongBuy", "analystBuy"]),
    hold: pickNumber(obj, ["hold", "holdCount", "noOfHolds", "hold_count", "neutral", "analystHold"]),
    sell: pickNumber(obj, ["sell", "sellCount", "noOfSells", "sell_count", "strongSell", "analystSell"]),
    targetPrice: pickNumber(obj, ["targetPrice", "target_price", "avgTargetPrice", "averageTargetPrice", "meanTargetPrice"]),
  };
}

function parseMarketCapCr(raw: string | number | null | undefined): number | null {
  if (raw == null) return null;
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  const s = raw.replace(/[₹,\s]/g, "").trim();
  const m = s.match(/^([\d.]+)(Cr|cr|CR|kCr|TCr)?$/);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n)) return null;
  if (m[2] === "kCr") return n * 1000;
  if (m[2] === "TCr") return n * 100_000;
  return n;
}

function parsePe(state: GrowwPageState): number | null {
  const row = state.fundamentals.find((f) => /^p\/?e/i.test((f.name ?? f.shortName ?? "").trim()));
  if (!row || row.value == null) return null;
  if (typeof row.value === "number") return Number.isFinite(row.value) ? row.value : null;
  const n = Number(String(row.value).replace(/[₹,\s]/g, ""));
  return Number.isFinite(n) ? n : null;
}

const CORPORATE_SUFFIX = /\s+(limited|ltd\.?|pvt\.?|private|plc|co\.?|corp\.?|corporation|incorporated)$/i;

function slugCandidates(ticker: string, companyName?: string | null): string[] {
  const out: string[] = [];
  const push = (s: string) => {
    const slug = s
      .toLowerCase()
      .replace(/&/g, "and")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    if (slug && slug.length >= 2 && !out.includes(slug)) out.push(slug);
  };
  const full = (companyName ?? "").replace(/\s*\(.*\)\s*/g, " ").trim();
  if (full) {
    let stripped = full;
    while (CORPORATE_SUFFIX.test(stripped)) stripped = stripped.replace(CORPORATE_SUFFIX, "").trim();
    if (stripped && stripped !== full) {

      push(`${stripped} ltd`);
      push(stripped);
      push(`${stripped} limited`);
    }
    push(full);
    push(`${full} ltd`);
  }
  push(ticker.toLowerCase());
  return out.slice(0, 12);
}

function degradedProfile(ticker: string, note: string): GrowwProfile {
  return {
    ticker,
    growwId: null,
    about: null,
    sector: null,
    analystRatings: { buy: null, hold: null, sell: null, targetPrice: null },
    peers: [],
    marketCapCr: null,
    pe: null,
    source: "groww",
    fetchedAt: new Date().toISOString(),
    degraded: note,
  };
}

export async function getGrowwProfile(ticker: string, companyName?: string | null): Promise<GrowwProfile> {
  const t = ticker.trim().toUpperCase();
  const noteParts: string[] = [];
  try {
    return await cached(`groww:${t}`, TTL.fundamentals, async () => {

      let slug: string | null = null;
      let growwId: string | null = null;
      const queries = [t, ...(companyName ? [companyName] : [])];
      for (const q of queries) {
        const candidates = await searchGroww(q);
        if (candidates == null) {
          noteParts.push(`groww search API unreachable for "${q}"`);
          break;
        }
        const match =
          candidates.find((c) => (c.nseScriptCode ?? "").toUpperCase() === t) ??
          candidates.find((c) => (c.bseScriptCode ?? "").toUpperCase() === t);
        if (match) {
          slug = match.slug;
          growwId = match.id;
          break;
        }
      }

      let state: GrowwPageState | null = null;
      const triedSlugs: string[] = [];
      if (!slug) {
        for (const cand of slugCandidates(t, companyName)) {
          triedSlugs.push(cand);
          const st = await fetchGrowwPageState(cand);
          if (st && pageMatchesTicker(st, t)) {
            state = st;
            slug = cand;
            break;
          }
        }
      } else {

        const st = await fetchGrowwPageState(slug);
        if (st && pageMatchesTicker(st, t)) state = st;
        else slug = null;
      }

      if (!state) {

        throw new GrowwUnreachableError(
          `Groww has no matching page for ${t}` +
            (triedSlugs.length ? ` (tried: ${triedSlugs.join(", ")})` : "") +
            (noteParts.length ? ` — ${noteParts.join("; ")}` : ""),
        );
      }

      growwId = state.header.growwCompanyId ?? growwId;

      const peers = state.peers
        .map((p) => (p.nseScriptCode ?? p.bseScriptCode ?? "").trim().toUpperCase())
        .filter((c) => c.length > 0)
        .slice(0, 10);
      const mcapRow = state.fundamentals.find((f) => /market\s*cap/i.test(f.name ?? f.shortName ?? ""));
      const profile: GrowwProfile = {
        ticker: t,
        growwId: growwId ?? null,
        about: state.details.businessSummary?.trim() || null,
        sector: state.header.industryName?.trim() || null,
        analystRatings: { buy: null, hold: null, sell: null, targetPrice: null },
        peers,
        marketCapCr: parseMarketCapCr(mcapRow?.value),
        pe: parsePe(state),
        source: "groww",
        fetchedAt: new Date().toISOString(),
        degraded: null,
      };

      if (profile.growwId) {
        profile.analystRatings = await fetchAnalystRatings(profile.growwId);
      }
      return profile;
    }).then(({ value }) => value);
  } catch (err) {
    if (err instanceof GrowwUnreachableError) return degradedProfile(t, err.message);

    logFetchFailure(`[groww] profile failed for ${t}`, (err as Error).message);
    return degradedProfile(t, `Groww source unavailable for ${t} (${(err as Error).message ?? "unknown error"}).`);
  }
}
