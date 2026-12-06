import { DAY_MS, istDateKey } from "./order-tracking";

import { median as kernelMedian } from "./math";

export const IPO_STATUS_ANNOUNCED = "announced";
export const IPO_STATUS_OPEN = "open";
export const IPO_STATUS_CLOSED = "closed";
export const IPO_STATUS_LISTED = "listed";
export const IPO_STATUS_WITHDRAWN = "withdrawn";

const IPO_STATUS_RANK: Record<string, number> = {
  [IPO_STATUS_ANNOUNCED]: 0,
  [IPO_STATUS_OPEN]: 1,
  [IPO_STATUS_CLOSED]: 2,
  [IPO_STATUS_LISTED]: 3,
};

export const IPO_PRELISTING_STATUSES: readonly string[] = [
  IPO_STATUS_ANNOUNCED,
  IPO_STATUS_OPEN,
  IPO_STATUS_CLOSED,
];

export function mergeIpoStatus(current: string, next: string | null | undefined): string {
  if (next == null) return current;
  if (next === IPO_STATUS_WITHDRAWN) {
    return current === IPO_STATUS_LISTED ? current : IPO_STATUS_WITHDRAWN;
  }
  if (next === current) return current;
  const curRank = IPO_STATUS_RANK[current];
  const nextRank = IPO_STATUS_RANK[next];
  if (curRank == null && nextRank != null) return next;
  if (nextRank == null) return current;
  return nextRank > curRank ? next : current;
}

export interface IpoEventLite {
  id: string;
  companyName: string;
  ticker: string | null;

  status: string;
  announcedDateKey: string | null;
  openDateKey: string | null;
  closeDateKey: string | null;
  listingDateKey: string | null;
  allotmentDateKey: string | null;
  issueSizeCr: number | null;
  freshIssueCr: number | null;
  priceBandLow: number | null;
  priceBandHigh: number | null;
  lotSize: number | null;
  subscriptionX: number | null;
  gmpRs: number | null;
  listingGainPct: number | null;
  cutoffPrice: number | null;
  listingClose: number | null;
  ipoScore: number | null;
  category: string | null;
  sector: string | null;
  exchange: string | null;
  notes: string | null;
  source: string;
  sourceUrl: string | null;
  deepQueued: boolean;
}

function keyMs(key: string): number {
  const ms = Date.parse(`${key}T00:00:00Z`);
  return ms;
}

function keyDiffDays(aKey: string, bKey: string): number | null {
  const a = keyMs(aKey);
  const b = keyMs(bKey);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.round((a - b) / DAY_MS);
}

const ISO_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isDateKey(key: string | null | undefined): key is string {
  return typeof key === "string" && ISO_KEY_RE.test(key);
}

export type IpoLifecycleStatus =
  | "UPCOMING"
  | "OPEN"
  | "CLOSED·AWAITING LISTING"
  | "LISTED"
  | "UNKNOWN";

export interface IpoLifecycle {
  status: IpoLifecycleStatus;

  openInDays: number | null;

  listsInDays: number | null;

  daysSinceListing: number | null;
}

