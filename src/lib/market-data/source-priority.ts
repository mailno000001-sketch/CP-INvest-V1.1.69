import { DATA_SOURCE_DIRECTORY } from "./data-source-directory";

export interface ScanProbe {

  httpStatus: number | null;

  latencyMs: number;
  reachable: boolean;
}

export const SOURCE_SCAN_DATE = "2026-11-26";

export const SOURCE_SCAN: Readonly<Record<string, ScanProbe>> = {
  "bseindia": { httpStatus: 403, latencyMs: 37, reachable: false },
  "nseindia": { httpStatus: 403, latencyMs: 37, reachable: false },
  "sebi": { httpStatus: 200, latencyMs: 740, reachable: true },
  "nsdl": { httpStatus: null, latencyMs: 732, reachable: false },
  "cdsl": { httpStatus: null, latencyMs: 11, reachable: false },
  "pib": { httpStatus: 200, latencyMs: 683, reachable: true },
  "mospi": { httpStatus: 200, latencyMs: 728, reachable: true },
  "gst-council": { httpStatus: 200, latencyMs: 1438, reachable: true },
  "rbi-dbie": { httpStatus: null, latencyMs: 678, reachable: false },
  "screener-in": { httpStatus: 200, latencyMs: 329, reachable: true },
  "tijorifinance": { httpStatus: 200, latencyMs: 236, reachable: true },
  "google-finance": { httpStatus: 200, latencyMs: 167, reachable: true },
  "researchbytes": { httpStatus: 200, latencyMs: 3296, reachable: true },
  "alphastreet": { httpStatus: 200, latencyMs: 7132, reachable: true },
  "goindiastocks": { httpStatus: 200, latencyMs: 113, reachable: true },
  "trendlyne": { httpStatus: 405, latencyMs: 18, reachable: true },
  "tradingview-in": { httpStatus: 200, latencyMs: 493, reachable: true },
  "chartink": { httpStatus: 200, latencyMs: 171, reachable: true },
  "investing-in": { httpStatus: 403, latencyMs: 34, reachable: false },
  "topstockresearch": { httpStatus: 200, latencyMs: 903, reachable: true },
  "stockedge": { httpStatus: 200, latencyMs: 972, reachable: true },
  "trendlyne-superstar": { httpStatus: 405, latencyMs: 5, reachable: true },
  "moneycontrol-smart": { httpStatus: 200, latencyMs: 207, reachable: true },
  "crisil-ratings": { httpStatus: 200, latencyMs: 39, reachable: true },
  "icra": { httpStatus: 200, latencyMs: 901, reachable: true },
  "careedge": { httpStatus: 200, latencyMs: 666, reachable: true },
  "indiaratings": { httpStatus: 200, latencyMs: 810, reachable: true },
  "tickertape-redflags": { httpStatus: 200, latencyMs: 63, reachable: true },
  "nclt": { httpStatus: 200, latencyMs: 813, reachable: true },
  "ecourts": { httpStatus: 200, latencyMs: 1095, reachable: true },
  "cibil-suit": { httpStatus: 403, latencyMs: 54, reachable: false },
  "ibbi": { httpStatus: 200, latencyMs: 1054, reachable: true },
  "sat-orders": { httpStatus: 503, latencyMs: 574, reachable: false },
  "mca": { httpStatus: null, latencyMs: 7210, reachable: false },
  "gem": { httpStatus: null, latencyMs: 9001, reachable: false },
  "eprocure": { httpStatus: null, latencyMs: 3897, reachable: false },
  "inpass": { httpStatus: null, latencyMs: 9000, reachable: false },
  "cybex": { httpStatus: 403, latencyMs: 21, reachable: false },
  "dgcis": { httpStatus: 200, latencyMs: 601, reachable: true },
  "siam": { httpStatus: null, latencyMs: 9001, reachable: false },
  "trai": { httpStatus: 200, latencyMs: 805, reachable: true },
  "irdai": { httpStatus: 200, latencyMs: 752, reachable: true },
  "imd": { httpStatus: 200, latencyMs: 982, reachable: true },
  "cea": { httpStatus: null, latencyMs: 9001, reachable: false },
  "ppac": { httpStatus: 200, latencyMs: 1302, reachable: true },
  "usfda": { httpStatus: 401, latencyMs: 52, reachable: true },
  "npci": { httpStatus: 403, latencyMs: 74, reachable: false },
  "tradingeconomics-in": { httpStatus: 200, latencyMs: 451, reachable: true },
  "amfi": { httpStatus: null, latencyMs: 9001, reachable: false },
  "paisabazaar-mf": { httpStatus: 200, latencyMs: 526, reachable: true },
  "mfapi-in": { httpStatus: 404, latencyMs: 482, reachable: true },
  "advisorkhoj": { httpStatus: 200, latencyMs: 213, reachable: true },
  "google-trends": { httpStatus: 200, latencyMs: 404, reachable: true },
  "valuepickr": { httpStatus: 200, latencyMs: 2176, reachable: true },
  "ambitionbox": { httpStatus: 403, latencyMs: 66, reachable: false },
  "moneycontrol-news": { httpStatus: 200, latencyMs: 231, reachable: true },
  "livemint-et": { httpStatus: 200, latencyMs: 47, reachable: true },
  "pib-news": { httpStatus: 200, latencyMs: 293, reachable: true },
  "fda-recalls": { httpStatus: 200, latencyMs: 254, reachable: true },
};

