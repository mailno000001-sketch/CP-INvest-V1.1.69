import { db } from "@/lib/db";
import { getAllAnalytics } from "@/lib/analytics-service";
import { istDateKey } from "@/lib/engine/order-tracking";
import type { ThesisBreakerReport, ScoreResult, ScorePillar } from "@/lib/engine/types";

import { effectiveBreadth, meanAbsPairwiseCorrelation } from "@/lib/engine/bayesian-updates";
import {
  ALERT_QUOTE_STALE_DAYS,
  countBySeverity,
  evaluateAlerts,
  MEGA_ORDER_ALERT_PCT,
  type AlertInput,
  type AlertSeverity,
} from "@/lib/engine/alerts";
import type { AlertItem } from "@/lib/engine/alerts";

import {
  buildScoreChangeEntries,
  masterColumnsForSnapshot,
  snapshotRowToScoreRecord,
} from "@/lib/engine/score-changelog";

import { detectRatingChange } from "@/lib/market-data/credit-ratings";
import { detectUpcomingEarningsAlert, getUpcomingEarnings, linkQuarterAnnouncementDates } from "@/lib/market-data/earnings-dates";

import { assessAssumptionBreak, readGrowthAssumption } from "@/lib/engine/decision-journal";

export const ALERT_EVAL_MIN_INTERVAL_MS = 5 * 60_000;
const ALERT_FEED_DAYS = 30;
const MEGA_ORDER_WINDOW_MS = 7 * 86_400_000;
const SNAPSHOT_CHUNK = 100;

const CHANGE_30D_TARGET_MS = 30 * 86_400_000;
const CHANGE_30D_MAX_AGE_MS = 45 * 86_400_000;

interface AlertsGlobalState {
  evalInFlight: Promise<number> | null;
  lastEvalAt: number;
  lastEvalCount: number;
  lastSnapshotAt: number;
  lastSnapshotCount: number;
}
const ALERTS_GLOBAL = globalThis as typeof globalThis & { __ccAlertsService?: AlertsGlobalState };

function alertsGlobal(): AlertsGlobalState {
  return (ALERTS_GLOBAL.__ccAlertsService ??= {
    evalInFlight: null,
    lastEvalAt: 0,
    lastEvalCount: 0,
    lastSnapshotAt: 0,
    lastSnapshotCount: 0,
  });
}

export function getLastEvalMs(): number {
  return alertsGlobal().lastEvalAt;
}

