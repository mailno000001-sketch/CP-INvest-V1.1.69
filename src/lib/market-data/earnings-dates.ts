import { db } from "@/lib/db";
import { istDateKey } from "@/lib/market-data/market-indicators";

const RESULTS_KEYWORDS: string[] = [
  "financial results",
  "financial result",
  "quarterly results",
  "quarterly result",
  "results for the quarter",
  "result for the quarter",
  "results of board meeting",
  "audited results",
  "unaudited results",
  "half-yearly results",
  "half yearly results",
];

export function matchesResultsAnnouncement(title: string | null | undefined): boolean {
  const t = (title ?? "").toLowerCase();
  if (!t) return false;
  if (RESULTS_KEYWORDS.some((k) => t.includes(k))) return true;

  if (/\bq[1-4]\b[^.]{0,40}\bresults?\b/.test(t)) return true;
  if (/\bresults?\b[^.]{0,40}\bq[1-4]\b/.test(t)) return true;
  return false;
}

export const ANNOUNCEMENT_LINK_WINDOW_DAYS = 45;

export interface LinkQuarterAnnouncementDatesResult {

  linked: number;

  scanned: number;

  notes: string[];
}

function dateKeyToUtc(dateKey: string): Date {
  return new Date(`${dateKey}T00:00:00Z`);
}

export async function linkQuarterAnnouncementDates(): Promise<LinkQuarterAnnouncementDatesResult> {
  try {
    const pending = await db.quarterlyResult.findMany({
      where: { announcementDate: null },
      select: { id: true, ticker: true, periodEndKey: true },
    });
    if (pending.length === 0) {
      return { linked: 0, scanned: 0, notes: ["No quarterly results stored without an announcement date — nothing to link."] };
    }
    const tickers = [...new Set(pending.map((p) => p.ticker))];
    const announcements = await db.announcement.findMany({
      where: { ticker: { in: tickers } },
      select: { ticker: true, dateKey: true, title: true },
    });
    const matchesByTicker = new Map<string, { dateKey: string }[]>();
    for (const a of announcements) {
      if (!matchesResultsAnnouncement(a.title)) continue;
      const list = matchesByTicker.get(a.ticker) ?? [];
      list.push({ dateKey: a.dateKey });
      matchesByTicker.set(a.ticker, list);
    }
    if (matchesByTicker.size === 0) {
      return {
        linked: 0,
        scanned: pending.length,
        notes: [
          `Scanned ${pending.length} quarter(s) across ${tickers.length} ticker(s) — no stored announcement matches the results keywords yet (the announcement sweeps fill them; this pass re-runs on every calendar load).`,
        ],
      };
    }
    let linked = 0;
    for (const q of pending) {
      const maxKey = new Date(Date.parse(q.periodEndKey) + ANNOUNCEMENT_LINK_WINDOW_DAYS * 86_400_000)
        .toISOString()
        .slice(0, 10);
      const candidates = (matchesByTicker.get(q.ticker) ?? [])
        .filter((a) => a.dateKey >= q.periodEndKey && a.dateKey <= maxKey)
        .sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0));
      if (candidates.length === 0) continue;

      await db.quarterlyResult.update({
        where: { id: q.id },
        data: { announcementDate: dateKeyToUtc(candidates[0]!.dateKey) },
      });
      linked++;
    }
    return {
      linked,
      scanned: pending.length,
      notes: [
        linked > 0
          ? `Linked ${linked} of ${pending.length} scanned quarter(s) to stored results announcements (0–${ANNOUNCEMENT_LINK_WINDOW_DAYS} days after each quarter end; the earliest match wins).`
          : `Scanned ${pending.length} quarter(s) — no results announcement fell inside the 0–${ANNOUNCEMENT_LINK_WINDOW_DAYS}-day window after any quarter end.`,
      ],
    };
  } catch (err) {
    const note = (err as Error).message?.slice(0, 160) ?? "unknown error";
    console.warn("[earnings-dates] linking pass failed:", note);
    return { linked: 0, scanned: 0, notes: [`Linking pass failed: ${note}`] };
  }
}

export interface UpcomingEarningsItem {
  ticker: string;
  companyName: string;

  dateKey: string;

  daysAway: number;

  quarterLabel: string | null;

  confirmed: boolean;

  source: "company.nextResultsDate" | "earnings-date row";
}

const DAY_MS = 86_400_000;

export async function getUpcomingEarnings(days = 14): Promise<UpcomingEarningsItem[]> {
  try {
    const horizon = Math.max(1, Math.min(365, Math.round(days)));
    const todayKey = istDateKey(new Date());
    const todayMs = Date.parse(`${todayKey}T00:00:00Z`);
    const horizonKey = new Date(todayMs + horizon * DAY_MS).toISOString().slice(0, 10);

    const [companies, earningsRows] = await Promise.all([
      db.company.findMany({
        where: { nextResultsDate: { not: null } },
        select: { ticker: true, name: true, nextResultsDate: true },
      }),
      db.earningsDate.findMany({
        select: { ticker: true, expectedDate: true, quarterLabel: true, confirmed: true },
      }),
    ]);

    const nameByTicker = new Map<string, string>();
    for (const c of companies) nameByTicker.set(c.ticker.toUpperCase(), c.name);
    for (const e of earningsRows) {
      if (!nameByTicker.has(e.ticker.toUpperCase())) nameByTicker.set(e.ticker.toUpperCase(), e.ticker);
    }

    const best = new Map<string, UpcomingEarningsItem>();
    const consider = (item: UpcomingEarningsItem) => {
      if (item.dateKey < todayKey || item.dateKey > horizonKey) return;
      const prev = best.get(item.ticker);
      if (!prev || item.dateKey < prev.dateKey || (item.dateKey === prev.dateKey && item.confirmed && !prev.confirmed)) {
        best.set(item.ticker, item);
      }
    };

    for (const c of companies) {
      if (!c.nextResultsDate) continue;
      const key = istDateKey(c.nextResultsDate);
      const daysAway = Math.round((Date.parse(`${key}T00:00:00Z`) - todayMs) / DAY_MS);
      consider({
        ticker: c.ticker.toUpperCase(),
        companyName: c.name,
        dateKey: key,
        daysAway: Math.max(0, daysAway),
        quarterLabel: null,
        confirmed: false,
        source: "company.nextResultsDate",
      });
    }
    for (const e of earningsRows) {
      const key = istDateKey(e.expectedDate);
      const daysAway = Math.round((Date.parse(`${key}T00:00:00Z`) - todayMs) / DAY_MS);
      consider({
        ticker: e.ticker.toUpperCase(),
        companyName: nameByTicker.get(e.ticker.toUpperCase()) ?? e.ticker,
        dateKey: key,
        daysAway: Math.max(0, daysAway),
        quarterLabel: e.quarterLabel ?? null,
        confirmed: e.confirmed,
        source: "earnings-date row",
      });
    }

    return [...best.values()].sort(
      (a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : a.ticker < b.ticker ? -1 : 1),
    );
  } catch (err) {
    console.warn("[earnings-dates] upcoming read failed:", (err as Error).message);
    return [];
  }
}

export function detectUpcomingEarningsAlert(
  items: UpcomingEarningsItem[],
  days = 7,
): UpcomingEarningsItem[] {
  const horizon = Math.max(0, Math.round(days));
  return (Array.isArray(items) ? items : [])
    .filter((i) => i && i.daysAway >= 0 && i.daysAway <= horizon)
    .sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : a.ticker < b.ticker ? -1 : 1));
}
