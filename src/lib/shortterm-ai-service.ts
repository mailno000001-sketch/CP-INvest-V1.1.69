import { db } from "@/lib/db";
import { istDateKey } from "@/lib/engine/order-tracking";
import { parseInsiderType } from "@/lib/engine/insider-tracking";
import {
  greenblattStValueLegs,
  greenblattStEventScreen,
  greenblattStSignal,
  rankGreenblattStCandidates,
  GREENBLATT_ST_EVENT_WINDOW_DAYS,
  GREENBLATT_ST_INSIDER_WINDOW_DAYS,
  type GreenblattStValueInput,
  type GreenblattStEventInput,
  type GreenblattStEventFlag,
  type GreenblattStValueRead,
  type GreenblattStSignalRead,
} from "@/lib/engine/shortterm-greenblatt-rules";
import type { ShortTermAiInput } from "@/lib/engine/shortterm-ai-engine";
import { longTermDeterministicNotes } from "@/lib/lt-ai-service";

const UTILITY_HINTS = ["power", "utility", "utilities", "electric utilities", "gas distribution", "transmission", "generation"];

const MS_PER_DAY = 86_400_000;

function utilityLikeOf(sector: string | null | undefined, industry: string | null | undefined): boolean {
  const s = (sector ?? "").toLowerCase();
  const i = (industry ?? "").toLowerCase();
  return UTILITY_HINTS.some((h) => s.includes(h) || i.includes(h));
}

async function latestGsec10yPct(): Promise<number | null> {
  try {
    const g = await db.marketIndicatorPoint.findFirst({
      where: { name: "GSEC_10Y" },
      orderBy: { dateKey: "desc" },
      select: { value: true },
    });
    return g != null && Number.isFinite(g.value) ? g.value : null;
  } catch {
    return null;
  }
}

interface EventBundle {
  rightsIssues: Array<{ dateKey: string; title: string }>;
  buybacks: Array<{ dateKey: string; title: string; tenderedPct: number | null }>;
  demergers: Array<{ dateKey: string; title: string }>;
  divestments: Array<{ dateKey: string; title: string }>;
  delistings: Array<{ dateKey: string; title: string }>;
  insiderBuyCount90d: number | null;
  insiderSellCount90d: number | null;
  recentIpo: { listingDateKey: string; title: string } | null;
}

async function loadEvents(ticker: string, nowMs: number): Promise<EventBundle> {
  const since = new Date(nowMs - GREENBLATT_ST_EVENT_WINDOW_DAYS * MS_PER_DAY);
  const actions = await db.corporateActionRow.findMany({
    where: { ticker, occurredAt: { gte: since } },
    orderBy: { occurredAt: "desc" },
    select: { kind: true, dateKey: true, title: true, tenderedPct: true },
    take: 100,
  });
  const bundle: EventBundle = {
    rightsIssues: [],
    buybacks: [],
    demergers: [],
    divestments: [],
    delistings: [],
    insiderBuyCount90d: null,
    insiderSellCount90d: null,
    recentIpo: null,
  };
  for (const a of actions) {
    if (a.kind === "RIGHTS") bundle.rightsIssues.push({ dateKey: a.dateKey, title: a.title });
    else if (a.kind === "BUYBACK") bundle.buybacks.push({ dateKey: a.dateKey, title: a.title, tenderedPct: a.tenderedPct });
    else if (a.kind === "ACQUISITION" && /demerger/i.test(a.title)) bundle.demergers.push({ dateKey: a.dateKey, title: a.title });
    else if (a.kind === "DIVESTMENT") bundle.divestments.push({ dateKey: a.dateKey, title: a.title });
    else if (a.kind === "DELISTING") bundle.delistings.push({ dateKey: a.dateKey, title: a.title });
  }
  try {
    const sinceInsider = new Date(nowMs - GREENBLATT_ST_INSIDER_WINDOW_DAYS * MS_PER_DAY);
    const trades = await db.sastTrade.findMany({
      where: { ticker, occurredAt: { gte: sinceInsider } },
      select: { type: true, title: true },
      take: 400,
    });
    let buys = 0;
    let sells = 0;
    for (const t of trades) {
      const kind = t.type === "BUY" || t.type === "SELL" ? t.type : parseInsiderType(`${t.type} ${t.title}`);
      if (kind === "BUY") buys++;
      else if (kind === "SELL") sells++;
    }
    bundle.insiderBuyCount90d = buys;
    bundle.insiderSellCount90d = sells;
  } catch {
    bundle.insiderBuyCount90d = null;
    bundle.insiderSellCount90d = null;
  }
  try {
    const ipoSinceKey = istDateKey(nowMs - 730 * MS_PER_DAY);
    const ipo = await db.ipoEvent.findFirst({
      where: { ticker, status: "listed", listingDateKey: { gte: ipoSinceKey } },
      orderBy: { listingDateKey: "desc" },
      select: { listingDateKey: true, companyName: true },
    });
    if (ipo != null && ipo.listingDateKey != null) {
      bundle.recentIpo = { listingDateKey: ipo.listingDateKey, title: `Listed ${ipo.listingDateKey} (${ipo.companyName})` };
    }
  } catch {
    bundle.recentIpo = null;
  }
  return bundle;
}

