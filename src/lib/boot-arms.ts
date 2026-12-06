export async function armAllBootSchedulers(): Promise<void> {
  chainArms([
  arm1,
  arm2,
  arm3,
  arm4,
  arm5,
  arm6,
  arm7,
  arm8,
  arm9,
  arm10,
  arm11,
  arm12,
  arm13,
  arm14,
  arm15,
  arm16,
  arm17,
  arm18,
  arm19,
  arm20,
  arm21,
  arm22,
  arm23,
  arm24,
  arm25,
  arm26,
  arm27,
  arm28,
  arm29,
  arm30,
  arm31,
  arm32,
  arm33,
  arm34,
  arm35,
  arm36,
  arm37,
  arm38,
  arm39,
  ]);
}

async function arm1() {
  try {
    const { ensureContinuousSweepScheduler } = await import("@/lib/market-data/continuous-sweep-service");
    ensureContinuousSweepScheduler();
    console.log("[instrumentation] continuous-sweep coordinator armed (auto-fetch ON → sweep continuously until current, then one sweep per 30-min cooldown)");
  } catch (err) {
    console.error("[instrumentation] failed to arm the continuous-sweep coordinator:", (err as Error).message);
  }
}
async function arm2() {
  try {

    const { ensureAiConfigMaterialized } = await import("@/lib/app-settings");
    await ensureAiConfigMaterialized();
  } catch (err) {
    console.error("[instrumentation] settings boot recovery failed:", (err as Error).message);
  }
}
async function arm3() {
  try {

    const { autoFetchEnabled, continuousSweepCoordinatorAlive } = await import("@/lib/auto-fetch-control");
    if (!(await autoFetchEnabled())) {
      console.log(
        "[instrumentation] live-market warmup SKIPPED — auto-fetching is OFF (owner's standing order 2026-10-03); press FETCH ALL DATA or a fetch button to fetch on demand",
      );
    } else if (continuousSweepCoordinatorAlive()) {

      console.log(
        "[instrumentation] live-market warmup DEFERRED to the continuous-sweep coordinator's first sweep (auto-fetch ON — catch-up starts after the boot-stagger grace)",
      );
    } else {

      const { isDataWipedGateSet } = await import("@/lib/market-data/data-actions-service");
      if (await isDataWipedGateSet()) {
        const { setWarmupGate } = await import("@/lib/market-data/warmup-gate");
        setWarmupGate(true);
        console.log(
          "[instrumentation] live-market warmup SKIPPED — all data was deleted (Settings → Data → DELETE ALL DATA); press FETCH ALL DATA to re-download everything",
        );
      } else {
        const { warmLiveMarket } = await import("@/lib/market-data/universe");
        console.log("[instrumentation] warming live market universe (tickertape + Yahoo + screener)…");
        void warmLiveMarket().catch((err: unknown) => {
          console.error("[instrumentation] live market warmup failed:", (err as Error).message);
        });
      }
    }
  } catch (err) {
    console.error("[instrumentation] failed to load live market module:", (err as Error).message);
  }
}
async function arm4() {
  try {
    const { ensureAutoImportScheduler } = await import("@/lib/market-data/live-import");
    ensureAutoImportScheduler();
    console.log("[instrumentation] auto-import pilot armed (delta-driven deep re-reads, forever)");
  } catch (err) {
    console.error("[instrumentation] failed to arm auto-import pilot:", (err as Error).message);
  }
}
async function arm5() {
  try {
    const { ensureResearchScheduler } = await import("@/lib/research/daily-engine");
    await ensureResearchScheduler();
    console.log("[instrumentation] daily research engine armed (whole-universe read at 18:45 IST; first run seeds immediately)");
  } catch (err) {
    console.error("[instrumentation] failed to arm daily research engine:", (err as Error).message);
  }
}
async function arm6() {
  try {
    const { ensureOrderSweepScheduler } = await import("@/lib/market-data/order-tracker");
    ensureOrderSweepScheduler();
    console.log("[instrumentation] order tracker armed (auto sweeps 09:30 + 19:30 IST daily; missed slots catch up)");
  } catch (err) {
    console.error("[instrumentation] failed to arm order sweep scheduler:", (err as Error).message);
  }
}
async function arm7() {
  try {
    const { ensureIpoSweepScheduler } = await import("@/lib/market-data/ipo-tracker");
    ensureIpoSweepScheduler();
    console.log("[instrumentation] IPO tracker armed (auto sweep 20:00 IST daily; listings queue deep research)");
  } catch (err) {
    console.error("[instrumentation] failed to arm IPO sweep scheduler:", (err as Error).message);
  }
}
async function arm8() {
  try {
    const { ensureMutualFundScheduler } = await import("@/lib/market-data/mutual-fund-tracker");
    ensureMutualFundScheduler();
    console.log("[instrumentation] mutual fund engine armed (AMFI master import + deep fund sweep 20:30 IST daily)");
  } catch (err) {
    console.error("[instrumentation] failed to arm mutual fund scheduler:", (err as Error).message);
  }
}
async function arm9() {
  try {
    const { ensurePriceBackfillScheduler } = await import("@/lib/market-data/price-backfill");
    ensurePriceBackfillScheduler();
    console.log("[instrumentation] price-history backfill pilot armed (real Yahoo daily closes, watchlist+top batches)");
  } catch (err) {
    console.error("[instrumentation] failed to arm price backfill pilot:", (err as Error).message);
  }
}
async function arm10() {
  try {
    const { ensureDeepHistoryScheduler } = await import("@/lib/market-data/deep-history");
    ensureDeepHistoryScheduler();
    console.log("[instrumentation] deep-history pilot armed (Yahoo annual statements for companies with missing years)");
  } catch (err) {
    console.error("[instrumentation] failed to arm deep-history pilot:", (err as Error).message);
  }
}
async function arm11() {
  try {
    const { ensureNavBackfillScheduler } = await import("@/lib/market-data/mf-nav-backfill");
    ensureNavBackfillScheduler();
    console.log("[instrumentation] NAV-backfill auto engine armed (20-min ticks: shallow funds get real MFAPI history automatically)");
  } catch (err) {
    console.error("[instrumentation] failed to arm NAV-backfill scheduler:", (err as Error).message);
  }
}
async function arm12() {
  try {
    const { ensureSelfHealScheduler } = await import("@/lib/market-data/self-heal-service");
    ensureSelfHealScheduler();
    console.log("[instrumentation] self-heal engine armed (30-min health sweeps: detect → auto-repair → log every change)");
  } catch (err) {
    console.error("[instrumentation] failed to arm self-heal engine:", (err as Error).message);
  }
}
async function arm13() {
  try {
    const { ensureAppImprovementScheduler } = await import("@/lib/market-data/app-improvement-service");
    ensureAppImprovementScheduler();
    console.log("[instrumentation] self app improvement engine armed (hourly: probe APIs → suggest improvements → auto-apply safe repairs)");
  } catch (err) {
    console.error("[instrumentation] failed to arm self app improvement engine:", (err as Error).message);
  }
}
async function arm14() {
  try {
    const { ensureAlertDigestScheduler } = await import("@/lib/market-data/alert-digest-service");
    ensureAlertDigestScheduler();
    console.log("[instrumentation] daily alert digest armed (daily briefing after the 18:45 IST master pass + boot catch-up)");
  } catch (err) {
    console.error("[instrumentation] failed to arm daily alert digest:", (err as Error).message);
  }
}
async function arm15() {
  try {
    const { ensurePeerBenchmarkHistoryScheduler } = await import("@/lib/market-data/peer-benchmark-history-service");
    ensurePeerBenchmarkHistoryScheduler();
    console.log("[instrumentation] peer benchmark weekly history armed (Monday 20:00 IST weekly snapshots + 30-min catch-up heartbeats)");
  } catch (err) {
    console.error("[instrumentation] failed to arm peer benchmark weekly history:", (err as Error).message);
  }
}
async function arm16() {
  try {
    const { ensurePitFreezeScheduler } = await import("@/lib/market-data/pit-freeze");
    ensurePitFreezeScheduler();
    console.log("[instrumentation] PIT universe freeze armed (weekly Monday 20:30 IST + 30-min catch-up; local compute, never fetch-gated)");
  } catch (err) {
    console.error("[instrumentation] failed to arm PIT universe freeze:", (err as Error).message);
  }
}
async function arm17() {
  try {
    const { computeAndStoreSectorValuations } = await import("@/lib/market-data/sector-valuation-service");
    setTimeout(
      () => {
        computeAndStoreSectorValuations()
          .then((stats) =>
            console.log(
              `[instrumentation] sector-valuation medians stored: ${stats.sectors} sectors from ${stats.fyRowsRead} FY rows (${stats.illustrativeFyRowsSkipped} illustrative seed rows excluded)`,
            ),
          )
          .catch((err: unknown) =>
            console.error("[instrumentation] sector-valuation boot compute failed:", (err as Error).message),
          );
      },
      2 * 60 * 1000,
    );
  } catch (err) {
    console.error("[instrumentation] failed to schedule sector-valuation compute:", (err as Error).message);
  }
}
async function arm18() {
  try {
    const { ensureEngineRefreshScheduler } = await import("@/lib/market-data/engine-refresh-service");
    ensureEngineRefreshScheduler();
    console.log("[instrumentation] engine-refresh pass armed (daily 21:00 IST: predictions + risk + technicals + exit signals + fund projections, catch-up-safe)");
  } catch (err) {
    console.error("[instrumentation] failed to arm engine-refresh pass:", (err as Error).message);
  }
}
async function arm19() {
  try {
    const { ensureMonteCarloOutcomeScheduler } = await import("@/lib/market-data/monte-carlo-outcome-service");
    ensureMonteCarloOutcomeScheduler();
    console.log("[instrumentation] monte-carlo outcome pass armed (daily 21:30 IST persisted distributions; local compute, never fetch-gated)");
  } catch (err) {
    console.error("[instrumentation] failed to arm monte-carlo outcome pass:", (err as Error).message);
  }
}
async function arm20() {
  try {
    const { ensureFundScenarioScheduler } = await import("@/lib/market-data/fund-scenario-service");
    ensureFundScenarioScheduler();
    console.log("[instrumentation] fund scenario outcomes armed (daily 21:30 IST regime-MC distributions per Rule-8 horizon; local compute, never fetch-gated)");
  } catch (err) {
    console.error("[instrumentation] failed to arm fund scenario outcomes:", (err as Error).message);
  }
}
async function arm21() {
  try {
    const { ensurePortfolioOutcomeScheduler } = await import("@/lib/market-data/portfolio-outcome-service");
    ensurePortfolioOutcomeScheduler();
    console.log("[instrumentation] portfolio outcome snapshots armed (daily 21:45 IST copula-MC CAGR distributions; local compute, never fetch-gated)");
  } catch (err) {
    console.error("[instrumentation] failed to arm portfolio outcome snapshots:", (err as Error).message);
  }
}
async function arm22() {
  try {
    const { ensureSegmentResultsScheduler } = await import("@/lib/market-data/segment-results");
    ensureSegmentResultsScheduler();
    console.log("[instrumentation] segment results armed (weekly Monday 21:15 IST Trendlyne segment sweep; auto-fetch gated)");
  } catch (err) {
    console.error("[instrumentation] failed to arm segment results:", (err as Error).message);
  }
}
async function arm23() {
  try {
    const { ensureIndexMembershipScheduler } = await import("@/lib/market-data/index-membership");
    ensureIndexMembershipScheduler();
    console.log("[instrumentation] index membership armed (weekly Tuesday 21:00 IST NSE constituent-list snapshots; auto-fetch gated)");
  } catch (err) {
    console.error("[instrumentation] failed to arm index membership:", (err as Error).message);
  }
}
async function arm24() {
  try {
    const { ensureBulkBlockDealsScheduler } = await import("@/lib/market-data/bulk-block-deals");
    ensureBulkBlockDealsScheduler();
    console.log("[instrumentation] bulk/block deal registers armed (daily 20:15 IST + 4h catch-up; auto-fetch gated)");
  } catch (err) {
    console.error("[instrumentation] failed to arm bulk/block deal registers:", (err as Error).message);
  }
}
async function arm25() {
  try {
    const { ensureRatingActionsScheduler } = await import("@/lib/market-data/rating-actions");
    ensureRatingActionsScheduler();
    console.log("[instrumentation] rating actions armed (weekly Monday 21:00 IST + 48h catch-up; auto-fetch gated)");
  } catch (err) {
    console.error("[instrumentation] failed to arm rating actions:", (err as Error).message);
  }
}
async function arm26() {
  try {
    const { ensureCapexProjectsScheduler } = await import("@/lib/market-data/capex-projects");
    ensureCapexProjectsScheduler();
    console.log("[instrumentation] capex projects armed (daily 20:45 IST announcement-scan extraction; auto-fetch gated)");
  } catch (err) {
    console.error("[instrumentation] failed to arm capex projects:", (err as Error).message);
  }
}
async function arm27() {
  try {
    const { ensureSubsidiaryFinancialsScheduler } = await import("@/lib/market-data/subsidiary-financials");
    ensureSubsidiaryFinancialsScheduler();
    console.log("[instrumentation] subsidiary financials armed (weekly Sunday 21:15 IST dossier AI extraction; honest no-op without a key)");
  } catch (err) {
    console.error("[instrumentation] failed to arm subsidiary financials:", (err as Error).message);
  }
}
async function arm28() {
  try {
    const { runBuybackCompletionCatchUp } = await import("@/lib/market-data/corporate-actions-tracker");
    setTimeout(
      () => {
        runBuybackCompletionCatchUp()
          .then((r) =>
            console.log(
              `[instrumentation] T7.6 buyback completion catch-up: ${r.scanned} stored buyback row(s) scanned · ${r.mentions} mention(s) · ${r.applied} row(s) updated`,
            ),
          )
          .catch((err: unknown) =>
            console.error("[instrumentation] T7.6 buyback catch-up failed:", (err as Error).message),
          );
      },
      3 * 60 * 1000,
    );
  } catch (err) {
    console.error("[instrumentation] failed to schedule T7.6 buyback catch-up:", (err as Error).message);
  }
}
async function arm29() {
  try {
    const { ensureMasterEvidenceScheduler } = await import("@/lib/market-data/master-evidence-store");
    ensureMasterEvidenceScheduler();
    console.log("[instrumentation] master-evidence auto evidence loop armed (daily 22:00 IST + catch-up; local compute)");
  } catch (err) {
    console.error("[instrumentation] failed to arm master-evidence loop:", (err as Error).message);
  }
}
async function arm30() {
  try {
    const { ensureWalkForwardLearnScheduler } = await import("@/lib/market-data/walk-forward-learn-scheduler");
    ensureWalkForwardLearnScheduler();
    console.log("[instrumentation] walk-forward learn scheduler armed (monthly 1st 22:30 IST + catch-up; local compute)");
  } catch (err) {
    console.error("[instrumentation] failed to arm walk-forward learn scheduler:", (err as Error).message);
  }
}
async function arm31() {
  try {
    const { ensurePromoterPledgeScheduler } = await import("@/lib/market-data/promoter-pledge");
    ensurePromoterPledgeScheduler();
    console.log("[instrumentation] promoter-pledge sweep armed (weekly Monday 21:30 IST, paced waves; auto-fetch gated)");
  } catch (err) {
    console.error("[instrumentation] failed to arm promoter-pledge sweep:", (err as Error).message);
  }
}
async function arm32() {
  try {
    const { ensureWalCheckpointScheduler } = await import("@/lib/market-data/wal-checkpoint");
    ensureWalCheckpointScheduler();
    console.log("[instrumentation] wal-checkpoint scheduler armed (daily 02:30 IST, local pragma, not fetch-gated)");
  } catch (err) {
    console.error("[instrumentation] failed to arm wal-checkpoint scheduler:", (err as Error).message);
  }
}
async function arm33() {
  try {
    const { ensureFundManagerScheduler } = await import("@/lib/market-data/fund-manager-tracker");
    ensureFundManagerScheduler();
    console.log("[instrumentation] fund-manager tracker armed (daily 21:05 IST manager-column diff; auto-fetch gated)");
  } catch (err) {
    console.error("[instrumentation] failed to arm fund-manager tracker:", (err as Error).message);
  }
}
async function arm34() {
  try {
    const { ensureIndexRebalanceScheduler } = await import("@/lib/market-data/index-rebalance-tracker");
    ensureIndexRebalanceScheduler();
    console.log("[instrumentation] index-rebalance tracker armed (weekly Monday 20:40 IST snapshot diff; auto-fetch gated)");
  } catch (err) {
    console.error("[instrumentation] failed to arm index-rebalance tracker:", (err as Error).message);
  }
}
async function arm35() {
  try {
    const { ensureConcallScheduler } = await import("@/lib/market-data/concall-transcripts");
    ensureConcallScheduler();
    console.log("[instrumentation] concall transcript tracker armed (daily 21:15 IST AI extraction over free sources; auto-fetch gated)");
  } catch (err) {
    console.error("[instrumentation] failed to arm concall transcript tracker:", (err as Error).message);
  }
}
async function arm36() {
  try {
    const { ensureRegulatorScheduler } = await import("@/lib/market-data/regulator-data");
    ensureRegulatorScheduler();
    console.log("[instrumentation] regulator leading-indicator tracker armed (weekly Monday 21:40 IST; auto-fetch gated)");
  } catch (err) {
    console.error("[instrumentation] failed to arm regulator tracker:", (err as Error).message);
  }
}
async function arm37() {
  try {
    const { ensureLegalProceedingsScheduler } = await import("@/lib/market-data/legal-proceedings");
    ensureLegalProceedingsScheduler();
    console.log("[instrumentation] legal-proceedings tracker armed (weekly Monday 21:50 IST — NCLT/NCLAT via ibbi.gov.in + SAT; auto-fetch gated)");
  } catch (err) {
    console.error("[instrumentation] failed to arm legal-proceedings tracker:", (err as Error).message);
  }
}
async function arm38() {
  try {
    const { ensureSebiOrdersScheduler } = await import("@/lib/market-data/sebi-orders");
    ensureSebiOrdersScheduler();
    console.log("[instrumentation] SEBI orders tracker armed (weekly Monday 22:10 IST — enforcement orders via sebi.gov.in; auto-fetch gated)");
  } catch (err) {
    console.error("[instrumentation] failed to arm SEBI orders tracker:", (err as Error).message);
  }
}
async function arm39() {
  try {
    const { ensureOfficialSeriesScheduler } = await import("@/lib/market-data/official-series-scheduler");
    ensureOfficialSeriesScheduler();
    console.log("[instrumentation] official-series weekly slot armed (Wednesday 21:35 IST — NPCI/TRAI/SIAM/CEA/IMD/AMFI-flows/short-selling; auto-fetch gated)");
  } catch (err) {
    console.error("[instrumentation] failed to arm official-series weekly slot:", (err as Error).message);
  }
}

type Arm = () => Promise<void>;

function chainArms(arms: Arm[]): void {
  let i = 0;
  const runNext = (): void => {
    if (i >= arms.length) return;
    const arm = arms[i];
    i += 1;
    void arm()
      .catch(() => {})
      .finally(() => {
        setTimeout(runNext, 500);
      });
  };
  setTimeout(runNext, 500);
}
