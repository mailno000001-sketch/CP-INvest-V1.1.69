import { db } from "@/lib/db";
import { istDateKey } from "@/lib/engine/order-tracking";

export interface StoredNewsItem {
  title: string;
  snippet: string | null;
  category: string;

  date: string | null;
  source: string;
  url: string | null;
}

export interface SentimentDriver {

  quote: string;

  score: number;
  date: string | null;
  source: string;
}

export type SentimentLabel = "POSITIVE" | "NEUTRAL" | "NEGATIVE";

export interface SentimentAggregate {

  scorePct: number;
  label: SentimentLabel;

  drivers: SentimentDriver[];

  scoredCount: number;
}

export function sentimentLabelFor(scorePct: number): SentimentLabel {
  if (scorePct >= 15) return "POSITIVE";
  if (scorePct <= -15) return "NEGATIVE";
  return "NEUTRAL";
}

export function aggregateSentiment(items: StoredNewsItem[], scores: Array<number | null>): SentimentAggregate {
  const pairs: Array<{ item: StoredNewsItem; score: number }> = [];
  for (let i = 0; i < items.length; i++) {
    const s = scores[i];
    if (s == null || !Number.isFinite(s)) continue;
    pairs.push({ item: items[i]!, score: Math.max(-100, Math.min(100, s)) });
  }
  if (!pairs.length) return { scorePct: 0, label: "NEUTRAL", drivers: [], scoredCount: 0 };
  const mean = pairs.reduce((acc, p) => acc + p.score, 0) / pairs.length;
  const scorePct = Math.max(-100, Math.min(100, mean));
  const drivers: SentimentDriver[] = [...pairs]
    .sort((a, b) => Math.abs(b.score) - Math.abs(a.score))
    .slice(0, 5)
    .map((p) => ({
      quote: p.item.title.slice(0, 240),
      score: Math.round(p.score * 10) / 10,
      date: p.item.date,
      source: p.item.source,
    }));
  return { scorePct: Math.round(scorePct * 10) / 10, label: sentimentLabelFor(scorePct), drivers, scoredCount: pairs.length };
}

export interface SentimentSnapshotLike {
  asOfDate: Date | string;
  [k: string]: unknown;
}

export function isSentimentFresh(snapshot: SentimentSnapshotLike | null | undefined, maxAgeDays = 30): boolean {
  if (!snapshot) return false;
  const ms = snapshot.asOfDate instanceof Date ? snapshot.asOfDate.getTime() : Date.parse(String(snapshot.asOfDate));
  if (!Number.isFinite(ms)) return false;
  return Date.now() - ms <= maxAgeDays * 86_400_000;
}

const NEGATOR_RE = /\b(no|not|denies|denied|never|without|rejects?|refuses?|false)\s+(a\s+|an\s+|any\s+|the\s+)?$/i;

interface LexRow {
  re: RegExp;
  w: number;
}