export function evaluateAndPersistAlerts(): Promise<number> {
  const g = alertsGlobal();
  if (g.evalInFlight) return g.evalInFlight;
  g.evalInFlight = (async (): Promise<number> => {
    const now = Date.now();
    const dateKey = istDateKey(now);
    const watch = await db.watchlistItem.findMany({ where: { kind: "STOCK" }, select: { ticker: true, name: true } });

    let heldCompanies: { ticker: string; name: string }[] = [];
    try {
      const rows = await db.holding.findMany({
        where: { archivedAt: null },
        select: { company: { select: { ticker: true, name: true } } },
      });
      heldCompanies = rows.map((r) => r.company).filter((c): c is { ticker: string; name: string } => c != null && !!c.ticker);
    } catch (e) {
      console.error("[alerts] holdings lookup failed (watchlist-only pass):", (e as Error).message?.slice(0, 120));
    }

    const targets = new Map<string, { ticker: string; name: string }>();
    for (const w of watch) targets.set(w.ticker, w);
    for (const c of heldCompanies) if (!targets.has(c.ticker)) targets.set(c.ticker, c);
    if (targets.size === 0) {
      const g0 = alertsGlobal();
      g0.lastEvalAt = Date.now();
      g0.lastEvalCount = 0;
      return 0;
    }
    const tickers = [...targets.keys()];

    const [liveRows, companyRows, megaWins, snapshotLists] = await Promise.all([
      db.liveStock.findMany({
        where: { ticker: { in: tickers } },
        select: { ticker: true, name: true, price: true, marketCapCr: true, week52Low: true, week52High: true, updatedAt: true },
      }),
      db.company.findMany({
        where: { ticker: { in: tickers } },
        select: { ticker: true, name: true, price: true, marketCapCr: true, w52Low: true, w52High: true },
      }),
      db.orderWin.findMany({
        where: {
          ticker: { in: tickers },
          valueToMcapPct: { gte: MEGA_ORDER_ALERT_PCT },
          occurredAt: { gte: new Date(now - MEGA_ORDER_WINDOW_MS) },
        },
        select: { ticker: true, valueToMcapPct: true },
      }),
      Promise.all(
        tickers.map((t) =>
          db.scoreSnapshotRow.findMany({
            where: { ticker: t },
            orderBy: { dateKey: "desc" },
            take: 2,
            select: { dateKey: true, iiScore: true },
          }),
        ),
      ),
    ]);

    const iiByTicker = new Map<string, number | null>();
    const breakersByTicker = new Map<string, ThesisBreakerReport>();
    try {
      const analytics = await getAllAnalytics();
      for (const a of analytics) {
        iiByTicker.set(a.profile.ticker, a.detail.intelligentInvestor?.total ?? null);
        if (a.detail.thesisBreakers && a.detail.thesisBreakers.triggered > 0) {
          breakersByTicker.set(a.profile.ticker, a.detail.thesisBreakers);
        }
      }
    } catch (e) {
      console.error("[alerts] analytics cache load failed (scores stay null):", (e as Error).message?.slice(0, 120));
    }

    const liveByTicker = new Map(liveRows.map((l) => [l.ticker, l]));
    const companyByTicker = new Map(companyRows.map((c) => [c.ticker, c]));
    const megaByTicker = new Map<string, number>();
    for (const w of megaWins) {
      if (w.ticker == null || w.valueToMcapPct == null) continue;
      megaByTicker.set(w.ticker, Math.max(megaByTicker.get(w.ticker) ?? 0, w.valueToMcapPct));
    }

    const snapsByTicker = new Map<string, Array<{ dateKey: string; iiScore: number | null }>>();
    tickers.forEach((t, i) => snapsByTicker.set(t, snapshotLists[i] ?? []));

    const cutoff30dKey = istDateKey(now - CHANGE_30D_TARGET_MS);
    const minRefKey = istDateKey(now - CHANGE_30D_MAX_AGE_MS);
    const refCloseByTicker = new Map<string, number>();
    try {
      const refs = await db.stockPricePoint.findMany({
        where: { ticker: { in: tickers }, dateKey: { lte: cutoff30dKey, gte: minRefKey } },
        orderBy: [{ ticker: "asc" }, { dateKey: "desc" }],
        select: { ticker: true, close: true, dateKey: true },
      });
      for (const p of refs) {

        if (!refCloseByTicker.has(p.ticker) && p.close != null) refCloseByTicker.set(p.ticker, p.close);
      }
    } catch {
    }

    const inputs: AlertInput[] = [...targets.values()].map((t) => {
      const live = liveByTicker.get(t.ticker);
      const comp = companyByTicker.get(t.ticker);

      const liveAgeDays =
        live?.updatedAt != null ? Math.floor((now - live.updatedAt.getTime()) / 86_400_000) : null;
      const liveStale = live != null && liveAgeDays != null && liveAgeDays > ALERT_QUOTE_STALE_DAYS;
      const quoteLive = live != null && !liveStale ? live : null;
      const staleQuoteNote = liveStale
        ? `(Quote staleness: the live quote is ${liveAgeDays} days old — past the ${ALERT_QUOTE_STALE_DAYS}-day freshness gate — this was computed on the research base's last stored price; refresh quotes and re-check.)`
        : null;
      const price = quoteLive?.price ?? comp?.price ?? null;
      const week52Low = quoteLive?.week52Low ?? comp?.w52Low ?? null;
      const week52High = quoteLive?.week52High ?? comp?.w52High ?? null;

      const snaps = snapsByTicker.get(t.ticker) ?? [];
      const prevIi = (() => {
        const first = snaps[0];
        const second = snaps[1];
        const prev = first && first.dateKey !== dateKey ? first : second ?? null;
        return prev?.iiScore ?? null;
      })();
      const refClose = refCloseByTicker.get(t.ticker) ?? null;
      const changePct30d =
        price != null && refClose != null && refClose > 0 ? ((price - refClose) / refClose) * 100 : null;
      return {
        ticker: t.ticker,
        name: live?.name ?? comp?.name ?? t.name,
        price,
        week52Low,
        week52High,
        changePct30d,
        iiScore: iiByTicker.get(t.ticker) ?? null,
        iiScorePrev: prevIi,
        megaOrderWinPctOfMcap: megaByTicker.get(t.ticker) ?? null,
        staleQuoteNote,
      };
    });

    const items: AlertItem[] = evaluateAlerts(inputs, now);

    try {

      const ratingLists = await Promise.all(
        tickers.map((t) =>
          db.creditRatingSnapshot.findMany({
            where: { ticker: t },
            orderBy: { createdAt: "desc" },
            take: 2,
          }),
        ),
      );
      const ratingsByTicker = new Map<string, typeof ratingLists[number]>();
      for (let i = 0; i < tickers.length; i++) {
        if (ratingLists[i].length > 0) ratingsByTicker.set(tickers[i], ratingLists[i]);
      }
      for (const [t, rows] of ratingsByTicker) {
        if (rows.length < 2) continue;
        const det = detectRatingChange(rows);
        const target = targets.get(t);
        const ratingDateTxt = det.latest?.ratingDate
          ? new Date(det.latest.ratingDate as string | Date).toISOString().slice(0, 10)
          : null;
        if (det.direction === "DOWNGRADE" && det.latest) {
          items.push({
            key: `credit-rating-downgrade:${t}`,
            ticker: t,
            severity: "WATCH",
            title: `Credit rating DOWNGRADED — ${det.latest.agency} ${det.latest.rating}`,
            detail: `${target?.name ?? t} was downgraded to ${det.latest.rating} by ${det.latest.agency}${ratingDateTxt ? ` (action dated ${ratingDateTxt})` : ""}. A downgrade is often the earliest objective trouble signal — re-check the thesis and debt position (source: the credit-rating tracker card in the dossier).`,
          });
        } else if (det.direction === "UPGRADE" && det.latest) {
          items.push({
            key: `credit-rating-upgrade:${t}`,
            ticker: t,
            severity: "INFO",
            title: `Credit rating UPGRADED — ${det.latest.agency} ${det.latest.rating}`,
            detail: `${target?.name ?? t} was upgraded to ${det.latest.rating} by ${det.latest.agency} — independent confirmation of improving fundamentals (source: the credit-rating tracker card in the dossier).`,
          });
        }
      }

      await linkQuarterAnnouncementDates().catch(() => null);

      const upcoming = detectUpcomingEarningsAlert(await getUpcomingEarnings(14), 7);
      for (const u of upcoming) {
        if (!targets.has(u.ticker)) continue;
        items.push({
          key: `earnings-due:${u.ticker}:${u.dateKey}`,
          ticker: u.ticker,
          severity: "WATCH",
          title: `Results expected ${u.daysAway <= 0 ? "today" : `in ${u.daysAway} day${u.daysAway === 1 ? "" : "s"}`}`,
          detail: `${u.companyName}${u.quarterLabel ? ` (${u.quarterLabel})` : ""} is expected to announce results on ${u.dateKey}${u.confirmed ? " (confirmed)" : " (estimated — AI-extracted)"}. Decide the position BEFORE the event, not after.`,
        });
      }
    } catch (e) {
      console.warn("[alerts] credit-rating/earnings lanes skipped:", (e as Error).message?.slice(0, 120));
    }

    try {
      for (const [t, breakers] of breakersByTicker) {
        const fired = breakers.breakers.filter((b) => b.status === "TRIGGERED");
        if (fired.length === 0) continue;
        const target = targets.get(t);
        const name = target?.name ?? t;
        const urgent = fired.length >= 2 || fired.some((b) => b.ruleId === "TB-6");

        const triggerOf = (formula: string): string => {
          const m = /trigger\s+([^,]+)/i.exec(formula);
          return m ? m[1].trim() : formula;
        };
        const firedText = fired
          .map((b) => `${b.ruleId} ${b.name} ${b.current} (trigger ${triggerOf(b.formula)})`)
          .join(" · ");

        let hasStoredPrediction = false;
        try {
          hasStoredPrediction =
            (await db.predictionSnapshot.findFirst({
              where: { ticker: t, method: "forward-prediction" },
              select: { id: true },
            })) != null;
        } catch {
          hasStoredPrediction = false;
        }
        items.push({
          key: `thesis-breaker:${t}`,
          ticker: t,
          severity: urgent ? "URGENT" : "WATCH",
          title: `PREDICTION TRIPWIRE — ${fired.length} thesis breaker(s) fired on ${name}`,
          detail:
            `${firedText} — the stored 12-month prediction is dead; exit-signal review recommended.` +
            (hasStoredPrediction
              ? " A stored prediction exists in the ledger — its future accuracy score will measure this broken call honestly."
              : " No stored 12-month prediction is on record for this ticker (the ledger only judges calls that were made)."),
        });
      }
    } catch (e) {
      console.warn("[alerts] thesis-breaker lane skipped:", (e as Error).message?.slice(0, 120));
    }

    try {
      const activeCutoff = new Date(now - 365 * 86_400_000);
      const snapRows = await db.predictionSnapshot.findMany({
        where: { ticker: { in: tickers }, method: "forward-prediction", createdAt: { gte: activeCutoff } },
        orderBy: [{ dateKey: "desc" }, { createdAt: "desc" }],
        select: { ticker: true, dateKey: true, basePct: true, confidence: true, driversJson: true },
      });

      const latestSnapByTicker = new Map<string, (typeof snapRows)[number]>();
      for (const row of snapRows) {
        if (!latestSnapByTicker.has(row.ticker)) latestSnapByTicker.set(row.ticker, row);
      }

      const suspects: Array<{ ticker: string; assumedPct: number; row: (typeof snapRows)[number] }> = [];
      for (const [t, row] of latestSnapByTicker) {
        let drivers: Record<string, unknown> = {};
        try {
          drivers = JSON.parse(row.driversJson || "{}") as Record<string, unknown>;
        } catch {
          drivers = {};
        }
        const assumedPct = readGrowthAssumption(drivers);
        if (assumedPct != null && assumedPct >= 8) suspects.push({ ticker: t, assumedPct, row });
      }
      if (suspects.length > 0) {
        const quarterRows = await db.quarterlyResult.findMany({
          where: { ticker: { in: suspects.map((s) => s.ticker) } },
          orderBy: { periodEndKey: "desc" },
          select: { ticker: true, periodEndKey: true, periodLabel: true, patCr: true },
        });

        const lastTwoByTicker = new Map<string, { latest: (typeof quarterRows)[number]; prev: (typeof quarterRows)[number] | null }>();
        for (const q of quarterRows) {
          if (q.patCr == null || !Number.isFinite(q.patCr)) continue;
          const have = lastTwoByTicker.get(q.ticker);
          if (!have) {
            lastTwoByTicker.set(q.ticker, { latest: q, prev: null });
          } else if (have.prev == null) {
            have.prev = q;
          }
        }
        for (const s of suspects) {
          const pair = lastTwoByTicker.get(s.ticker);
          const target = targets.get(s.ticker);
          const verdict = assessAssumptionBreak({
            assumedPct: s.assumedPct,
            patLatest: pair?.latest.patCr ?? null,
            patPrev: pair?.prev?.patCr ?? null,
            name: target?.name ?? s.ticker,
            latestPeriodLabel: pair?.latest.periodLabel ?? null,
            prevPeriodLabel: pair?.prev?.periodLabel ?? null,
          });
          if (!verdict) continue;
          items.push({
            key: `assumption-broken:${s.ticker}`,
            ticker: s.ticker,
            severity: verdict.severity,
            title: verdict.title,
            detail: verdict.detail,
          });
        }
      }
    } catch (e) {
      console.warn("[alerts] assumption-break lane skipped:", (e as Error).message?.slice(0, 120));
    }

    let written = 0;
    for (const a of items) {
      await db.alertEvent.upsert({
        where: { key_dateKey: { key: a.key, dateKey } },
        create: {
          key: a.key,
          ticker: a.ticker,
          severity: a.severity,
          title: a.title.slice(0, 240),
          detail: a.detail.slice(0, 1000),
          dateKey,
        },
        update: {
          severity: a.severity,
          title: a.title.slice(0, 240),
          detail: a.detail.slice(0, 1000),
          ticker: a.ticker,
        },
      });
      written++;
    }

    const gDone = alertsGlobal();
    gDone.lastEvalAt = Date.now();
    gDone.lastEvalCount = written;
    console.log(`[alerts] evaluated ${inputs.length} watched/held companies → ${written} alert events (${dateKey})`);
    return written;
  })().finally(() => {
    alertsGlobal().evalInFlight = null;
  });
  return g.evalInFlight as Promise<number>;
}