export function ipoLifecycle(e: IpoEventLite, nowMs: number): IpoLifecycle {
  const todayKey = istDateKey(nowMs);
  const announced = isDateKey(e.announcedDateKey) ? e.announcedDateKey : null;
  const open = isDateKey(e.openDateKey) ? e.openDateKey : null;
  const close = isDateKey(e.closeDateKey) ? e.closeDateKey : null;
  const listing = isDateKey(e.listingDateKey) ? e.listingDateKey : null;

  const openInDays = open != null ? keyDiffDays(open, todayKey) : null;
  const listsInDays = listing != null ? keyDiffDays(listing, todayKey) : null;
  const daysSinceListing = listing != null ? keyDiffDays(todayKey, listing) : null;

  if (e.status === IPO_STATUS_WITHDRAWN) {
    return { status: "UNKNOWN", openInDays: null, listsInDays: null, daysSinceListing: null };
  }

  if (listing != null && listing <= todayKey) {
    return { status: "LISTED", openInDays: null, listsInDays: null, daysSinceListing };
  }

  if (close != null && close < todayKey) {
    return { status: "CLOSED·AWAITING LISTING", openInDays: null, listsInDays: listsInDays != null && listsInDays > 0 ? listsInDays : null, daysSinceListing: null };
  }

  if (open != null && open <= todayKey) {
    return { status: "OPEN", openInDays: null, listsInDays: listsInDays != null && listsInDays > 0 ? listsInDays : null, daysSinceListing: null };
  }

  if (open != null || (listing != null && listing > todayKey)) {
    return { status: "UPCOMING", openInDays: openInDays != null && openInDays > 0 ? openInDays : null, listsInDays: listsInDays != null && listsInDays > 0 ? listsInDays : null, daysSinceListing: null };
  }

  if (e.status === IPO_STATUS_LISTED) {
    return { status: "LISTED", openInDays: null, listsInDays: null, daysSinceListing: null };
  }

  if (announced != null) {
    return { status: "UPCOMING", openInDays: null, listsInDays: null, daysSinceListing: null };
  }

  return { status: "UNKNOWN", openInDays: null, listsInDays: null, daysSinceListing: null };
}

export interface IpoScorePillar {
  label: string;

  score: number | null;
  max: number;

  why: string;
}

export interface IpoScore {

  score: number | null;
  max: 100;
  pillars: IpoScorePillar[];
}

function posNum(v: number | null | undefined): number | null {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;
}

