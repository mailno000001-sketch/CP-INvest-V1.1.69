import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { istDateKey } from "@/lib/engine/order-tracking";

import {
  gradeDecision,
  isJournalEntryMature,
  JOURNAL_ACTIONS,
  JOURNAL_GRADES,
  JOURNAL_LINK_WINDOW_DAYS,
  linkDecisionToPrediction,
  type JournalAction,
  type JournalOutcomeGrade,
} from "@/lib/engine/decision-journal";

import { closeAtOrBefore, type PricePointLite } from "@/lib/engine/event-price-impact";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

interface JournalEntryDto {
  id: string;
  ticker: string;
  action: string;
  dateKey: string;
  qty: number | null;
  price: number | null;
  conviction: number;
  thesisNote: string;
  predictionMethod: string | null;
  predictionDateKey: string | null;
  predictionBasePct: number | null;
  predictionConfidence: string | null;
  outcomeGrade: string;
  outcomeNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
  reviewHint: "PENDING REVIEW" | null;
  realizedPct: number | null;
  realizedNote: string | null;
  suggested: { grade: string; reason: string } | null;
}

type JournalRow = {
  id: string;
  ticker: string;
  action: string;
  dateKey: string;
  qty: number | null;
  price: number | null;
  conviction: number;
  thesisNote: string;
  predictionMethod: string | null;
  predictionDateKey: string | null;
  predictionBasePct: number | null;
  predictionConfidence: string | null;
  outcomeGrade: string;
  outcomeNote: string | null;
  reviewedAt: Date | null;
  createdAt: Date;
};

async function loadClosesByTicker(decisions: Array<{ ticker: string; dateKey: string }>): Promise<Map<string, PricePointLite[]>> {
  const map = new Map<string, PricePointLite[]>();
  if (decisions.length === 0) return map;
  const datesByTicker = new Map<string, Set<string>>();
  for (const d of decisions) {
    const s = datesByTicker.get(d.ticker) ?? new Set<string>();
    s.add(d.dateKey);
    datesByTicker.set(d.ticker, s);
  }
  await Promise.all([...datesByTicker.entries()].map(async ([ticker, dates]) => {
    try {
      const pts: PricePointLite[] = [];
      const latest = await db.stockPricePoint.findFirst({
        where: { ticker },
        orderBy: { dateKey: "desc" },
        select: { ticker: true, dateKey: true, close: true },
      });
      if (latest && latest.close > 0) pts.push({ dateKey: latest.dateKey, close: latest.close });
      const anchors = await Promise.all([...dates].map((d) =>
        db.stockPricePoint.findFirst({
          where: { ticker, dateKey: { lte: d } },
          orderBy: { dateKey: "desc" },
          select: { ticker: true, dateKey: true, close: true },
        }),
      ));
      for (const a of anchors) if (a && a.close > 0) pts.push({ dateKey: a.dateKey, close: a.close });
      pts.sort((a, b) => a.dateKey.localeCompare(b.dateKey));
      map.set(ticker, pts);
    } catch (err) {
      map.set(ticker, []);
      console.debug("journal closes degrade:", err);
    }
  }));
  return map;
}

function realizedMoveSince(entry: JournalRow, series: PricePointLite[] | undefined): { pct: number | null; note: string | null } {
  if (series == null || series.length === 0) return { pct: null, note: null };
  const latest = series[series.length - 1];
  const hasLoggedPrice = entry.price != null && entry.price > 0;
  const base = hasLoggedPrice ? { dateKey: entry.dateKey, close: entry.price as number } : closeAtOrBefore(series, entry.dateKey);
  if (base == null || !(base.close > 0)) return { pct: null, note: null };
  if (!hasLoggedPrice && latest.dateKey <= base.dateKey) return { pct: null, note: null };
  const pct = (latest.close / base.close - 1) * 100;
  const basis = hasLoggedPrice ? "the logged decision price" : `the stored close on/before ${entry.dateKey}`;
  return {
    pct: Math.round(pct * 10) / 10,
    note: `${basis} ₹${Math.round(base.close * 100) / 100} → latest close ₹${Math.round(latest.close * 100) / 100} (${latest.dateKey})`,
  };
}