export async function snapshotScoreHistory(): Promise<number> {
  const dateKey = istDateKey(Date.now());
  let analytics: Awaited<ReturnType<typeof getAllAnalytics>> = [];
  try {
    analytics = await getAllAnalytics();
  } catch (e) {
    console.error("[score-history] analytics cache load failed:", (e as Error).message?.slice(0, 120));
    const g = alertsGlobal();
    g.lastSnapshotAt = Date.now();
    g.lastSnapshotCount = 0;
    return 0;
  }
  const rows = analytics.map(({ profile, detail }) => ({
    ticker: profile.ticker,
    dateKey,
    iiScore: detail.intelligentInvestor?.total ?? null,
    qualityScore: detail.businessQuality?.total ?? null,
    compounderScore: detail.compounder?.total ?? null,
    verdict: detail.finalReport?.classification ?? null,
    ltis: detail.ranker?.longTermInvestmentScore ?? null,

    ...masterColumnsForSnapshot(
      detail.investorRules?.rows ?? [],
      detail.investorRules?.combinedScore ?? null
    ),
  }));
  for (let i = 0; i < rows.length; i += SNAPSHOT_CHUNK) {
    const chunk = rows.slice(i, i + SNAPSHOT_CHUNK);

    await db.$transaction(
      async (tx) => {
        for (const r of chunk) {
          await tx.scoreSnapshotRow.upsert({
            where: { ticker_dateKey: { ticker: r.ticker, dateKey: r.dateKey } },
            create: r,
            update: {
              iiScore: r.iiScore,
              qualityScore: r.qualityScore,
              compounderScore: r.compounderScore,
              verdict: r.verdict,
              ltis: r.ltis,
              mukherjeaScore: r.mukherjeaScore,
              lynchScore: r.lynchScore,
              greenblattScore: r.greenblattScore,
              mastersConsensus: r.mastersConsensus,

            },
          });
        }
      },
      { timeout: 30_000 },
    );
  }

  let changelogWritten = 0;
  for (const r of rows) {
    try {
      const prevRow = await db.scoreSnapshotRow.findFirst({
        where: { ticker: r.ticker, dateKey: { lt: dateKey } },
        orderBy: { dateKey: "desc" },
      });
      if (!prevRow) continue;
      const entries = buildScoreChangeEntries(
        snapshotRowToScoreRecord(prevRow as unknown as Record<string, unknown>),
        snapshotRowToScoreRecord(r as unknown as Record<string, unknown>)
      );
      if (entries.length === 0) continue;
      const existing = await db.scoreChangelog.findMany({
        where: { ticker: r.ticker, dateKey },
        select: { scoreKind: true },
      });
      const seen = new Set(existing.map((x) => x.scoreKind));
      for (const e of entries) {
        if (seen.has(e.scoreKind)) continue;
        await db.scoreChangelog.create({
          data: {
            ticker: r.ticker,
            dateKey,
            scoreKind: e.scoreKind,
            fromScore: e.fromScore,
            toScore: e.toScore,
            reasonJson: JSON.stringify({ delta: e.delta, why: e.why }),
          },
        });
        changelogWritten++;
      }
    } catch (e) {
      console.warn(
        `[score-history] changelog pass skipped for ${r.ticker}:`,
        (e as Error).message?.slice(0, 120)
      );
    }
  }
  const gSnap = alertsGlobal();
  gSnap.lastSnapshotAt = Date.now();
  gSnap.lastSnapshotCount = rows.length;
  console.log(
    `[score-history] snapshotted ${rows.length} companies (${dateKey})` +
      (changelogWritten > 0 ? ` · ${changelogWritten} score-changelog entr${changelogWritten === 1 ? "y" : "ies"}` : "")
  );

  try {
    const breadth = {
      ii: effectiveBreadthOfDetails(analytics, "intelligentInvestor"),
      bq: effectiveBreadthOfDetails(analytics, "businessQuality"),
      compounder: effectiveBreadthOfDetails(analytics, "compounder"),
      ltis: effectiveBreadthOfRankers(analytics),
    };
    if (breadth.ii !== null || breadth.bq !== null || breadth.compounder !== null || breadth.ltis !== null) {
      await db.appSetting.upsert({
        where: { key: "score-breadth" },
        create: {
          key: "score-breadth",
          value: JSON.stringify({ ...breadth, measuredAt: new Date().toISOString(), nCompanies: analytics.length }),
        },
        update: {
          value: JSON.stringify({ ...breadth, measuredAt: new Date().toISOString(), nCompanies: analytics.length }),
        },
      });
      console.log(
        `[score-history] effective breadth measured — II ${breadth.ii?.toFixed(2) ?? "—"} · BQ ${
          breadth.bq?.toFixed(2) ?? "—"
        } · compounder ${breadth.compounder?.toFixed(2) ?? "—"} (${analytics.length} companies)`
      );
    }
  } catch (e) {
    console.warn("[score-history] breadth measurement skipped:", (e as Error).message?.slice(0, 120));
  }
  return rows.length;
}