export const ENDPOINT_SCAN: Readonly<Record<string, ScanProbe & { url: string }>> = {
  "yahoo-chart": { url: "https://query1.finance.yahoo.com/v8/finance/chart/RELIANCE.NS", httpStatus: 200, latencyMs: 170, reachable: true },
  "bse-announcements-api": { url: "https://api.bseindia.com/BseIndiaAPI/api/AnnSubCategoryGetData/Page", httpStatus: 403, latencyMs: 31, reachable: false },
  "screener-company-page": { url: "https://www.screener.in/company/RELIANCE/consolidated/", httpStatus: 200, latencyMs: 245, reachable: true },
  "tradingview-scanner": { url: "https://scanner.tradingview.com/india/scan", httpStatus: 429, latencyMs: 30, reachable: true },
  "google-finance-quote": { url: "https://www.google.com/finance/quote/RELIANCE:NSE", httpStatus: 200, latencyMs: 87, reachable: true },
  "moneycontrol-rss": { url: "https://www.moneycontrol.com/rss/business.xml", httpStatus: 200, latencyMs: 232, reachable: true },
  "amfi-portal-navall": { url: "https://portal.amfiindia.com/spages/NAVAll.txt", httpStatus: 200, latencyMs: 537, reachable: true },
  "amfi-www-navall": { url: "https://www.amfiindia.com/spages/NAVAll.txt", httpStatus: null, latencyMs: 9000, reachable: false },
  "mfapi": { url: "https://api.mfapi.in/mf/122639", httpStatus: 200, latencyMs: 228, reachable: true },
  "valuepickr-search": { url: "https://forum.valuepickr.com/search.json", httpStatus: 200, latencyMs: 1131, reachable: true },
};

export type LiveGrade = "A" | "B" | "C" | "D";
const LIVE_GRADE_MEANING: Readonly<Record<LiveGrade, string>> = {
  A: "live / minutes-fresh (real-time quotes, same-hour announcements, breaking news)",
  B: "daily-fresh (end-of-day NAVs, as-filed financials refreshed with each filing)",
  C: "periodic (weekly/monthly statistics, monthly portfolio disclosures)",
  D: "reference (static or slow-changing: patents, litigation archives, directories)",
};

export type AvailabilityGrade = "high" | "medium" | "low";
const AVAILABILITY_MEANING: Readonly<Record<AvailabilityGrade, string>> = {
  high: "verified reachable + broad coverage (the engine's workhorse)",
  medium: "reachable / works from residential networks, partial coverage",
  low: "bot-walled or narrow — kept as a later fallback, honestly",
};

export type ChainRole =
  | "primary"
  | "fallback"
  | "live-leg"
  | "search-angle"
  | "ai-transport"
  | "reference";

export interface ChainEntry {

  sourceId: string;
  role: ChainRole;
  liveGrade: LiveGrade;
  availability: AvailabilityGrade;

  why: string;
}

export interface AppExtraSource {
  id: string;
  name: string;
  site: string;
  provides: string;
}

export const APP_EXTRA_SOURCES: readonly AppExtraSource[] = [
  {
    id: "yahoo",
    name: "Yahoo Finance",
    site: "finance.yahoo.com",
    provides: "Batch live quotes (price/mcap/PE/52w), 10-year price history, balance-sheet summary, fundamentals timeseries (27y deep-history fallback).",
  },
  {
    id: "groww",
    name: "Groww",
    site: "groww.in",
    provides: "Mutual-fund scheme pages (AUM, returns, expense ratio, manager, holdings) and stock profiles — the fund sweep's primary structured source.",
  },
  {
    id: "mfapi",
    name: "MFAPI",
    site: "api.mfapi.in",
    provides: "Full NAV history per scheme code — the NAV backfill leg, cross-verified against AMFI at 0.5%.",
  },
  {
    id: "chittorgarh",
    name: "Chittorgarh",
    site: "chittorgarh.com",
    provides: "Upcoming-IPO timelines, subscription counts and GMP chatter — the fastest IPO-specific tracker site.",
  },
  {
    id: "paisabazaar-mf",
    name: "Paisabazaar",
    site: "paisabazaar.com",
    provides: "Fund scheme pages (AUM, expense ratio, risk level, managers, inception, top holdings) — the replacement leg for the bot-blocked Moneycontrol/ValueResearch/Morningstar trio (V1.1.27).",
  },
  {
    id: "pib-news",
    name: "PIB Live RSS",
    site: "pib.gov.in",
    provides: "The Press Information Bureau's live RSS feed — cabinet decisions, PLI approvals, duty changes (the official source, English-only; zero AI tokens).",
  },
  {

    id: "fda-recalls",
    name: "US FDA openFDA Recalls",
    site: "api.fda.gov",
    provides: "The FDA's own openFDA drug-enforcement API (India-country recalls: Class I/II/III, recalling firm, reason, evolving status) — zero AI tokens.",
  },
];

export type DataDomain =
  | "quotes"
  | "fundamentals"
  | "universe"
  | "nav"
  | "fund-facts"
  | "announcements"
  | "insider"
  | "orders"
  | "ipo"
  | "news"
  | "deep-research";