export async function GET() {
  try {
    const todayKey = istDateKey(Date.now());
    const rows: JournalRow[] = await db.decisionJournalEntry.findMany({
      orderBy: [{ dateKey: "desc" }, { createdAt: "desc" }],

      take: 500,
    });
    const closes = await loadClosesByTicker(rows.map((r) => ({ ticker: r.ticker, dateKey: r.dateKey })));

    const entries: JournalEntryDto[] = rows.map((r) => {
      const { pct, note } = realizedMoveSince(r, closes.get(r.ticker));
      const matured = r.outcomeGrade === "PENDING" && isJournalEntryMature(r.dateKey, todayKey);

      const suggested = matured ? gradeDecision({ entry: { action: r.action }, realizedPct: pct }) : null;
      return {
        id: r.id,
        ticker: r.ticker,
        action: r.action,
        dateKey: r.dateKey,
        qty: r.qty ?? null,
        price: r.price ?? null,
        conviction: r.conviction,
        thesisNote: r.thesisNote,
        predictionMethod: r.predictionMethod ?? null,
        predictionDateKey: r.predictionDateKey ?? null,
        predictionBasePct: r.predictionBasePct ?? null,
        predictionConfidence: r.predictionConfidence ?? null,
        outcomeGrade: r.outcomeGrade,
        outcomeNote: r.outcomeNote ?? null,
        reviewedAt: r.reviewedAt ? r.reviewedAt.toISOString() : null,
        createdAt: r.createdAt.toISOString(),
        reviewHint: matured ? "PENDING REVIEW" : null,
        realizedPct: pct,
        realizedNote: note,
        suggested: suggested ? { grade: suggested.grade, reason: suggested.reason } : null,
      };
    });

    const counts = {
      total: entries.length,
      pending: entries.filter((e) => e.outcomeGrade === "PENDING").length,
      right: entries.filter((e) => e.outcomeGrade === "RIGHT").length,
      wrong: entries.filter((e) => e.outcomeGrade === "WRONG").length,
      mixed: entries.filter((e) => e.outcomeGrade === "MIXED").length,
      reviewDue: entries.filter((e) => e.reviewHint != null).length,
    };

    return NextResponse.json({
      entries,
      counts,
      note:
        entries.length === 0
          ? "No decisions logged yet — the journal fills the first time you log a BUY/SELL beside a prediction. The value is the habit: every entry asks for the written thesis and stores what the machine said that day."
          : "The journal grades DECISIONS (your action vs the realized move), never the model. PENDING entries get a PENDING REVIEW hint once the 12-month window matures — the machine reminds, you grade.",
    });
  } catch (error) {
    console.error("[api/decision-journal] GET failed:", error);
    return NextResponse.json({ ok: false, error: "Decision journal read failed — try again in a moment." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const parsed = await readJsonBody<{
      ticker?: string;
      action?: string;
      dateKey?: string;
      qty?: number | null;
      price?: number | null;
      conviction?: number;
      thesisNote?: string;
      linkPrediction?: boolean;
    }>(request, { fallback: {} });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const body = parsed.body;

    const ticker = (body.ticker ?? "").trim().toUpperCase();
    if (!ticker) {
      return NextResponse.json({ ok: false, error: "A ticker is required (which stock was the decision on?)." }, { status: 400 });
    }
    const action = (body.action ?? "").trim().toUpperCase();
    if (!JOURNAL_ACTIONS.includes(action as JournalAction)) {
      return NextResponse.json(
        { ok: false, error: `action must be one of ${JOURNAL_ACTIONS.join(" / ")} — this is a delivery decision journal (Rule 9: no F&O).` },
        { status: 400 },
      );
    }
    const conviction = Number(body.conviction);
    if (!Number.isInteger(conviction) || conviction < 1 || conviction > 5) {
      return NextResponse.json({ ok: false, error: "conviction must be an integer 1–5 (how many stars, honestly)." }, { status: 400 });
    }
    const thesisNote = (body.thesisNote ?? "").trim();
    if (!thesisNote) {
      return NextResponse.json(
        { ok: false, error: "A written thesis is required — the journal entry IS the reason you decided (one honest line is enough)." },
        { status: 400 },
      );
    }
    if (thesisNote.length > 2000) {
      return NextResponse.json({ ok: false, error: "The thesis note is too long (2000 characters max)." }, { status: 400 });
    }
    const todayKey = istDateKey(Date.now());
    const dateKey = (body.dateKey ?? "").trim() || todayKey;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || Number.isNaN(Date.parse(`${dateKey}T00:00:00Z`))) {
      return NextResponse.json({ ok: false, error: "dateKey must be a calendar date YYYY-MM-DD." }, { status: 400 });
    }
    if (dateKey > todayKey) {
      return NextResponse.json(
        { ok: false, error: "The decision date cannot be in the future — the journal records decisions, not intentions." },
        { status: 400 },
      );
    }
    const qty = typeof body.qty === "number" && Number.isFinite(body.qty) && body.qty > 0 ? body.qty : null;
    const price = typeof body.price === "number" && Number.isFinite(body.price) && body.price > 0 ? body.price : null;

    let linked: { method: string; dateKey: string; basePct: number | null; confidence: string } | null = null;
    if (body.linkPrediction !== false) {
      try {
        const cutoff = new Date(Date.parse(`${dateKey}T00:00:00Z`) - JOURNAL_LINK_WINDOW_DAYS * 86_400_000)
          .toISOString()
          .slice(0, 10);
        const snaps = await db.predictionSnapshot.findMany({
          where: { ticker, method: "forward-prediction", dateKey: { gte: cutoff, lte: dateKey } },
          orderBy: [{ dateKey: "desc" }, { createdAt: "desc" }],
          select: { method: true, dateKey: true, basePct: true, confidence: true },
        });
        linked = linkDecisionToPrediction({ ticker, dateKey, snapshots: snaps });
      } catch (e) {
        console.warn("[api/decision-journal] link lookup failed (entry logs unlinked):", (e as Error).message?.slice(0, 120));
        linked = null;
      }
    }

    const entry = await db.decisionJournalEntry.create({
      data: {
        ticker,
        action,
        dateKey,
        qty,
        price,
        conviction,
        thesisNote,
        predictionMethod: linked?.method ?? null,
        predictionDateKey: linked?.dateKey ?? null,
        predictionBasePct: linked?.basePct ?? null,
        predictionConfidence: linked?.confidence ?? null,
      },
    });
    const note = linked
      ? `Logged with the machine's call of ${linked.dateKey} (${linked.basePct != null ? `base ${linked.basePct >= 0 ? "+" : ""}${Math.round(linked.basePct * 10) / 10}% · ` : ""}${linked.confidence || "call"} confidence) — the journal stores what was said the day you decided.`
      : "Logged without a linked prediction (none on record within the 7-day window before the decision) — the entry stands on its written thesis.";
    return NextResponse.json({ entry, linked, note });
  } catch (error) {
    console.error("[api/decision-journal] POST failed:", error);
    return NextResponse.json({ ok: false, error: "Could not log the decision — try again in a moment." }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    const parsed = await readJsonBody<{
      id?: string;
      outcomeGrade?: string;
      outcomeNote?: string;
    }>(request, { fallback: {} });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const body = parsed.body;
    const id = (body.id ?? "").trim();
    if (!id) return NextResponse.json({ ok: false, error: "An entry id is required." }, { status: 400 });

    const data: Record<string, unknown> = {};
    if (body.outcomeGrade != null) {
      const grade = String(body.outcomeGrade).trim().toUpperCase();
      if (!JOURNAL_GRADES.includes(grade as JournalOutcomeGrade)) {
        return NextResponse.json(
          { ok: false, error: `outcomeGrade must be one of ${JOURNAL_GRADES.join(" / ")} (the owner grades the decision — never the model).` },
          { status: 400 },
        );
      }
      data.outcomeGrade = grade;

      data.reviewedAt = grade === "PENDING" ? null : new Date();
    }
    if (body.outcomeNote != null) {
      const note = String(body.outcomeNote ?? "").trim();
      if (note.length > 2000) {
        return NextResponse.json({ ok: false, error: "The outcome note is too long (2000 characters max)." }, { status: 400 });
      }
      data.outcomeNote = note || null;
    }
    if (Object.keys(data).length === 0) {
      return NextResponse.json({ ok: false, error: "Nothing to update — send outcomeGrade and/or outcomeNote." }, { status: 400 });
    }

    const existing = await db.decisionJournalEntry.findUnique({ where: { id } });
    if (!existing) return NextResponse.json({ ok: false, error: "Journal entry not found." }, { status: 404 });

    const updated = await db.decisionJournalEntry.update({ where: { id }, data });
    return NextResponse.json({ entry: updated });
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code === "P2025") return NextResponse.json({ ok: false, error: "Journal entry not found." }, { status: 404 });
    console.error("[api/decision-journal] PATCH failed:", error);
    return NextResponse.json({ ok: false, error: "Could not grade the decision — try again in a moment." }, { status: 500 });
  }
}
