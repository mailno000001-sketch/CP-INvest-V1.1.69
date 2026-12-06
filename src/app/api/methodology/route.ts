import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { DEFAULT_RULE_CONFIG, RULE_ENGINE_VERSION } from "@/lib/engine/rules";

export const dynamic = "force-dynamic";

export async function GET() {
  let estimateFreeze: Array<{
    quarterKey: string;
    capturedAtKey: string;
    note: string;
  }> = [];
  try {
    const rows = await db.quarterlyEstimateRow.findMany({
      orderBy: { quarterKey: "desc" },
      take: 8,
      select: { quarterKey: true, capturedAtKey: true, note: true },
    });
    estimateFreeze = rows;
  } catch {
    estimateFreeze = [];
  }
  return NextResponse.json({
    estimateFreeze,
    ruleEngine: {
      version: RULE_ENGINE_VERSION,
      determinism:
        "Rules are deterministic: identical (financial data, rule-engine version) pairs always produce identical verdicts. Narrative layers may explain results but can never change a PASS/FAIL. Thresholds are configurable and version-controlled — the full configuration used is serialized below and into every rule report.",
      noRuleBending: "The AI may explain the results, but the calculation engine decides PASS/FAIL. No rule is ever changed to make a company pass.",
      engines: [
        {
          key: "coffee-can",
          title: "Saurabh Mukherjea — Consistent Compounders Test (the Saurabh Mukherjea screen, strict, year-by-year)",
          rules: "The one Mukherjea engine's own twin filter (from his book Coffee Can Investing — one investor, one engine, the former separate coffee-can engine merged in per the owner's 2026-12-03 order): each of the last 10 years INDEPENDENTLY, revenue growth ≥ 10% AND ROCE ≥ 15% (ROE for financials). Never averages. Verdict: PASS 10/10 · NEAR 7–9 · FAIL ≤6 · INSUFFICIENT <5 testable. Summary stats (Revenue CAGR, avg/median/min ROCE, min growth) reported for transparency only. The 2026-12-06 two-book merge (Saurabh Mukherjea LONG TERM INVEST AI.json — Coffee Can Investing 2018 + The Unusual Billionaires 2016) added 23 canon items to the engine's principles (the Kirby origin, the eight first-among-equals companies, the loss-aversion break-even, the debt-fund credit-quality rule, working capital days, the Marico pricing-power and de-commoditization plays, the bank-picking playbook, the Buffett four criteria, the hold-quality philosophy, the goliath-attack rule, the three-step financial-planning tool, the red-flag lists and the eight company case studies — every crosscheck decision recorded in lt-books-canon.ts; the twin-filter thresholds verified against the books, no fix needed).",
        },
        {
          key: "goal-math",
          title: "Sankalp Goal-Math Kernel (Wave 0, W0.2)",
          rules: "The goal system's five connected variables (capital × SIP × step-up × CAGR × horizon) in one audited kernel: required lumpsum pace r = (F/P)^(1/n) − 1 (₹1L → ₹500 Cr = 43.43%/30y, 31.06%/40y — derived, never hardcoded) · program FV = monthly loop, annuity-due, nominal monthly r/12 (the house sipFutureValue convention: deposit at month start, (balance + SIP) × (1 + r/12); SIP steps up ×(1+g) every 12 months) · SIP bridges by bisection with honest nulls · glide-path bands p90/p50 = exp(1.2816 × σ × √k) · path percentile = Φ(ln(V/E) ÷ (σ√k)) · rung ladder = target × [0.002, 0.01, 0.05, 0.2, 1.0] (₹1/5/25/100/500 Cr at the ₹500 Cr goal) · four phases at 7/40 · 15/40 · 25/40 of the horizon (Shikshan/Sanchay/Suraksha/Sampatti) with the sleeve glide 60/40 → 50/50 → 35/65 → 20/80 · the four-lever exchange rates (dSIP/dCAGR, dCAGR/dHorizon, ±2pt corpus deltas). XIRR (money-weighted): purchases at cost −, dividends per share × current quantity + (stated approximation), today's live value +; rolling windows value pre-cutoff lots at the nearest stored adjusted close (static-lot approximation). TRUTH PACK (plan B2, v1.0.47): equivalentCagrForCorpus — the ONE bridge from any shaped path into the SAME probAtOrAbove rail (a second probability formula never exists) · phaseBlendedProgramFv — the sleeve glide's own advice as a projection (satellite money at the assumed pace, core at the measured TRI pace or the 11% literature fallback, rebalanced to each year's phase target; equal paces reduce EXACTLY to programFv) · afterExitTaxPacePct — the single-liquidation LTCG at the horizon (afterTax = corpus − ltcg × max(0, corpus − invested), the regime from the versioned tax table) compounded into the pace · goalErrorBars — P(goal) re-read at the pace shifted by the model's OWN realized 12m error quantiles (empirical q10/q50/q90, abstains below 8 matured errors). G3 (2026-11-06, the 40-year investor review's approved upgrade): the HEADLINE P(goal) is the sequence-risk PRIMARY — the 3-state regime walk's own number (goal-regime-mc: 2,000 deterministic paths, the ORDER the regimes arrive in), with the static lognormal formula kept as the named average-pace reference (pGoalPct and the GoalSnapshot ledger column keep their own definitions — history is never silently redefined; the walk abstaining on degenerate inputs means the static formula leads, named). Every formula null-honest; the plan's Part 0 tables are the test fixtures (tests/engine/goal-math.test.ts); goalSelfTest() runs in the app-wide formula audit.",
        },
        {
          key: "pillar-evidence",
          title: "Pillar Evidence — the FDR-gated category ICs (Sankalp Wave 6, W6.1 + W6.3)",
          rules: "Per rule category: the Spearman rank IC (ties averaged) between the category's contribution and the realized 12-month return over matured snapshots · ≥ 8 paired observations or the IC stays unsaid · the house Benjamini–Hochberg FDR gate at q = 0.10 over EVERY category tested — survivors labelled significant with adjusted q-values, the rest NOT DISTINGUISHABLE FROM NOISE (ICs shown, labels gated) · the pillar rollup (median significant IC per pillar via the one category→pillar map) · the AUTOPSY: the misses histogrammed by the error-taxonomy causes with the dominant cause mapped to the failing pillar's inputs · EVIDENCE for the weight editor, never auto-application.",
        },
        {
          key: "champion-challenger",
          title: "The Champion-Challenger Gate (Sankalp Wave 6, W6.2 — the promotion with teeth)",
          rules: "A model change promotes only through THREE logged gates: (1) the hold-out hit rate never regresses (the D4 discipline); (2) the Diebold–Mariano paired-loss test (lossA = the live champion, lossB = the challenger, HAC variance, ≥ 10 pairs) — a significant A_BETTER verdict is a measured regression and HOLDs; (3) the deflated Sharpe of the per-row loss-difference edge after the nTrials multiple-testing haircut (nTrials = the attempts this cycle, floor 2 — a lucky 20th attempt faces a higher luck bar; deterministic zero-variance edges capped at SR 100, shape 0 — never poisoned moments) — the verdict must be SIGNIFICANT · every attempt emits a structured log line persisted in WeightLearnLog · the LEARN pass runs this gate: no weight change reaches the live store without it.",
        },
        {
          key: "monthly-ritual",
          title: "The Monthly Ritual + the Versioned Quarterly Freeze (Sankalp Wave 6, W6.5 + W6.4)",
          rules: "ONE honest page per month, written once from live local data (first-observation-of-month-wins — the diary is a record, not a chalkboard): the prediction review (the accuracy ledger's verdict with coin-flip noise bands), the goal's own numbers (corpus, required pace, P(goal), the phase, the alert flags), the pillar-evidence table + the autopsy, and the quarter's challenge log · persisted as MonthlyDiaryRow (monthKey unique) · the quarterly freeze: on the first day of each IST quarter the live prediction weights + the bias store are frozen as a QuarterlyEstimateRow (the versioned audit trail of what the model was, quarter by quarter) · nothing fetched, every leg degrades to an honest line.",
        },
        {
          key: "truth-archive",
          title: "The Truth Archive — the Era Label, the PIT Attrition, the Delisted Ledger (Sankalp Wave 7, W7.1 + W7.4)",
          rules: "The full daily bhavcopy capture (ALL scrips, ALL series — the odd series is where the future delisted live), one BhavcopyArchiveRow per (symbol, series, day), KEPT FOREVER by design (no auto-delete, no manual delete card — the whole point of an archive is that it is never edited; the DividendEvent precedent) · the era label: everything before the first archived day is the PRE-ARCHIVE ERA — unknown by construction, a backtest reaching there sees only today's survivors (labelled, never hidden) · the PIT attrition: of the first universe freeze's companies, how many are absent from the latest freeze (the OBSERVED survivorship, growing one honest week at a time) · the delisted ledger: a symbol whose last archived appearance sits strictly before the (dayCount − 10)-th archived day VANISHED FROM THE EXCHANGE while the capture kept running (the boundary inclusive-recent: AT it is still recent, before it is gone — a holiday/NSE-refusal guard); still-recent symbols are NOT_TRACKED_BY_TERMINAL or STILL_TRACKED · the equity series set is the ledger's scope · planted by FETCH ALL's market stage + the auto-fetch-gated 21:00 pass — manual-first, honest degrade when NSE refuses.",
        },
        {
          key: "tri-backtest",
          title: "TRI Backtest — the Price-Only Bias, Killed Side-by-Side (Sankalp Wave 7, W7.2)",
          rules: "Dividend reinvestment factor Π(1 + amount/priceOnExDate) — each payout assumed reinvested at the close on its own ex-date (the same total-return convention the NIFTYBEES adjusted-close TRI proxy carries); unresolvable dividends are SKIPPED and counted, never priced by guess · the dividend-inclusive entry CAGR ((exit/entry) × factor)^(1/years) − 1, shown BESIDE the price-only CAGR (never a silent replacement) · the as-of benchmark window: the latest observation on/before each boundary (no look-ahead, no interpolation; a boundary before the series' first day → honest null) · THE SIDE-BY-SIDE (the Wave-7 exit test): the NIFTY 50 price index vs the NIFTY 50 TRI over the same run's central window (the median entry/exit FY-end of the picked entries), the dividend gap between them named in pp/yr, and the strategy's median spread vs EACH — the honest comparison is the TRI one; every price-only number on /api/backtest is unchanged (additive block).",
        },
        {
          key: "timeseries-metrics",
          title: "Time-Series Portfolio Metrics — the Corpus Path's Own Reading (Sankalp Wave 7, W7.3)",
          rules: "The corpus path carries SIP contributions, so naive period returns mix savings with compounding — flowAdjustedReturns is the monthly time-weighted approximation: r_t = (V_t − ΔI_t)/V_{t−1} − 1, each month's flow assumed to land AT MONTH-END (the standard simplification, stated; it earns nothing in its arrival month) · missing value/invested legs break the link (skipped and counted, never zero-filled) · timeSeriesRiskMetrics: total return, annualized CAGR ((Π(1+r))^(ppy/n) − 1), vol (population stdev × √ppy), Sharpe and Sortino at risk-free 0 (the risk-free series is an extension, never a guess), max drawdown read on the COMPOUNDED WEALTH PATH (start 100), and Calmar (CAGR/|maxDD|) — ALL via the kernel's ONE definitions (math.ts: sharpe/sortino/downsideDeviation/maxDrawdownPct/calmarRatio/stdev), never re-derived · null-honest at every degeneracy: < 2 returns, zero variance (Sharpe undefined), no drawdown (Calmar undefined) · the money-weighted XIRR strip stays the goal's headline; this is the time-series companion, beside the NIFTY 50 TRI's own metrics over the same months.",
        },
        {
          key: "fund-rolling",
          title: "Fund Rolling Returns — Persistence + the IDCW Total Return (Sankalp Wave 5, W5.1 + W5.3)",
          rules: "Every rolling 36-month window's CAGR over the fund's OWN stored NAV, paired trailing→forward, quintiled: the correlation, the top-vs-bottom median spread, the per-quintile sample sizes · IMMATURE below 6 paired windows (≈ 7+ years of stored NAV) — the matrix stays unsaid, never a guess · the IDCW total return: each per-unit payout reinvested at the ex-date NAV (units += payout/NAV), so a payout scheme's CAGR no longer understates the holder · the plan-type label derived from the AMFI scheme name (DIRECT IDCW / GROWTH / legacy DIVIDEND wording); payouts with no NAV at/before them are skipped honestly · the persistence question is asked of the fund's OWN history — the honest, advertisement-unfriendly answer is usually 'no'.",
        },
        {
          key: "fund-overlap",
          title: "Stock-Level Fund Overlap (Sankalp Wave 5, W5.2)",
          rules: "Overlap coefficient = Σ min(weightA, weightB) over the common names (0 = distinct, 1 = near-twins) · verdicts PARTIAL / HEAVY ≥ 0.35 / NEAR-TWINS ≥ 0.6 · matching by the resolved NSE ticker where the sweep resolved it, else the normalized disclosed name (case, punctuation and legal suffixes stripped — the weaker key, provenance per row) · the common-name table with BOTH weights (the real concentration) + the one-sided names (the only diversification the second fund adds) · honest empties when either portfolio has no stored holdings.",
        },
        {
          key: "manager-effect",
          title: "Manager-Change Effect (Sankalp Wave 5, W5.4 — measured, caveats verbatim)",
          rules: "Around each detected manager transition (the FundStyleSnapshot history's named-manager swaps; null gaps are NOT changes): the measured CAGR + annualized vol before vs after, over the full stored history on each side, the months counted honestly · ≥ 12 months on EACH side or the WHOLE reading abstains (a before/after pair is one unit — a missing leg is not half-said) · caveats verbatim: the market moved in between (not a controlled experiment), the style may have changed with the manager, a short after-record is labelled as still being written · a reading, never a verdict on a person.",
        },
        {
          key: "fund-switch",
          title: "Tax-Aware Fund Switching (Sankalp Wave 5, W5.5 — advisory-only)",
          rules: "The switching cost = exit load + the realized-gain tax (the indian-tax regime table picked by the sale date: long-term 12.5% beyond the FY's remaining ₹1.25L head-room, short-term 20% with no exemption) · the benefit = the expense-ratio delta + the caller's OWN expected-return delta (their assumption, labelled) compounding on the post-cost value · the cumulative net per year 1..40 and the break-even year (null = never — big embedded gains vs thin deltas never catch up) · ADVISORY-ONLY: arithmetic with its assumptions labelled, never advice.",
        },
        {
          key: "survival-math",
          title: "The Drawdown Governor (Sankalp Wave 4, W4.1)",
          rules: "Recovery arithmetic: recoveryNeeded = 1/(1−dd) − 1 (−20% → +25%, −50% → +100%) · recoveryYears = ln(1/(1−dd))/ln(1+r) (−50% at 20%/yr = 3.8 years) · the ladder shows DD 10..60% with years at 12/18/24%/yr paces, the rungs at/below the market's CURRENT drawdown highlighted · the constitution trim readout: the DEEPEST triggered rung of the owner's drawdownLadder (a −23% drawdown prescribes the −20% rung's exposure, not the −10%'s) — VISIBILITY-ONLY, the governor reads the constitution and never trims anything.",
        },
        {
          key: "trade-cost",
          title: "Trade Cost — the price tag on every suggestion (Sankalp Wave 4, W4.5)",
          rules: "The D14 Indian delivery cost model (the backtest engine's ONE definition, re-exported): buy 0.03% brokerage + 0.015% stamp + 0.00297% exchange + 0.0001% SEBI + 18% GST on the chargeable legs + 0.10% slippage = 0.154023%; sell swaps stamp for 0.1% STT = 0.239023%; round trip ≈ 0.393% · costDragOnCagr = (1 − trip)^(1/years) − 1 (a round trip held 4y ≈ 0.098%/yr, held 40y ≈ 0.0098%/yr) · every suggestion — the deployment tranches, the allocation rebalance deltas, the harvest math — quotes this ONE number.",
        },
        {
          key: "allocation-unified",
          title: "Unified Allocation View per Sleeve (Sankalp Wave 4, W4.2 + W4.4)",
          rules: "unifiedBand = min(inverse-vol weight, constitution max position) × (1 − the sleeve concentration haircut), capped at the ADV ceiling · inverse-vol: w ∝ 1/σ within the sleeve, scaled by the sleeve's value share (holdings without a stored vol drop the leg — never zero) · the concentration haircut is a STATED PROXY: fewer than 5 names in a sleeve ⇒ 5pp per missing name, capped 20pp, optionally scaled by the copula engine's measured tail-dependence λ_U (the flat 5pp proxy is exactly the λ_U = 0.5 world) · ADV cap: 5% of one day's average traded value as a % of the corpus · flags: OVER_CONCENTRATED (current > 1.25 × band), CAPACITY_BREACH, SIP_CAPACITY_TIGHT/ILLIQUID (under 12/1 months of the SIP absorbable) · the rebalance delta is shown with its cost — a READING, never a trade instruction. (The old edge-cap leg was removed with a sizing formula per the owner's investor whitelist — AGENTS.md R0-a.)",
        },
        {
          key: "constitution-guardrails",
          title: "Constitution Guardrails (Sankalp Wave 4, W4.3 — visibility-only)",
          rules: "The owner's constitution evaluated live: max position % and max sector % per BREACH (> the ceiling) and NEAR (within 2pp) · the cash floor · the DEEPEST triggered drawdown rung · percentages computed only over VALUED positions (an unvalued holding never fabricates a weight) · VISIBILITY-ONLY (Rule 9): nothing is ever auto-trimmed, auto-sold or auto-rebalanced — the constitution is the owner's document; the engine holds up the mirror.",
        },
        {
          key: "indian-tax",
          title: "The Indian Equity Tax Layer (Sankalp Wave 4, W4.6 — the versioned table + the ₹1.25L harvest)",
          rules: "THE LAW AS DATA: the post-2024-07-23 regime (LTCG 12.5% beyond ₹1.25L/FY, STCG 20%, long-term ≥ 12 months) and the 2018 regime (10%/₹1L/15%), each row dated and picked by the lot's SALE DATE · the tax-lot ledger: holdings as lots with long-term classification (holding months ≥ the regime's threshold) and unrealized gains at live prices · the harvest: fill the current FY's remaining exemption head-room with long-term gains, greedy by largest gain that fits; the SAME exposure assumed re-bought immediately (a tax event, not a view change); the round-trip cost (the trade-cost engine's 0.393%) subtracted from the saving; loss set-off/carry-forward NOT modeled (conservative); partial-lot mechanics named honestly when the head-room is smaller than every lot · the FY label: April–March (October 2026 → FY2026-27) · never advice.",
        },
        {
          key: "india-vix",
          title: "India VIX Percentile (Sankalp Wave 3, W3.1)",
          rules: "The latest ^INDIAVIX level placed inside its OWN stored history: percentile = the share of observations strictly below (≥ 20 required) · zones CALM ≤ 25th · NORMAL 25–75th · ELEVATED 75–90th · PANIC > 90th · the zone notes are HISTORY framing (complacency / panic — historically volatile both ways), never a forward signal · < 20 observations or no level → percentile and zone unsaid · the series: Yahoo chart ^INDIAVIX 5y daily → MarketIndicatorPoint 'INDIA_VIX' (upsert — an index level may be restated), manual-first via FETCH ALL + the auto-fetch-gated 21:00 pass.",
        },
        {
          key: "market-breadth",
          title: "Market Breadth Atlas (Sankalp Wave 3, W3.2)",
          rules: "Participation, not level — computed from ALREADY-STORED prices (zero new fetching): advance/decline over the trailing 20 observations · % above own 50/200 DMA (the denominator is the tickers that HAVE the leg — never zero-filled) · new 52w highs/lows at/within 2% of the stored extreme (≥ 253 closes) · the 0–100 composite = a plain average of the AVAILABLE legs (A/D share, %above50, %above200, net-new-highs share clamped [0,1]; a missing leg drops out, never counts zero) · zones FROZEN < 25 · WEAK < 40 · NEUTRAL < 60 · BROAD < 80 · EUPHORIC · persisted daily to MarketBreadthRow (first-observation-wins) by the 21:00 pass's LOCAL stage — ungated, the pit-freeze reasoning (the stored row is the record of what the terminal knew that day) · NIFTYBEES excluded (a benchmark instrument, not a constituent).",
        },
        {
          key: "delivery-analysis",
          title: "Delivery-Percentage Reading (Sankalp Wave 3, W3.3)",
          rules: "NSE's full bhavcopy DELIV_QTY per scrip, placed inside the scrip's OWN stored history: percentile of the latest delivery % (≥ 10 observations) qualified by the day's price direction — ≥ 75th + rising = ACCUMULATION-LEANING · ≥ 75th + falling = DISTRIBUTION-LEANING · ≤ 10th + rising = FROTH (intraday churn) · else NEUTRAL; direction unknown → direction-agnostic and honestly labelled · NSE blank columns stored null, never guessed · the cross-section leg (regime v2): the MEDIAN scrip's own-history percentile · fetched from NSE archives (sec_bhavdata_full, EQ/BE/BZ series) — manual-first, honest degrade when the exchange refuses.",
        },
        {
          key: "deployment-scheduler",
          title: "Deployment Scheduler (Sankalp Wave 3, W3.5 — advisory-only)",
          rules: "The staggered tranche plan for a fresh amount (the goal's current SIP by default): spreading entries across weeks reduces the VARIANCE of the entry price without changing its expected value · ONE stated policy: BASE 4 weekly tranches ~25% · FEAR_SPREAD 8 tranches (VIX ELEVATED/PANIC or breadth FROZEN/WEAK — fear beats froth when mixed) · FROTH_SLOW 6 tranches (VIX CALM + breadth BROAD/EUPHORIC) · the flow/G-sec regime tilt shifts tranche SIZES by a ±15pp front-load/back-load slope (tilt clamped ±3 first; sums EXACTLY 100 — the last tranche absorbs the floating dust) · ADVISORY-ONLY (Rule 9): a plan preview with the policy in plain language, never a signal, never auto-executed, never advice.",
        },
        {
          key: "seasonality",
          title: "Seasonality Atlas with the Multiple-Testing Guard (Sankalp Wave 3, W3.6)",
          rules: "Month-of-year returns over a stored monthly series (NIFTY_50 month-end anchors) · per month: mean, t = mean/(sd/√n), two-sided p — the constant-series guard: sd = 0 is PERFECT information (t = ±∞ for a non-zero mean, exactly 0 for a zero mean) · ≥ MIN_MONTH_OBS (8) observations or the mean stays unsaid · the Benjamini–Hochberg step-up FDR gate at q = 0.10 across the tested months (the house FDR math — the same convention as the self-learning-weights gate): survivors labelled significant with their adjusted q-value, everything else labelled NOT DISTINGUISHABLE FROM NOISE — the means still show (honesty), the LABEL is what the gate decides · a significant month is a historical statement, never a forward promise · ≥ 24 monthly anchors required or the whole atlas abstains.",
        },
        {
          key: "goal-fit",
          title: "Sankalp GoalFit (Wave 2, W2.1+W2.4+W2.5 — the mission-ranked universe)",
          rules: "P(pace) = the probability a name's STORED Monte-Carlo distribution compounds ≥ the goal's required pace — survivor-curve interpolation over the seven stored points (P(≥0) = 100 − loss, P(≥15/25/43) = the stored threshold probabilities, P(≥p10/p50/p90) = 90/50/10), sorted with near-duplicates resolved to the definitional percentile point and seed-noise monotonicity repaired by a running minimum (documented, never silent); linear edge extrapolation clamped to [0,100] and FLAGGED 'extrap' · pace band = required ± 4pp on the GEOMETRIC pace (the p50 median compound — Law 1: arithmetic drift minus variance drag is what actually compounds; drag = base − p50, surfaced) · five rungs WELL_BELOW (< r−8) / BELOW (< r−4) / IN_BAND (≤ r+4) / ABOVE (≤ r+8) / WELL_ABOVE · ADV capacity: the position-sizing engine's 5%-of-ADV liquidity cap restated as months of the goal's current SIP one day's average volume absorbs (OK ≥ 12 · TIGHT < 12 · ILLIQUID < 1 · UNKNOWN without stored volume/price history) · after-tax CAGR = (gross − 12.5% × gains)^(1/n) − 1 on the ₹1 base (post-2024 LTCG; NO ₹1.25L/FY exemption assumed — conservative; losses carry no set-off; W4.6 versions the tax table) · HARD GATES OVERRIDE ALL OF IT on the Sankalp list: a gated name ranks below every clean name, always — the plan's exit test, enforced in the route's sort, never inside the math · funds carry the same question through fund-scenario-mc's goalPaceAnnualPct (successProbPct = P(the fund's futures keep pace with the program on the ₹1L / ₹10k-SIP standard basis), wired from the goal profile) · null-honest: no stored distribution or no required pace → the fit abstains with the reason, never a guess. goalFitSelfTest() runs in the app-wide formula audit.",
        },
        {
          key: "regime-calibration",
          title: "Regime-Conditional Calibration (Sankalp Wave 1, W1.4)",
          rules: "The probabilities made regime-aware, as a READING (never applied to live predictions): matured (prediction, checkpoint) pairs are labelled with the market regime AT PREDICTION TIME (assessMarketRegime + regimeLabelOf over stored FII/DII + G-sec history — the ONE definitions), then bucketed by regime. Per bucket: n, mean implied P(up) — the SAME p_up the pooled reliability diagram grades (half-width = the stored band's (bull − bear)/2 else the confidence tier's nominal annual band; p = Φ(base ÷ half-width) — ONE definition via reliabilityHalfWidthPct) — the observed up-rate, the signed gap (pp), the Brier score the regime hides, and a verdict: IMMATURE below 10 pairs (REGIME_CALIBRATION_MIN_SAMPLES), CALIBRATED within ±8pp (REGIME_CALIBRATION_GAP_PP ≈ half a reliability band), OPTIMISTIC/PESSIMISTIC beyond. A 65% bull-regime up-rate and a 40% bear-regime up-rate are ONE miscalibrated pooled number; this table separates them. Null-honest with no labeled pairs; the same pass also grades the checkpoints at 3/6/12/24 months (W1.3 — rows younger than the rung stay pending).",
        },
        {
          key: "compounder",
          title: "Saurabh Mukherjea Compounder profile",
          rules: "CP-1 growth CAGRs & consistency · CP-2 capital efficiency (ROCE level & trend vs own 10Y, ROIC) · CP-3 FCF conversion · CP-4 leverage & debt-vs-EBITDA trajectory · CP-5 margin trend vs own history · CP-6 reinvestment runway via Implied growth = Reinvestment Rate × ROIC",
        },
        {
          key: "financial-strength",
          title: "Financial Strength",
          rules: "FS-1 current ratio · FS-2 quick ratio · FS-3 D/E · FS-4 net debt/EBITDA · FS-5 interest coverage · FS-6 debt/FCF · FS-7 CFO/debt — financials: inapplicable ratios are N/A with stated reasons and the group verdict becomes NOT ASSESSABLE (FINANCIAL).",
        },
        {
          key: "earnings-quality",
          title: "Earnings Quality",
          rules: "EQ-1 CFO/PAT · EQ-2 FCF/PAT · EQ-3 receivables vs revenue growth (pp) · EQ-4 inventory vs revenue growth · EQ-5 shares CAGR (dilution) · EQ-6 other income/PBT · EQ-7 exceptional items/PBT. Abnormal relationships are flagged with the exact numbers.",
        },
        {
          key: "profitability",
          title: "Profitability (1Y/3Y/5Y/10Y + every year)",
          rules: "PR-1..4 ROE/ROCE/ROIC/ROA vs thresholds; PR-5..9 gross/EBITDA/EBIT/net/FCF margins vs a STABILITY test (latest ≥ 0.8 × own 10Y average) because absolute margin levels are sector-dependent. Verdicts never use averages alone.",
        },
        {
          key: "growth",
          title: "Growth (3Y/5Y/10Y + consistency)",
          rules: "GR-1..5 Revenue/EPS/PAT/EBITDA/FCF geometric CAGRs (undefined for negative endpoints — reported unavailable) · GR-6 year-by-year consistency (share of years with positive revenue growth).",
        },
        {
          key: "valuation",
          title: "Valuation vs bound / history / sector / peers",
          rules: "V-1 P/E bound · V-2 forward P/E only where reliable estimates exist (none in dataset — labelled, not fabricated) · V-3 vs own 5Y median · V-4 vs sector median · V-5 P/B (lender lens) · V-6 EV/EBITDA · V-7 EV/EBIT · V-8 P/FCF · V-9 FCF yield · V-10 earnings yield (the bond comparison) · V-11 PEG where appropriate.",
        },
        {
          key: "peter-lynch",
          title: "Peter Lynch Rules (34 checks + 203 principles + 0–100 score)",
          rules: "Peter Lynch AI_Structured.json (339 items: ST 59 · LT 194 · MF 49 · SW 37 — the app's stock-dossier scope is the Long-term slice, ids 60..253 minus the misattributed id 92 removed by the online cross-check). The 34 measurable checks (Long-term scope, JSON-verbatim ids): the six-category classifier on the doc's own bands (slow grower 2–4%, stalwart 10–12%, fast grower 20–25%) · category P/E norms (utility 7–9, stalwart 10–14, fast grower 14–20) · the fair-value P/E = growth rate (½g very positive, 2g very negative) · (growth + dividend yield) ÷ P/E ≥ 2 with the doc's 1.5/fabulous-3 worked examples · the 25% growth ceiling · the 40× required-earnings capacity · net cash per share (the Ford worked example) · the 75/25 balance-sheet standard · the 10-to-1 cash-flow ratio · the inventory rule · insiders buying via ctx · institutions < 50% pile-in line · the S&L scorecard (E/A ≥ 7.5, NPA < 2%, P/E 7–8) · the per-category sell rules (the stalwart 30–50% extension test, the fast-grower P/E-30 trigger). The 159 legacy principles carry the rest of the Long-term canon — the bear-market statistics, the cocktail-party theory, the mirror test — every number preserved; the 2026-12-06 two-book merge adds 44 more (Peter Lynch LONG TERM INVEST AI.json — One Up on Wall Street 1989 + Beating the Street 1993: the overseas rule, the opera/rearview/autobahn principles, the bond-yield-switch rule, pent-up demand units, the New Horizons gauge, dollar-cost averaging, the wish list, the year-end review, the minutes-only annual-report drill, art+science+legwork, the Texas-Air/falling-knife/envy/margin mistakes, ALL TWELVE silliest sayings, the five fund tactics and the book's six own checklists — every crosscheck decision recorded in lt-books-canon.ts). Score = soft-banded; DATA GAPs abstain; principles displayed, never scored.",
        },
        {
          key: "joel-greenblatt",
          title: "Joel Greenblatt — the Magic Formula (4 checks + 375 principles, 0–100 score)",
          rules: "Joel Greenblatt AI_Structured.json + JOEL GREENBLATT SHORT TERM INVEST AI.json — 375 items in the whitelisted categories: the 366-item Short-term slice (the 36 legacy merger-arbitrage/special-situations items ST-RULE-01..19, ST-FORMULA-01..10, ST-STRATEGY-01..07 plus the 330-item GB-001..330 three-book extraction — Stock Market Genius 1997, The Little Book 2005, The Big Secret 2011 — merged by the owner's 2026-12-05 order: displayed as book wisdom here, while the measurable ST side runs as signals in the Short-term view via shortterm-greenblatt-rules.ts + the shortterm AI rulebook deep read) plus the 9-item Magic Formula Long-term slice from The Little Book That Beats the Market (LT-FORMULA-05/06/07/08/11, LT-STRATEGY-01..04 — online-verified), the LT items added by the owner's 2026-12-02 'find more important usable rules' order. The 4 MEASURED checks: LT-FORMULA-11 the screen gates (market-cap liquidity floor — the terminal's ₹100 Cr universe floor as the app anchor; financial and utility companies EXCLUDED before any leg, honest EXCLUDED verdict); LT-FORMULA-05+07 the earnings yield = EBIT ÷ (market cap + total debt − cash) against the LIVE 10-year G-sec yield passed through the analytics opts (the book's writing-time benchmark was ≈6% — the terminal never uses a stale 6%); LT-FORMULA-06 the return on capital = EBIT ÷ (net working capital + net fixed assets) against the terminal's 15% India cost-of-capital anchor (labelled proxy: short-term interest-bearing debt is not split out of current liabilities, so the capital base can read slightly small); LT-FORMULA-08 the combined cheap-AND-good read (the single-stock analogue of the cross-universe rank). Score = soft-banded (minApplicable 3); verdict bands MAGIC FORMULA BUY ZONE (≥75) / WATCHLIST (≥55) / OUTSIDE; the row joins the master consensus as the third Long-term voice (id greenblatt-magic).",
        },
        {
          key: "investor-rules-consensus",
          title: "Investor Rules Consensus (per-master + combined)",
          rules: "Every LONG-TERM master's rule set keeps its OWN 0–100 score (Saurabh Mukherjea, Peter Lynch, Joel Greenblatt's Magic Formula — the owner's whitelist, each measured against their AI_Structured.json slices). The combined consensus = evidence-weighted mean of the masters that scored, then Bayesian-shrunk toward the neutral 50 (a thin crowd never reads as conviction); abstainers never lower it; fewer than 2 scored masters → null (withheld, never guessed). The Greenblatt Magic Formula row joins the consensus since the 2026-12-02 order and abstains on financial and utility companies by its own screen gates; Mark Minervini reads the swing board (Swing — Minervini) and Monika Halan grades funds (Funds — Halan, in the mutual-fund views).",
        },
        {
          key: "forward-prediction-v5",
          title: "Forward prediction — factor stack & weights",
          rules: "Annual drift = fundamentals blend (earnings CAGR 60% + revenue CAGR 40%, clamped [−25, +35]; the analyst-consensus next-FY EPS growth anchors 40% of the growth base when stored, FY+2 averaged in when filled) + Defensive Strength score tilt ((score−50)/50 × 6) + BQ tilt (× 4) + order momentum (× 0.5, capped [−10, +15]) + score trend (× 0.1, capped ±5) + valuation mean-reversion (gap × 0.5 over 24m, capped ±12) + technical momentum (capped ±5, entry timing only) + insider net buying (capped ±4) + corporate-actions net tilt (capped ±2%/yr — buybacks count full value, dividends at half weight, rights issues at −½× as capital RAISED from shareholders, bonus/split neutral; measured vs market cap over the last 6 months from the corporate-actions tracker) + investor-rules consensus ((score−50)/50 × 5) + analyst revision momentum (capped ±2%/yr, estimate up/down revisions) + market regime (capped ±3%/yr — FII/DII flow window + 10Y G-sec direction + repo/CPI/Brent/USDINR macro legs; W1 registry 1.0.49 adds the S&P 500 global risk-appetite leg (±5% 30d gate; RISK-OFF −0.5, double RISK-ON +0.25 — when the world de-risks, FIIs sell India first) and the 2s10s curve leg (STEEP ≥ +1.0pp +0.25 / FLAT-INVERTED ≤ +0.25pp −0.5 — the bank-NIM cycle channel)) + exchange surveillance penalty ([−3, 0] — ASM/GSM margin restrictions, never a tailwind) + momentum score ((score−50)/50 × 4, capped ±4 — 12-1 momentum + relative strength + 52w-high proximity + volume confirmation) + news sentiment (capped ±3%/yr — LLM-scored stored announcements, FRESH ≤30d snapshots only, labelled an ESTIMATE) + institutional-ownership trend (capped ±2%/yr — FII+DII percentage-point change over the latest quarterly shareholding filings, v4.22.0) + credit-rating action (downgrade −2 / upgrade +1, capped [−2, +1] — penalty-first, v4.22.0). W1 (registry 1.0.49, the B3 wiring): four new OPTIONAL market/flow terms — the INDIA VIX regime (the percentile-of-own-history zone, Rule 8.3-legal: ELEVATED cools the drift −0.75%/yr and PANIC −1.5%/yr, one-sided — g ≈ μ − σ²/2, a calm tape is never a boost; the SAME zone widens the readout's band ×1.15/×1.30 under the 60%/yr cap), the DELIVERY-% verdict (ACCUMULATION-LEANING +1.0 / DISTRIBUTION-LEANING −1.0 / FROTH −1.5, capped [−1.5, +1.0], a fast-flow member of the ±8%/yr group cap), the SEASONALITY tilt (the current month's measured mean HALVED, capped ±1, gated by the seasonality atlas's Benjamini–Hochberg FDR gate at q = 0.10 — a non-surviving month is never a number; a fast-signal group member) and the 2s10s CURVE sector tilt (banks/NBFCs only: spread ≥ +1.0pp → +0.5%/yr NIM tailwind, ≤ +0.25pp → −0.5%/yr squeeze, capped ±0.75 — the fund-short/lend-long margin cycle; non-financial names get no row by design). Each its own visible factor row; absent → byte-identical output. W1 (registry 1.0.45, 2026-10-22): two more learned corrections land AFTER the drift sum and BEFORE the tripwire lock — the STACKED-ENSEMBLE level correction (stackedLevelCorrectionPct: the NNLS method stack's crowd-blended 12-month call vs the engine's own, quarter-weighted and capped ±5%/yr, a labelled adjustment line like the bias correction; only when the ledger carries ≥ 2 same-horizon methods with ≥ 4 aligned matured rows each) and the REGIME-CONDITIONAL SHRINK (regimeConditionalShrinkPct: the ledger's measured direction hit-rate for predictions made in the CURRENT regime — below coin-flip at the ≥ 5-sample floor shrinks the whole drift's conviction toward zero, penalty-only, capped ≤ 25%, never a boost; a visible factor row). Both absent → byte-identical output. Upcoming results within 21 days add an EVENT-RISK note (shown, never scored — the PEAD engine anchors post-results drifts separately). Confidence tiers: ≥5 of the 17 driver inputs HIGH (±15%/yr bands), ≥3 MEDIUM (±18%), else LOW (±24%); bands scale with √time. The swing board (the Brain card) carries the same discipline's CONTEXT (W1 plan 4.14): every setup rides the VIX-regime gate (PANIC = stand-aside note — 2×ATR stops blow out in panic vol; ELEVATED = smaller-tranche caution), the delivery-% confirmation (ACCUMULATION confirms, FROTH/DISTRIBUTION caution) and the event-day expected-move panel (the app's OWN measured per-kind 7-day base rates, n ≥ 3 to be said at all) — the trade parameters are NEVER touched by context.",
        },
        {
          key: "fat-tail-drawdown",
          title: "Fat-Tail Drawdown — the stationary block bootstrap + the POT/GPD tail (Sankalp V2 Wave B, M1)",
          rules: "What a lognormal band understates, this engine states: (1) blockBootstrapDrawdowns — the STATIONARY block bootstrap (geometric block lengths, mean block 20 days) over a stored return series; each seeded mulberry32 synthetic path's max drawdown collected into the empirical distribution {p50, p90, p99, worst} — deterministic (the same seed re-verifies by hand), percentiles on the MAGNITUDE (a drawdown distribution's p99 is the deep tail — the direction inverts for negative quantities); (2) evtTailQuantile — the peaks-over-threshold GPD tail, method-of-moments fit (ξ = 0.5(1 − m²/s²), β = 0.5m(m²/s² + 1)) over the worst-10% exceedances, abstaining below 10 exceedances and on degenerate tails; (3) drawdownReading — the one-line comparison naming the lognormal band's understatement in plain words. The stated floor: resampling cannot exceed the input's own worst path — the extension beyond it belongs to EVT; neither invents a crash without precedent in the data.",
        },
        {
          key: "goal-error-bars",
          title: "Goal Error Bars — P(goal) under the model's own realized misses (Sankalp V2 Wave B, M2)",
          rules: "The headline P(goal) rides the assumed pace as if the model's error were zero; this engine shifts the pace by the REALIZED 12-month error quantiles (empirical, linear interpolation between order statistics — never a fitted normal) and re-reads P(goal) through a PLUGGABLE pAt (the goal engine's own band probability — ONE rail, never duplicated): pBase / pOptimistic(q10) / pMedian(q50) / pPessimistic(q90), the pessimistic arm named 'the number a 40-year plan must survive'. The abstention is load-bearing: fewer than 8 matured errors ⇒ no band, the base number stands alone with its limitation named; null ledger entries are dropped, never zero-filled.",
        },
        {
          key: "valuation-tranches",
          title: "Valuation Tranches — the PE-percentile deployment rule (Sankalp V2 Wave B, M3)",
          rules: "The ONE market-timing decision the goal system allows itself — a RULE stated before the fact, not a prediction: the month's SIP tranche scales by where the NIFTY 50 PE sits in its OWN accumulated percentile history (midrank — ties split, never inflate): ≤ 20th percentile CHEAP ×1.25 (fear is paid for, the reserve spends) · 20th–80th NEUTRAL ×1.00 (the cadence, undistorted) · > 80th RICH ×0.75 (the withheld amount accumulates as the governor's cash reserve). The withheld/extra money NEVER leaves the plan. THE YOUNG-SERIES REFUSAL: below 30 accumulated observations the rule REFUSES to move the tranche — a percentile of a young series is a guess dressed as a statistic; the historical-evidence question goes to the champion-challenger gate when the series matures.",
        },
        {
          key: "expected-return-surface",
          title: "Expected-Return Surface — the one blended CAGR per candidate (Sankalp V2 Wave B, M4)",
          rules: "The Brain's canonical input: the confidence-weighted blend of the views that reported (fundamental · analyst · momentum, each with its own conviction 0–1, normalized across reporters; a zero-confidence view abstains, never crashes the weights) — shrinkage through confidence alone: a view's weight IS its conviction, there is no market-portfolio prior in the math. The regime tilt is a clamped ±3pp context nudge, never the driver. The INTERVAL is the views' own weighted standard deviation, widened to the ±6pp minimum humility load when only one view reported (a number computed from one opinion is not a fact). Abstaining views are NAMED in every note; every view abstaining ⇒ the surface refuses to guess and the candidate cannot enter the optimizer.",
        },
        {
          key: "rebalancing-policy",
          title: "Rebalancing Policy — the band, the drift order, the tax-aware sequencing (Sankalp V2 Wave B, M5)",
          rules: "The ±25%-of-target no-trade band (a 10% target moves only outside [7.5%, 12.5%] — the band absorbs noise so the churn cost stays dead) · the ordering: LARGEST DRIFT first (the portfolio's biggest distortion is fixed first), ties broken LONG-TERM-first (the ≥12-month lot's 12.5% LTCG moves before the 20% STCG lot — the cheaper tax step first, stated in every step's note) · the cash-floor veto: a top-up that would breach the governor's floor is SKIPPED with a named note (the governor outranks symmetry). Positions inside the band are named as the quiet majority; a null target is out of scope (never a guessed target). A READING, not an order — the switch engine owns the buy/sell arithmetic, this engine owns the sequencing discipline.",
        },
        {
          key: "recency-ensemble",
          title: "Recency Ensemble — accuracy × decay over the methods' realized records (Sankalp V2 Wave B, M6)",
          rules: "weight ∝ exp(−ln2/half-life × age) × 1/(|error| + ε): the ACCURACY dimension (a 2pp miss outweighs an 8pp miss three to one) times the RECENCY dimension (a 6-month-old observation carries half weight at the 6-month half-life — markets change, stale evidence decays, stated). Multiple observations per method aggregate recency-weighted WITHIN the method (a method is one voice, however often it spoke). The ε = 1pp accuracy floor keeps a perfect print from infinite trust. The abstention: fewer than 2 reporting methods ⇒ no blend (a one-voice blend is consensus costume, never consensus); null errors abstain and are named.",
        },
        {
          key: "brain-optimizer",
          title: "Brain Optimizer — the constitution-constrained monthly fill (Sankalp V2 Wave C, C2 + C6)",
          rules: "The Brain's core: score = expectedCagrPct − 0.25 × |tailP99| (a 40-year plan pays for tail depth); the fill is a DETERMINISTIC greedy by score with stated tie-breaks (shallower tail first, then symbol) — never a hidden numerical solver, the owner can re-derive the output by hand. The caps as math: a single position ≤ 10% of the corpus (a CORE index fund ≤ 25% — an index IS the diversification), a sector ≤ 25%, the swing sleeve ≤ 10%, the sleeve budgets CORE 50–60% / SATELLITE 30–40% with the un-filled remainder the governor's cash reserve; thin liquidity (< 12 months of the goal's SIP per day's volume) ⇒ half weight, named; every refusal carries its reason. The deployed blend = Σ(weight × expectedCagrPct) / Σ(weight) — the expected CAGR of the corpus actually deployed; the SCORE ranks the fill, the blend reports the deployment (fixed in the Task-20 live review: the first live card had blended the score, folding the tail penalty into a number labelled as CAGR). C6's gradeCall: the 6/12/24-month outcome + the NIFTY_50_TRI excess, nearest-on/before closes with the 45-day maturity grace — a partial window is never graded as a return.",
        },
        {
          key: "swing-setup",
          title: "Swing Setup — the time-boxed short-term discipline (Sankalp V2 Wave C, C4)",
          rules: "A swing trade is NOT a smaller investment — it is a different contract: time-boxed, with a PREDEFINED exit, sized to its own risk. Over stored daily closes: the trend (the 20/50 SMA stack), the setup (PULLBACK_TO_SUPPORT = an UP trend + RSI(14) < 45 + price within 1.5% of the 50-SMA; DIVERGENCE = price's lower low with RSI's higher low over the last 10 bars, hand-checkable), and the exact parameters — entry ±0.5 ATR, stop 2 ATR, target 2R — the exit defined BEFORE the entry, always. Honest refusals: < 60 bars ⇒ the not-enough-history note; a setup without a computable ATR ⇒ the parameters are NOT emitted (a setup without a stop is not a trade); no lined-up legs ⇒ NO_SETUP (the sleeve stays in cash — the discipline IS the edge). Rule 9 rides every output: a READING, never a signal; the sleeve is capped at 10% by the optimizer.",
        },
        {
          key: "cost-of-debt",
          title: "Cost of Debt — the effective interest rate + the credit-cycle direction (investor-review lane 3b, 2026-11-06)",
          rules: "WHAT THE COMPANY ACTUALLY PAYS for its borrowings, from the terminal's OWN stored fundamentals (zero fetching): effectiveInterestRatePct = interestExpense ÷ AVERAGE debt ((prior-year closing totalDebt + current closing totalDebt) ÷ 2 — the documented house approximation across gaps, the same prev convention roce/roe use); the single-year fallback (no prior debt disclosed) divides by this year's closing debt and NAMES the basis — never silent. The band [0, 25]%: an all-in borrowing cost above 25% is a data error until proven otherwise — REJECTED with its band, never clamped. The honest abstentions: no debt serviced ⇒ null with the debt-free note (an undefined rate is not a zero); interest paid with debt undisclosed ⇒ the DATA GAP note (never a guessed denominator). costOfDebtReading adds the trend: the two most recent COMPUTED rates compared — RISING / FALLING beyond ±30bp, STABLE inside it, ONE-YEAR when no prior computed rate exists (a missing year is a missing comparison, never bridged). The per-FY column rides computeYearlySeries into the dossier Debt & Coverage card. The bond-market half of lane 3 (the credit-cycle context) rides the sector-index allow-list: Nifty Corporate Bond Index + Nifty 10 Yr Benchmark G-Sec — price index LEVELS from the same free ind_close_all file, never labelled yields. Every formula null-honest, hand-derived fixtures in tests/engine/cost-of-debt.test.ts.",
        },
      ],
      thresholds: DEFAULT_RULE_CONFIG,
    },
    dataRules: {
      source: "Live import — Screener.in statements + Yahoo Finance quotes (auto-import engine, verified provenance per company); seed-era illustrative rows only as a labelled fallback where live import is not yet available.",
      financialYear: "Indian fiscal year FYxxxx ending March 31 (e.g. FY2024 = Apr 2023–Mar 2024); a minority of companies report Dec-FY — their latest real year is shown honestly.",
      reportingDate: "Per-row date the results were filed/published (from the source page; not fabricated).",
      freshness: "Live data refreshed by the master daily auto-update pass (18:45 IST) plus the auto-import pilot's staleness sweep; prices re-quoted continuously during market hours. Every company page shows its own provenance block.",
      missingData: "Null = not available. The engine never estimates missing inputs; affected metrics are shown as 'Data unavailable' and excluded from scores (weights are renormalised, and every such exclusion is listed).",
      units: "₹ crore unless stated. Percentages are plain numbers. Shares in crore.",
      verification: "Before acting on any conclusion, verify against primary sources: company annual reports, NSE/BSE filings, and credit-rating rationales.",
    },
    formulas: [
      { name: "CAGR (3/5/10Y)", formula: "(end/start)^(1/years) − 1", notes: "Geometric. Undefined for non-positive endpoints (shown as unavailable). Baseline year matched within ±1 year of the target window." },
      { name: "Revenue growth (YoY)", formula: "(rev_t / rev_{t−1}) − 1", notes: "Used per-year in the Saurabh Mukherjea test; never averaged." },
      { name: "ROCE", formula: "EBIT ÷ average capital employed; capital employed = total debt + equity", notes: "Average of opening and closing balances. Not used for banks/NBFCs (interest is their raw material)." },
      { name: "ROE", formula: "PAT ÷ average net worth", notes: "Average of opening and closing equity. Primary return metric for financial companies." },
      { name: "ROIC", formula: "EBIT × (1 − effective tax) ÷ average invested capital; invested capital = equity + debt − cash", notes: "Effective tax from the year's tax/PBT, bounded 0–50%, default 25%." },
      { name: "EBITDA margin / EBIT margin / Net margin", formula: "EBITDA (or EBIT, PAT) ÷ revenue", notes: "—." },
      { name: "CFO/PAT", formula: "Operating cash flow ÷ profit after tax", notes: "Accrual-quality lens; healthy range 0.8–1.3×." },
      { name: "Debt/Equity", formula: "Total borrowings ÷ net worth", notes: "Not meaningful for banks/NBFCs." },
      { name: "Net debt/EBITDA", formula: "(Total debt − cash) ÷ EBITDA", notes: "Not meaningful for financials." },
      { name: "Interest coverage", formula: "EBIT ÷ finance cost", notes: "Not meaningful for financials (interest is cost of raw material)." },
      { name: "P/E", formula: "Market cap ÷ PAT (latest FY; 3-yr normalised for cyclicals)", notes: "Negative/absent earnings → unavailable." },
      { name: "EV/EBITDA", formula: "(Market cap + total debt − cash) ÷ EBITDA", notes: "Financials excluded." },
      { name: "P/FCF · FCF yield", formula: "Market cap ÷ FCF · FCF ÷ market cap", notes: "FCF = CFO − capex. Financials excluded." },
      { name: "P/B", formula: "Market cap ÷ net worth", notes: "Primary lender multiple." },
      { name: "Intrinsic value (industrials)", formula: "IV = OE × (1+g)/(r−g); OE = 3-yr avg FCF (or 3-yr avg PAT); g = min(½ × 10-yr revenue CAGR, 7%); r = 12.5%", notes: "Gordon-style earnings-power model. Range = IV ±20%. Margin of safety capped at ±80%." },
      { name: "Intrinsic value (financials)", formula: "Justified P/B = (ROE₅ − g)/(r − g), floor 0.5×; IV = net worth × justified P/B", notes: "g = min(½ × 10-yr revenue CAGR, 8%), r = 12.5%." },
      { name: "Margin of safety", formula: "(IV − market cap) ÷ IV", notes: "Positive = price below estimate. A thinking aid, not a buy signal." },
      { name: "Dividend payout", formula: "DPS × shares ÷ PAT", notes: "Null in loss years." },
      { name: "Working capital days", formula: "DSO + DIO = (receivables/revenue + inventory/(revenue−EBITDA)) × 365", notes: "Approximate operating cycle." },
      { name: "Dilution", formula: "Share-count CAGR over N years", notes: "Flags persistent issuance (survival or ESOP-led)." },
    ],
    scores: {
      coffeeCan: {
        thresholds: "Each of the last 10 fiscal years INDEPENDENTLY: revenue growth ≥ 10% AND ROCE ≥ 15% (ROE ≥ 15% for financials).",
        status: "PASS = 10/10 testable years pass · NEAR PASS = 7–9 · FAIL ≤ 6 · INSUFFICIENT DATA < 5 testable years.",
        rule: "10-year averages are never used — each year must clear the bar on its own.",
      },
      intelligentInvestor: {
        weights: "Financial strength 25 · Earnings stability 20 · Balance-sheet quality 10 · Cash generation 15 · Valuation & margin of safety 20 · Dividend history 10 (redistributed when irrelevant)",
        philosophy: "Defensive lens: safety and durability first — the app's own 0–100 Defensive Strength composite (no master attribution). A high score is not a buy signal; a low score is a warning.",
      },
      businessQuality: {
        weights: "Growth durability 20 · ROCE/ROIC 20 · Cash-flow quality 15 · Balance-sheet strength 15 · Margin stability 10 · Competitive advantage 10 · Management & capital allocation 10",
        philosophy: "Measures the BUSINESS, not the price. A great score at a rich price is a hold judgment, not a buy.",
      },
      redFlags: {
        wording: "Every flag reads 'Potential Risk — Requires Investigation'. The engine never alleges fraud; it surfaces patterns for primary-source verification.",
        rules: "14 detectors: debt growth vs revenue, receivables vs sales, inventory build-up, CFO<PAT streaks, dilution, promoter pledge, falling ROCE, falling margins, exceptional items, other income, auditor changes/qualifications, related-party transactions, negative FCF streaks, rapid goodwill growth.",
      },
    },
    industryAdjustments: [
      { group: "Financial (banks/NBFC)", treatment: "ROE and P/B replace ROCE/EV-EBITDA metrics; leverage is the business model, not a flag. Cash generation scored on payout capacity." },
      { group: "Cyclical (materials, autos, capital goods)", treatment: "Valuation on 3-year normalised earnings with a conservative multiple band; peak-cycle profitability is deliberately not rewarded." },
      { group: "Consumer compounds", treatment: "Quality premium allowed within a defined band (18–45× P/E) — premium prices only for proven reinvestment runways." },
      { group: "Standard", treatment: "Conventional bands with sector-median context." },
    ],

    part2: {
      relativeValuation: {
        currentVsHistory: "Current P/E (cyclicals: on 3-yr normalised earnings) vs the MEDIAN of the company's own 5-year and 10-year historical P/E (histPe rows, ≥3 observations required). Lenders: P/B vs own P/B history. Peer table = same-sector companies, multiples computed identically.",
        interpretation: "A premium is only defensible with a quality case; a discount is only a bargain with a reason. Premium/discount is stated, never advised.",
      },
      dcf: {
        industrial: "Revenue_t = Rev₀ × (1+g)^t → EBIT = margin × revenue → NOPAT = EBIT × (1−tax) → FCF = NOPAT × (1−reinvestment); EV = Σ PV(FCF) + PV[FCF_N × (1+gT)/(WACC−gT)]; Equity = EV − net debt; per share = Equity ÷ shares.",
        lender: "Residual-income model: ROE* = growth ÷ retention (identity g = ROE × retention); Book_t = Book_{t−1} × (1+g); RI_t = (ROE* − r) × Book_{t−1}; Equity = Book₀ + Σ PV(RI) + PV(RI_N × (1+gT)/(r−gT)). FCF-DCF is meaningless for banks — stated, not silent.",
        defaults: "Growth anchored on 5-yr CAGR clamped 2–16%; margin latest (3-yr normalised for cyclicals); tax = latest effective; reinvestment = growth ÷ ROIC (plowback rule) or 1−payout for lenders; discount rate 11.5–13.5% by size; terminal growth 4% (nominal-GDP proxy).",
        scenarios: "Bear = growth −4pp, margins ×0.85, gT 3% · Base = defaults · Bull = growth +3pp, margins ×1.1, gT 4.5%. Every input is user-adjustable; intrinsic value is never presented as a guaranteed number.",
        refusal: "Assumptions that leave no positive equity value produce a REFUSAL (null), never a negative 'intrinsic value'.",
      },
      reverseDcf: {
        method: "Bisection over growth ∈ [−8%, +35%] holding all other assumptions at base, until modelled equity value = market cap. Separately solves the terminal FCF multiple implied at base growth (lenders: implied terminal P/E / required ROE = growth ÷ retention).",
        verdicts: "'Priced for unrealistic growth' when required growth exceeds delivered 10-yr growth by >6pp · 'Priced for excellence' ≥12% · 'Priced in line with history' otherwise · 'Price implies decline' when the solved growth is negative.",
      },
      marginOfSafety: {
        formula: "(IV − price) ÷ IV, computed for conservative (bear DCF), base (base DCF), bull, and the Part-1 earnings-power estimate. Display capped at ±80%.",
        uncertainty: "HIGH VALUATION UNCERTAINTY is shown when bear/bull IVs differ by >80% of base, or the DCF and earnings-power models disagree by >30pp of margin of safety, or the primary method refused to value.",
      },
      compounderScore: {
        weights: "Business Quality 20 · Growth Durability 15 · Capital Efficiency 15 · Cash Flow Quality 10 · Financial Strength 10 · Competitive Advantage 10 · Management 10 · Valuation 10 (total 100).",
        hardRule: "If Business Quality < 40/100 the total is CAPPED at 50 — cheap valuation cannot compensate for a fundamentally poor business. The cap is displayed whenever it binds.",
      },
      compounderLab: {
        math: "EPS_t = EPS₀ × (1+g)^t; price = EPS_N × terminal P/E; DPS_t = yield × prior-year value; dividends accumulated as CASH (not reinvested — conservative); CAGR = (final ÷ initial)^(1/N) − 1.",
        scenarios: "Bear = EPS growth −5pp & exit P/E ×0.8 · Base = user inputs · Bull = +5pp & ×1.2. Sensitivity grid spans EPS-CAGR × terminal-P/E.",
        label: "Everything is labelled SCENARIO ANALYSIS — NOT A PREDICTION.",
      },
      returnDecomposition: {
        identity: "(1 + total)^N = (1+g_EPS)^N × (1+dividend yield)^N × (PE_N ÷ PE₀). Components reported annualised with an explicit interaction term so the parts reconcile exactly.",
      },
      finalReport: {
        scores: "Business Quality · Financial Quality · Growth Quality · Management (0–100 each, band-scored on latest evidence) · Saurabh Mukherjea (yearsPassed ÷ yearsTested × 100) · Defensive Strength score · Compounder score.",
        classification: "(v2 — eight classes, hard gates first) Insufficient Data (<5 years) → High Risk (any hard gate, or ≥2 high flags) → Exceptional Compounder (≥78 AND CC PASS AND BQ ≥80, clean) → Quality at Reasonable Price (quality case AND 5-stage valuation ∈ {CHEAP, REASONABLE}) → Quality Compounder (≥62 AND BQ ≥70) → Saurabh Mukherjea Candidate (strict CC PASS) → Value Opportunity (genuine MoS on a decent business) → Watchlist (≥45) → High Risk. See part2v2.classification for the full ladder.",
        disclaimers: "No guaranteed returns, no certainty, ever. The thesis and breakers are generated from cited numbers; they are analytical summaries, not advice.",
      },
      thesisReview: {
        factors: "Revenue growth · EPS growth · FCF · ROCE/ROE · debt · dilution · margins · competitive advantage (returns drift) · management & pledge · capital allocation.",
        classification: "BROKEN: ≥2 broken factors · WEAKENING: 1 broken or ≥3 weakened · STRENGTHENED: ≥4 strengthened, none weakened · else UNCHANGED.",
        hardRule: "Price movement is NOT an input to any factor — a fallen price with intact fundamentals is opportunity; a risen price with broken fundamentals is a trap.",
      },
      nlScreener: {
        flow: "Interpret FIRST (LLM → strict ScreenFilters JSON, sanitized against a whitelist; deterministic keyword parser as fallback), show the interpreted filters, THEN apply them through the same screening engine as the manual screener.",
      },
      portfolio: {
        types: "Saurabh Mukherjea · Quality · Value · Custom. Holdings track allocation, purchase price, current price, valuation, quality, risk, Saurabh Mukherjea status and the WRITTEN thesis (required, ≥20 chars — no thesis, no holding).",
        hardRule: "Holdings are never auto-sold on price declines; removal is always a manual, owner-initiated decision after (ideally) a thesis review.",
      },
    },

    part2v2: {
      categories:
        "Eleven rule categories (A–K), each with its own PASS/FAIL: A Saurabh Mukherjea · B Financial Strength · C Earnings Quality · D Growth · E Profitability · F Cash Flow · G Management · H Competitive Advantage · I Valuation · J Margin of Safety · K Risk — plus the Compounder profile and exactly ONE sector-specific engine per company. Pass% per category = passed ÷ (passed + failed); NOT APPLICABLE and DATA UNAVAILABLE abstain (never counted as zero).",
      strictModes: {
        "STRICT DEFENSIVE": "The Defensive Strength verdict is PASS (full) / NEAR PASS (relaxed).",
        "STRICT SAURABH MUKHERJEA": "Saurabh Mukherjea status = PASS (every testable year: revenue growth ≥10% AND ROCE ≥15% — no averaging).",
        "QUALITY COMPOUNDER": "ROCE/ROE 10Y avg ≥ 18% AND FCF conversion ≥ 0.7 (lenders: ROE ≥ 15% with contained credit cost) AND revenue 5Y CAGR ≥ 12% AND D/E ≤ 0.5 (lenders: CRAR ≥ 14%) AND margin stability ≥ 0.85 AND dilution ≤ 2%/yr.",
        "VALUE + QUALITY": "Rule-mode pass% ≥ 60 (fundamentals) AND P/E ≤ 25 AND conservative-case margin of safety ≥ 10%. A low P/E ALONE never qualifies a stock.",
      },
      hardGates:
        "Five mandatory disqualifiers that outrank every score: severe accounting warning (3Y CFO/PAT < 0.5, receivables outrunning sales by >15pp, other income > 25% of PBT) · unsustainable debt (D/E > 2.5, net debt/EBITDA > 5, interest coverage < 1.5; lenders: CRAR below regulatory floor) · persistent negative cash flow (FCF ≤ 0 in ≥ 4 of last 5 years) · major governance warning (pledge > 25%, RPTs > 10% of revenue, qualified auditor opinion) · severe earnings deterioration (2+ consecutive down years AND depth < 0.8×). Gated stocks can never be Exceptional Compounders and are excluded from LOW/MODERATE-risk best lists — the score is displayed but cannot buy its way past the gate.",
      ranking: {
        ruleMode: "Pure pass/fail: unweighted pass% across every category rule. Ties broken deterministically (ticker).",
        rankingMode:
          "Weighted Long-Term Investment Score over seven pillars — Business Quality (avg of Profitability + Competitive Advantage pass%) · Growth (pass%) · ROCE/ROIC (banded 10Y averages: 8→25% and 5→30%, lenders 8→20% ROE / 0.5→1.8% ROA) · Financial Strength (pass%) · Cash Flow (pass%) · Management (pass%) · Valuation (avg of Valuation + Margin-of-Safety pass%). Spec default weights: BQ 20, Growth 15, ROCE/ROIC 15, FS 15, Cash 10, Mgmt 10, Valuation 15 — EDITABLE in the Best Stocks finder (re-normalized server-side to Σ 100). A pillar that cannot be measured abstains and its weight redistributes; it is never counted as zero.",
        scoreCannotHide:
          "The score never hides failures: category pass% and triggered gates are always displayed next to it, gated stocks are struck through and demoted, and every pillar's derivation is one click away (WHY THIS RANK?).",
      },
      valuationStage:
        "Five stages — CHEAP · REASONABLE · FULLY VALUED · EXPENSIVE · EXTREMELY EXPENSIVE (CANNOT ASSESS when < 2 methods vote) — decided from MULTIPLE methods, never P/E alone: trailing P/E, EV/EBITDA, P/FCF & FCF yield, vs own 5Y median, vs sector peers, DCF margin of safety (base + conservative), reverse DCF (implied vs delivered growth). Each method votes −2…+2; the stage is the net vote mapped through version-controlled boundaries (CHEAP ≥ +4, REASONABLE ≥ +1.5, FULLY VALUED ≥ −1.5, EXPENSIVE ≥ −4). Strong two-sided disagreement is flagged. Methods that don't apply ABSTAIN (shown as abstentions).",
      sectorEngines:
        "Exactly one sector engine runs per company (resolver documented): BANKS — ROA, ROE, NIM, GNPA, NNPA, credit cost, CRAR, loan growth, deposit growth, CASA, provision coverage, 3Y asset-quality direction. NBFC — ROA, ROE, NIM (spread), cost of funds, GNPA/NNPA, credit cost, CRAR, AUM growth. INSURANCE — embedded value, VNB, premium growth, combined ratio, solvency (engine present; every rule reads DATA UNAVAILABLE until an insurer with these disclosures enters the dataset — nothing guessed). MANUFACTURING & ASSET-BASED (incl. energy/materials/autos/pharma/telecom/industrials) — ROCE, ROIC, asset-turnover retention, debt, working capital, FCF-positive years, interest coverage with a cyclical buffer. IT — revenue growth, EBIT margin, ROIC (asset-light ⇒ high), client concentration, employee-cost share, cash conversion, FCF consistency and margin. CONSUMER — revenue growth, margin stability, ROCE, FCF conversion, documented brand/distribution indicator; volume growth & pricing realization only WHERE AVAILABLE (else named DATA UNAVAILABLE).",
      thesisBreakers:
        "Ten measurable tripwires with thresholds and the CURRENT reading, re-checked on every refresh and annual review: ROCE/ROE floor (trigger < 12%) · revenue growth floor (< 6%) · cash conversion (CFO/PAT < 0.6) · leverage ceiling (D/E > 1.5; lenders CRAR < 13%) · dilution (> 4%/yr) · promoter pledge (> 20%) · margin collapse (> 300bps vs own average; lenders NIM < 2.5%) · asset quality (GNPA > 5%, lenders) / moat indicator (< 5/10, industrials) · earnings persistence (2+ down years with depth) · interest coverage (< 2×). TRIGGERED means the thesis as written no longer holds; the tool re-underwrites reasoning, it never tells you to sell.",
      compoundingTest:
        "Scenario analysis, NOT a prediction: EPS CAGR ∈ {10, 15, 20}% × terminal P/E ∈ {15, 20, 25, 30}× → future EPS, future price, CAGR and total return (dividends counted as cash at the current DPS, NOT reinvested — the conservative floor). Revenue CAGR scenarios {10, 15, 20}% show the net margin each EPS path would imply, so a scenario requiring an absurd margin can be discarded by its own arithmetic.",
      classification:
        "Eight classes (checked in order, hard gates first): Insufficient Data (<5 years) → High Risk (any hard gate, or ≥2 high-severity red flags, or structural distress) → Exceptional Compounder (≥78 AND CC PASS AND BQ ≥80, clean) → Quality at Reasonable Price (quality case AND stage ∈ {CHEAP, REASONABLE}) → Quality Compounder (≥62 AND BQ ≥70) → Saurabh Mukherjea Candidate (strict CC PASS, quality below Quality Compounder) → Value Opportunity (CHEAP stage with genuine MoS on a decent business) → Watchlist (≥45) → High Risk (fallback).",
      bestStocks:
        "POST /api/best-stocks — select market, market cap, sector, minimum history, investment style (the four strict disciplines) and risk level (LOW excludes gates AND high-severity flags; MODERATE excludes gates; HIGH shows gated stocks flagged and sorted last). Returns the top 10 with company, price, Defensive Strength, Saurabh Mukherjea, quality, financial strength, valuation, margin of safety, major risks, final score — plus per-category pass%, pillar decomposition and gates so 'WHY DID THIS STOCK RANK #N?' is answerable down to every individual rule.",
    },
  });
}