const SENTIMENT_LEXICON: readonly LexRow[] = [

  { re: /\b(record profit|highest[- ]ever (profit|earnings|revenue|sales)|all[- ]time high|multi[- ]year high)\b/i, w: 60 },
  { re: /\b(bags|wins?|secures?|receives?|clinches?|gets?|awarded)\b[^.]{0,48}\b(orders?|contracts?|projects?|loa|letter of (intent|award))\b/i, w: 55 },
  { re: /\b(orders?|contracts?|projects?)\s+(win|worth|valued)\b/i, w: 50 },
  { re: /\b(profit|earnings|pat|net profit|revenue|sales)\b[^.]{0,24}\b(doubles?|triples?|surges?|jumps?|skyrockets?)\b/i, w: 50 },
  { re: /\b(raises?|upgrades?|lifts?)\s+guidance\b/i, w: 45 },

  { re: /\b(beats?|above|surpasses?|tops?)\s+(estimates?|expectations?|street|forecast)\b/i, w: 40 },
  { re: /\b(profit|earnings|pat|net profit|revenue|sales|margin|order ?book)s?\b[^.]{0,24}\b(rises?|grows?|increases?|improves?|higher|up)\b/i, w: 35 },
  { re: /\b(strong (quarterly )?results?|robust (quarterly )?results?|better[- ]than[- ]expected|strong (quarter|q[1-4]) performance)\b/i, w: 35 },
  { re: /\b(capacity expansion|expands? (its )?capacity|new (plant|facility|unit|line|capacity)|commences? (production|commercial operations?))\b/i, w: 35 },
  { re: /\b(receives?|granted|gets?|obtains?|wins?)\b[^.]{0,32}\b(approvals?|clearance|licen[cs]es?|patents?|nod|permissions?)\b/i, w: 30 },
  { re: /\b(bonus (issue|shares?|ratio)|share (buyback|split)|buyback)\b/i, w: 30 },
  { re: /\b(dividends?|interim dividend|final dividend|dividend payout)\b/i, w: 25 },
  { re: /\b(upgrades?|outperform (rating)?|reiterated buy)\b/i, w: 25 },

  { re: /\b(fraud|scam|siphon(?:ed|ing)? off|funds? siphon(?:ed|ing)?|forgery|misappropriation|window dressing)\b/i, w: -70 },
  { re: /\b(insolvency|insolvent|bankrupt(?:cy)?|admitted to (the )?nclt|liquidation)\b/i, w: -60 },
  { re: /\b(net loss|loss(?:es)? widen(?:s|ed)?|loss(?:es)? surge[sd]?|reports? (?:a )?loss|incurs? (?:a )?loss|loss[- ]making)\b/i, w: -50 },
  { re: /\b(penalt(?:y|ies)|fined by|lev(?:ies|ied) (?:a )?fine|imposes? [^.]{0,30}(?:fine|penalt(?:y|ies))|slapped (?:a )?fine)\b/i, w: -50 },
  { re: /\b(default(?:s|ed|er)?|delay (?:in )?(?:repayment|filing)|delist(?:ing|ed)|suspension of trading)\b/i, w: -50 },
  { re: /\b(sebi (?:probe|investigation|order (?:against|under))|investigat(?:e|ion|ing)|search (?:and|&) seizure|sfio|enforcement directorate)\b/i, w: -45 },
  { re: /\b(auditors? resign(?:s|ed|ation)?|resignation of (?:the )?auditors?|cfo resigns?|key managerial personnel resign)\b/i, w: -45 },
  { re: /\b(fire (?:broke ?out )?(?:at|in)|blast|explosion)\b/i, w: -45 },
  { re: /\b(recalls?|recalled)\b/i, w: -40 },
  { re: /\b((?:misses?|below|lags) (?:estimates?|expectations?|street|forecast)|weaker[- ]than[- ]expected)\b/i, w: -40 },
  { re: /\b((?:cuts?|lowers?|withdraws?|guides? (?:down|lower))\s+guidance)\b/i, w: -45 },
  { re: /\b(profit|earnings|pat|net profit|revenue|sales|margin)s?\b[^.]{0,24}\b(falls?|declines?|drops?|slumps?|plunges?|down|lower)\b/i, w: -40 },
  { re: /\b(weak (?:quarterly )?results?|poor (?:quarterly )?results?|disappointing (?:quarterly )?results?)\b/i, w: -35 },
  { re: /\b(pledges?|pledged)\b/i, w: -35 },
  { re: /\b(downgrades?|underperform (rating)?|sell (rating)?)\b/i, w: -30 },
  { re: /\b(promoters? (?:sell|sold|sells|dumps?)|insider sell(?:ing)?|stake sale by promoters?|offer for sale by promoters?)\b/i, w: -30 },
];