export interface DomainChain {
  domain: DataDomain;

  delivers: string;

  entries: readonly ChainEntry[];
}

export const DOMAIN_CHAINS: Readonly<Record<DataDomain, DomainChain>> = {
  quotes: {
    domain: "quotes",
    delivers: "Live prices, market cap, PE, 52-week band (per-symbol and batch)",
    entries: [
      { sourceId: "yahoo", role: "primary", liveGrade: "A", availability: "high", why: "Batch quotes for 80 symbols at once with the full field set (price/mcap/PE/52w/volume) — the most live data WITH the most availability, so rank #1." },
      { sourceId: "tradingview-in", role: "fallback", liveGrade: "A", availability: "medium", why: "One POST covers the whole missing list on both NSE+BSE legs — fills Yahoo's gaps; carries BSE data bseindia.com itself blocks us from. 2026-11-26 endpoint probe: HTTP 429 (rate-limited at probe time) — the host is reachable and a rate-limit is a NORMAL cooldown state, never a failure: the per-host circuit breaker skips it instantly and the chain shifts to the next tier in exact order." },
      { sourceId: "google-finance", role: "fallback", liveGrade: "A", availability: "low", why: "Per-symbol quote page, no volume/PE — the last resort that keeps the chain alive; probes EVERY still-missing symbol in 12-symbol waves (v4.16.6: the old 12-symbol cap is gone — waves are pacing, never a drop)." },
      { sourceId: "nseindia", role: "reference", liveGrade: "A", availability: "low", why: "The exchanges are the real-time ground truth, but Akamai blocks automated clients (403 in 235ms) — their quotes reach us through the TradingView/Google legs instead." },
      { sourceId: "bseindia", role: "reference", liveGrade: "A", availability: "low", why: "Same story as NSE — official feed blocked from datacenter IPs; may answer from the owner's residential Windows network." },
    ],
  },
  fundamentals: {
    domain: "fundamentals",
    delivers: "Yearly P&L / balance sheet / cash flow, ratios, shareholding",
    entries: [
      { sourceId: "screener-in", role: "primary", liveGrade: "B", availability: "high", why: "15 years of structured financials + ratios + shareholding, refreshed with each filing; 200/580ms probe — the fundamentals workhorse." },
      { sourceId: "yahoo", role: "fallback", liveGrade: "B", availability: "high", why: "quoteSummary + fundamentals-timeseries: fills NULL balance-sheet cells live and (deep-history) backfills missing YEARS — a screener outage never leaves a company empty." },
      { sourceId: "ai-web", role: "ai-transport", liveGrade: "C", availability: "medium", why: "AI web search fills profile/dossier context the structured sources don't carry — always last." },
    ],
  },
  universe: {
    domain: "universe",
    delivers: "The full listed-company list (~6,500 NSE+BSE+SME securities)",
    entries: [
      { sourceId: "tickertape-redflags", role: "primary", liveGrade: "B", availability: "high", why: "Tickertape's directory is the structured universe foundation (~2,600 stocks with sector + PE fields), 12h TTL." },
      { sourceId: "yahoo", role: "fallback", liveGrade: "B", availability: "high", why: "Yahoo screener pages ADD every listed company tickertape lacks (dual-listing collapse: NSE-main > BSE > SME)." },
      { sourceId: "livemint-et", role: "reference", liveGrade: "C", availability: "medium", why: "ET Markets pages contextualise listings; no automated universe leg." },
    ],
  },
  nav: {
    domain: "nav",
    delivers: "Mutual-fund NAVs (today's + full history)",
    entries: [
      { sourceId: "amfi", role: "primary", liveGrade: "B", availability: "high", why: "AMFI is the official NAV publisher; the portal mirror (200/751ms probe) is tried FIRST because the www host times out from datacenter IPs — same official file." },
      { sourceId: "mfapi-in", role: "fallback", liveGrade: "B", availability: "high", why: "Public JSON API (2026-11-26 endpoint probe: 200/228ms on the /mf/ routes; the bare host root 404s — only the scheme routes serve): full per-scheme NAV history + scheme meta — every AMFI-tracked value cross-checked against it at 0.5% (Rule 11); disagreement is rejected + logged, never written. V1.1.27: promoted to the catalog's second master-fields source." },
    ],
  },
  "fund-facts": {
    domain: "fund-facts",
    delivers: "Mutual-fund deep facts (AUM, returns, expense, manager, holdings)",
    entries: [
      { sourceId: "groww", role: "primary", liveGrade: "B", availability: "high", why: "Scheme pages carry the full deep-field set incl. holdings — the sweep's primary; field-level early-stop means later sites are only asked for what Groww missed." },
      { sourceId: "tickertape-redflags", role: "fallback", liveGrade: "B", availability: "high", why: "Fund pages with returns/risk ratios — reachable (200/566ms) so rank #2." },
      { sourceId: "livemint-et", role: "fallback", liveGrade: "B", availability: "high", why: "ET Money fund pages — reachable host (200/280ms), full field set." },
      { sourceId: "advisorkhoj", role: "fallback", liveGrade: "B", availability: "high", why: "Page + portfolio legs merge field-level; reachable (200/251ms)." },
      { sourceId: "paisabazaar-mf", role: "fallback", liveGrade: "B", availability: "high", why: "Server-rendered fund pages (AUM/expense/risk/manager/inception/holdings) resolved via the mf_fund_page sitemap — live-verified 2026-11-23 (200/642ms, correct-fund attribution on the PPFCF probe); replaced the bot-blocked moneycontrol/ValueResearch/Morningstar legs (V1.1.27)." },
      { sourceId: "ai-web", role: "ai-transport", liveGrade: "C", availability: "medium", why: "ONE field-targeted AI search + bounded LLM extraction, only for fields still missing after EVERY structured site (R5) — always last." },
    ],
  },
  announcements: {
    domain: "announcements",
    delivers: "Corporate actions: buybacks, dividends, splits, bonus, rights, record dates",
    entries: [

      { sourceId: "bseindia", role: "live-leg", liveGrade: "A", availability: "medium", why: "Official exchange announcements — the ORIGIN of every corporate-action story (minutes after filing). Runs FIRST at runtime, zero tokens; 403 from datacenter IPs falls through honestly (may answer from the owner's Windows network)." },
      { sourceId: "nseindia", role: "search-angle", liveGrade: "A", availability: "medium", why: "site:nseindia.com scoped searches carry the exchange's own announcements into the sweep — the official mirror." },
      { sourceId: "bseindia", role: "search-angle", liveGrade: "A", availability: "medium", why: "site:bseindia.com scoped angle — the official mirror when the direct feed is blocked." },
      { sourceId: "moneycontrol-news", role: "live-leg", liveGrade: "B", availability: "high", why: "Live breaking-news RSS (200/360ms probe) — the fastest always-on DOWNSTREAM leg that works everywhere; zero tokens. Runs second at runtime, right after the exchange feed." },
      { sourceId: "pib-news", role: "live-leg", liveGrade: "B", availability: "high", why: "Wave L4 (2026-10-30 probe: 200/~450ms): PIB's live RSS — the Government of India's OWN press channel (cabinet decisions, PLI approvals, duty changes); English-only items feed the intelligence news chain beside the Moneycontrol leg; zero tokens." },
      { sourceId: "fda-recalls", role: "live-leg", liveGrade: "B", availability: "high", why: "Wave L4 (2026-10-30 probe: 200/~340ms): the FDA's own openFDA drug-enforcement JSON (India-country recalls, ~283 records) — the regulator's own record for pharma-plant risk; fetched on FETCH ALL + the 21:00 pass; zero tokens." },
      { sourceId: "google-trends", role: "live-leg", liveGrade: "B", availability: "high", why: "Wave D1 (2026-10-30 probe: 200/~400ms): Google Trends' free daily India trending-searches RSS — what India is actually searching, the cheapest retail-interest leading indicator; English-only items stored via google-trends.ts on FETCH ALL + the 30-minute sweep; zero tokens." },
      { sourceId: "moneycontrol-smart", role: "search-angle", liveGrade: "B", availability: "high", why: "site:moneycontrol.com corporate-action angle — fastest aggregator reporting." },
      { sourceId: "livemint-et", role: "search-angle", liveGrade: "B", availability: "high", why: "site:economictimes.indiatimes.com buyback/rights angle — broad daily coverage." },
      { sourceId: "alphastreet", role: "search-angle", liveGrade: "B", availability: "high", why: "site:alphastreet.com angle — reachable host, same-day coverage." },
      { sourceId: "goindiastocks", role: "search-angle", liveGrade: "B", availability: "high", why: "site:goindiastocks.com small/mid-cap announcement angle." },
      { sourceId: "trendlyne", role: "search-angle", liveGrade: "B", availability: "medium", why: "Aggregates exchange filings within the day; site:trendlyne.com angle." },
    ],
  },
  insider: {
    domain: "insider",
    delivers: "Insider trades: SAST/PIT disclosures, bulk & block deals, pledges",
    entries: [

      { sourceId: "nseindia", role: "search-angle", liveGrade: "A", availability: "medium", why: "Official SAST/PIT disclosures land on the exchange FIRST — site:nseindia.com angles rank #1 for live-ness (direct API is Akamai-blocked)." },
      { sourceId: "bseindia", role: "search-angle", liveGrade: "A", availability: "medium", why: "site:bseindia.com disclosures angle — the second official leg." },
      { sourceId: "moneycontrol-smart", role: "search-angle", liveGrade: "B", availability: "high", why: "site:moneycontrol.com bulk/block-deal angle — same-day reporting." },
      { sourceId: "livemint-et", role: "search-angle", liveGrade: "B", availability: "high", why: "site:economictimes.indiatimes.com + business-standard/livemint/cnbctv18 angles." },
      { sourceId: "alphastreet", role: "search-angle", liveGrade: "B", availability: "high", why: "site:alphastreet.com results/insider angle." },
      { sourceId: "goindiastocks", role: "search-angle", liveGrade: "B", availability: "high", why: "site:goindiastocks.com small-cap insider angle." },
      { sourceId: "stockedge", role: "search-angle", liveGrade: "B", availability: "high", why: "site:stockedge.com whale/delivery angles — fast smart-money aggregation (reachable, 200/1.4s probe)." },
      { sourceId: "trendlyne", role: "search-angle", liveGrade: "B", availability: "medium", why: "Aggregates insider trades within hours of disclosure — the fastest non-exchange source." },
      { sourceId: "trendlyne-superstar", role: "search-angle", liveGrade: "B", availability: "medium", why: "Superstar portfolio moves — the smart-money angle." },
      { sourceId: "nsdl", role: "search-angle", liveGrade: "B", availability: "low", why: "site:nsdl.co.in pledge/lock-in angle — the depository's own disclosure archive (slow site, 3.9s probe)." },
      { sourceId: "cdsl", role: "search-angle", liveGrade: "B", availability: "low", why: "CDSL pledge statistics — AI-sourced facts into red flags (host unreachable from datacenter)." },
    ],
  },
  orders: {
    domain: "orders",
    delivers: "Order wins, tender awards, completions, environmental clearances",
    entries: [

      { sourceId: "bseindia", role: "live-leg", liveGrade: "A", availability: "medium", why: "Companies file new-order announcements to the exchange first — the BSE live feed runs before every search (zero tokens; falls through honestly when blocked)." },
      { sourceId: "livemint-et", role: "search-angle", liveGrade: "B", availability: "high", why: "Business media report order wins within hours — the freshest broad coverage." },
      { sourceId: "moneycontrol-smart", role: "search-angle", liveGrade: "B", availability: "high", why: "site:moneycontrol.com + generic order-win angles — same-day reporting." },
      { sourceId: "trendlyne", role: "search-angle", liveGrade: "B", availability: "medium", why: "Order-book tracking aggregation — a day behind media." },
      { sourceId: "eprocure", role: "search-angle", liveGrade: "B", availability: "low", why: "site:eprocure.gov.in — official defence/railway/highway tenders (re-probed 2026-11-26: the portal times out from datacenter IPs again, so it drops back beside GeM — search-index coverage; may answer from the owner's residential network)." },
      { sourceId: "gem", role: "search-angle", liveGrade: "B", availability: "low", why: "site:gem.gov.in — official government e-marketplace order awards (ground truth; host still times out from datacenter IPs, search-index coverage only)." },
      { sourceId: "inpass", role: "search-angle", liveGrade: "D", availability: "low", why: "site:ipindiaservices.gov.in patent-granted angle — an IP-moat signal, slow-changing." },
    ],
  },
  ipo: {
    domain: "ipo",
    delivers: "Upcoming IPOs: timelines, subscription, GMP, lot sizes",
    entries: [

      { sourceId: "chittorgarh", role: "search-angle", liveGrade: "A", availability: "medium", why: "The fastest IPO-dedicated tracker — site:chittorgarh.com carries timelines + GMP within hours." },
      { sourceId: "livemint-et", role: "search-angle", liveGrade: "B", availability: "high", why: "IPO-opening news angles — broad same-day coverage." },
      { sourceId: "moneycontrol-smart", role: "search-angle", liveGrade: "B", availability: "high", why: "Moneycontrol IPO coverage + SME-IPO angles." },
      { sourceId: "sebi", role: "search-angle", liveGrade: "B", availability: "medium", why: "Official DRHP/RHP filings — the ground-truth leg (reachable, 200/667ms), a beat behind the news cycle." },
    ],
  },
  news: {
    domain: "news",
    delivers: "Per-company latest news flow (live RSS + searched coverage)",
    entries: [

      { sourceId: "moneycontrol-news", role: "live-leg", liveGrade: "A", availability: "high", why: "A primary newsroom on an always-on live RSS — fetched FIRST, its company-matched headlines lead the merged list, real news survives AI rate-limits (200/360ms probe)." },
      { sourceId: "valuepickr", role: "live-leg", liveGrade: "B", availability: "high", why: "The community forum's ground-research threads — a zero-token live leg that joins as first-class sources (200/1982ms probe)." },
      { sourceId: "livemint-et", role: "search-angle", liveGrade: "B", availability: "high", why: "site:economictimes + livemint news angles fill what RSS didn't already carry (URL-dedupe — only the missing stories)." },
      { sourceId: "moneycontrol-smart", role: "search-angle", liveGrade: "B", availability: "high", why: "site:moneycontrol.com deep-news angle for the still-missing slots." },
    ],
  },
  "deep-research": {
    domain: "deep-research",
    delivers: "The AI dossier layer: fundamentals context, macro, litigation, ratings, sector, governance",

    entries: [
      { sourceId: "valuepickr", role: "live-leg", liveGrade: "B", availability: "high", why: "Runs BEFORE the AI searches (zero tokens, live community threads) — ground research that survives rate-limits." },
      { sourceId: "screener-in", role: "search-angle", liveGrade: "B", availability: "high", why: "Financials/shareholding context angle." },
      { sourceId: "tijorifinance", role: "search-angle", liveGrade: "B", availability: "high", why: "Product-wise revenue breakup + raw-material dependence." },
      { sourceId: "alphastreet", role: "search-angle", liveGrade: "B", availability: "high", why: "Concall highlights within hours of results." },
      { sourceId: "crisil-ratings", role: "search-angle", liveGrade: "B", availability: "high", why: "Rating rationales — real order-book + liquidity stress (all four rating houses reachable)." },
      { sourceId: "icra", role: "search-angle", liveGrade: "B", availability: "high", why: "Working-capital cycle + debt-repayment capacity." },
      { sourceId: "careedge", role: "search-angle", liveGrade: "B", availability: "high", why: "Corporate debt evaluations." },
      { sourceId: "indiaratings", role: "search-angle", liveGrade: "B", availability: "high", why: "Independent mid-cap debt analysis." },
      { sourceId: "tickertape-redflags", role: "search-angle", liveGrade: "B", availability: "high", why: "ASM/GSM + pledge red-flag checklist." },
      { sourceId: "ibbi", role: "live-leg", liveGrade: "B", availability: "high", why: "Official CIRP status + the forum-indexed orders repository — legal-proceedings.ts's live-pinned NCLT/NCLAT sweep (investor-review lanes 2+6, 2026-11-06: re-probed 200-reachable from datacenters, the rows store only for listed-universe parties)." },
      { sourceId: "tradingeconomics-in", role: "search-angle", liveGrade: "B", availability: "high", why: "Macro indicators backdrop." },
      { sourceId: "chartink", role: "search-angle", liveGrade: "B", availability: "high", why: "Technical scanner reads." },
      { sourceId: "topstockresearch", role: "search-angle", liveGrade: "B", availability: "high", why: "Cash-flow screeners + candlestick scans." },
      { sourceId: "trendlyne", role: "search-angle", liveGrade: "B", availability: "medium", why: "Brokerage consensus + forensic DVM scores." },
      { sourceId: "researchbytes", role: "search-angle", liveGrade: "B", availability: "medium", why: "Concall transcripts + broker research." },
      { sourceId: "pib", role: "search-angle", liveGrade: "B", availability: "medium", why: "Cabinet decisions + PLI approvals — policy ground truth (re-probed 2026-11-13: pib.gov.in answers in 568ms, up from the slow-from-datacenter band)." },
      { sourceId: "investing-in", role: "search-angle", liveGrade: "B", availability: "low", why: "Pivot levels + global index impact (403 probe)." },
      { sourceId: "npci", role: "search-angle", liveGrade: "B", availability: "low", why: "Monthly UPI/IMPS volumes (403 probe — search-index coverage)." },
      { sourceId: "imd", role: "search-angle", liveGrade: "B", availability: "low", why: "Weekly seasonal monsoon rainfall, all-India + four regions — the homepage probes 200 but the report ladder the Wave D4 deterministic leg (imd-monsoon.ts) reads is bot-walled from datacenter IPs; AI search coverage + FETCH ALL on the owner's machine." },
      { sourceId: "sat-orders", role: "live-leg", liveGrade: "B", availability: "low", why: "SEBI SAT appeal orders — the enforcement follow-through; deterministic candidate routes, 503-walled from datacenters (live-probed 2026-11-06), desktop-fetched by the same legal-proceedings sweep." },
      { sourceId: "mospi", role: "search-angle", liveGrade: "C", availability: "high", why: "Official CPI/IIP/GDP." },
      { sourceId: "gst-council", role: "search-angle", liveGrade: "C", availability: "high", why: "Monthly GST collections + rate changes." },
      { sourceId: "irdai", role: "search-angle", liveGrade: "C", availability: "high", why: "Monthly insurance premiums." },
      { sourceId: "nclt", role: "search-angle", liveGrade: "C", availability: "high", why: "Insolvency petitions (IBC) — re-probed 2026-11-13: the portal now answers from datacenter IPs (200/649ms), so the angle climbs out of the low band." },
      { sourceId: "ecourts", role: "search-angle", liveGrade: "C", availability: "high", why: "Commercial litigation archives — re-probed 2026-11-13: eCourts answers (200/979ms)." },
      { sourceId: "dgcis", role: "search-angle", liveGrade: "C", availability: "high", why: "Official monthly trade data — re-probed 2026-11-13: commerce.gov.in answers (200/683ms)." },
      { sourceId: "trai", role: "search-angle", liveGrade: "C", availability: "high", why: "Telecom VLR subscriber data — re-probed 2026-11-13: TRAI serves the datacenter (200/759ms)." },
      { sourceId: "ppac", role: "search-angle", liveGrade: "C", availability: "high", why: "GRM + gas prices — re-probed 2026-11-13: PPAC pages answer (200/1.3s)." },
      { sourceId: "siam", role: "search-angle", liveGrade: "C", availability: "low", why: "Monthly auto production/dispatch — re-probed 2026-11-26: the portal times out from datacenter IPs (was 200 at 6.6s on 2026-11-13); the deterministic leg keeps its honest-unreachable fallback, AI search covers the rest." },
      { sourceId: "cea", role: "search-angle", liveGrade: "C", availability: "low", why: "Power PLF + coal stocks — re-probed 2026-11-26: the CEA dashboard times out from datacenter IPs (9s), so the deterministic leg keeps its honest-unreachable fallback and the AI angle covers it." },
      { sourceId: "cibil-suit", role: "search-angle", liveGrade: "C", availability: "low", why: "Suit-filed accounts / wilful defaulters." },
      { sourceId: "cybex", role: "search-angle", liveGrade: "C", availability: "low", why: "Daily customs-port tracking." },
      { sourceId: "rbi-dbie", role: "search-angle", liveGrade: "C", availability: "low", why: "Sectoral bank-credit deployment." },
      { sourceId: "usfda", role: "search-angle", liveGrade: "C", availability: "low", why: "Form 483s + import alerts on pharma plants." },
      { sourceId: "ambitionbox", role: "search-angle", liveGrade: "C", availability: "low", why: "Employee reviews + attrition signals." },
      { sourceId: "mca", role: "search-angle", liveGrade: "D", availability: "low", why: "Directors + registered charges (MCA-21) — static registry." },
      { sourceId: "ai-web", role: "ai-transport", liveGrade: "C", availability: "medium", why: "The AI web-search + LLM synthesis layer — always the LAST leg of every research cascade (R5: not a website, the transport; it never outranks a data site)." },
    ],
  },
};

