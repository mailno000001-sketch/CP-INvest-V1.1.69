import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { runSwingAiDeepRead, type SwingAiVerdict } from "@/lib/engine/swing-ai-engine";
import { runShortTermAiDeepRead } from "@/lib/engine/shortterm-ai-engine";
import { runLongTermAiDeepRead } from "@/lib/engine/longterm-ai-engine";
import { runMutualFundAiDeepRead } from "@/lib/engine/mutual-fund-ai-engine";
import { buildSwingAiInputForTicker } from "@/lib/swing-ai-service";
import { buildShortTermAiInputForTicker } from "@/lib/shortterm-ai-service";
import { buildLongTermAiInputForTicker } from "@/lib/lt-ai-service";
import { buildMutualFundAiInputForFund } from "@/lib/mutual-fund-ai-service";
import { persistAiConfirmations, type AiConfirmationLedgerItem } from "@/lib/signal-ledger-service";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

const LOOKBACK_DAYS = 7;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 25;
const MS_PER_DAY = 86_400_000;
const MF_PODIUM_SIZE = 6;

type ConfirmModule = "SWING" | "SHORT_TERM" | "LONG_TERM" | "MUTUAL_FUND";

interface AutomatedRow {
  ticker: string;
  module: ConfirmModule;
  kind: string;
  verdict: string;
  generatedAtKey: string;
  fundPodium: { fundId: string; rank: number; compositeScore: number | null } | null;
}

async function ledgerAutomatedRows(sinceKey: string): Promise<AutomatedRow[]> {
  const rows = await db.signalRecord.findMany({
    where: { kind: { in: ["SWING", "EXIT", "SHORT_TERM", "INVEST"] }, generatedAtKey: { gte: sinceKey } },
    orderBy: { generatedAtKey: "desc" },
    select: { kind: true, ticker: true, verdict: true, generatedAtKey: true },
    take: 500,
  });
  const latestByTicker = new Map<string, AutomatedRow>();
  for (const r of rows) {
    const moduleOfRow: ConfirmModule = r.kind === "SHORT_TERM" ? "SHORT_TERM" : r.kind === "INVEST" ? "LONG_TERM" : "SWING";
    const key = `${moduleOfRow}:${r.ticker}`;
    if (!latestByTicker.has(key)) {
      latestByTicker.set(key, { ticker: r.ticker, module: moduleOfRow, kind: r.kind, verdict: r.verdict, generatedAtKey: r.generatedAtKey, fundPodium: null });
    }
  }
  return [...latestByTicker.values()];
}

/**
 * The mutual-fund module's automated side is the live best-funds composite podium (not ledger-persisted),
 * so the board computes it on demand. When the deep-fund tables are cold or the query fails, the module
 * simply contributes no automated rows — nothing is guessed.
 */
async function mutualFundPodiumRows(nowMs: number): Promise<AutomatedRow[]> {
  try {
    const { loadBestFundCandidates, halanFitForRows } = await import("@/lib/mutual-fund-ai-service");
    const { recommendBestFunds } = await import("@/lib/engine/fund-recommend");
    const { rows, candidates, shelf } = await loadBestFundCandidates();
    if (candidates.length === 0) return [];
    const fits = halanFitForRows(rows, shelf);
    const withFit = candidates.map((c, i) => ({ ...c, halanFit: fits[i] ?? null }));
    const podium = recommendBestFunds(withFit, { perCategory: 3, overallCount: MF_PODIUM_SIZE });
    const todayKey = new Date(nowMs).toISOString().slice(0, 10);
    return podium.overall.map((p) => ({
      ticker: p.schemeName.slice(0, 120),
      module: "MUTUAL_FUND" as const,
      kind: "BEST_FUND",
      verdict: `automated best-funds podium #${p.rank}${p.compositeScore != null ? ` (composite ${p.compositeScore}/100)` : ""}`,
      generatedAtKey: todayKey,
      fundPodium: { fundId: p.fundId, rank: p.rank, compositeScore: p.compositeScore },
    }));
  } catch {
    return [];
  }
}

async function automatedSignalSet(): Promise<AutomatedRow[]> {
  const sinceKey = new Date(Date.now() - LOOKBACK_DAYS * MS_PER_DAY).toISOString().slice(0, 10);
  const [ledgerRows, mfRows] = await Promise.all([ledgerAutomatedRows(sinceKey), mutualFundPodiumRows(Date.now())]);
  return [...ledgerRows, ...mfRows].sort((a, b) => (a.generatedAtKey < b.generatedAtKey ? 1 : -1));
}