function anyNum(v: number | null | undefined): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function fmt1(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

function demandPillar(sub: number | null): IpoScorePillar {
  if (sub == null) {
    return { label: "Demand", score: null, max: 25, why: "Total subscription not disclosed yet — pillar unscored (never guessed)." };
  }
  if (sub > 50) {
    return {
      label: "Demand",
      score: 12,
      max: 25,
      why: `Subscribed ${fmt1(sub)}X — euphoric (>50X). Score CAPPED at 12/25: extreme euphoria tends to be priced into the listing pop itself, so the demand edge is already spent.`,
    };
  }
  if (sub > 15) {
    return { label: "Demand", score: 22, max: 25, why: `Subscribed ${fmt1(sub)}X (15-50X band) — strong demand from institutions and retail.` };
  }
  if (sub >= 5) {
    return { label: "Demand", score: 15, max: 25, why: `Subscribed ${fmt1(sub)}X (5-15X band) — moderate demand.` };
  }
  if (sub >= 2) {
    return { label: "Demand", score: 9, max: 25, why: `Subscribed ${fmt1(sub)}X (<5X band) — low demand; weak institutional interest.` };
  }
  return { label: "Demand", score: 4, max: 25, why: `Subscribed ${fmt1(sub)}X (<2X) — barely / under-subscribed.` };
}

function greyMarketPillar(gmp: number | null, band: number | null): IpoScorePillar {
  if (gmp == null) {
    return { label: "Grey-market signal", score: null, max: 25, why: "Grey-market premium not reported — pillar unscored." };
  }
  if (band == null) {
    return { label: "Grey-market signal", score: null, max: 25, why: `GMP ₹${fmt1(gmp)} reported but no price band / cutoff disclosed — the GMP ÷ band ratio cannot be computed, so the pillar stays unscored.` };
  }
  const pct = (gmp / band) * 100;
  if (gmp < 0) {
    return { label: "Grey-market signal", score: 0, max: 25, why: `GMP ₹${fmt1(gmp)} — a DISCOUNT vs the ₹${fmt1(band)} band top: negative grey market is a red signal.` };
  }
  if (pct >= 20) {
    return { label: "Grey-market signal", score: 22, max: 25, why: `GMP ₹${fmt1(gmp)} on the ₹${fmt1(band)} band top = ${pct.toFixed(0)}% — strong grey-market signal (≥20%).` };
  }
  if (pct >= 5) {
    return { label: "Grey-market signal", score: 14, max: 25, why: `GMP ₹${fmt1(gmp)} on the ₹${fmt1(band)} band top = ${pct.toFixed(0)}% — moderate signal (5-20%).` };
  }
  return { label: "Grey-market signal", score: 6, max: 25, why: `GMP ₹${fmt1(gmp)} on the ₹${fmt1(band)} band top = ${pct.toFixed(0)}% — weak signal (<5%).` };
}

function issueEconomicsPillar(issueSizeCr: number | null, freshIssueCr: number | null): IpoScorePillar {
  const size = posNum(issueSizeCr);
  const fresh = freshIssueCr != null && Number.isFinite(freshIssueCr) && freshIssueCr >= 0 ? freshIssueCr : null;
  if (size == null) {
    return { label: "Issue economics", score: null, max: 25, why: "Issue size not disclosed — pillar unscored." };
  }

  const sizeScore = size <= 500 ? 10 : size <= 2000 ? 7 : 4;
  const sizeWhy =
    size <= 500
      ? `Issue size ₹${size.toLocaleString("en-IN")} cr — small supply (≤₹500 cr), the historically "hot" zone where demand moves prices.`
      : size <= 2000
        ? `Issue size ₹${size.toLocaleString("en-IN")} cr — mid-sized supply.`
        : `Issue size ₹${size.toLocaleString("en-IN")} cr — large supply; it takes very heavy demand to move a listing this size.`;

  if (fresh == null) {
    return { label: "Issue economics", score: sizeScore, max: 25, why: `${sizeWhy} Fresh-issue share NOT disclosed — the fresh-vs-OFS split stays unscored (0/15 of the pillar).` };
  }
  const share = fresh / size;
  const sharePct = (share * 100).toFixed(0);
  let freshScore: number;
  let freshWhy: string;
  if (share >= 0.75) {
    freshScore = 15;
    freshWhy = `Fresh issue ₹${fresh.toLocaleString("en-IN")} cr of ₹${size.toLocaleString("en-IN")} cr total = ${sharePct}% — most of the money goes INTO the company (growth capital), not out via selling shareholders.`;
  } else if (share >= 0.25) {
    freshScore = 10;
    freshWhy = `Fresh issue ₹${fresh.toLocaleString("en-IN")} cr of ₹${size.toLocaleString("en-IN")} cr total = ${sharePct}% — a mix of fresh capital and offer-for-sale.`;
  } else {
    freshScore = 4;
    freshWhy = `Fresh issue ₹${fresh.toLocaleString("en-IN")} cr of ₹${size.toLocaleString("en-IN")} cr total = ${sharePct}% — mostly an OFFER-FOR-SALE exit for existing holders; little new capital reaches the company.`;
  }
  return { label: "Issue economics", score: sizeScore + freshScore, max: 25, why: `${freshWhy} ${sizeWhy}` };
}

function listingOutcomePillar(listingGainPct: number | null, listed: boolean): IpoScorePillar {
  if (!listed || listingGainPct == null) {
    return {
      label: "Listing outcome",
      score: null,
      max: 25,
      why: listed
        ? "Listed, but the listing-day gain is not yet captured — pillar unscored."
        : "Not listed yet — the listing outcome is RETROSPECTIVE and only scored after the listing (never pre-guessed).",
    };
  }
  const g = listingGainPct;
  if (g >= 50) {
    return { label: "Listing outcome", score: 25, max: 25, why: `Listed with +${fmt1(g)}% listing-day gain — an exceptional pop.` };
  }
  if (g >= 20) {
    return { label: "Listing outcome", score: 20, max: 25, why: `Listed with +${fmt1(g)}% listing-day gain.` };
  }
  if (g >= 5) {
    return { label: "Listing outcome", score: 15, max: 25, why: `Listed with +${fmt1(g)}% listing-day gain — a decent pop.` };
  }
  if (g >= 0) {
    return { label: "Listing outcome", score: 10, max: 25, why: `Listed with +${fmt1(g)}% — a marginal pop.` };
  }
  return { label: "Listing outcome", score: 2, max: 25, why: `Listed at ${fmt1(g)}% — a negative listing; the market repriced the issue DOWN on day one.` };
}

export function scoreIpo(e: IpoEventLite): IpoScore {
  const sub = posNum(e.subscriptionX);
  const gmp = anyNum(e.gmpRs);
  const band = posNum(e.priceBandHigh) ?? posNum(e.cutoffPrice);
  const listed = e.status === IPO_STATUS_LISTED || e.listingGainPct != null;
  const pillars: IpoScorePillar[] = [
    demandPillar(sub),
    greyMarketPillar(gmp, band),
    issueEconomicsPillar(e.issueSizeCr, e.freshIssueCr),
    listingOutcomePillar(anyNum(e.listingGainPct), listed),
  ];
  const scored = pillars.filter((p): p is IpoScorePillar & { score: number } => p.score != null);
  if (scored.length === 0) {
    return { score: null, max: 100, pillars };
  }
  const sum = scored.reduce((s, p) => s + p.score, 0);
  const availableMax = scored.reduce((s, p) => s + p.max, 0);
  const score = Number(((sum / availableMax) * 100).toFixed(1));
  return { score, max: 100, pillars };
}

export interface IpoStats {
  total: number;
  openNow: number;
  upcoming: number;
  listedThisMonth: number;
  avgSubscriptionX: number | null;

  medianListingGainPct: number | null;
  bestListing: IpoEventLite | null;
  worstListing: IpoEventLite | null;
  byCategory: Array<{ category: string; count: number }>;
}

export function computeIpoStats(events: IpoEventLite[], nowMs: number): IpoStats {
  const todayKey = istDateKey(nowMs);
  const monthKey = todayKey.slice(0, 7);
  const lifecycles = new Map(events.map((e) => [e.id, ipoLifecycle(e, nowMs)] as const));

  let openNow = 0;
  let upcoming = 0;
  let listedThisMonth = 0;
  const subs: number[] = [];
  const listedGains: Array<{ e: IpoEventLite; gain: number }> = [];
  const byCategory = new Map<string, number>();

  for (const e of events) {
    const lc = lifecycles.get(e.id);
    if (lc?.status === "OPEN") openNow++;
    if (lc?.status === "UPCOMING") upcoming++;
    if (lc?.status === "LISTED" && e.listingDateKey != null && e.listingDateKey.slice(0, 7) === monthKey) {
      listedThisMonth++;
    }
    const sub = posNum(e.subscriptionX);
    if (sub != null) subs.push(sub);
    const gain = anyNum(e.listingGainPct);
    if (lc?.status === "LISTED" && gain != null) {
      listedGains.push({ e, gain });
    }
    const cat = (e.category ?? "unknown").toLowerCase();
    byCategory.set(cat, (byCategory.get(cat) ?? 0) + 1);
  }

  const gains = listedGains.map((x) => x.gain).sort((a, b) => a - b);
  const medianRaw = kernelMedian(gains);
  const median = medianRaw !== null ? Number(medianRaw.toFixed(1)) : null;

  const avgSubscriptionX =
    subs.length > 0 ? Number((subs.reduce((s, v) => s + v, 0) / subs.length).toFixed(1)) : null;

  let best: { e: IpoEventLite; gain: number } | null = null;
  let worst: { e: IpoEventLite; gain: number } | null = null;
  for (const x of listedGains) {
    if (best == null || x.gain > best.gain) best = x;
    if (worst == null || x.gain < worst.gain) worst = x;
  }

  return {
    total: events.length,
    openNow,
    upcoming,
    listedThisMonth,
    avgSubscriptionX,
    medianListingGainPct: median,
    bestListing: best?.e ?? null,
    worstListing: worst?.e ?? null,
    byCategory: [...byCategory.entries()]
      .map(([category, count]) => ({ category, count }))
      .sort((a, b) => b.count - a.count || a.category.localeCompare(b.category)),
  };
}

export type IpoSort = "date" | "size" | "subscription" | "gmp" | "score" | "listingGain" | "company" | "sector" | "category";
export type SortDir = "asc" | "desc";

export const IPO_SORTS: readonly IpoSort[] = [
  "date",
  "size",
  "subscription",
  "gmp",
  "score",
  "listingGain",
  "company",
  "sector",
  "category",
];

export function ipoDateKey(e: IpoEventLite): string | null {
  return e.listingDateKey ?? e.closeDateKey ?? e.openDateKey ?? e.announcedDateKey ?? null;
}

function ipoTie(a: IpoEventLite, b: IpoEventLite): number {
  const da = ipoDateKey(a) ?? "";
  const db = ipoDateKey(b) ?? "";
  return (da < db ? 1 : da > db ? -1 : 0) || a.companyName.localeCompare(b.companyName) || a.id.localeCompare(b.id);
}

export function sortIpoEvents(events: IpoEventLite[], sort: IpoSort, dir: SortDir): IpoEventLite[] {
  const arr = [...events];
  const sign = dir === "asc" ? 1 : -1;

  if (sort === "company") {
    arr.sort((a, b) => a.companyName.localeCompare(b.companyName) * sign || ipoTie(a, b));
    return arr;
  }

  if (sort === "sector" || sort === "category") {
    arr.sort((a, b) => {
      const va = ((sort === "sector" ? a.sector : a.category) ?? "").trim();
      const vb = ((sort === "sector" ? b.sector : b.category) ?? "").trim();
      if (!va && !vb) return ipoTie(a, b);
      if (!va) return 1;
      if (!vb) return -1;
      return va.localeCompare(vb, "en") * sign || ipoTie(a, b);
    });
    return arr;
  }

  if (sort === "date") {
    arr.sort((a, b) => {
      const da = ipoDateKey(a);
      const db = ipoDateKey(b);
      if (da == null && db == null) return ipoTie(a, b);
      if (da == null) return 1;
      if (db == null) return -1;
      return (da < db ? -1 : da > db ? 1 : 0) * sign || ipoTie(a, b);
    });
    return arr;
  }

  const numValue = (e: IpoEventLite): number | null => {
    switch (sort) {
      case "size":
        return posNum(e.issueSizeCr);
      case "subscription":
        return posNum(e.subscriptionX);
      case "gmp":
        return anyNum(e.gmpRs);
      case "listingGain":
        return anyNum(e.listingGainPct);
      default:
        return null;
    }
  };

  if (sort === "score") {
    const scoreById = new Map(events.map((e) => [e.id, scoreIpo(e).score] as const));
    arr.sort((a, b) => {
      const sa = scoreById.get(a.id) ?? null;
      const sb = scoreById.get(b.id) ?? null;
      if (sa == null && sb == null) return ipoTie(a, b);
      if (sa == null) return 1;
      if (sb == null) return -1;
      return (sa - sb) * sign || ipoTie(a, b);
    });
    return arr;
  }

  arr.sort((a, b) => {
    const va = numValue(a);
    const vb = numValue(b);
    if (va == null && vb == null) return ipoTie(a, b);
    if (va == null) return 1;
    if (vb == null) return -1;
    return (va - vb) * sign || ipoTie(a, b);
  });
  return arr;
}

export type IpoRankRow = IpoEventLite & { rank: number; score: number | null };

export function ipoRankList(events: IpoEventLite[], nowMs: number): IpoRankRow[] {
  const scored = events.map((e) => ({ e, score: scoreIpo(e).score }));
  const imminence = (e: IpoEventLite): number => {
    const lc = ipoLifecycle(e, nowMs);
    const t = lc.listsInDays ?? lc.openInDays ?? lc.daysSinceListing;
    return t != null ? t : Number.MAX_SAFE_INTEGER;
  };
  const sorted = scored.sort((a, b) => {
    if (a.score == null && b.score == null) {
      return imminence(a.e) - imminence(b.e) || ipoTie(a.e, b.e);
    }
    if (a.score == null) return 1;
    if (b.score == null) return -1;
    return b.score - a.score || imminence(a.e) - imminence(b.e) || ipoTie(a.e, b.e);
  });
  return sorted.map((x, i) => ({ ...x.e, rank: i + 1, score: x.score }));
}