export interface EngineAssignment {

  engineId: string;

  engineName: string;

  domain: DataDomain;

  cascade: "field-level" | "symbol-level" | "coverage-level";
  note: string;
}

export const ENGINE_ASSIGNMENTS: readonly EngineAssignment[] = [
  { engineId: "live-quote-chain", engineName: "Live quote chain (dossier + import + universe)", domain: "quotes", cascade: "symbol-level", note: "Yahoo → TradingView → Google Finance; the first tier that serves a symbol wins, later tiers only fill the still-missing symbols. Per-quote source tag recorded (v4.15). Cooldown contract: a 429/circuit-open host is a NORMAL rate-limit state — logged at warn level (never an error), skipped instantly, and the very next tier in the priority order serves immediately. The crosscheck-engine (2026-11-26) cross-verifies the served price against the second source in the payload and auto-repairs a conflicted value from the next sources in the chain (2-of-3 majority)." },
  { engineId: "live-import", engineName: "Fundamentals import (live-import)", domain: "fundamentals", cascade: "field-level", note: "Screener.in primary (full page) → Yahoo fills only NULL cells + missing years; screener-vs-Yahoo conflicts verified (Rule 11) and a screener outage now falls through to the Yahoo deep-history gap-fill." },
  { engineId: "deep-history", engineName: "Deep history backfill", domain: "fundamentals", cascade: "field-level", note: "Yahoo fundamentals-timeseries, CREATE-ONLY — never overwrites a screener-served year; fills the years screener lacks." },
  { engineId: "universe", engineName: "Universe builder", domain: "universe", cascade: "coverage-level", note: "Tickertape directory first; Yahoo-screener ADDS only companies tickertape lacks; dormant Kite rows last. LiveStock rows persist only the Yahoo leg — a newer refresh of the same source, never a cross-source overwrite." },
  { engineId: "amfi-master", engineName: "AMFI master + NAV chain", domain: "nav", cascade: "field-level", note: "AMFI portal mirror FIRST (scan-verified), www host fallback; MFAPI history fills only missing dates, cross-checked at 0.5% (Rule 11)." },
  { engineId: "fund-deep-sweep", engineName: "Fund deep sweep (multi-source)", domain: "fund-facts", cascade: "field-level", note: "The model cascade: priority order → early-stop when every field is served → first-non-null wins → AI layer last, field-targeted (R1–R7). V1.1.27: the bot-blocked moneycontrol/ValueResearch/Morningstar legs were REMOVED and replaced by paisabazaar-mf (live-verified) — the sweep's real structured order in full: groww → tickertape → ET → advisorkhoj → paisabazaar → AI. Master fields: amfi → mfapi-in." },
  { engineId: "ca-tracker", engineName: "Corporate-actions tracker", domain: "announcements", cascade: "coverage-level", note: "BSE live feed + Moneycontrol RSS live legs FIRST (zero tokens), then site:-scoped searches in priority order; URL-dedupe means each later site only adds what's still missing." },
  { engineId: "insider-tracker", engineName: "Insider tracker", domain: "insider", cascade: "coverage-level", note: "Official exchange angles first, aggregators next, news last — reordered by live grade (v4.15)." },
  { engineId: "order-tracker", engineName: "Order tracker", domain: "orders", cascade: "coverage-level", note: "BSE live feed first leg (v4.15), then order-win news angles, official tender portals after — URL-dedupe keeps it missing-only." },
  { engineId: "ipo-tracker", engineName: "IPO tracker", domain: "ipo", cascade: "coverage-level", note: "Chittorgarh + news angles first (freshest), SEBI official DRHP/RHP after." },
  { engineId: "intelligence", engineName: "Company intelligence (news dossier)", domain: "news", cascade: "coverage-level", note: "Moneycontrol RSS live leg first; the latest-news AI search only runs when RSS coverage is thin — only the missing coverage is searched (v4.15)." },
  { engineId: "deep-research", engineName: "AI deep research (dossiers)", domain: "deep-research", cascade: "coverage-level", note: "ValuePickr live leg BEFORE the AI searches (v4.15); angled searches in priority order; only NEW sources go to the LLM on refresh." },
  { engineId: "price-history", engineName: "Price history (tracked + backfill)", domain: "quotes", cascade: "field-level", note: "The terminal's own tracked day always wins (ON CONFLICT DO NOTHING on backfill) — Yahoo history only fills missing days." },
  { engineId: "mf-nav-backfill", engineName: "NAV backfill", domain: "nav", cascade: "field-level", note: "MFAPI fills only dates with no stored point; stored values are never overwritten." },
];