async function confirmationsByTicker(): Promise<Map<string, { action: string; finalSignal: string; reason: string; ruleIds: string[]; verdict: string; at: string }>> {
  const sinceKey = new Date(Date.now() - MS_PER_DAY).toISOString().slice(0, 10);
  const rows = await db.signalRecord.findMany({
    where: { kind: "AI_CONFIRM", generatedAtKey: { gte: sinceKey } },
    orderBy: { createdAt: "desc" },
    select: { ticker: true, verdict: true, createdAt: true, evidenceJson: true },
    take: 300,
  });
  const out = new Map<string, { action: string; finalSignal: string; reason: string; ruleIds: string[]; verdict: string; at: string }>();
  for (const r of rows) {
    if (out.has(r.ticker)) continue;
    let action = "";
    let finalSignal = "";
    let reason = "";
    let ruleIds: string[] = [];
    try {
      const ev = JSON.parse(r.evidenceJson) as { action?: string; finalSignal?: string; reason?: string; ruleIds?: string[] };
      action = ev.action ?? "";
      finalSignal = ev.finalSignal ?? "";
      reason = ev.reason ?? "";
      ruleIds = Array.isArray(ev.ruleIds) ? ev.ruleIds.slice(0, 8) : [];
    } catch {
    }
    out.set(r.ticker, { action, finalSignal, reason, ruleIds, verdict: r.verdict, at: r.createdAt.toISOString() });
  }
  return out;
}

export async function GET() {
  try {
    const [automated, confirms] = await Promise.all([automatedSignalSet(), confirmationsByTicker()]);
    const rows = automated.map((a) => {
      const c = confirms.get(a.ticker) ?? null;
      return {
        ticker: a.ticker,
        module: a.module,
        kind: a.kind,
        automatedVerdict: a.verdict,
        generatedAtKey: a.generatedAtKey,
        confirmation:
          c != null
            ? { action: c.action, finalSignal: c.finalSignal, reason: c.reason, ruleIds: c.ruleIds, verdict: c.verdict, at: c.at }
            : null,
      };
    });
    return NextResponse.json({
      ok: true,
      rows,
      counts: { automated: rows.length, confirmed: rows.filter((r) => r.confirmation != null).length },
      note:
        rows.length === 0
          ? "no automated buy/sell/stoploss signals in the recent ledger — the swing loop, the exit engine, the ST engine, the best-stocks list and the best-funds podium write them as they run; nothing to confirm yet"
          : "the four automated engines' recent signals (swing · exit · short-term · long-term best-stocks · mutual-fund best-funds) and each module's own AI confirmation verdict over them (the 2026-12-05 owner order: alongside the automated engines, the AI engines confirm or update each signal with reasons)",
    });
  } catch (err) {
    return NextResponse.json({ ok: false, error: (err as Error).message.slice(0, 200) }, { status: 500 });
  }
}

interface BatchResultRow {
  ticker: string;
  module: ConfirmModule;
  ok: boolean;
  automatedSignal: string | null;
  aiSignal: string | null;
  aiScorePct: number | null;
  confirmation: { action: string; finalSignal: string; reason: string; ruleIds: string[]; conviction: string | null } | null;
  degradedNote: string | null;
}

const MODULE_FILTERS: ReadonlySet<string> = new Set(["swing", "shortterm", "longterm", "mutualfund"]);