function effectiveBreadthOfDetails(
  details: Array<{ detail: { intelligentInvestor?: ScoreResult | null; businessQuality?: ScoreResult | null; compounder?: ScoreResult | null } }>,
  field: "intelligentInvestor" | "businessQuality" | "compounder"
): number | null {

  const keySet = new Set<string>();
  for (const d of details) {
    for (const c of d.detail[field]?.components ?? []) if (c.max > 0) keySet.add(c.key);
  }
  const keys = [...keySet];
  if (keys.length < 2) return null;

  const series: Array<Array<number | null>> = keys.map((k) =>
    details.map((d) => {
      const c = (d.detail[field]?.components ?? []).find((x) => x.key === k);
      return c && c.max > 0 ? c.score / c.max : null;
    })
  );

  return effectiveBreadth(keys.length, meanAbsPairwiseCorrelation(series));
}

function effectiveBreadthOfRankers(
  details: Array<{ detail: { ranker?: { pillars?: ScorePillar[] } | null } }>,
): number | null {
  const keySet = new Set<string>();
  for (const d of details) {
    for (const p of d.detail.ranker?.pillars ?? []) if (p.weightPct > 0) keySet.add(p.key);
  }
  const keys = [...keySet];
  if (keys.length < 2) return null;
  const series: Array<Array<number | null>> = keys.map((k) =>
    details.map((d) => {
      const p = (d.detail.ranker?.pillars ?? []).find((x) => x.key === k);
      return p && p.weightPct > 0 && p.pillarScore != null ? p.pillarScore / 100 : null;
    }),
  );
  return effectiveBreadth(keys.length, meanAbsPairwiseCorrelation(series));
}