const LIVE_GRADE_RANK: Record<LiveGrade, number> = { A: 0, B: 1, C: 2, D: 3 };
const AVAILABILITY_RANK: Record<AvailabilityGrade, number> = { high: 0, medium: 1, low: 2 };

export function byOwnerRule(a: ChainEntry, b: ChainEntry): number {
  const d = LIVE_GRADE_RANK[a.liveGrade] - LIVE_GRADE_RANK[b.liveGrade];
  if (d !== 0) return d;
  return AVAILABILITY_RANK[a.availability] - AVAILABILITY_RANK[b.availability];
}

export function chainForDomain(domain: DataDomain): readonly ChainEntry[] {
  const chain = DOMAIN_CHAINS[domain];
  const websites = chain.entries.filter((e) => e.role !== "ai-transport").sort(byOwnerRule);
  const ai = chain.entries.filter((e) => e.role === "ai-transport");
  return [...websites, ...ai];
}

export function chainSourceIds(domain: DataDomain): string[] {
  return chainForDomain(domain).map((e) => e.sourceId);
}

export function enginesForDomain(domain: DataDomain): EngineAssignment[] {
  return ENGINE_ASSIGNMENTS.filter((e) => e.domain === domain);
}

export function assignmentForEngine(engineId: string): EngineAssignment | null {
  return ENGINE_ASSIGNMENTS.find((e) => e.engineId === engineId) ?? null;
}

