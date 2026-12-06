import { sweepInsiderTrades } from "../src/lib/market-data/insider-tracker";
import { sweepOrderWins, bridgeOrderWinsToCompanyOrders, rebuildOrderBookIntakeYears } from "../src/lib/market-data/order-tracker";
import { sweepCorporateActions } from "../src/lib/market-data/corporate-actions-tracker";
import { runBulkBlockDealsSweep } from "../src/lib/market-data/bulk-block-deals";

process.env.CC_DETACHED_FETCH_RUNNER = "1";

function ts(): string {
  return new Date().toISOString();
}

function emit(kind: string, data: Record<string, unknown>): void {
  console.log(JSON.stringify({ t: ts(), kind, ...data }));
}

async function main(): Promise<void> {
  const which = process.argv[2] ?? "all";
  emit("boot", { pid: process.pid, mode: which });

  if (which === "insider" || which === "all") {
    try {
      const s = await sweepInsiderTrades({ force: true, backfill: true });
      emit("insider-done", {
        ok: s.ok, persisted: s.persisted, searches: s.searches, hits: s.hits,
        rejected: s.rejected, unresolved: s.unresolved, llm: s.llm, backfill: s.backfill,
        error: s.error ?? null,
      });
    } catch (e) {
      emit("insider-error", { error: String(e).slice(0, 200) });
    }
  }

  if (which === "orders" || which === "all") {
    try {
      const s = await sweepOrderWins({ force: true, backfill: true });
      const bridge = await bridgeOrderWinsToCompanyOrders();
      const intake = await rebuildOrderBookIntakeYears();
      emit("orders-done", {
        ok: s.ok, persisted: s.persisted, completions: s.completions ?? 0, searches: s.searches,
        hits: s.hits, rejected: s.rejected, llm: s.llm, backfill: s.backfill,
        bridgeWritten: bridge.written, intakeYears: intake.yearsUpserted,
        error: s.error ?? null,
      });
    } catch (e) {
      emit("orders-error", { error: String(e).slice(0, 200) });
    }
  }

  if (which === "corporate" || which === "all") {
    try {
      const s = await sweepCorporateActions({ force: true, backfill: true });
      emit("corporate-done", {
        ok: s.ok, persisted: s.persisted, searches: s.searches, hits: s.hits,
        rejected: s.rejected, llm: s.llm, backfill: s.backfill,
        error: s.error ?? null,
      });
    } catch (e) {
      emit("corporate-error", { error: String(e).slice(0, 200) });
    }
  }

  if (which === "deals" || which === "all") {
    try {
      const s = await runBulkBlockDealsSweep({ force: true, backfill: true, backfillMaxDays: 120 });
      emit("deals-done", {
        ok: s.ok, days: s.days, fetched: s.fetched, parsed: s.parsed, written: s.written,
        duplicates: s.duplicates, rejected: s.rejected, blockedDays: s.blockedDays,
        backfill: s.backfill ?? null, error: s.error ?? null,
      });
    } catch (e) {
      emit("deals-error", { error: String(e).slice(0, 200) });
    }
  }

  emit("finished", { note: "tracker sweep runner done" });
  process.exit(0);
}

void main();
