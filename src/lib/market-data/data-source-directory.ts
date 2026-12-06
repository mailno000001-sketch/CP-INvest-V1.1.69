export type DirectoryIntegration = "LIVE-FETCH" | "SEARCH-ANGLE" | "AI-SOURCED" | "DOCUMENTED";

export interface DirectoryEntry {

  id: string;

  name: string;

  url: string;

  category:
    | "Primary Sources & Depositories"
    | "Government Policy & Macro"
    | "Deep Fundamentals & Valuation"
    | "Concalls & Institutional Research"
    | "Technical Analysis & Scanners"
    | "Smart Money & Insider Trades"
    | "Credit Ratings & Solvency"
    | "Litigation & Defaults"
    | "Corporate Structure & Promoters"
    | "Orders, Tenders & Clearances"
    | "Supply Chain & Trade Data"
    | "Sector Regulators"
    | "Commodities & Macro Indexes"
    | "Corporate Governance"
    | "Mutual Funds & ETFs"
    | "Ground Research & News";

  provides: string;

  integration: DirectoryIntegration;

  usage: string;
}

export const DATA_SOURCE_DIRECTORY: readonly DirectoryEntry[] = [

  {
    id: "bseindia",
    name: "BSE India",
    url: "https://www.bseindia.com",
    category: "Primary Sources & Depositories",
    provides: "Official company announcements (PDFs), new orders, AGM, dividends, bonus, splits and SEBI insider-trading (PIT/SAST) disclosures.",
    integration: "LIVE-FETCH",
    usage: "Corporate-actions + announcements + insider sweeps: the BSE announcements feed is fetched directly (best-effort — Akamai may block datacenter IPs; then the site: scoped search angles take over).",
  },
  {
    id: "nseindia",
    name: "NSE India",
    url: "https://www.nseindia.com",
    category: "Primary Sources & Depositories",
    provides: "Real-time cash-market quotes, exact daily delivery-volume percentages and bulk/block deals; Wave D5 (2026-10-30): the daily short-selling disclosure (settled shares sold short, per symbol) now has a deterministic leg too.",
    integration: "SEARCH-ANGLE",
    usage: "site:nseindia.com scoped queries in the insider, corporate-actions and order sweeps; NSE bulk/block deals feed the SastTrade table. Wave D5 (2026-10-30, ALL-PHASES): nse-short-selling.ts parses the daily disclosure CSV into ShortInterestRow (3-day window, BigInt-guarded quantities) on FETCH ALL — datacenter-blocked (403) from this sandbox, runs on the owner's machine; served via /api/short-interest + the Events regulator tab.",
  },
  {
    id: "sebi",
    name: "SEBI",
    url: "https://www.sebi.gov.in",
    category: "Primary Sources & Depositories",
    provides: "Upcoming IPO red-herring prospectuses (DRHP/RHP), promoter investigations/orders and regulatory restrictions.",
    integration: "AI-SOURCED",
    usage: "IPO tracker + deep-research dossiers surface SEBI orders and DRHP/RHP filings through the AI web-search layer. (Wave L4 live-probe 2026-10-30: sebi.gov.in is datacenter-blocked from this sandbox — the RSS endpoints refused (HTTP 000/500) — so no deterministic leg is promotable from here; the AI angle stands until the owner's desktop live-probes a reachable feed.)",
  },
  {
    id: "nsdl",
    name: "NSDL",
    url: "https://nsdl.co.in",
    category: "Primary Sources & Depositories",
    provides: "FPI sector-wise investment monitoring, foreign-investment limit utilisation and demat statistics.",
    integration: "SEARCH-ANGLE",
    usage: "Insider-sweep battery: site:nsdl.co.in pledge/lock-in disclosure angle (v4.9 wiring pass) — promoter-pledge signals from the depository itself.",
  },
  {
    id: "cdsl",
    name: "CDSL",
    url: "https://cdslindia.com",
    category: "Primary Sources & Depositories",
    provides: "Official promoter share pledge/unpledge statistics and retail-investor participation trends.",
    integration: "AI-SOURCED",
    usage: "Promoter pledge facts in the deep-research dossier and the red-flags engine (pledge % from shareholding sweeps). (Wave L4 live-probe 2026-10-30: the public site serves only AGGREGATE depository statistics — no free per-company pledge file was found — and the per-name pledge need is already covered deterministically by the Trendlyne + NSE corp-pledge legs in promoter-pledge.ts; the AI angle stands.)",
  },

  {
    id: "pib",
    name: "PIB — Press Information Bureau",
    url: "https://pib.gov.in",
    category: "Government Policy & Macro",
    provides: "Cabinet decisions, PLI scheme approvals, import/export duty changes — the official source before news channels.",
    integration: "LIVE-FETCH",
    usage: "Wave L4 (2026-10-30): PROMOTED to a deterministic live RSS leg (pib-news.ts — zero AI tokens). The Government of India's own press channel feeds the company-intelligence news chain (cabinet/PLI/policy releases matched by company name, English-only — the feed's Hindi items are filtered). Live-probed 2026-10-30: valid RSS 2.0, ~450ms, no key. FETCH: live per dossier view (5-minute shared cache).",
  },
  {
    id: "mospi",
    name: "MoSPI",
    url: "https://mospi.gov.in",
    category: "Government Policy & Macro",
    provides: "India's official CPI inflation, IIP industrial production and quarterly GDP data.",
    integration: "SEARCH-ANGLE",
    usage: "Deep-research rotation angle: IIP/production statistics for the company's industry (site:mospi.gov.in) — macro ground-truth into the dossier's risk/outlook notes.",
  },
  {
    id: "gst-council",
    name: "GST Council",
    url: "https://gstcouncil.gov.in",
    category: "Government Policy & Macro",
    provides: "Monthly GST collections (a read on sector-level economic activity) and GST rate changes.",
    integration: "SEARCH-ANGLE",
    usage: "Deep-research rotation angle: GST rate-change impact on the company (site:gstcouncil.gov.in) — margin-relevant policy shifts.",
  },
  {
    id: "rbi-dbie",
    name: "RBI DBIE",
    url: "https://dbie.rbi.org.in",
    category: "Government Policy & Macro",
    provides: "Sectoral deployment of bank credit and current deposit-to-credit ratios.",
    integration: "SEARCH-ANGLE",
    usage: "Deep-research rotation angle: sector credit growth (site:dbie.rbi.org.in / rbi.org.in) — the credit-cycle read for banks/NBFC dossiers.",
  },

  {
    id: "screener-in",
    name: "Screener.in",
    url: "https://www.screener.in",
    category: "Deep Fundamentals & Valuation",
    provides: "15 years of balance sheets, P&L, cash flow and custom financial query screeners.",
    integration: "LIVE-FETCH",
    usage: "The fundamentals pipeline's primary structured source (years of financials, shareholding, ratios) — rate-limited days degrade honestly to Yahoo.",
  },
  {
    id: "tijorifinance",
    name: "Tijori Finance",
    url: "https://www.tijorifinance.com",
    category: "Deep Fundamentals & Valuation",
    provides: "Product-wise revenue breakup, raw-material dependence, operational metrics and market share.",
    integration: "AI-SOURCED",
    usage: "Deep-research dossiers: segment/product mix and raw-material exposure via AI web search.",
  },
  {
    id: "google-finance",
    name: "Google Finance",
    url: "https://www.google.com/finance",
    category: "Deep Fundamentals & Valuation",
    provides: "Global peer comparison for Indian companies and US-listed ADR tracking (Infosys, Wipro, ICICI ADRs).",
    integration: "LIVE-FETCH",
    usage: "Tier-3 live quote leg (google-finance.ts, v4.9): when Yahoo AND TradingView both fail a symbol, the Google Finance quote page serves the real price — the reliability chain never dies. Also a crosscheck leg for NSE/BSE-divergent small caps.",
  },

  {
    id: "researchbytes",
    name: "ResearchBytes",
    url: "https://www.researchbytes.com",
    category: "Concalls & Institutional Research",
    provides: "Investor presentations and named brokerage houses' deep research reports.",
    integration: "SEARCH-ANGLE",
    usage: "site:researchbytes.com scoped angles in the deep-research query battery (concalls, presentations, broker research).",
  },
  {
    id: "alphastreet",
    name: "AlphaStreet India",
    url: "https://alphastreet.com/india",
    category: "Concalls & Institutional Research",
    provides: "Concall transcripts within hours of quarterly results.",
    integration: "SEARCH-ANGLE",
    usage: "Wave A5 (2026-10-25): a PRIMARY free transcript source for the structured concall layer (concall-transcripts.ts — the daily 21:15 IST AI sweep + the dossier's transcript card, quote-evidenced, verification-gated) beside the site:alphastreet.com angles in the deep-research + corporate-actions batteries.",
  },
  {
    id: "goindiastocks",
    name: "Go India Stocks",
    url: "https://www.goindiastocks.com",
    category: "Concalls & Institutional Research",
    provides: "Small/mid-cap concall highlights, sector notes and transcripts.",
    integration: "SEARCH-ANGLE",
    usage: "site:goindiastocks.com scoped angles in the deep-research + insider batteries.",
  },
  {
    id: "trendlyne",
    name: "Trendlyne",
    url: "https://trendlyne.com",
    category: "Concalls & Institutional Research",
    provides: "Brokerage target-price consensus and forensic DVM scores; analyst consensus estimates including +2y/+3y forward EPS; lender metrics (NIM, CRAR, GNPA) for banks/NBFCs; quarterly shareholding patterns (promoter/FII/DII/pledge); small-cap coverage the bigger aggregators skip. Free tier: all of the above readable without a paid login.",
    integration: "SEARCH-ANGLE",
    usage: "site:trendlyne.com scoped angles in the insider + corporate-actions + deep-research batteries (targets, DVM, superstar portfolios). Second source for crosscheck/fill: multi-year consensus (+2y/+3y EPS) and lender metrics crosscheck the analyst-estimates layer; shareholding + small-cap coverage fill what screener.in misses — AI-extracted with source URLs, sanity-gated before storage.",
  },

  {
    id: "tradingview-in",
    name: "TradingView India",
    url: "https://in.tradingview.com",
    category: "Technical Analysis & Scanners",
    provides: "Advanced charts, volume profile, indicators and multi-timeframe price action.",
    integration: "LIVE-FETCH",
    usage: "Quote reliability leg (tradingview.ts, v4.9): the India scanner serves NSE + BSE quotes/market-cap/52w in ONE POST — tier-2 quote fallback when Yahoo fails, and the crosscheck leg that resolves NSE/BSE small-cap price divergences. bseindia.com itself is often blocked; TradingView carries its BSE data.",
  },
  {
    id: "chartink",
    name: "Chartink",
    url: "https://chartink.com",
    category: "Technical Analysis & Scanners",
    provides: "Custom algorithm scanners (volume breakouts, 200-EMA crosses) for intraday and swing trading.",
    integration: "SEARCH-ANGLE",
    usage: "Deep-research rotation angle: chartink screener/technical reads for the company — chart-structure context in dossier research.",
  },
  {
    id: "investing-in",
    name: "Investing.com India",
    url: "https://in.investing.com",
    category: "Technical Analysis & Scanners",
    provides: "Global index impact on Indian markets and pivot levels.",
    integration: "SEARCH-ANGLE",
    usage: "Deep-research rotation angle: technical/valuation analysis (site:in.investing.com) for the company.",
  },
  {
    id: "topstockresearch",
    name: "TopStockResearch",
    url: "https://www.topstockresearch.com",
    category: "Technical Analysis & Scanners",
    provides: "Cash-flow-based technical screeners and automated candlestick pattern scanning.",
    integration: "SEARCH-ANGLE",
    usage: "Deep-research rotation angle: fundamental ratios and industry comparisons (site:topstockresearch.com).",
  },

  {
    id: "stockedge",
    name: "StockEdge",
    url: "https://www.stockedge.com",
    category: "Smart Money & Insider Trades",
    provides: "FII/DII cash flows, sector rotation, delivery-volume spikes and big-whale activity.",
    integration: "SEARCH-ANGLE",
    usage: "site:stockedge.com scoped angles in the insider battery (FII/DII, whale moves, delivery spikes).",
  },
  {
    id: "trendlyne-superstar",
    name: "Trendlyne Superstar Portfolios",
    url: "https://trendlyne.com/superstars/",
    category: "Smart Money & Insider Trades",
    provides: "Portfolio moves of notable Indian market participants (a factual data lane — names attribute the source data, never a strategy source; the app's rules come only from the whitelisted masters, AGENTS.md Rule 0-a).",
    integration: "AI-SOURCED",
    usage: "Superstar portfolio changes surface through AI web search into deep-research dossiers and the news feed.",
  },
  {
    id: "moneycontrol-smart",
    name: "Moneycontrol",
    url: "https://www.moneycontrol.com",
    category: "Smart Money & Insider Trades",
    provides: "Fast corporate results, board meetings, bulk/block deal data and live breaking news.",
    integration: "SEARCH-ANGLE",
    usage: "site:moneycontrol.com scoped angles in the insider + corporate-actions batteries; moneycontrol news rows persist into Announcements.",
  },

  {
    id: "crisil-ratings",
    name: "CRISIL Ratings",
    url: "https://www.crisilratings.com",
    category: "Credit Ratings & Solvency",
    provides: "Rating rationales: bank-loan limits, real order-book status and liquidity stress.",
    integration: "AI-SOURCED",
    usage: "Credit-rating rationale facts reach deep-research dossiers and red flags through AI web search.",
  },
  {
    id: "icra",
    name: "ICRA",
    url: "https://www.icra.in",
    category: "Credit Ratings & Solvency",
    provides: "Credit risk, working-capital cycle and true debt-repayment capacity.",
    integration: "AI-SOURCED",
    usage: "Rating upgrades/downgrades flow into research dossiers through AI search (order-tracker cross-verification uses order-book vs ratings).",
  },
  {
    id: "careedge",
    name: "CareEdge",
    url: "https://www.careedge.in",
    category: "Credit Ratings & Solvency",
    provides: "Corporate debt evaluations and rating upgrade/downgrade reports.",
    integration: "AI-SOURCED",
    usage: "Rating-change news reaches the news sweeps and dossiers through AI search.",
  },
  {
    id: "indiaratings",
    name: "India Ratings & Research",
    url: "https://www.indiaratings.co.in",
    category: "Credit Ratings & Solvency",
    provides: "Independent debt analysis for mid-cap and industrial companies.",
    integration: "AI-SOURCED",
    usage: "Same AI-search path as the other rating agencies — one of the four rating-houses the news sweeps watch.",
  },
  {
    id: "tickertape-redflags",
    name: "Tickertape (Red Flags)",
    url: "https://www.tickertape.in",
    category: "Credit Ratings & Solvency",
    provides: "Red-flag checklist: ASM/GSM listings, promoter pledges and default risk.",
    integration: "SEARCH-ANGLE",
    usage: "Red-flag facts (ASM/GSM, pledge) reach the red-flags engine facts through the AI + search layers.",
  },

  {
    id: "nclt",
    name: "NCLT",
    url: "https://nclt.gov.in",
    category: "Litigation & Defaults",
    provides: "Insolvency petitions (IBC sections) filed against companies by vendors or banks.",
    integration: "AI-SOURCED",
    usage: "IBC/NCLT cases surface through AI search into red flags and deep-research risk notes.",
  },
  {
    id: "ecourts",
    name: "eCourts Services",
    url: "https://ecourts.gov.in",
    category: "Litigation & Defaults",
    provides: "Ongoing commercial cases in High Courts and district courts, including tax disputes.",
    integration: "AI-SOURCED",
    usage: "Litigation risks cited in deep-research dossiers through AI search.",
  },
  {
    id: "cibil-suit",
    name: "CIBIL Suit Filed Accounts",
    url: "https://suit.cibil.com",
    category: "Litigation & Defaults",
    provides: "List of companies banks have sued for > ₹1 crore or declared wilful defaulters.",
    integration: "SEARCH-ANGLE",
    usage: "Deep-research rotation angle (litigation): suit-filed/insolvency signals (site:suit.cibil.com with IBBI/NCLT) — default risk into the dossier's risk notes.",
  },
  {
    id: "ibbi",
    name: "IBBI",
    url: "https://www.ibbi.gov.in",
    category: "Litigation & Defaults",
    provides: "Official CIRP status of companies under corporate insolvency and resolution plans + the forum-indexed orders repository (NCLT · NCLAT · Supreme Court · High Courts · DRAT/DRT).",
    integration: "LIVE-FETCH",
    usage: "INVESTOR-REVIEW LANES 2+6 (2026-11-06, owner-approved \"Approve all\"): legal-proceedings.ts sweeps /orders/nclt + /orders/nclat weekly (Monday 21:50 IST, FETCH ALL + the coordinator's deep-layers stage) — live-reachable from datacenters (the four-cell row shape live-pinned in the suite fixture); party names run through the ONE shared company-resolver and rows store only for listed-universe companies (LegalProceedingRow, the corporate-intel panel + the per-company dossier card). Before 2026-11-06 the entry was a deep-research search angle only.",
  },
  {
    id: "sat-orders",
    name: "SEBI Securities Appellate Tribunal (SAT)",
    url: "https://www.sat.gov.in",
    category: "Litigation & Defaults",
    provides: "The SAT appeal orders — enforcement follow-through on SEBI rulings.",
    integration: "LIVE-FETCH",
    usage: "INVESTOR-REVIEW LANE 6 (2026-11-06, owner-approved \"Approve all\"): the legal-proceedings sweep's SAT leg tries the documented candidate routes in order — HTTP 503 from datacenter networks (live-probed 2026-11-06), the desktop build live-probes and pins the real route; the generic date+title+document parser never fabricates a shape it does not match.",
  },

  {
    id: "mca",
    name: "MCA-21 Portal",
    url: "https://www.mca.gov.in",
    category: "Corporate Structure & Promoters",
    provides: "Official director details (DIN) and registered charges on company assets.",
    integration: "SEARCH-ANGLE",
    usage: "Deep-research rotation angle: directors/charges/signatories (site:mca.gov.in) — corporate-structure ground truth for governance checks.",
  },

  {
    id: "gem",
    name: "GeM Portal",
    url: "https://gem.gov.in",
    category: "Orders, Tenders & Clearances",
    provides: "Direct goods & services orders won by listed companies on the government e-marketplace.",
    integration: "SEARCH-ANGLE",
    usage: "site:gem.gov.in scoped angles in the order-tracking sweep (government order wins).",
  },
  {
    id: "eprocure",
    name: "eProcure",
    url: "https://eprocure.gov.in",
    category: "Orders, Tenders & Clearances",
    provides: "Official defence, railway, highway and other central tenders.",
    integration: "SEARCH-ANGLE",
    usage: "site:eprocure.gov.in scoped angles in the order-tracking sweep (tender wins).",
  },
  {
    id: "inpass",
    name: "InPASS (Indian Patent Office)",
    url: "https://ipindiaservices.gov.in",
    category: "Orders, Tenders & Clearances",
    provides: "Patent applications, grants and technology R&D tracking.",
    integration: "SEARCH-ANGLE",
    usage: "Order-sweep battery: site:ipindiaservices.gov.in patent-granted angle (v4.9 wiring pass) — IP moats as order/competitive signals.",
  },

  {
    id: "cybex",
    name: "Cybex",
    url: "https://www.cybex.in",
    category: "Supply Chain & Trade Data",
    provides: "Daily customs-port tracking of chemical, engineering and agro products.",
    integration: "SEARCH-ANGLE",
    usage: "Deep-research rotation angle: company import/export trade data (site:cybex.in) — supply-chain and export-exposure signals.",
  },
  {
    id: "dgcis",
    name: "DGCIS",
    url: "https://commerce.gov.in",
    category: "Supply Chain & Trade Data",
    provides: "The government's official monthly commodity-wise import-export data.",
    integration: "SEARCH-ANGLE",
    usage: "Deep-research rotation angle: trade statistics context via commerce.gov.in (DGCIS) — sector export/import trends.",
  },

  {
    id: "siam",
    name: "SIAM",
    url: "https://www.siam.in",
    category: "Sector Regulators",
    provides: "Monthly factory dispatch and production statistics for vehicle makers; Wave D9 (2026-10-30): the monthly PV dispatch figures now have a deterministic leg too.",
    integration: "AI-SOURCED",
    usage: "Wave A6 (2026-10-25): the regulator radar's structured adapter (regulator-data.ts — weekly Monday 21:40 IST sweep + the events view's radar card) stores the monthly PV/CV dispatch series as sanity-banded RegulatorDataPoint rows; the AI dossier angles remain. Wave D9 (ALL-PHASES): siam-sales.ts parses SIAM's own monthly flash-report tables into the SAME PASSENGER_VEHICLES_DISPATCHES metric on FETCH ALL — datacenter-blocked from this sandbox, runs on the owner's machine (the deterministic figure refreshes the AI-swept row by upsert).",
  },
  {
    id: "trai",
    name: "TRAI",
    url: "https://www.trai.gov.in",
    category: "Sector Regulators",
    provides: "Actual active (VLR) userbase and broadband market share of telecom companies; Wave D8 (2026-10-30): the monthly subscriber-data tables now have a deterministic leg too.",
    integration: "AI-SOURCED",
    usage: "Wave A6 (2026-10-25): the regulator radar's structured adapter (regulator-data.ts) stores the monthly wireless VLR subscriber series as sanity-banded rows; the AI dossier angles remain. Wave D8 (ALL-PHASES): trai-subs.ts parses TRAI's own monthly subscription-data PDF/HTML tables into RegulatorDataPoint on FETCH ALL — datacenter-blocked from this sandbox, runs on the owner's machine.",
  },
  {
    id: "irdai",
    name: "IRDAI",
    url: "https://irdai.gov.in",
    category: "Sector Regulators",
    provides: "Actual monthly premium collections of life and general insurers.",
    integration: "AI-SOURCED",
    usage: "Wave A6 (2026-10-25): the regulator radar's structured adapter (regulator-data.ts) stores the monthly premium-growth series as sanity-banded rows; the AI dossier angles remain.",
  },
  {
    id: "imd",
    name: "IMD — India Meteorological Department",
    url: "https://mausam.imd.gov.in",
    category: "Sector Regulators",
    provides: "DETERMINISTIC LEG SHIPS (Wave D4, 2026-10-30, the owner-approved ALL-PHASES program): imd-monsoon.ts parses the weekly seasonal monsoon- rainfall report into RegulatorDataPoint (regulator IMD, MONSOON_<REGION>_RAIN_MM — all-India + the four homogeneous regions, % of LPA in the note) on FETCH ALL — datacenter-blocked from this sandbox, runs on the owner's machine. The agri-output, rural-demand and inflation-pulse primary input.",
    integration: "AI-SOURCED",
    usage: "Monsoon progress and rainfall deviation for agri-input, FMCG-rural and irrigation theses through AI search; the deterministic weekly series lands via FETCH ALL.",
  },
  {
    id: "cea",
    name: "CEA — Central Electricity Authority",
    url: "https://cea.nic.in",
    category: "Sector Regulators",
    provides: "Actual generation, plant load factor (PLF) and coal stocks at power plants; Wave D3 (2026-10-30): the DAILY power-supply report (demand/energy met in MU, peak met GW) now has a deterministic leg too.",
    integration: "AI-SOURCED",
    usage: "Power-sector fundamentals through AI search. Wave D3 (ALL-PHASES): cea-power.ts parses the daily report's real-time page into RegulatorDataPoint (POWER_DEMAND_MU / POWER_PEAK_GW) on FETCH ALL — the ladder pages are datacenter-blocked from this sandbox, runs on the owner's machine; served via the extended regulator radar.",
  },
  {
    id: "ppac",
    name: "PPAC",
    url: "https://ppac.gov.in",
    category: "Sector Regulators",
    provides: "The four-metro pump prices (petrol/diesel — Delhi, Mumbai, Chennai, Kolkata), updated on every revision, plus the metro-price history archive; gross refining margins (GRM) and natural-gas prices for oil & gas companies.",
    integration: "LIVE-FETCH",
    usage: "Wave D7 (2026-10-30, ALL-PHASES): ppac-fuel.ts is a LIVE deterministic leg (live-probed 200 from this datacenter) — the current four-metro table + the metro-history PDF leg (pdftotext -layout) land as RegulatorDataPoint rows (PETROL_<CITY>/DIESEL_<CITY>) on FETCH ALL and the 30-minute sweep; the OMC/logistics input-cost series and the inflation pulse, zero AI tokens. GRM/natural-gas context remains AI search.",
  },
  {
    id: "usfda",
    name: "USFDA Inspection Tracker",
    url: "https://www.fda.gov",
    category: "Sector Regulators",
    provides: "Form 483s, Warning Letters and Import Alerts on Indian drug plants.",
    integration: "LIVE-FETCH",
    usage: "Wave L4 (2026-10-30): PROMOTED to a deterministic live JSON leg (fda-recalls.ts — zero AI tokens): the FDA's own openFDA drug-enforcement API filtered to India-country recall records (Class I/II/III, recalling firm, reason, evolving status — the FDA's recall_number is the key). Live-probed 2026-10-30: ~283 India records, no key. FETCH: FETCH ALL market stage + the auto-fetch-gated 21:00 pass; SERVED: the intelligence news chain's FDA recall items (matched by firm name) — the 483/warning-letter layers remain AI angles (no open API for them).",
  },
  {
    id: "npci",
    name: "NPCI",
    url: "https://www.npci.org.in",
    category: "Sector Regulators",
    provides: "DETERMINISTIC LEG SHIPS (Wave D2, 2026-10-30): npci-upi.ts parses the monthly product-performance XLS into RegulatorDataPoint (UPI_VOLUME_MN / UPI_VALUE_CR) on FETCH ALL — 403 from this datacenter, runs on the owner's machine; the AI lane keeps sweeping meanwhile. Monthly UPI, IMPS and FASTag transaction volumes.",
    integration: "AI-SOURCED",
    usage: "Fintech/banking activity context through AI search.",
  },

  {
    id: "tradingeconomics-in",
    name: "Trading Economics (India)",
    url: "https://tradingeconomics.com/india",
    category: "Commodities & Macro Indexes",
    provides: "Global commodity price index, currency rates and macro trends.",
    integration: "SEARCH-ANGLE",
    usage: "Deep-research rotation angle: India macro indicators (rates, GDP, inflation) from tradingeconomics.com — macro backdrop into prediction outlook notes.",
  },

  {
    id: "amfi",
    name: "AMFI India",
    url: "https://www.amfiindia.com",
    category: "Mutual Funds & ETFs",
    provides: "Monthly SIP inflows and category-wise cash flows for the fund industry; Wave D6 (2026-10-30): the monthly SIP/flow figures now have a deterministic leg too.",
    integration: "LIVE-FETCH",
    usage: "The AMFI master list (all 14k schemes) is fetched directly — the fund universe's foundation; NAVs come from AMFI + MFAPI with cross-verification. Wave D6 (ALL-PHASES): amfi-flows.ts parses AMFI's own monthly SIP/scheme-flow figures into RegulatorDataPoint (MONTHLY_SIP_CR and friends) on FETCH ALL — datacenter-blocked from this sandbox, runs on the owner's machine; served via the extended regulator radar (the fund-industry flows panel of record).",
  },
  {
    id: "paisabazaar-mf",
    name: "Paisabazaar",
    url: "https://www.paisabazaar.com",
    category: "Mutual Funds & ETFs",
    provides: "Fund scheme pages: AUM, expense ratio, risk level, fund managers, inception date and top holdings.",
    integration: "LIVE-FETCH",
    usage: "Fund-facts source in the multi-source sweep (paisabazaar-mf adapter): server-rendered fund pages resolved through the WordPress mf_fund_page sitemap (~1.3k schemes; live-verified 2026-11-23) — replaced the bot-blocked Value Research leg.",
  },
  {
    id: "mfapi-in",
    name: "MFAPI.in",
    url: "https://api.mfapi.in",
    category: "Mutual Funds & ETFs",
    provides: "Public JSON API: scheme meta (fund house, category) and full NAV history per AMFI scheme code.",
    integration: "LIVE-FETCH",
    usage: "Second master-fields source beside AMFI (mfapi-in in the source registry) — NAV backfill leg + AMFI↔MFAPI crosscheck at 0.5% (Rule 11); replaced the bot-blocked Moneycontrol/Morningstar catalog legs.",
  },
  {
    id: "advisorkhoj",
    name: "AdvisorKhoj",
    url: "https://www.advisorkhoj.com",
    category: "Mutual Funds & ETFs",
    provides: "Portfolio overlap tool (share duplication between two funds).",
    integration: "LIVE-FETCH",
    usage: "Fund-facts source in the multi-source sweep; the fund overlap idea is served by the terminal's own holdings-based comparison.",
  },

  {
    id: "google-trends",
    name: "Google Trends (India)",
    url: "https://trends.google.com/trending/rss?geo=IN",
    category: "Ground Research & News",
    provides: "The free daily India trending-searches RSS — what India is actually searching, with approximate traffic scores.",
    integration: "LIVE-FETCH",
    usage: "Wave D1 (2026-10-30, the owner-approved ALL-PHASES program): promoted to a LIVE deterministic leg (google-trends.ts — live-probed 200 from this datacenter; the GoogleTrendRow table + /api/google-trends + the Events view's regulator tab + the FETCH ALL market stage + the continuous sweep). The cheapest retail-interest leading indicator, zero AI tokens.",
  },
  {
    id: "valuepickr",
    name: "ValuePickr Forum",
    url: "https://forum.valuepickr.com",
    category: "Ground Research & News",
    provides: "India's veteran investor community — ground-level verification of management claims.",
    integration: "LIVE-FETCH",
    usage: "LIVE forum leg (valuepickr.ts, v4.9): the Discourse search JSON is fetched directly — real community ground-research threads join every deep-research dossier as first-class sources, ZERO AI tokens. The site: search angle remains as the archive view.",
  },
  {
    id: "ambitionbox",
    name: "AmbitionBox",
    url: "https://www.ambitionbox.com",
    category: "Ground Research & News",
    provides: "Employee reviews, salary timeliness, internal management conflicts and attrition.",
    integration: "AI-SOURCED",
    usage: "Ground-level culture signals in deep-research risk notes through AI search.",
  },
  {
    id: "moneycontrol-news",
    name: "Moneycontrol (News)",
    url: "https://www.moneycontrol.com",
    category: "Ground Research & News",
    provides: "Fast corporate results, board meetings and live breaking news.",
    integration: "LIVE-FETCH",
    usage: "LIVE news leg (moneycontrol-news.ts, v4.9): the public RSS feeds are fetched directly and company-matched headlines join the intelligence dossier's Latest News — real news survives AI rate-limits, ZERO tokens. The site: search angle remains for deep news sweeps.",
  },
  {
    id: "livemint-et",
    name: "Livemint / ET Markets",
    url: "https://economictimes.indiatimes.com",
    category: "Ground Research & News",
    provides: "PLI schemes, policy changes and deep macro stories.",
    integration: "SEARCH-ANGLE",
    usage: "site:livemint.com + site:economictimes.indiatimes.com scoped angles in every news-facing sweep battery.",
  },
];

export const DATA_SOURCE_DIRECTORY_COUNT = DATA_SOURCE_DIRECTORY.length;

export function dataSourceDirectoryByCategory(): Array<{ category: DirectoryEntry["category"]; count: number }> {
  const map = new Map<DirectoryEntry["category"], number>();
  for (const e of DATA_SOURCE_DIRECTORY) map.set(e.category, (map.get(e.category) ?? 0) + 1);
  return [...map.entries()].map(([category, count]) => ({ category, count }));
}

export function dataSourceActiveCount(): { live: number; search: number; ai: number; documented: number } {
  let live = 0, search = 0, ai = 0, documented = 0;
  for (const e of DATA_SOURCE_DIRECTORY) {
    if (e.integration === "LIVE-FETCH") live++;
    else if (e.integration === "SEARCH-ANGLE") search++;
    else if (e.integration === "AI-SOURCED") ai++;
    else documented++;
  }
  return { live, search, ai, documented };
}