export function allKnownSourceIds(): string[] {
  const ids = new Set<string>(DATA_SOURCE_DIRECTORY.map((d) => d.id));
  for (const s of APP_EXTRA_SOURCES) ids.add(s.id);
  ids.add("ai-web");
  return [...ids];
}

export function sourceMeta(sourceId: string): { id: string; name: string; site: string; url: string | null; scan: ScanProbe | null; inDirectory: boolean } {
  const dir = DATA_SOURCE_DIRECTORY.find((d) => d.id === sourceId);
  if (dir) return { id: dir.id, name: dir.name, site: new URL(dir.url).host, url: dir.url, scan: SOURCE_SCAN[dir.id] ?? null, inDirectory: true };
  const extra = APP_EXTRA_SOURCES.find((s) => s.id === sourceId);
  if (extra) return { id: extra.id, name: extra.name, site: extra.site, url: `https://${extra.site}`, scan: null, inDirectory: false };
  if (sourceId === "ai-web")
    return { id: "ai-web", name: "AI web search + LLM", site: "(provider web_search)", url: null, scan: null, inDirectory: false };
  return { id: sourceId, name: sourceId, site: sourceId, url: null, scan: SOURCE_SCAN[sourceId] ?? null, inDirectory: false };
}

export function scanSummary(): { date: string; total: number; reachable: number; blocked: number; unreachable: number; note: string } {
  const all = Object.values(SOURCE_SCAN);
  return {
    date: SOURCE_SCAN_DATE,
    total: all.length,
    reachable: all.filter((s) => s.reachable).length,

    blocked: all.filter((s) => !s.reachable && s.httpStatus != null).length,

    unreachable: all.filter((s) => !s.reachable && s.httpStatus == null).length,
    note: "Probed from this machine's network (datacenter IP). The Windows desktop build runs from a residential network where the Akamai-guarded exchange sites (NSE/BSE) usually answer — the code keeps every leg with honest fallbacks either way.",
  };
}