export function lexScoreItem(item: Pick<StoredNewsItem, "title" | "snippet">): number {
  const text = `${item.title ?? ""} ${item.snippet ?? ""}`.toLowerCase();
  if (!text.trim()) return 0;
  let score = 0;
  for (const row of SENTIMENT_LEXICON) {
    const m = row.re.exec(text);
    if (!m || m.index === undefined) continue;
    let w = row.w;
    const prefix = text.slice(Math.max(0, m.index - 32), m.index);
    if (NEGATOR_RE.test(prefix)) w = -Math.sign(w) * Math.abs(w) * 0.5;
    score += w;
  }
  return Math.round(Math.max(-100, Math.min(100, score)) * 10) / 10;
}

export interface SentimentSnapshotEcho {
  ticker: string;
  asOfDate: string;
  dateKey: string;
  scorePct: number;
  label: string;
  drivers: SentimentDriver[];
  itemCount: number;
  createdAt: string;
}

export interface ScoreSentimentResult {
  ok: boolean;
  status: "scored" | "no stored news" | "error";
  ticker: string;

  itemCount: number;
  snapshot?: SentimentSnapshotEcho;
  reason?: string;
}

const LOOKBACK_DAYS = 90;

export async function scoreSentiment(ticker: string): Promise<ScoreSentimentResult> {
  const t = ticker.trim().toUpperCase();
  const base: ScoreSentimentResult = { ok: false, status: "error", ticker: t, itemCount: 0 };

  let rows: Array<{
    title: string;
    snippet: string | null;
    category: string;
    dateKey: string;
    source: string;
    url: string | null;
  }>;
  try {
    const sinceKey = istDateKey(Date.now() - LOOKBACK_DAYS * 86_400_000);
    rows = await db.announcement.findMany({
      where: { ticker: t, dateKey: { gte: sinceKey } },
      orderBy: { occurredAt: "desc" },
      select: { title: true, snippet: true, category: true, dateKey: true, source: true, url: true },
    });
  } catch (err) {
    return { ...base, reason: `stored-news read failed: ${(err as Error).message?.slice(0, 140)}` };
  }

  if (!rows.length) {
    return {
      ...base,
      status: "no stored news",
      reason: `No stored announcements for ${t} in the last ${LOOKBACK_DAYS} days — run a news/order sweep first, then score.`,
    };
  }

  const items: StoredNewsItem[] = rows.map((r) => ({
    title: r.title,
    snippet: r.snippet,
    category: r.category,
    date: r.dateKey,
    source: r.source,
    url: r.url,
  }));

  const scores = items.map((i) => lexScoreItem(i));
  const agg = aggregateSentiment(items, scores);

  try {
    const dateKey = istDateKey(Date.now());
    const asOfDate = new Date();
    const snapshot = await db.sentimentSnapshot.upsert({
      where: { ticker_dateKey: { ticker: t, dateKey } },
      create: {
        ticker: t,
        asOfDate,
        dateKey,
        scorePct: agg.scorePct,
        label: agg.label,
        driversJson: JSON.stringify(agg.drivers),
        itemCount: items.length,
      },
      update: {
        asOfDate,
        scorePct: agg.scorePct,
        label: agg.label,
        driversJson: JSON.stringify(agg.drivers),
        itemCount: items.length,
      },
    });
    return {
      ok: true,
      status: "scored",
      ticker: t,
      itemCount: items.length,
      snapshot: {
        ticker: snapshot.ticker,
        asOfDate: snapshot.asOfDate.toISOString(),
        dateKey: snapshot.dateKey,
        scorePct: snapshot.scorePct,
        label: snapshot.label,
        drivers: agg.drivers,
        itemCount: snapshot.itemCount,
        createdAt: snapshot.createdAt.toISOString(),
      },
      reason: `${agg.scoredCount} of ${items.length} stored item(s) scored by the deterministic lexicon (zero AI calls — the 2026-11-13 pass).`,
    };
  } catch (err) {
    return { ...base, itemCount: items.length, reason: `snapshot persist failed: ${(err as Error).message?.slice(0, 140)}` };
  }
}
