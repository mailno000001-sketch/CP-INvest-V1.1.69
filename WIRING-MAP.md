# WIRING-MAP.md — The CP INvest App Wiring Archive

> **MAINTENANCE LAW — AGENTS.md R26.** Single source of truth for route/engine/model/source/test wiring. Six GEN blocks (§1–§6) = pure static analysis, never hand-edited; prose between blocks = hand territory. Wiring task loop: read map → change code → regenerate same task (`bun scripts/regen-wiring-map.ts`) → pass `--check` → commit map+code together. AI-only doc (AGENTS R26).

## How to read this map

- GEN blocks delimited `<!-- GEN:NAME -->` … `<!-- /GEN:NAME -->`; inside = machine-written; outside = hand territory.
- Route test tiers: **DIRECT** = a test imports the handler module (App-Router contract executes) · **URL-ONLY** = the `/api/<path>` URL string is referenced but the handler never runs · **NONE** = no test reference (§3 backlog).
- Product-orphan (§4) = no import chain from `src/app/**` or `src/components/**` reaches the file (transitive reachability; roots include src/instrumentation.ts).
- Counts regenerate at scan time; the §1 date stamp is normalized by `--check` (stale stamp ≠ drift; differing block = drift).

## §1 Summary

<!-- GEN:SUMMARY -->
| Surface | Count | Source of truth (statically scanned) |
|---|---|---|
| Engine registry entries | 235 | `src/lib/engine/registry.ts` (ENGINE_REGISTRY_VERSION `1.0.139`) |
| Database models (Prisma) | 102 | `prisma/schema.prisma` |
| API routes | 134 | `src/app/api/**/route.ts` |
| Data source directory entries | 57 | `src/lib/market-data/data-source-directory.ts` |
| Test files | 223 engine + 120 api + 183 lib = 526 | `tests/**` |

**Engine census by category:** ANALYSIS 157 · TRACKING 33 · SCORING 20 · PIPELINE 11 · FOUNDATION 9 · VALUATION 3 · RULES 2

**Route test tiers:** DIRECT 129 (the handler module runs inside a test) · URL-ONLY 5 (the `/api/<path>` URL is referenced but the handler never runs) · NONE 0 (§3 — the wiring backlog).

**Product-orphan lib files:** 0 (§4 — no import chain reaches them from `src/app` or `src/components`).

*Regenerated 2026-12-06 by `bun scripts/regen-wiring-map.ts` (AGENTS.md R26 — same-task regeneration).*
<!-- /GEN:SUMMARY -->


### Engine wiring notes (handwritten)

AGENTS.md Rule 0-a = the binding investor whitelist: Long-term — Saurabh Mukherjea, Peter Lynch, Joel Greenblatt (Magic Formula — the 2026-12-02 'find more important usable rules' order added his Magic-Formula LT slice and he joined the long-term consensus as its third voice) · Short-term — Joel Greenblatt (merger arbitrage/special situations) · Swing — Mark Minervini · Funds — Monika Halan only. investor-rules consensus = the 3 whitelisted long-term masters (Mukherjea, Lynch, Greenblatt); mf-investor-scores carries the 1 whitelisted fund-book author (Halan; her combined row mirrors it); no non-whitelisted strategy exists in any engine, factor, consensus, screen, chip, panel, report or test.

Every master's canon = the compiled `src/lib/engine/masters-canon.ts` — THE single source of truth (the masters-data JSON folder was REMOVED by the owner's 2026-12-02 cleanup order: the JSONs were a regeneration input only, never an app input; provenance preserved in each item's source field; drift gate tests/engine/masters-canon.test.ts); each item appears EXACTLY ONCE across the app — a measured row (cite = the item id) or a displayed principle. MASTERS_CANON_COUNTS: Mukherjea 60 LT · Lynch 193 LT · Greenblatt 366 ST + 9 LT · Minervini 532 SW · Halan 96 MF — 1256 items (the 2026-12-02 online cross-check fixed 17 stale/wrong items and removed Lynch's misattributed id 92; the same-day 'find more important usable rules' pass added Greenblatt's 9 Magic-Formula LT items and the 2026-12-02 Minervini online re-verification confirmed his 95 SW items with zero contradictions). Peter Lynch is Long-term only (his 49-item MF slice purged). Formula audit: all checks GREEN (tests/engine/formula-audit.test.ts).

Swing board candidate chips in `brain-service`: the Minervini Trend Template (`minerviniTrendTemplate`, swing-patterns.ts) — it MOVES the verdict (a conviction modifier) and surfaces as a chip (verdict/grade+score, detail in notes). Greenblatt's Magic-Formula is now measured in his own engine (joel-greenblatt.ts — earnings yield EBIT/EV, ROC EBIT/(NWC+NFA), the G-sec hurdle, the screen gates) and feeds the long-term consensus; the swing board's candidate chips stay Minervini-only (Greenblatt is not a swing master). Engine wiring lives in §2 route rows + code; this file tracks wiring only.