function eventsToInput(bundle: EventBundle): GreenblattStEventInput {
  return {
    rightsIssues: bundle.rightsIssues,
    buybacks: bundle.buybacks,
    demergers: bundle.demergers,
    divestments: bundle.divestments,
    delistings: bundle.delistings,
    insiderBuyCount90d: bundle.insiderBuyCount90d,
    insiderSellCount90d: bundle.insiderSellCount90d,
    recentIpo: bundle.recentIpo,
  };
}

interface FyLite {
  fiscalYear: string;
  ebit: number | null;
  totalDebt: number | null;
  cash: number | null;
  currentAssets: number | null;
  currentLiabilities: number | null;
  fixedAssets: number | null;
  pat: number | null;
  totalAssets: number | null;
  fcf: number | null;
  equity: number | null;
  cfo: number | null;
}

function valueInputOf(
  fy: FyLite | null,
  marketCapCr: number | null,
  gsec10yPct: number | null,
  financial: boolean,
  utilityLike: boolean,
): GreenblattStValueInput {
  const pe =
    fy?.pat != null && fy.pat > 0 && marketCapCr != null && marketCapCr > 0 ? Number((marketCapCr / fy.pat).toFixed(2)) : null;
  const pb =
    fy?.equity != null && fy.equity > 0 && marketCapCr != null && marketCapCr > 0 ? Number((marketCapCr / fy.equity).toFixed(2)) : null;
  return {
    marketCapCr,
    ebitCr: fy?.ebit ?? null,
    totalDebtCr: fy?.totalDebt ?? null,
    cashCr: fy?.cash ?? null,
    currentAssetsCr: fy?.currentAssets ?? null,
    currentLiabilitiesCr: fy?.currentLiabilities ?? null,
    fixedAssetsCr: fy?.fixedAssets ?? null,
    patCr: fy?.pat ?? null,
    totalAssetsCr: fy?.totalAssets ?? null,
    fcfCr: fy?.fcf ?? null,
    equityCr: fy?.equity ?? null,
    cfoCr: fy?.cfo ?? null,
    pe,
    pb,
    gsec10yPct,
    financial,
    utilityLike,
  };
}