export interface AlertEventRow {
  id: string;
  key: string;
  ticker: string;
  severity: AlertSeverity;
  title: string;
  detail: string;
  dateKey: string;
  createdAt: string;
  readAt: string | null;
}

export interface AlertsState {
  alerts: AlertEventRow[];
  unread: number;
  counts: Record<AlertSeverity, number>;
  watchedCount: number;
  evaluatedAt: string | null;
  evalStale: boolean;
  evalInFlight: boolean;
}

export async function getAlertsState(): Promise<AlertsState> {
  const now = Date.now();
  const cutoffKey = istDateKey(now - ALERT_FEED_DAYS * 86_400_000);
  const [dbRows, unread, watchCount] = await Promise.all([
    db.alertEvent.findMany({
      where: { dateKey: { gte: cutoffKey } },
      orderBy: [{ dateKey: "desc" }, { createdAt: "desc" }],
      take: 200,
    }),
    db.alertEvent.count({ where: { readAt: null, dateKey: { gte: cutoffKey } } }),
    db.watchlistItem.count(),
  ]);

  const rows: AlertEventRow[] = dbRows.map((r) => ({
    id: r.id,
    key: r.key,
    ticker: r.ticker,
    severity: (r.severity === "URGENT" || r.severity === "WATCH" ? r.severity : "INFO") as AlertSeverity,
    title: r.title,
    detail: r.detail,
    dateKey: r.dateKey,
    createdAt: r.createdAt.toISOString(),
    readAt: r.readAt?.toISOString() ?? null,
  }));

  const gState = alertsGlobal();
  const evalStale = Date.now() - gState.lastEvalAt > ALERT_EVAL_MIN_INTERVAL_MS;
  if (evalStale && !gState.evalInFlight) {
    void evaluateAndPersistAlerts().catch((e: unknown) => {
      console.error("[alerts] background evaluation failed:", (e as Error).message?.slice(0, 140));
    });
  }

  return {
    alerts: rows,
    unread,
    counts: countBySeverity(rows.map((r) => ({ key: r.key, ticker: r.ticker, severity: r.severity, title: r.title, detail: r.detail }))),
    watchedCount: watchCount,
    evaluatedAt: gState.lastEvalAt > 0 ? new Date(gState.lastEvalAt).toISOString() : null,
    evalStale,
    evalInFlight: gState.evalInFlight != null,
  };
}