Registry input-mode census (`autoEngineCensus`, engine/app-improvement.ts): auto 99 · user-input 123 · manual 6 · type-contract 1 (total 228).
## §2 Route wiring — every API route, its imports, its test tier

<!-- GEN:ROUTES -->
| Route | Methods | Direct `@/lib` imports | Test tier |
|---|---|---|---|
| `/api/` | GET | — (0) | URL-ONLY |
| `/api/ai-confirmations` | GET, POST | `api-helpers`, `db`, `engine/longterm-ai-engine`, `engine/mutual-fund-ai-engine`, `engine/shortterm-ai-engine`, `engine/swing-ai-engine`, `lt-ai-service`, `mutual-fund-ai-service`, `shortterm-ai-service`, `signal-ledger-service`, `swing-ai-service` (11) | DIRECT |
| `/api/alert-digest` | GET, POST | `api-helpers`, `engine/alert-digest`, `engine/order-tracking`, `market-data/alert-digest-service` (4) | DIRECT |
| `/api/alerts` | GET, POST | `api-helpers`, `market-data/alerts-service` (2) | DIRECT |
| `/api/analyst-consensus` | GET | `db`, `engine/sue-engine`, `market-data/market-indicators` (3) | DIRECT |
| `/api/announcements` | GET | `db`, `market-data/market-indicators`, `research/daily-engine` (3) | DIRECT |
| `/api/app-improvement` | GET, POST | `admin-gate`, `api-helpers`, `market-data/app-improvement-service` (3) | DIRECT |
| `/api/app-logs` | GET, POST | `api-helpers`, `app-log` (2) | DIRECT |
| `/api/backtest` | GET | `analytics-service`, `db`, `engine/backtest`, `engine/backtest-overfitting`, `engine/deflated-sharpe`, `engine/math`, `engine/order-tracking`, `engine/pead`, `engine/thesis-survival`, `engine/tri-backtest`, `engine/triple-barrier`, `engine/truth-archive`, `market-data/bhavcopy-archive` (13) | DIRECT |
| `/api/backup` | DELETE, GET, POST, PUT | `admin-gate`, `api-helpers`, `backup-service` (3) | DIRECT |
| `/api/backup/restore` | POST | `admin-gate`, `analytics-service`, `api-helpers`, `backup-service`, `db`, `paths` (6) | DIRECT |
| `/api/best-stocks` | GET, POST | `analytics-service`, `api-helpers`, `engine/goal-fit`, `engine/ii-score`, `engine/rules/config`, `engine/rules/ranker`, `engine/types`, `goal-fit-service` (8) | DIRECT |
| `/api/boot-arms` | GET | `boot-arms` (1) | DIRECT |
| `/api/brain` | GET | `brain-service` (1) | DIRECT |
| `/api/code-links` | GET | `code-links` (1) | DIRECT |
| `/api/companies` | GET | `analytics-service` (1) | URL-ONLY |
| `/api/companies/[id]` | GET | `analytics-service` (1) | DIRECT |
| `/api/compare` | POST | `analytics-service`, `api-helpers`, `db`, `engine`, `engine/math`, `engine/peer-benchmark-history`, `engine/rebalancing-bonus`, `engine/risk-analytics`, `engine/types` (9) | DIRECT |
| `/api/composite-fit` | GET, POST | `admin-gate`, `analytics-service`, `api-helpers`, `db`, `engine/composite-weight-fit`, `market-data/market-indicators`, `market-data/scoring-outcome-rows` (7) | DIRECT |
| `/api/compounder-lab` | GET | `db`, `engine/compounder-lab`, `engine/math`, `engine/metrics`, `engine/order-tracking`, `engine/types` (6) | DIRECT |
| `/api/concall-transcripts` | GET, POST | `api-helpers`, `db`, `market-data/concall-transcripts` (3) | DIRECT |
| `/api/corporate-actions` | GET, POST | `api-helpers`, `engine/corporate-actions`, `market-data/corporate-actions-tracker`, `market-data/history-backfill` (4) | DIRECT |
| `/api/corporate-intel` | GET, POST | `api-helpers`, `db`, `engine/rebalance-flow`, `engine/subsidiary-stress`, `market-data/bhavcopy-fo`, `market-data/bhavcopy-slb`, `market-data/options-oi` (7) | DIRECT |
| `/api/credit-rating` | GET, POST | `api-helpers`, `db`, `market-data/credit-ratings` (3) | DIRECT |
| `/api/custom-screen` | GET, POST | `analytics-service`, `api-helpers`, `engine/custom-filter`, `engine/types` (4) | DIRECT |
| `/api/data-actions` | GET, POST | `admin-gate`, `api-helpers`, `engine/data-actions-plan`, `market-data/data-actions-service` (4) | URL-ONLY |
| `/api/data-freshness` | GET | `db`, `market-data/source-registry` (2) | DIRECT |
| `/api/data-sources` | GET | `market-data/data-source-directory`, `market-data/source-priority` (2) | DIRECT |
| `/api/debug-memory` | GET | `market-data/cache` (1) | DIRECT |
| `/api/decision-journal` | GET, PATCH, POST | `api-helpers`, `db`, `engine/decision-journal`, `engine/event-price-impact`, `engine/order-tracking` (5) | DIRECT |
| `/api/deep-research` | GET, POST | `api-helpers`, `market-data/ai-deep-research` (2) | DIRECT |
| `/api/engines` | GET | `engine/registry` (1) | DIRECT |
| `/api/estimates` | GET | `db`, `engine/math` (2) | DIRECT |
| `/api/event-impact` | GET | `db`, `engine/event-price-impact`, `market-data/price-backfill` (3) | DIRECT |
| `/api/exit-signals` | GET, POST | `api-helpers`, `db`, `engine/exit-signals`, `exit-signal-context` (4) | DIRECT |
| `/api/explain` | GET | `analytics-service`, `db`, `engine/explain`, `engine/swing-board`, `engine/types` (5) | DIRECT |
| `/api/factor-exposure` | GET | `analytics-service`, `db`, `engine/factor-exposure`, `engine/momentum-score` (4) | DIRECT |
| `/api/factor-math` | GET | `db`, `engine/granger`, `market-data/benchmark-index`, `market-data/market-indicators` (4) | DIRECT |
| `/api/feature-drift` | GET | `db`, `engine/feature-drift` (2) | DIRECT |
| `/api/fpi-sector-flows` | GET, POST | `db`, `market-data/fpi-sector-flows` (2) | DIRECT |
| `/api/fund-managers` | GET, POST | `db`, `market-data/fund-manager-tracker` (2) | DIRECT |
| `/api/fund-overlap` | GET | `db`, `engine/fund-overlap` (2) | DIRECT |
| `/api/fund-positions` | GET, POST | `api-helpers`, `fund-position-service` (2) | DIRECT |
| `/api/fund-positions/[id]` | DELETE | `fund-position-service` (1) | DIRECT |
| `/api/fund-positions/[id]/sell` | POST | `api-helpers`, `fund-position-service` (2) | DIRECT |
| `/api/fund-switch` | POST | `api-helpers`, `engine/fund-switch` (2) | DIRECT |
| `/api/fund-tools` | GET, POST | `api-helpers`, `db`, `engine/fund-rolling`, `engine/manager-effect`, `market-data/fund-terms` (5) | DIRECT |
| `/api/goal` | GET, POST, PUT | `api-helpers`, `db`, `goal-service` (3) | DIRECT |
| `/api/google-trends` | GET, POST | `db`, `market-data/google-trends` (2) | DIRECT |
| `/api/grade-thresholds` | GET | `engine/grade-thresholds`, `market-data/scoring-outcome-rows` (2) | DIRECT |
| `/api/groww` | GET | `db`, `market-data/groww` (2) | DIRECT |
| `/api/holdings/[id]` | DELETE, PATCH | `api-helpers`, `db`, `portfolio-service` (3) | DIRECT |
| `/api/holdings/[id]/sell` | GET, POST | `api-helpers`, `db`, `market-data/market-indicators`, `trade-ledger-service` (4) | DIRECT |
| `/api/holdings/[id]/thesis-review` | GET, POST | `analytics-service`, `api-helpers`, `db`, `engine` (4) | DIRECT |
| `/api/index-rebalances` | GET, POST | `db`, `market-data/index-rebalance-tracker` (2) | DIRECT |
| `/api/insider` | GET, POST | `api-helpers`, `engine/insider-signal-quality`, `market-data/history-backfill`, `market-data/insider-tracker` (4) | DIRECT |
| `/api/ipo` | GET, POST | `api-helpers`, `engine/ipo-tracking`, `market-data/ipo-tracker` (3) | DIRECT |
| `/api/kalman-beta` | GET | `db`, `engine/kalman-beta`, `engine/math`, `market-data/cache` (4) | DIRECT |
| `/api/legal-proceedings` | GET | `db` (1) | DIRECT |
| `/api/lender-metrics` | GET, POST | `api-helpers`, `db`, `market-data/lender-metrics` (3) | DIRECT |
| `/api/live/analysis` | GET | `analytics-service`, `engine`, `market-data/live-import`, `market-data/screener` (4) | DIRECT |
| `/api/live/balance-sheet-backfill` | GET, POST | `analytics-service`, `api-helpers`, `db`, `market-data/cache`, `market-data/universe`, `market-data/yahoo` (6) | DIRECT |
| `/api/live/deep-history` | GET, POST | `api-helpers`, `market-data/deep-history` (2) | DIRECT |
| `/api/live/price-history` | GET, POST | `api-helpers`, `market-data/price-backfill` (2) | DIRECT |
| `/api/live/quote` | GET | `db` (1) | DIRECT |
| `/api/live/stock` | GET | `db`, `market-data/live-stock` (2) | DIRECT |
| `/api/live/sync` | GET, POST | `market-data/live-import`, `market-data/price-history-tracker` (2) | DIRECT |
| `/api/live/universe` | GET | `market-data/cache`, `market-data/universe` (2) | DIRECT |
| `/api/logs-clear` | GET, POST | `admin-gate`, `api-helpers`, `app-log`, `db` (4) | DIRECT |
| `/api/logs-export` | GET | `app-log`, `db`, `market-data/fetch-circle`, `market-data/http`, `market-data/self-heal-service`, `paths` (6) | DIRECT |
| `/api/longterm-ai` | GET | `engine/longterm-ai-engine`, `lt-ai-service` (2) | DIRECT |
| `/api/math-audit` | GET | `engine/formula-audit`, `engine/registry` (2) | DIRECT |
| `/api/meta` | GET | `analytics-service`, `db`, `engine/types`, `market-data/live-import` (4) | DIRECT |
| `/api/meta-edge` | GET | `db`, `engine/goal-math`, `engine/prediction-accuracy`, `market-data/prediction-learn-service` (4) | DIRECT |
| `/api/methodology` | GET | `db`, `engine/rules` (2) | DIRECT |
| `/api/momentum` | GET | `db`, `engine/momentum-score` (2) | DIRECT |
| `/api/monthly-review` | GET | `db`, `engine/error-taxonomy`, `engine/pillar-evidence`, `engine/prediction-accuracy`, `goal-service`, `market-data/monthly-review` (6) | DIRECT |
| `/api/mutual-fund-ai` | GET, POST | `engine/fund-recommend`, `engine/mutual-fund-ai-engine`, `mutual-fund-ai-service` (3) | DIRECT |
| `/api/mutual-funds` | GET, POST | `api-helpers`, `engine/mutual-fund`, `market-data/mutual-fund-tracker`, `market-data/source-registry` (4) | DIRECT |
| `/api/mutual-funds/[id]` | GET, POST | `db`, `market-data/mutual-fund-tracker` (2) | DIRECT |
| `/api/mutual-funds/[id]/risk-metrics` | GET | `api-helpers`, `db`, `engine/fund-risk-metrics`, `engine/fund-rolling`, `engine/mf-investor-scores`, `engine/mutual-fund`, `market-data/benchmark-broader`, `market-data/mf-dividend-history`, `market-data/mutual-fund-tracker` (9) | DIRECT |
| `/api/mutual-funds/[id]/scenarios` | GET | `api-helpers`, `market-data/fund-scenario-service` (2) | DIRECT |
| `/api/mutual-funds/best` | GET | `engine/fund-recommend`, `mutual-fund-ai-service` (2) | DIRECT |
| `/api/mutual-funds/nav-backfill` | GET, POST | `market-data/mf-nav-backfill` (1) | DIRECT |
| `/api/nl-screener` | POST | `ai/universal`, `analytics-service`, `api-helpers`, `engine`, `engine/types`, `screener-universe` (6) | DIRECT |
| `/api/open-external` | POST | `api-helpers`, `app-log` (2) | DIRECT |
| `/api/orders` | GET, POST | `api-helpers`, `market-data/order-tracker` (2) | DIRECT |
| `/api/orders/impact` | GET | `db`, `engine/order-impact` (2) | DIRECT |
| `/api/overview` | GET | `db`, `fund-position-service` (2) | DIRECT |
| `/api/pairs` | GET | `db`, `engine/cointegration`, `signal-ledger-service` (3) | DIRECT |
| `/api/paper-trading` | GET, POST | `api-helpers`, `paper-trading-service` (2) | DIRECT |
| `/api/peer-benchmark` | GET | `market-data/cache`, `market-data/sector-benchmark-compute` (2) | DIRECT |
| `/api/peer-benchmark/history` | GET, POST | `api-helpers`, `market-data/peer-benchmark-history-service` (2) | DIRECT |
| `/api/portfolios` | GET, POST | `api-helpers`, `db`, `portfolio-service` (3) | URL-ONLY |
| `/api/portfolios/[id]` | DELETE, GET, PATCH | `api-helpers`, `db`, `portfolio-service` (3) | DIRECT |
| `/api/portfolios/[id]/holdings` | POST | `api-helpers`, `portfolio-service` (2) | DIRECT |
| `/api/portfolios/import` | POST | `api-helpers`, `portfolio-service` (2) | DIRECT |
| `/api/position-sizing` | GET | `db`, `engine/position-sizing`, `engine/risk-analytics` (3) | DIRECT |
| `/api/prediction` | GET, POST | `analogue-compute`, `analytics-service`, `api-helpers`, `db`, `engine/conformal-prediction`, `engine/forward-prediction`, `engine/fund-projection`, `engine/isotonic-calibration`, `engine/long-horizon-projection`, `engine/math`, `engine/model-disagreement`, `engine/order-tracking`, `engine/prediction-accuracy`, `engine/prediction-diff`, `engine/probability-calibration`, `engine/recency-ensemble`, `engine/self-learning-weights`, `engine/sensitivity`, `engine/signal-decay`, `engine/stacked-ensemble`, `fund-projection-compute`, `market-data/monte-carlo-outcome-service`, `market-data/mutual-fund-tracker`, `prediction-inputs` (24) | DIRECT |
| `/api/prediction-accuracy` | GET, POST | `api-helpers`, `db`, `engine/band-calibration`, `engine/cross-sectional-audit`, `engine/diebold-mariano`, `engine/error-taxonomy`, `engine/factor-correlation`, `engine/market-regime`, `engine/mincer-zarnowitz`, `engine/order-tracking`, `engine/prediction-accuracy`, `engine/self-learning-weights`, `engine/skill-score`, `engine/sprt-monitor`, `market-data/prediction-learn-service` (15) | DIRECT |
| `/api/prediction/outlook` | GET | `db`, `market-data/sentiment` (2) | DIRECT |
| `/api/rbi-official` | GET, POST | `db`, `market-data/rbi-official` (2) | DIRECT |
| `/api/rebuild` | GET, POST | `admin-gate`, `api-helpers`, `market-data/rebuild-service` (3) | DIRECT |
| `/api/regime-3state` | GET | `db`, `engine/regime-3state` (2) | DIRECT |
| `/api/regime-snapshot` | GET | `db`, `engine/deployment-scheduler`, `engine/index-earnings`, `engine/india-vix`, `engine/macro-event-calendar`, `engine/market-regime`, `engine/math`, `engine/order-tracking`, `engine/seasonality`, `goal-service`, `market-data/bhavcopy-delivery`, `market-data/breadth-compute`, `market-data/market-indicators`, `market-data/options-oi` (14) | DIRECT |
| `/api/regulator-data` | GET, POST | `api-helpers`, `db`, `market-data/regulator-data` (3) | DIRECT |
| `/api/replay` | GET | `db`, `engine/saurabh-mukherjea`, `engine/types` (3) | DIRECT |
| `/api/reports` | GET, POST | `api-helpers`, `reports/pdf-reports` (2) | DIRECT |
| `/api/research` | GET, POST | `research/daily-engine` (1) | DIRECT |
| `/api/risk` | GET | `db`, `engine/risk-analytics`, `engine/technical-analysis`, `market-data/market-indicators`, `market-data/price-backfill` (5) | URL-ONLY |
| `/api/risk/portfolio` | GET | `db`, `engine/indian-tax`, `engine/order-tracking`, `trade-ledger-service` (4) | DIRECT |
| `/api/score-evidence` | GET, POST | `api-helpers`, `engine/score-ic-spreads`, `market-data/prediction-learn-service` (3) | DIRECT |
| `/api/score-history` | GET | `engine/score-changelog`, `engine/score-history`, `market-data/alerts-service` (3) | DIRECT |
| `/api/scoring-v2` | GET | `analytics-service`, `db`, `engine/cross-sectional-factor`, `engine/math`, `engine/momentum-score`, `engine/pillar-evidence`, `engine/pooled-score-calibration`, `engine/regime-conditional-prediction`, `engine/score-ensemble`, `engine/score-risk-overlay`, `engine/sector-relative-score`, `market-data/scoring-outcome-rows` (12) | DIRECT |
| `/api/screen` | GET, POST | `api-helpers`, `engine`, `engine/types`, `screener-universe` (4) | DIRECT |
| `/api/sector-valuation` | GET | `engine/sector-valuation`, `market-data/sector-valuation-service` (2) | DIRECT |
| `/api/self-heal` | GET, POST | `admin-gate`, `market-data/self-heal-service` (2) | DIRECT |
| `/api/sentiment` | GET, POST | `api-helpers`, `db`, `market-data/sentiment` (3) | DIRECT |
| `/api/settings` | GET, POST | `admin-gate`, `ai/universal`, `api-helpers`, `app-settings`, `auto-fetch-control` (5) | DIRECT |
| `/api/shareholder-yield` | GET | `db`, `engine/shareholder-yield` (2) | DIRECT |
| `/api/shareholding` | GET, POST | `api-helpers`, `db`, `market-data/screener` (3) | DIRECT |
| `/api/short-interest` | GET, POST | `db`, `market-data/nse-short-selling` (2) | DIRECT |
| `/api/shortterm-ai` | GET | `engine/shortterm-ai-engine`, `shortterm-ai-service` (2) | DIRECT |
| `/api/signals/ledger` | GET, POST | `signal-ledger-service` (1) | DIRECT |
| `/api/stock-context` | GET | `db`, `engine/analyst-revision`, `engine/market-regime` (3) | DIRECT |
| `/api/survival` | GET | `db`, `engine/allocation-unified`, `engine/constitution-guardrails`, `engine/copula-portfolio`, `engine/indian-tax`, `engine/math`, `engine/order-tracking`, `engine/survival-math`, `engine/trade-cost`, `goal-service` (10) | DIRECT |
| `/api/swing-ai` | GET | `engine/swing-ai-engine`, `swing-ai-service` (2) | DIRECT |
| `/api/system-health` | GET | `backup-service`, `db`, `market-data/http`, `market-data/verification-service`, `paths` (5) | DIRECT |
| `/api/system-logs` | GET | — (0) | DIRECT |
| `/api/truth-archive` | GET | `market-data/truth-archive-service` (1) | DIRECT |
| `/api/valuation/dcf` | POST | `analytics-service`, `api-helpers`, `db`, `engine`, `engine/types` (5) | DIRECT |
| `/api/verification` | GET | `market-data/verification-service` (1) | DIRECT |
| `/api/walk-forward` | GET, POST | `api-helpers`, `db`, `market-data/walk-forward-service` (3) | DIRECT |
| `/api/watchlist` | DELETE, GET, POST | `api-helpers`, `db`, `research/daily-engine` (3) | DIRECT |