async function loadValue(ticker: string, gsec10yPct: number | null): Promise<{ input: GreenblattStValueInput; fundamentalsNote: string | null }> {
  const company = await db.company.findFirst({
    where: { ticker },
    select: { companyType: true, sector: true, industry: true, marketCapCr: true },
  });
  const fy = await db.financialYear.findFirst({
    where: { company: { ticker } },
    orderBy: { year: "desc" },
    select: {
      fiscalYear: true,
      ebit: true,
      totalDebt: true,
      cash: true,
      currentAssets: true,
      currentLiabilities: true,
      fixedAssets: true,
      pat: true,
      totalAssets: true,
      fcf: true,
      equity: true,
      cfo: true,
    },
  });
  const marketCapCr = company?.marketCapCr ?? null;
  const input = valueInputOf(
    fy,
    marketCapCr,
    gsec10yPct,
    (company?.companyType ?? "") === "financial",
    utilityLikeOf(company?.sector, company?.industry),
  );
  const fundamentalsNote =
    fy == null
      ? null
      : `Latest stored FY ${fy.fiscalYear}: EBIT ₹${fy.ebit?.toFixed(0) ?? "—"} Cr · PAT ₹${fy.pat?.toFixed(0) ?? "—"} Cr · FCF ₹${fy.fcf?.toFixed(0) ?? "—"} Cr · total debt ₹${fy.totalDebt?.toFixed(0) ?? "—"} Cr · cash ₹${fy.cash?.toFixed(0) ?? "—"} Cr · market cap ₹${marketCapCr?.toFixed(0) ?? "—"} Cr · P/E ${input.pe?.toFixed(1) ?? "n/a"} · P/B ${input.pb?.toFixed(2) ?? "n/a"}${input.financial ? " · a financial company (the gates exclude it from the ranking legs)" : ""}${input.utilityLike ? " · a utility-like company (the gates exclude it from the ranking legs)" : ""}`;
  return { input, fundamentalsNote };
}

interface BoardRowFull {
  ticker: string;
  name: string;
  situationCount: number;
  valuePassed: number;
  valueMeasurable: number;
  signal: "CANDIDATE" | "WATCH" | "NONE" | "ABSTAINS";
  scorePct: number | null;
  flagKinds: string[];
  flags: GreenblattStEventFlag[];
  value: GreenblattStValueRead;
}