export async function markAlertsRead(ids?: string[]): Promise<number> {
  if (ids == null || ids.length === 0) {
    const res = await db.alertEvent.updateMany({ where: { readAt: null }, data: { readAt: new Date() } });
    return res.count;
  }
  const res = await db.alertEvent.updateMany({ where: { id: { in: ids } }, data: { readAt: new Date() } });
  return res.count;
}

export interface ScoreSnapshotOut {
  ticker: string;
  dateKey: string;
  iiScore: number | null;
  qualityScore: number | null;
  compounderScore: number | null;
  verdict: string | null;
  ltis: number | null;

  mukherjeaScore: number | null;
  lynchScore: number | null;
  greenblattScore: number | null;
  mastersConsensus: number | null;
}

export interface ScoreChangelogOut {
  id: string;
  ticker: string;
  dateKey: string;
  scoreKind: string;
  fromScore: number;
  toScore: number;
  delta: number | null;
  why: string | null;
  createdAt: string;
}

export async function getScoreSnapshots(
  ticker: string,
  limit = 200,
): Promise<{ snapshots: ScoreSnapshotOut[]; name: string | null }> {
  const rows = await db.scoreSnapshotRow.findMany({
    where: { ticker },
    orderBy: { dateKey: "desc" },
    take: Math.max(1, Math.min(365, limit)),
  });
  const watch = await db.watchlistItem.findUnique({ where: { ticker }, select: { name: true } });
  let name = watch?.name ?? null;
  if (name == null) {
    const live = await db.liveStock.findUnique({ where: { ticker }, select: { name: true } });
    name = live?.name ?? null;
  }
  return {
    snapshots: rows.map((r) => ({
      ticker: r.ticker,
      dateKey: r.dateKey,
      iiScore: r.iiScore,
      qualityScore: r.qualityScore,
      compounderScore: r.compounderScore,
      verdict: r.verdict,
      ltis: r.ltis,
      mukherjeaScore: r.mukherjeaScore,
      lynchScore: r.lynchScore,
      greenblattScore: r.greenblattScore,
      mastersConsensus: r.mastersConsensus,
    })),
    name,
  };
}

export async function getScoreChangelog(
  ticker: string,
  limit = 20
): Promise<ScoreChangelogOut[]> {
  const rows = await db.scoreChangelog.findMany({
    where: { ticker },
    orderBy: [{ dateKey: "desc" }, { createdAt: "desc" }],
    take: Math.max(1, Math.min(100, limit)),
  });
  return rows.map((r) => {
    let parsed: { delta?: unknown; why?: unknown } = {};
    try {
      parsed = JSON.parse(r.reasonJson) as { delta?: unknown; why?: unknown };
    } catch {
      parsed = {};
    }
    return {
      id: r.id,
      ticker: r.ticker,
      dateKey: r.dateKey,
      scoreKind: r.scoreKind,
      fromScore: r.fromScore,
      toScore: r.toScore,
      delta: typeof parsed.delta === "number" ? parsed.delta : null,
      why: typeof parsed.why === "string" ? parsed.why : null,
      createdAt: r.createdAt.toISOString(),
    };
  });
}