*134 routes total · sorted by path · the import column lists every `@/lib/*` specifier appearing in the route file (relative imports into `src/lib` are not used by routes — the alias is the house convention).*
<!-- /GEN:ROUTES -->

## §3 Untested routes — the wiring backlog

<!-- GEN:UNTESTED-ROUTES -->
*None — every route is at least URL-referenced by a test.*
<!-- /GEN:UNTESTED-ROUTES -->

## §4 Product-orphan library files

<!-- GEN:ORPHAN-LIBS -->
*None — every lib file is reachable from product code.*
<!-- /GEN:ORPHAN-LIBS -->

## §5 Database models (Prisma)

<!-- GEN:PRISMA-MODELS -->
102 models in `prisma/schema.prisma` (alphabetical, ` · ` separated — the persistence surface every engine writes through):

`AlertEvent` · `AnalystEstimateSnapshot` · `Announcement` · `AppSetting` · `BenchmarkRow`
`BhavcopyArchiveRow` · `BrainCallRow` · `BseBhavcopyRow` · `BseDeliveryRow` · `BulkBlockDeal`
`CapexProject` · `Company` · `CompanyOrder` · `ConcallTranscript` · `CorporateActionRow`
`CreditRatingSnapshot` · `DailyDigest` · `DataSourceFlag` · `DecisionJournalEntry` · `DeepResearchRow`
`DeliveryStatRow` · `DividendEvent` · `EarningsDate` · `FdaApprovalRow` · `FdaRecallRow`
`FinancialYear` · `FnoBanRow` · `FoBhavcopyRow` · `FpiSectorFlowDay` · `FundHolding`
`FundHoldingsCheck` · `FundLot` · `FundManagerEvent` · `FundNavPoint` · `FundPosition`
`FundProjection` · `FundSale` · `FundScenarioOutcome` · `FundStyleSnapshot` · `FundUniverseChange`
`GoalProfile` · `GoalProfileLog` · `GoalSnapshot` · `GoogleTrendRow` · `HealAction`
`Holding` · `ImprovementSuggestion` · `IndexMembershipRow` · `IndexRebalanceEvent` · `IpoEvent`
`LegalProceedingRow` · `LenderMetricSnapshot` · `LiveStock` · `MarketBreadthRow` · `MarketFlowDay`
`MarketIndicatorPoint` · `MfDividendEvent` · `MonteCarloOutcome` · `MonthlyDiaryRow` · `MutualFund`
`OrderBookYear` · `OrderWin` · `PaperAccount` · `PaperOrder` · `ParticipantOiRow`
`PeerBenchmarkSnapshot` · `PITUniverseRow` · `Portfolio` · `PortfolioOutcomeSnapshot` · `PredictionSnapshot`
`ProblemLog` · `QuarterlyBalanceSheetRow` · `QuarterlyEstimateRow` · `QuarterlyResult` · `RatingActionRow`
`RegulatorDataPoint` · `ResearchDay` · `ResearchResult` · `SaleRecord` · `SastTrade`
`ScoreChangelog` · `ScoreSnapshotRow` · `SebiOrderRow` · `SectorIndexPoint` · `SectorValuationYear`
`SegmentResult` · `SentimentSnapshot` · `ShareholdingSnapshot` · `ShortInterestRow` · `SignalOutcome`
`SignalRecord` · `SlbBhavcopyRow` · `StockPricePoint` · `SubsidiaryFinancial` · `SurveillanceFlag`
`SurveillanceFlagHistory` · `ThesisReview` · `TradeLot` · `TradingHoliday` · `VerificationLog`
`WatchlistItem` · `WeightLearnLog`
<!-- /GEN:PRISMA-MODELS -->