export async function POST(req: Request) {
  try {
    const parsed = await readJsonBody<{ module?: unknown; limit?: unknown }>(req, { fallback: {} });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const body = parsed.body;
    const moduleFilter = typeof body.module === "string" && MODULE_FILTERS.has(body.module) ? body.module : "all";
    const limitRaw = typeof body.limit === "number" && Number.isFinite(body.limit) ? Math.floor(body.limit) : DEFAULT_LIMIT;
    const limit = Math.max(1, Math.min(MAX_LIMIT, limitRaw));

    const automated = (await automatedSignalSet()).filter((a) =>
      moduleFilter === "all"
        ? true
        : moduleFilter === "swing"
          ? a.module === "SWING"
          : moduleFilter === "shortterm"
            ? a.module === "SHORT_TERM"
            : moduleFilter === "longterm"
              ? a.module === "LONG_TERM"
              : a.module === "MUTUAL_FUND",
    );
    if (automated.length === 0) {
      return NextResponse.json({
        ok: true,
        ran: 0,
        results: [],
        note: "no automated signals for the selected module in the recent ledger — nothing to confirm; run the sweep and the signal engines first",
      });
    }
    const targets = automated.slice(0, limit);
    const results: BatchResultRow[] = [];
    const ledgerItems: AiConfirmationLedgerItem[] = [];

    for (const t of targets) {
      try {
        if (t.module === "SWING") {
          const bundle = await buildSwingAiInputForTicker(t.ticker);
          if ("error" in bundle) {
            results.push({ ticker: t.ticker, module: t.module, ok: false, automatedSignal: null, aiSignal: null, aiScorePct: null, confirmation: null, degradedNote: bundle.error });
            continue;
          }
          const verdict = await runSwingAiDeepRead(bundle.input);
          results.push({
            ticker: t.ticker,
            module: t.module,
            ok: !verdict.degraded,
            automatedSignal: bundle.input.automatedSignal?.signal ?? null,
            aiSignal: verdict.aiSignal,
            aiScorePct: verdict.scorePct,
            confirmation: confirmLite(verdict.confirmation),
            degradedNote: verdict.degraded ? verdict.degradedNote : null,
          });
          if (!verdict.degraded && verdict.confirmation != null && verdict.confirmation.action !== "ABSTAIN") {
            ledgerItems.push({ ticker: t.ticker, module: "SWING", confirmation: verdict.confirmation, aiScorePct: verdict.scorePct, summary: verdict.summary });
          }
        } else if (t.module === "SHORT_TERM") {
          const bundle = await buildShortTermAiInputForTicker(t.ticker);
          if ("error" in bundle) {
            results.push({ ticker: t.ticker, module: t.module, ok: false, automatedSignal: null, aiSignal: null, aiScorePct: null, confirmation: null, degradedNote: bundle.error });
            continue;
          }
          const verdict = await runShortTermAiDeepRead(bundle.input);
          results.push({
            ticker: t.ticker,
            module: t.module,
            ok: !verdict.degraded,
            automatedSignal: bundle.input.automatedSignal?.signal ?? null,
            aiSignal: verdict.aiSignal,
            aiScorePct: verdict.scorePct,
            confirmation: confirmLite(verdict.confirmation),
            degradedNote: verdict.degraded ? verdict.degradedNote : null,
          });
          if (!verdict.degraded && verdict.confirmation != null && verdict.confirmation.action !== "ABSTAIN") {
            ledgerItems.push({ ticker: t.ticker, module: "SHORT_TERM", confirmation: verdict.confirmation, aiScorePct: verdict.scorePct, summary: verdict.summary });
          }
        } else if (t.module === "LONG_TERM") {
          const bundle = await buildLongTermAiInputForTicker(t.ticker);
          if ("error" in bundle) {
            results.push({ ticker: t.ticker, module: t.module, ok: false, automatedSignal: null, aiSignal: null, aiScorePct: null, confirmation: null, degradedNote: bundle.error });
            continue;
          }
          const verdict = await runLongTermAiDeepRead(bundle.input);
          results.push({
            ticker: t.ticker,
            module: t.module,
            ok: !verdict.degraded,
            automatedSignal: bundle.input.automatedSignal?.signal ?? null,
            aiSignal: verdict.aiSignal,
            aiScorePct: verdict.scorePct,
            confirmation: confirmLite(verdict.confirmation),
            degradedNote: verdict.degraded ? verdict.degradedNote : null,
          });
          if (!verdict.degraded && verdict.confirmation != null && verdict.confirmation.action !== "ABSTAIN") {
            ledgerItems.push({ ticker: t.ticker, module: "LONG_TERM", confirmation: verdict.confirmation, aiScorePct: verdict.scorePct, summary: verdict.summary });
          }
        } else {
          const bundle = await buildMutualFundAiInputForFund(
            t.fundPodium?.fundId ?? t.ticker,
            t.fundPodium != null ? { rank: t.fundPodium.rank, compositeScore: t.fundPodium.compositeScore } : undefined,
          );
          if ("error" in bundle) {
            results.push({ ticker: t.ticker, module: t.module, ok: false, automatedSignal: null, aiSignal: null, aiScorePct: null, confirmation: null, degradedNote: bundle.error });
            continue;
          }
          const verdict = await runMutualFundAiDeepRead(bundle.input);
          results.push({
            ticker: t.ticker,
            module: t.module,
            ok: !verdict.degraded,
            automatedSignal: bundle.input.automatedSignal?.signal ?? null,
            aiSignal: verdict.aiSignal,
            aiScorePct: verdict.scorePct,
            confirmation: confirmLite(verdict.confirmation),
            degradedNote: verdict.degraded ? verdict.degradedNote : null,
          });
          if (!verdict.degraded && verdict.confirmation != null && verdict.confirmation.action !== "ABSTAIN") {
            ledgerItems.push({ ticker: t.ticker, module: "MUTUAL_FUND", confirmation: verdict.confirmation, aiScorePct: verdict.scorePct, summary: verdict.summary });
          }
        }
      } catch (err) {
        results.push({
          ticker: t.ticker,
          module: t.module,
          ok: false,
          automatedSignal: null,
          aiSignal: null,
          aiScorePct: null,
          confirmation: null,
          degradedNote: (err as Error).message.slice(0, 200),
        });
      }
    }

    let ledgerWrite: { written: number; skipped: number } | null = null;
    if (ledgerItems.length > 0) {
      try {
        ledgerWrite = await persistAiConfirmations(new Date(), ledgerItems);
      } catch (err) {
        console.error("ai-confirmations ledger persist failed", err);
      }
    }

    return NextResponse.json({
      ok: true,
      ran: results.length,
      results,
      ledgerWrite,
      note: `the four AI rulebook engines re-read ${results.length} automated signal(s) — each module's own engine (swing→Minervini · short-term→Greenblatt · long-term→Lynch+Mukherjea · mutual-fund→Halan) confirms or updates its signal with the reason and the rule ids that decided it`,
    });
  } catch (err) {
    console.error("ai-confirmations error", err);
    return NextResponse.json({ ok: false, error: (err as Error).message.slice(0, 200) }, { status: 500 });
  }
}

function confirmLite(c: SwingAiVerdict["confirmation"]): { action: string; finalSignal: string; reason: string; ruleIds: string[]; conviction: string | null } | null {
  if (c == null) return null;
  return { action: c.action, finalSignal: c.finalSignal, reason: c.reason, ruleIds: c.ruleIds, conviction: c.conviction };
}