export async function buildSituationsBoard(nowMs: number) {
  const since = new Date(nowMs - GREENBLATT_ST_EVENT_WINDOW_DAYS * MS_PER_DAY);
  const actions = await db.corporateActionRow.findMany({
    where: { occurredAt: { gte: since }, ticker: { not: null } },
    orderBy: { occurredAt: "desc" },
    select: { ticker: true, kind: true, dateKey: true, title: true, tenderedPct: true },
    take: 2000,
  });
  const insiderSince = new Date(nowMs - GREENBLATT_ST_INSIDER_WINDOW_DAYS * MS_PER_DAY);
  const trades = await db.sastTrade.findMany({
    where: { occurredAt: { gte: insiderSince }, ticker: { not: null } },
    select: { ticker: true, type: true, title: true },
    take: 4000,
  });
  const ipoSinceKey = istDateKey(nowMs - 730 * MS_PER_DAY);
  const ipos = await db.ipoEvent.findMany({
    where: { status: "listed", ticker: { not: null }, listingDateKey: { gte: ipoSinceKey } },
    select: { ticker: true, listingDateKey: true, companyName: true },
    take: 500,
  });

  const gsec10yPct = await latestGsec10yPct();

  const byTicker = new Map<
    string,
    {
      rightsIssues: Array<{ dateKey: string; title: string }>;
      buybacks: Array<{ dateKey: string; title: string; tenderedPct: number | null }>;
      demergers: Array<{ dateKey: string; title: string }>;
      divestments: Array<{ dateKey: string; title: string }>;
      delistings: Array<{ dateKey: string; title: string }>;
      buys: number;
      sells: number;
      recentIpo: { listingDateKey: string; title: string } | null;
    }
  >();
  const ensure = (t: string) => {
    const key = t.toUpperCase();
    let row = byTicker.get(key);
    if (row == null) {
      row = { rightsIssues: [], buybacks: [], demergers: [], divestments: [], delistings: [], buys: 0, sells: 0, recentIpo: null };
      byTicker.set(key, row);
    }
    return row;
  };
  for (const a of actions) {
    if (a.ticker == null) continue;
    const row = ensure(a.ticker);
    if (a.kind === "RIGHTS") row.rightsIssues.push({ dateKey: a.dateKey, title: a.title });
    else if (a.kind === "BUYBACK") row.buybacks.push({ dateKey: a.dateKey, title: a.title, tenderedPct: a.tenderedPct });
    else if (a.kind === "ACQUISITION" && /demerger/i.test(a.title)) row.demergers.push({ dateKey: a.dateKey, title: a.title });
    else if (a.kind === "DIVESTMENT") row.divestments.push({ dateKey: a.dateKey, title: a.title });
    else if (a.kind === "DELISTING") row.delistings.push({ dateKey: a.dateKey, title: a.title });
  }
  for (const t of trades) {
    if (t.ticker == null) continue;
    const row = ensure(t.ticker);
    const kind = t.type === "BUY" || t.type === "SELL" ? t.type : parseInsiderType(`${t.type} ${t.title}`);
    if (kind === "BUY") row.buys++;
    else if (kind === "SELL") row.sells++;
  }
  for (const ipo of ipos) {
    if (ipo.ticker == null || ipo.listingDateKey == null) continue;
    const row = ensure(ipo.ticker);
    row.recentIpo = { listingDateKey: ipo.listingDateKey, title: `Listed ${ipo.listingDateKey} (${ipo.companyName})` };
  }

  const tickers = [...byTicker.keys()];
  const companies = await db.company.findMany({
    where: { ticker: { in: tickers } },
    select: { id: true, ticker: true, name: true, companyType: true, sector: true, industry: true, marketCapCr: true },
  });
  const fyRows = await db.financialYear.findMany({
    where: { company: { ticker: { in: tickers } }, year: { gte: new Date().getUTCFullYear() - 4 } },
    orderBy: { year: "desc" },
    select: {
      companyId: true,
      fiscalYear: true,
      year: true,
      ebit: true,
      totalDebt: true,
      cash: true,
      currentAssets: true,
      currentLiabilities: true,
      fixedAssets: true,
      pat: true,
      totalAssets: true,
      fcf: true,
      equity: true,
      cfo: true,
    },
  });
  const tickerByCompanyId = new Map(companies.map((c) => [c.id, c.ticker]));
  const fyByTicker = new Map<string, FyLite>();
  for (const fy of fyRows) {
    const ticker = tickerByCompanyId.get(fy.companyId);
    if (ticker == null) continue;
    if (!fyByTicker.has(ticker)) fyByTicker.set(ticker, fy);
  }

  const candidates: BoardRowFull[] = [];
  for (const ticker of tickers) {
    const company = companies.find((c) => c.ticker === ticker);
    if (company == null) continue;
    const stored = byTicker.get(ticker);
    if (stored == null) continue;
    const value = greenblattStValueLegs(
      valueInputOf(
        fyByTicker.get(ticker) ?? null,
        company.marketCapCr ?? null,
        gsec10yPct,
        company.companyType === "financial",
        utilityLikeOf(company.sector, company.industry),
      ),
    );
    const events = greenblattStEventScreen({
      rightsIssues: stored.rightsIssues,
      buybacks: stored.buybacks,
      demergers: stored.demergers,
      divestments: stored.divestments,
      delistings: stored.delistings,
      insiderBuyCount90d: stored.buys,
      insiderSellCount90d: stored.sells,
      recentIpo: stored.recentIpo,
    });
    const signal = greenblattStSignal(value, events);
    candidates.push({
      ticker,
      name: company.name,
      situationCount: events.situationCount,
      valuePassed: value.passedLegs,
      valueMeasurable: value.measurableLegs,
      signal: signal.verdict,
      scorePct: signal.scorePct,
      flagKinds: events.flags.map((f) => f.kind),
      flags: events.flags,
      value,
    });
  }

  const board = rankGreenblattStCandidates(candidates);
  const fullByTicker = new Map(candidates.map((c) => [c.ticker, c]));
  return {
    ...board,
    rows: board.rows.slice(0, 40).map((r) => ({
      ticker: r.ticker,
      name: r.name,
      situationCount: r.situationCount,
      valuePassed: r.valuePassed,
      valueMeasurable: r.valueMeasurable,
      signal: r.signal,
      scorePct: r.scorePct,
      flagKinds: r.flagKinds,
      flags: (fullByTicker.get(r.ticker)?.flags ?? []).map((f) => ({ kind: f.kind, cite: f.cite, title: f.title, dateKey: f.dateKey, note: f.note })),
      valueLegs: (fullByTicker.get(r.ticker)?.value.legs ?? []).map((l) => ({ id: l.id, name: l.name, pass: l.pass, actual: l.actual })),
    })),
    gsec10yPct,
    asOfKey: istDateKey(nowMs),
  };
}