## §6 Data source directory

<!-- GEN:DATA-SOURCES -->
| # | id | Source | Category | Integration |
|---|---|---|---|---|
| 1 | `bseindia` | BSE India | Primary Sources & Depositories | LIVE-FETCH |
| 2 | `nseindia` | NSE India | Primary Sources & Depositories | SEARCH-ANGLE |
| 3 | `sebi` | SEBI | Primary Sources & Depositories | AI-SOURCED |
| 4 | `nsdl` | NSDL | Primary Sources & Depositories | SEARCH-ANGLE |
| 5 | `cdsl` | CDSL | Primary Sources & Depositories | AI-SOURCED |
| 6 | `pib` | PIB — Press Information Bureau | Government Policy & Macro | LIVE-FETCH |
| 7 | `mospi` | MoSPI | Government Policy & Macro | SEARCH-ANGLE |
| 8 | `gst-council` | GST Council | Government Policy & Macro | SEARCH-ANGLE |
| 9 | `rbi-dbie` | RBI DBIE | Government Policy & Macro | SEARCH-ANGLE |
| 10 | `screener-in` | Screener.in | Deep Fundamentals & Valuation | LIVE-FETCH |
| 11 | `tijorifinance` | Tijori Finance | Deep Fundamentals & Valuation | AI-SOURCED |
| 12 | `google-finance` | Google Finance | Deep Fundamentals & Valuation | LIVE-FETCH |
| 13 | `researchbytes` | ResearchBytes | Concalls & Institutional Research | SEARCH-ANGLE |
| 14 | `alphastreet` | AlphaStreet India | Concalls & Institutional Research | SEARCH-ANGLE |
| 15 | `goindiastocks` | Go India Stocks | Concalls & Institutional Research | SEARCH-ANGLE |
| 16 | `trendlyne` | Trendlyne | Concalls & Institutional Research | SEARCH-ANGLE |
| 17 | `tradingview-in` | TradingView India | Technical Analysis & Scanners | LIVE-FETCH |
| 18 | `chartink` | Chartink | Technical Analysis & Scanners | SEARCH-ANGLE |
| 19 | `investing-in` | Investing.com India | Technical Analysis & Scanners | SEARCH-ANGLE |
| 20 | `topstockresearch` | TopStockResearch | Technical Analysis & Scanners | SEARCH-ANGLE |
| 21 | `stockedge` | StockEdge | Smart Money & Insider Trades | SEARCH-ANGLE |
| 22 | `trendlyne-superstar` | Trendlyne Superstar Portfolios | Smart Money & Insider Trades | AI-SOURCED |
| 23 | `moneycontrol-smart` | Moneycontrol | Smart Money & Insider Trades | SEARCH-ANGLE |
| 24 | `crisil-ratings` | CRISIL Ratings | Credit Ratings & Solvency | AI-SOURCED |
| 25 | `icra` | ICRA | Credit Ratings & Solvency | AI-SOURCED |
| 26 | `careedge` | CareEdge | Credit Ratings & Solvency | AI-SOURCED |
| 27 | `indiaratings` | India Ratings & Research | Credit Ratings & Solvency | AI-SOURCED |
| 28 | `tickertape-redflags` | Tickertape (Red Flags) | Credit Ratings & Solvency | SEARCH-ANGLE |
| 29 | `nclt` | NCLT | Litigation & Defaults | AI-SOURCED |
| 30 | `ecourts` | eCourts Services | Litigation & Defaults | AI-SOURCED |
| 31 | `cibil-suit` | CIBIL Suit Filed Accounts | Litigation & Defaults | SEARCH-ANGLE |
| 32 | `ibbi` | IBBI | Litigation & Defaults | LIVE-FETCH |
| 33 | `sat-orders` | SEBI Securities Appellate Tribunal (SAT) | Litigation & Defaults | LIVE-FETCH |
| 34 | `mca` | MCA-21 Portal | Corporate Structure & Promoters | SEARCH-ANGLE |
| 35 | `gem` | GeM Portal | Orders, Tenders & Clearances | SEARCH-ANGLE |
| 36 | `eprocure` | eProcure | Orders, Tenders & Clearances | SEARCH-ANGLE |
| 37 | `inpass` | InPASS (Indian Patent Office) | Orders, Tenders & Clearances | SEARCH-ANGLE |
| 38 | `cybex` | Cybex | Supply Chain & Trade Data | SEARCH-ANGLE |
| 39 | `dgcis` | DGCIS | Supply Chain & Trade Data | SEARCH-ANGLE |
| 40 | `siam` | SIAM | Sector Regulators | AI-SOURCED |
| 41 | `trai` | TRAI | Sector Regulators | AI-SOURCED |
| 42 | `irdai` | IRDAI | Sector Regulators | AI-SOURCED |
| 43 | `imd` | IMD — India Meteorological Department | Sector Regulators | AI-SOURCED |
| 44 | `cea` | CEA — Central Electricity Authority | Sector Regulators | AI-SOURCED |
| 45 | `ppac` | PPAC | Sector Regulators | LIVE-FETCH |
| 46 | `usfda` | USFDA Inspection Tracker | Sector Regulators | LIVE-FETCH |
| 47 | `npci` | NPCI | Sector Regulators | AI-SOURCED |
| 48 | `tradingeconomics-in` | Trading Economics (India) | Commodities & Macro Indexes | SEARCH-ANGLE |
| 49 | `amfi` | AMFI India | Mutual Funds & ETFs | LIVE-FETCH |
| 50 | `paisabazaar-mf` | Paisabazaar | Mutual Funds & ETFs | LIVE-FETCH |
| 51 | `mfapi-in` | MFAPI.in | Mutual Funds & ETFs | LIVE-FETCH |
| 52 | `advisorkhoj` | AdvisorKhoj | Mutual Funds & ETFs | LIVE-FETCH |
| 53 | `google-trends` | Google Trends (India) | Ground Research & News | LIVE-FETCH |
| 54 | `valuepickr` | ValuePickr Forum | Ground Research & News | LIVE-FETCH |
| 55 | `ambitionbox` | AmbitionBox | Ground Research & News | AI-SOURCED |
| 56 | `moneycontrol-news` | Moneycontrol (News) | Ground Research & News | LIVE-FETCH |
| 57 | `livemint-et` | Livemint / ET Markets | Ground Research & News | SEARCH-ANGLE |