export function sourcePriorityView(): {
  rule: string[];
  scan: ReturnType<typeof scanSummary>;
  endpoints: Record<string, ScanProbe & { url: string }>;
  chains: Array<{ domain: DataDomain; delivers: string; entries: Array<ChainEntry & { name: string; site: string; url: string | null; scanStatus: number | null; scanLatencyMs: number | null; scanReachable: boolean | null }> }>;
  engines: EngineAssignment[];
  liveGradeMeaning: Record<LiveGrade, string>;
  availabilityMeaning: Record<AvailabilityGrade, string>;
} {
  const chains = (Object.keys(DOMAIN_CHAINS) as DataDomain[]).map((domain) => {
    const chain = DOMAIN_CHAINS[domain];
    return {
      domain,
      delivers: chain.delivers,
      entries: chainForDomain(domain).map((e) => {
        const meta = sourceMeta(e.sourceId);
        return {
          ...e,
          name: meta.name,
          site: meta.site,
          url: meta.url,
          scanStatus: meta.scan?.httpStatus ?? null,
          scanLatencyMs: meta.scan?.latencyMs ?? null,
          scanReachable: meta.scan ? meta.scan.reachable : null,
        };
      }),
    };
  });
  return {
    rule: [
      "LIVE FIRST — the website with the most latest/live data is the primary and gets the full fetch.",
      "AVAILABILITY TIEBREAK — equally-live websites are ranked by data availability.",
      "MISSING-ONLY CASCADE — each next website is queried ONLY for data still missing.",
      "NO CONFLICT — a value filled by an earlier source is never overwritten; numeric disagreements go through the verification gate (rejected + logged).",
      "NO FETCH FAILURE — a failing source is skipped honestly; if every source fails, stored data survives untouched.",
    ],
    scan: scanSummary(),
    endpoints: { ...ENDPOINT_SCAN },
    chains,
    engines: [...ENGINE_ASSIGNMENTS],
    liveGradeMeaning: { ...LIVE_GRADE_MEANING },
    availabilityMeaning: { ...AVAILABILITY_MEANING },
  };
}