async function longTermOverlayNoteFor(ticker: string): Promise<string | null> {
  try {
    const { getAllAnalytics } = await import("@/lib/analytics-service");
    const all = await getAllAnalytics();
    const rec = all.find((r) => r.profile.ticker === ticker) ?? null;
    if (rec == null) return null;
    const notes = longTermDeterministicNotes(rec.detail, rec.profile.marketCapCr ?? null);
    return notes.length > 0 ? notes.join("\n") : null;
  } catch {
    return null;
  }
}

export async function buildShortTermAiInputForTicker(
  tickerParam: string,
): Promise<
  | {
      input: ShortTermAiInput;
      deterministic: {
        value: GreenblattStValueRead;
        events: ReturnType<typeof greenblattStEventScreen>;
        signal: GreenblattStSignalRead;
        gsec10yPct: number | null;
        flags: GreenblattStEventFlag[];
      };
      company: { ticker: string; name: string };
    }
  | { error: string; status: number }
> {
  const ticker = tickerParam.trim().toUpperCase();
  const nowMs = Date.now();
  if (!/^[A-Z0-9&.-]{1,20}$/.test(ticker)) {
    return { error: "ticker query param invalid (letters/digits, max 20 chars)", status: 400 };
  }
  const company = await db.company.findFirst({
    where: { ticker },
    select: { ticker: true, name: true },
  });
  if (company == null) {
    return { error: `no stored company row for ticker ${ticker}`, status: 404 };
  }

  const gsec10yPct = await latestGsec10yPct();
  const valueBundle = await loadValue(ticker, gsec10yPct);
  const eventBundle = await loadEvents(ticker, nowMs);

  const value = greenblattStValueLegs(valueBundle.input);
  const events = greenblattStEventScreen(eventsToInput(eventBundle));
  const signal = greenblattStSignal(value, events);

  const priceRow = await db.stockPricePoint.findFirst({
    where: { ticker },
    orderBy: { dateKey: "desc" },
    select: { dateKey: true, close: true },
  });

  const deterministicNotes = [
    `ST value legs: ${value.passedLegs}/${value.measurableLegs} measurable legs pass — ${value.note}`,
    `Situation screen: ${events.verdict} — ${events.note}`,
    `Deterministic signal: ${signal.verdict}${signal.scorePct != null ? ` (score ${signal.scorePct}/100)` : ""} — ${signal.reason}`,
  ];

  const input: ShortTermAiInput = {
    ticker,
    companyName: company.name,
    asOfKey: priceRow?.dateKey ?? istDateKey(nowMs),
    lastClose: priceRow?.close ?? null,
    marketCapCr: valueBundle.input.marketCapCr,
    deterministicNotes,
    fundamentalsNote: valueBundle.fundamentalsNote,
    eventsNote:
      events.flags.length > 0
        ? events.flags.map((f) => `- ${f.kind} [${f.cite}] ${f.dateKey ? `on ${f.dateKey}: ` : ""}${f.title}`).join("\n")
        : "no stored corporate-event rows inside the lookback windows (rights/buyback/demerger/divestment/delisting/insider/recent-IPO all absent or not stored)",
    longTermNote: await longTermOverlayNoteFor(ticker),
    automatedSignal: {
      signal: signal.verdict,
      note: `Greenblatt ST engine: ${signal.verdict}${signal.scorePct != null ? ` (score ${signal.scorePct}/100)` : ""} — ${signal.reason} · value legs ${value.passedLegs}/${value.measurableLegs} measurable pass · situation screen ${events.verdict}`,
      source: "short-term Greenblatt deterministic engine (value legs + corporate-event flags)",
    },
  };

  return {
    input,
    deterministic: { value, events, signal, gsec10yPct, flags: events.flags },
    company: { ticker: company.ticker, name: company.name },
  };
}