*57 entries · integration tally: SEARCH-ANGLE 24 · AI-SOURCED 17 · LIVE-FETCH 16 · LIVE-FETCH = a fetcher exists in `src/lib/market-data` · SEARCH-ANGLE = the AI web-search angle queries it · AI-SOURCED = facts arrive through AI research passes · DOCUMENTED = known, not yet wired.*
<!-- /GEN:DATA-SOURCES -->

## §7 How the test suite maps to the tree

Three groups: `tests/engine/` = math pinned against hand-derived known answers · `tests/api/` = handlers invoked directly, dependency layer module-mocked · `tests/lib/` = services + market-data lanes. Per-group FILE counts live in §1 (machine-measured at scan). Lib network-touching files are environmental (datacenter rate-limits; green on the owner's machine — SANDBOX_NO_NET guard).

## §8 How to regenerate

- Rebuild: `bun scripts/regen-wiring-map.ts` (rewrites only the 6 GEN blocks; date stamp refreshes). Missing file → recreated from the skeleton embedded in the script.
- Drift gate: `bun scripts/regen-wiring-map.ts --check` (no writes). Exit 0 = in sync (date normalized); exit 1 = missing file/marker or drifted block names printed. Part of every wiring task's post-flight + the release-zip verification.
- Marker law: never delete/rename a `GEN:` marker (script errors honestly if one is missing).

## §9 The maintenance law — AGENTS.md R26, restated

1. Start from the map — any route/engine/model/source/test change reads it first.
2. Regenerate in the same task.
3. `--check` gate is post-flight — a drifted map fails like a failing test.
4. §3 + §4 = the official machine-measured backlog; closing a gap removes the row.
5. Code wins conflicts; the map is repaired by regeneration.
6. Map changes ride the same commit as the wiring change.
