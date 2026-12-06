"use client";

import * as React from "react";
import type { StockDetail } from "@/lib/engine/types";
import { Stat, WhyExpander } from "./ui-bits";
import { MomentumSection } from "./momentum-section";
import { ExplainSection } from "./explain-section";
import { ShareholderYieldSection } from "./shareholder-yield-section";
import { ShareholdingCard } from "./shareholding-card";
import { EventStudyCard } from "./event-study-card";
import { CreditRatingCard } from "./credit-rating-card";
import { LegalProceedingsCard } from "./legal-proceedings-card";
import { SentimentCard } from "./sentiment-card";
import { LenderMetricsCard } from "./lender-metrics-card";
import { AnalystConsensusCard } from "./analyst-consensus-card";
import { Scorecard } from "./scorecard";
import { SaurabhMukherjeaPanel } from "./saurabh-mukherjea-panel";
import { RedFlagsPanel } from "./red-flags-panel";
import { ValuationPanel } from "./valuation-panel";
import { YearlyTable } from "./yearly-table";
import {
  RelativeValuationPanel,
  MarginOfSafetyPanel,
  ReverseDcfPanel,
  ReturnDecompositionPanel,
  FinalReportPanel,
} from "./part2-panels";
import { DcfStudio } from "./dcf-studio";
import { RuleEnginePanel } from "./rule-engine-panel";
import {
  ChartFrame,
  RevenueProfitChart,
  ReturnChart,
  CashFlowChart,
  BalanceSheetChart,
  MarginChart,
  PromoterChart,
} from "./charts";
import { fmtCr, fmtPct, fmtX, fmtPrice, fmtNum, fmtScore, scoreTone } from "@/lib/format";
import { RankerPanel, ValuationStagePanel, ThesisBreakersPanel, CompoundingTestPanel } from "./ranker-panels";
import { OrderBookPanel } from "./order-book-panel";
import { GrowthPotentialPanel } from "./growth-potential-panel";
import { ScenarioPanel } from "./scenario-panel";
import { StockCardView } from "./stock-card";
import { FactorScoresPanel } from "./factor-scores-panel";
import { InvestorRulesPanel } from "./investor-rules-panel";
import { LtAiDeepReadCard } from "./lt-ai-card";
import { DeepResearchButton } from "./deep-research-dialog";
import { PredictionButton, LogDecisionButton } from "./prediction-dialog";
import { ScoreSparkline, GrowwStrip, PeadStrip, StockContextStrip } from "./dossier-extras";
import { ConcallPanel } from "./wave-a-panels";
import { SectorBenchmarkPanel } from "./sector-benchmark-panel";
import { cn } from "@/lib/utils";
import { ArrowLeft, Database, ShieldQuestion, ShieldAlert, ChevronsDownUp, ChevronsUpDown } from "lucide-react";
import { ExportButton } from "./export-buttons";
import { exportCompanyReportPdf, exportCompanyFinancialsExcel } from "@/lib/export/export-utils";
import { SECTIONS, MOAT_DECAY_VERDICT_LABEL, MOAT_DECAY_VERDICT_TONE, avgOf, netDebtOf, governanceEvidenceOf } from "./stock-detail-view-helpers";
import { DossierSection, HeaderBadges, TechnicalRiskPanel, EstimateHistoryCard } from "./stock-detail-view-sections";

export function StockDetailView({
  detail,
  onBack,
  backLabel = "Back to screener",
}: {
  detail: StockDetail;
  onBack: () => void;
  backLabel?: string;
}) {
  const p = detail.profile;
  const cc = detail.coffeeCan;
  const financial = p.companyType === "financial";
  const last = detail.computed[detail.computed.length - 1];
  const first = detail.computed[0];

  const [jump, setJump] = React.useState<{ id: string; token: number } | null>(null);
  const [expandAll, setExpandAll] = React.useState(0);
  const [collapseAll, setCollapseAll] = React.useState(0);
  const dossierProps = { jump, expandAll, collapseAll };

  const lastFy = last?.fiscalYear ?? "Latest FY";
  const prov = p.dataProvenance;

  const gov = governanceEvidenceOf(detail);

  const ccPhrase =
    cc.status === "SAURABH MUKHERJEA PASS"
      ? "passes the strict Saurabh Mukherjea test"
      : cc.status === "NEAR PASS"
        ? "nearly passes the Saurabh Mukherjea test"
        : cc.status === "FAIL"
          ? "fails the Saurabh Mukherjea test"
          : "cannot be tested against the Saurabh Mukherjea rules yet";
  const stage = detail.valuationStage?.stage ?? detail.valuation.verdict;
  const pricePhrase =
    stage === "CHEAP" || stage === "Potentially undervalued"
      ? "the price looks cheap"
      : stage === "REASONABLE" || stage === "Reasonably valued"
        ? "the price looks fair"
        : stage === "FULLY VALUED" || stage === "Richly valued"
          ? "the price looks full"
          : stage === "EXPENSIVE" || stage === "EXTREMELY EXPENSIVE"
            ? "the price looks expensive"
            : "the price cannot be judged yet";
  const riskPhrase =
    detail.redFlags.highCount > 0
      ? `${detail.redFlags.highCount} high-severity red flag${detail.redFlags.highCount > 1 ? "s" : ""} to read`
      : "no high-severity red flags";

  const scrollTo = (id: string) => {
    setJump((j) => ({ id, token: (j?.token ?? 0) + 1 }));
    setTimeout(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 80);
  };

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-term-border bg-term-surface p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-2 rounded-sm text-xs font-medium text-teal-700 transition-colors hover:text-teal-700 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300 dark:hover:text-teal-400"
          >
            <ArrowLeft className="h-4 w-4" /> {backLabel}
          </button>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <ExportButton
              kind="pdf"
              label="PDF report"
              title="Export this dossier as a multi-page deep-research PDF report — scores, verdicts, key ratios and the full financial history"
              run={() => exportCompanyReportPdf(detail)}
              message={(res) => `Deep research report exported — ${p.ticker} · ${res.rows} years of financials (${res.filename})`}
            />
            <DeepResearchButton ticker={p.ticker} name={p.name} />
            <PredictionButton ticker={p.ticker} name={p.name} />
            <LogDecisionButton ticker={p.ticker} name={p.name} />
            <ExportButton
              kind="excel"
              label="Excel financials"
              title="Export this company's profile, scores and every field of every year of financials as a 2-sheet Excel workbook"
              run={() => exportCompanyFinancialsExcel(detail)}
              message={(res) => `Excel exported — ${p.ticker} · 2 sheets · ${res.rows} years (${res.filename})`}
            />
          </div>
        </div>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-xl font-bold text-term-fg">{p.name}</h1>
            <p className="mt-1 font-mono text-xs text-term-subtle">
              {p.ticker} · {p.exchanges} · {p.sector} — {p.industry}
              {financial && " · lender (bank/NBFC rules apply)"}
            </p>
            <p
              className={cn(
                "mt-1 inline-flex items-center gap-1 rounded-md border px-2 py-1 text-12 font-semibold",
                detail.dataCoverage?.shortHistory
                  ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                  : detail.dataCoverage?.yearsWithStatements
                    ? "border-term-border bg-term-inset text-term-subtle"
                    : "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300",
              )}
              title={detail.dataCoverage?.note ?? undefined}
            >
              <Database className="h-3 w-3" aria-hidden /> Data: {detail.dataCoverage?.label ?? "—"}
            </p>
            <p className="mt-2 max-w-2xl text-14 leading-relaxed text-term-muted">
              In one line: this company {ccPhrase}, {pricePhrase}, and carries {riskPhrase}.
              <span className="mt-1 block text-13 text-term-faint">
                Each badge below is a different investing master's test — hover any badge for what it means.
              </span>
            </p>
            <HeaderBadges detail={detail} cc={cc} />
            {detail.scoringHonesty?.capApplied && (
              <p
                className="mt-2 rounded-md border border-rose-500/40 bg-rose-500/10 px-2 py-1 text-13 font-medium leading-relaxed text-rose-700 dark:text-rose-300"
                title={detail.scoringHonesty.capReason ?? undefined}
              >
                <ShieldAlert className="mr-1 inline h-3 w-3 align-[-2px]" aria-hidden />
                FATAL-FLAW CAP active — the MASTERS consensus is capped
                {detail.scoringHonesty.cappedConsensusScore != null ? ` at ${detail.scoringHonesty.cappedConsensusScore}` : ""}
                {detail.investorRules ? ` (raw average ${detail.investorRules.combinedScore})` : ""}. The II / BQ / CMPD / LTIS
                badges above are NOT risk-adjusted — a distressed name can still carry high composites. Read the Red flags section before acting.
              </p>
            )}
          </div>
          <div className="flex gap-2">
            <div className="flex flex-col items-end gap-2">
              <Stat label="Price" value={fmtPrice(p.price)} />
              <ScoreSparkline ticker={p.ticker} />
            </div>
            <Stat label="Market cap" value={fmtCr(p.marketCapCr, { compact: true })} />
          </div>
        </div>
        <div className="mt-3 space-y-2 border-t border-term-border/60 pt-3">
          <GrowwStrip ticker={p.ticker} />
          <StockContextStrip ticker={p.ticker} />
        </div>
      </div>

      <nav aria-label="Sections" className="sticky top-[var(--hdr-h,103px)] z-20 -mx-1 rounded-lg border border-term-border bg-term-bg/95 px-2 py-2 backdrop-blur">
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
          <div className="flex shrink-0 items-center gap-1" role="group" aria-label="Dossier detail level">
            <button
              type="button"
              onClick={() => setExpandAll((n) => n + 1)}
              title="Expand every section — the full deep-dive view"
              className="inline-flex min-h-8 items-center gap-1 rounded-md border border-term-border bg-term-surface px-2 text-13 font-semibold text-term-subtle transition-colors hover:border-teal-500/50 hover:text-teal-700 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:text-teal-300"
            >
              <ChevronsUpDown className="h-4 w-4" aria-hidden /> All
            </button>
            <button
              type="button"
              onClick={() => setCollapseAll((n) => n + 1)}
              title="Collapse to the simple summary view (main info only — details stay one click away)"
              aria-label="Collapse all sections to the simple view"
              className="inline-flex min-h-8 items-center gap-1 rounded-md border border-teal-500/40 bg-teal-500/10 px-2 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
            >
              <ChevronsDownUp className="h-4 w-4" aria-hidden /> Simple
            </button>
          </div>
          <div className="hidden h-4 w-px shrink-0 bg-term-border md:block" aria-hidden />
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2">
            {Object.entries(
              SECTIONS.reduce<Record<string, Array<{ id: string; label: string; n: number }>>>((acc, s, i) => {
                (acc[s.group] ??= []).push({ id: s.id, label: s.label, n: i + 1 });
                return acc;
              }, {}),
            ).map(([group, items]) => (
              <div key={group} className="flex min-w-0 items-center gap-2">
                <span className="mr-1 shrink-0 text-12 font-semibold text-term-faint">{group}</span>
                {items.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => scrollTo(s.id)}
                    title={`Jump to section ${s.n} — ${s.label}`}
                    className="shrink-0 whitespace-nowrap rounded-md border border-term-border bg-term-surface px-3 py-1 text-13 font-medium text-term-subtle transition-colors hover:border-teal-500/50 hover:text-teal-700 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:text-teal-300"
                  >
                    <span className="mr-1 text-12 text-term-faint">{s.n}</span>
                    {s.label}
                  </button>
                ))}
              </div>
            ))}
          </div>
        </div>
      </nav>

      {detail.stockCard && <StockCardView card={detail.stockCard} />}

      <ExplainSection ticker={p.ticker} />

      <DossierSection {...dossierProps} num={1} id="overview" title="Business Overview" subtitle={p.description}>
        <p className="text-xs leading-relaxed text-term-muted">{p.businessOverview}</p>
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label={`${lastFy} revenue`} value={fmtCr(detail.growth.latestRevenue, { compact: true })} />
          <Stat label={`${lastFy} PAT`} value={fmtCr(detail.growth.latestPat, { compact: true })} />
          <Stat label="Profitable years" value={`${detail.growth.profitableYears}/${detail.growth.totalYears}`} />
          <Stat label="Record length" value={`${detail.growth.totalYears} years`} sub={detail.growth.totalYears < 10 ? "short history — treat as provisional" : undefined} />
        </div>
        <WhyExpander
          label="Data provenance"
          why={`Source: ${prov.source}. As of ${prov.asOf}. Methodology: ${prov.methodology}`}
          evidence={[`Confidence: ${prov.confidence}`, `Reporting dates per row shown in the yearly table`]}
        />
      </DossierSection>

      {detail.ruleReport && <RuleEnginePanel report={detail.ruleReport} />}

      {detail.ranker && <RankerPanel ranker={detail.ranker} />}

      <DossierSection {...dossierProps} num={2} id="growth" title="Revenue & Profit Growth" subtitle="CAGRs across windows — geometric, null for loss-affected endpoints">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
          <Stat label="Rev 3Y" value={fmtPct(detail.growth.revenueCagr3y)} />
          <Stat label="Rev 5Y" value={fmtPct(detail.growth.revenueCagr5y)} />
          <Stat label="Rev 10Y" value={fmtPct(detail.growth.revenueCagr10y)} />
          <Stat label="EPS 5Y" value={fmtPct(detail.growth.epsCagr5y)} />
          <Stat label="EPS 10Y" value={fmtPct(detail.growth.epsCagr10y)} />
          <Stat label="PAT 10Y" value={fmtPct(detail.growth.patCagr10y)} />
        </div>
        <div className="mt-3">
          <ChartFrame title="Revenue (bars) vs PAT (line) — ₹ crore">
            <RevenueProfitChart data={detail.computed.map((c) => ({ fiscalYear: c.fiscalYear, revenue: c.revenue ?? null, pat: c.pat ?? null }))} />
          </ChartFrame>
        </div>
        {detail.growth.notes.length > 0 && (
          <ul className="mt-2 space-y-1 text-13 text-amber-700/80 dark:text-amber-300/80">
            {detail.growth.notes.map((n, i) => (
              <li key={i}>· {n}</li>
            ))}
          </ul>
        )}
        <WhyExpander why="CAGR = (end/start)^(1/years) − 1, geometric. A single spectacular year flatters averages — the chart shows every year so spikes and pauses are visible. CAGR is undefined (—) when either endpoint is a loss or unavailable; it is never estimated." />
      </DossierSection>

      {detail.orderBook && <OrderBookPanel ob={detail.orderBook} />}

      {detail.growthPotential && <GrowthPotentialPanel gp={detail.growthPotential} />}

      <DossierSection {...dossierProps} num={3} id="returns" title="Returns on Capital" subtitle={financial ? "ROE is the lender lens — ROCE not meaningful" : "ROCE / ROIC on average capital employed"}>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label={financial ? "ROE (latest)" : "ROCE (latest)"} value={fmtPct(financial ? last?.roePct : last?.rocePct)} />
          <Stat label="ROIC (latest)" value={fmtPct(last?.roicPct)} sub={financial ? "not meaningful for lenders" : undefined} />
          {!financial && <Stat label="ROE (latest)" value={fmtPct(last?.roePct)} />}
          <Stat
            label={financial ? "ROE 10Y avg" : "ROCE 10Y avg"}
            value={fmtPct(avgOf(detail.computed.map((c) => (financial ? c.roePct : c.rocePct))))}
          />
        </div>
        <div className="mt-3">
          <ChartFrame title={`${financial ? "ROE" : "ROCE"} trend vs the 15% Saurabh Mukherjea threshold`}>
            <ReturnChart data={detail.computed} metricLabel={financial ? "ROE" : "ROCE"} showRoic={!financial} />
          </ChartFrame>
        </div>
        <WhyExpander
          why={
            financial
              ? "For banks/NBFCs, ROE = PAT / average net worth. ROCE and ROIC are deliberately not computed: interest is the raw material of lending and deposits are leverage by design, so 'capital employed' and 'operating profit' would mislead more than inform."
              : "ROCE = EBIT / average capital employed (debt + equity, opening & closing averaged). ROIC = after-tax EBIT / (equity + debt − cash). The 15% dashed line is the Saurabh Mukherjea hurdle — returns must clear it year after year, not on average."
          }
        />
      </DossierSection>

      <DossierSection {...dossierProps} num={4} id="cashflow" title="Cash Flow" subtitle="Does accounting profit become cash?">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="CFO/PAT (5Y avg)" value={fmtX(avgOf(detail.computed.slice(-5).map((c) => c.cfoToPat)), 2)} />
          <Stat label={`${lastFy} CFO`} value={fmtCr(detail.financials[detail.financials.length - 1]?.cfo, { compact: true })} />
          <Stat label={`${lastFy} FCF`} value={fmtCr(detail.growth.latestFcf, { compact: true })} sub={financial ? "not meaningful for lenders" : "CFO − capex"} />
          <Stat label="FCF yield" value={fmtPct(last?.fcfYieldPct)} sub={financial ? "not applicable" : undefined} />
        </div>
        <div className="mt-3">
          <ChartFrame title="Operating cash flow (teal) · FCF (grey) vs PAT (amber) — ₹ crore">
            <CashFlowChart data={detail.computed.map((c, i) => ({ fiscalYear: c.fiscalYear, cfo: detail.financials[i]?.cfo ?? null, pat: c.pat ?? null, fcf: c.fcf ?? null }))} />
          </ChartFrame>
        </div>
        <WhyExpander why="CFO/PAT above ~0.8× over time means profits are backed by cash. Persistent gaps mean receivables or inventory are absorbing earnings — the red-flag engine tracks exactly that pattern. For lenders, CFO ≈ PAT by construction of the model and FCF is not a meaningful concept (loan disbursements are the reinvestment)." />
      </DossierSection>

      <DossierSection {...dossierProps} num={5} id="balancesheet" title="Balance Sheet" subtitle="Net worth vs borrowings, margin stability">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label={`Net worth (${lastFy})`} value={fmtCr(detail.financials[detail.financials.length - 1]?.equity ?? null, { compact: true })} />
          <Stat label={`Borrowings (${lastFy})`} value={fmtCr(detail.financials[detail.financials.length - 1]?.totalDebt ?? null, { compact: true })} />
          <Stat label={`Cash (${lastFy})`} value={fmtCr(detail.financials[detail.financials.length - 1]?.cash ?? null, { compact: true })} />
          <Stat label={`D/E (${lastFy})`} value={fmtX(last?.debtToEquity, 2)} sub={financial ? "not meaningful for lenders" : undefined} />
        </div>
        <div className="mt-3 grid gap-3 lg:grid-cols-2">
          <ChartFrame title="Net worth (green) vs debt (rose) — ₹ crore">
            <BalanceSheetChart data={detail.computed.map((c, i) => ({ fiscalYear: c.fiscalYear, equity: detail.financials[i]?.equity ?? null, totalDebt: detail.financials[i]?.totalDebt ?? null }))} />
          </ChartFrame>
          <ChartFrame title="Margins trend">
            <MarginChart data={detail.computed} />
          </ChartFrame>
        </div>
        <WhyExpander why="A balance sheet compounds when retained earnings outrun payouts. Watch the shape: debt shrinking while net worth grows is the deleveraging compounder; debt outgrowing net worth funds growth externally — sometimes wisely, sometimes desperately. The red-flag engine distinguishes those cases." />
      </DossierSection>

      <DossierSection {...dossierProps} num={6} id="debt" title="Debt & Coverage" subtitle={financial ? "Lender leverage is the business model — deposits are not 'debt risk'" : "Leverage, net debt and interest burden"}>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat
            label="Net debt"
            value={fmtCr(netDebtOf(detail), { compact: true })}
            sub={
              netDebtOf(detail) === null && detail.financials[detail.financials.length - 1]?.totalDebt != null
                ? "cash not disclosed — never shown as gross debt"
                : undefined
            }
          />
          <Stat label="Net debt/EBITDA" value={fmtX(last?.netDebtToEbitda)} sub={financial ? "n/a for lenders" : undefined} />
          <Stat label="Interest coverage" value={fmtX(last?.interestCoverage)} sub={financial ? "n/a for lenders" : undefined} />
          <Stat label="D/E" value={fmtX(last?.debtToEquity)} sub={financial ? "n/a for lenders" : undefined} />
          <Stat label="Cost of debt" value={last?.costOfDebtPct != null ? `${last.costOfDebtPct.toFixed(2)}%` : "—"} sub={financial ? "n/a for lenders" : "interest ÷ avg debt — the credit-cycle reading per name"} />
        </div>
        <WhyExpander
          why={
            financial
              ? "For a bank/NBFC, deposits and borrowings are inputs to the spread business, not a solvency question in the industrial sense. The right solvency lenses are ROE, capital adequacy and provisioning discipline — shown in the scores and flags sections."
              : "Net debt/EBITDA answers 'how many years of pre-depreciation operating profit would clear net borrowings'. Under ~1× is comfortable; above ~3× usually means growth or survival depends on creditors' continued goodwill. Interest coverage below ~2× leaves no room for a normal downturn."
          }
        />
      </DossierSection>

      <DossierSection {...dossierProps} num={7} id="management" title="Management & Capital Allocation" subtitle="Judged by what was done, not what was said">
        <p className="text-xs leading-relaxed text-term-muted">{p.managementNotes}</p>
        {p.transcriptSummary && (
          <p className="mt-2 rounded-md border border-teal-500/30 bg-teal-500/5 p-3 text-13 leading-relaxed text-term-subtle">
            <span className="font-medium text-term-fg">Latest earnings-call read (AI-extracted from deep research)</span>
            {p.transcriptTone ? ` — management tone ${p.transcriptTone}` : ""}: {p.transcriptSummary}
          </p>
        )}
        {p.auditorChangedRecent === true && (
          <p className="mt-2 rounded-md border border-amber-500/30 bg-amber-500/10 dark:bg-amber-500/5 p-3 text-13 leading-relaxed text-amber-800 dark:text-amber-200">
            Governance caution: the statutory auditor changed in the last ~2 years (AI-extracted flag — verify in the annual report&apos;s auditor notes; a forced auditor switch is a classic early warning).
          </p>
        )}
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Dilution 5Y" value={fmtPct(detail.management.dilutionCagr5y)} sub="share count CAGR" />
          <Stat label="Dividend years" value={`${detail.management.dividendYears}/${detail.growth.totalYears}`} />
          <Stat label="Avg payout (5Y)" value={fmtPct(detail.management.dividendPayoutAvg, 0)} />
          <Stat label="Auditor" value={<span className="text-xs">{detail.management.auditorLatest ?? "—"}</span>} mono={false} />
        </div>
        {detail.management.notes.length > 0 && (
          <ul className="mt-2 space-y-1 text-13 leading-relaxed text-term-subtle">
            {detail.management.notes.map((n, i) => (
              <li key={i}>· {n}</li>
            ))}
          </ul>
        )}
        {detail.management.auditorQualificationLatest && (
          <p className="mt-2 rounded-md border border-rose-500/30 bg-rose-500/10 dark:bg-rose-500/5 p-3 text-13 leading-relaxed text-rose-800 dark:text-rose-200">
            Latest auditor note: “{detail.management.auditorQualificationLatest}” — read the full auditor&apos;s
            report before acting.
          </p>
        )}
        <WhyExpander why="Capital allocation shows up in three hard numbers: whether your share of the business shrank (dilution), whether cash came back (dividends/buybacks), and whether the auditor flagged anything. Everything else is narrative." />
      </DossierSection>

      <DossierSection {...dossierProps}
        num={null}
        id="governance"
        title="Governance — Auditor & Related Parties"
        subtitle="The statutory auditor, audit-report qualifications and related-party transactions (% of revenue) for the latest year the AI deep-research leg surfaced"
      >
        {(() => {
          const anyEvidence = gov.auditor !== null || gov.qualification !== null || gov.rpt !== null;
          return (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <Stat
                  label="Auditor firm"
                  value={<span className="text-xs">{gov.auditor ?? "—"}</span>}
                  mono={false}
                  sub={gov.auditor !== null ? `latest on record (${gov.auditorFy})` : "not fetched yet"}
                />
                <Stat
                  label="Audit report"
                  value={
                    <span
                      className={cn(
                        "text-xs",
                        gov.qualification ? "text-rose-700 dark:text-rose-300" : "text-term-subtle",
                      )}
                    >
                      {gov.qualification
                        ? gov.qualification
                        : anyEvidence
                          ? "clean/unqualified — no emphasis noted"
                          : "not fetched yet"}
                    </span>
                  }
                  mono={false}
                />
                <Stat
                  label="Related-party share"
                  value={fmtPct(gov.rpt, 1)}
                  tone={gov.rpt !== null && gov.rpt > 10 ? "text-amber-700 dark:text-amber-300" : undefined}
                  sub={
                    gov.rpt !== null
                      ? `of revenue (${gov.rptFy})${gov.rpt > 10 ? " — above the 10% governance-gate bar" : ""}`
                      : "not fetched yet"
                  }
                />
              </div>
              {gov.qualification && (
                <p className="mt-2 rounded-md border border-rose-500/30 bg-rose-500/10 dark:bg-rose-500/5 p-3 text-13 leading-relaxed text-rose-800 dark:text-rose-200">
                  Latest auditor note: “{gov.qualification}” — read the full auditor&apos;s report before
                  acting.
                </p>
              )}
            </>
          );
        })()}
        <WhyExpander why="Three governance facts in one view: WHO audits the books (a small or frequently rotating auditor on a large company is worth a question), WHAT the audit report says (a qualification or emphasis-of-matter is the auditor raising a hand — read it before acting; a fetched year with no qualification shows as clean, never as silence), and HOW MUCH business flows through related parties (loans to promoter entities, sales and purchases with group companies — persistent RPT above ~10% of revenue is the governance hard-gate's critical bar, a tunnel-risk signal the rule engine already scores). All three cells are filled ONLY by the AI deep-research leg from annual-report evidence, never from the model's prior knowledge; an unfetched cell is labelled not fetched, never shown as zero. A null never clears a stored value, so each field shows the most recent year that actually surfaced it." />
      </DossierSection>

      <DossierSection {...dossierProps}
        num={null}
        id="shareholder-yield"
        title="Shareholder Yield (NEW)"
        subtitle="Total cash returned to shareholders as one number — dividend yield + buyback yield − share dilution (the capital-allocation quality signal)"
      >
        <ShareholderYieldSection ticker={p.ticker} />
        <WhyExpander why="A company can reward you two ways: paying cash out (dividends, buybacks) or quietly shrinking your slice (share dilution). This card nets all three into one yield. STRONG RETURNER means real cash comes back; DILUTING means new shares eat value faster than payouts return it. Buyback sizes count only where disclosed — an undisclosed size is counted, never guessed." />
      </DossierSection>

      <DossierSection {...dossierProps} num={8} id="promoter" title="Promoter Holding & Pledge" subtitle="Ownership trajectory and collateral chain">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Promoter holding" value={fmtPct(detail.management.promoterHoldingLatest, 1)} sub={detail.management.promoterHoldingLatest === null ? "no identifiable promoter" : undefined} />
          <Stat label="Change over record" value={fmtPct(detail.management.promoterHoldingChange5y, 1, true)} />
          <Stat label="Pledge (of holding)" value={fmtPct(detail.management.pledgeLatest, 0)} tone={detail.management.pledgeLatest && detail.management.pledgeLatest > 25 ? "text-rose-700 dark:text-rose-300" : undefined} />
          <Stat label="Holding (start)" value={fmtPct(first?.promoterHolding, 1)} />
        </div>
        <div className="mt-3">
          <ChartFrame title="Promoter holding (teal) vs pledge (rose, dashed)">
            <PromoterChart data={detail.computed} />
          </ChartFrame>
        </div>
        <WhyExpander why="Falling promoter stakes have two very different meanings: value shared out (ESOPs, diversification) or value cashed out (exit). Pledged promoter shares are a stress-transmission channel: a price fall can force sales that destabilise control. Neither is automatically bad — both require investigation." />
      </DossierSection>

      <DossierSection {...dossierProps}
        num={null}
        id="ownership-intelligence"
        title="Institutional Ownership & Credit Rating (NEW)"
        subtitle="Quarterly FII/DII/promoter shareholding from exchange filings, and the company's credit-rating history (CRISIL/ICRA/CARE) — both manual-fetch"
      >
        <div className="grid gap-4 lg:grid-cols-2">
          <ShareholdingCard ticker={p.ticker} />
          <CreditRatingCard ticker={p.ticker} />
          <LegalProceedingsCard ticker={p.ticker} />
        </div>
        <WhyExpander why="Two ownership lenses the research list was missing: WHO is accumulating (FII/DII trends from the mandatory quarterly shareholding filings — big-money conviction shows here before news explains it) and what the CREDIT RATING agencies think (a downgrade is often the earliest objective trouble signal; an upgrade confirms improving fundamentals). Both cards fetch only when you press their buttons — never automatically." />
      </DossierSection>

      <DossierSection {...dossierProps} num={9} id="moat" title="Competitive Advantage" subtitle={`Documented moat score: ${p.moatScore != null ? `${p.moatScore}/10` : "not documented"} — challenge it, don't just read it`}>
        <div className="flex items-center gap-3">
          <div className="h-2 w-28 overflow-hidden rounded-full bg-term-inset">
            <div className="h-full rounded-full bg-gradient-to-r from-chart-1 to-chart-2" style={{ width: `${p.moatScore != null && Number.isFinite(p.moatScore) ? Math.max(0, Math.min(100, p.moatScore * 10)) : 0}%` }} />
          </div>
          <span className="font-mono text-sm font-semibold text-teal-700 dark:text-teal-300">{p.moatScore != null ? `${p.moatScore}/10` : "—"}</span>
        </div>
        <p className="mt-3 text-xs leading-relaxed text-term-muted">{p.moatNotes}</p>
        <WhyExpander why="The moat score is a qualitative input maintained in the company profile — displayed separately precisely so you can disagree with it. A moat is proven by sustained ROCE above the cost of capital (section 03) and stable margins (section 05); the score should agree with those numbers, and where it doesn't, trust the numbers and re-read the story." />
      </DossierSection>

      <DossierSection {...dossierProps}
        num={null}
        id="moat-decay"
        title="Moat Decay"
        subtitle="How fast returns fade — the single most Saurabh-Mukherjea-relevant number"
      >
        {detail.moatDecay ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <span
                title={`Engine verdict: ${detail.moatDecay.verdict}`}
                className={cn(
                  "rounded-md border px-2 py-1 text-13 font-semibold",
                  MOAT_DECAY_VERDICT_TONE[detail.moatDecay.verdict] ??
                    "bg-term-wash/15 text-term-muted border-term-wash/40",
                )}
              >
                {MOAT_DECAY_VERDICT_LABEL[detail.moatDecay.verdict] ?? detail.moatDecay.verdict}
              </span>
              <span className="font-mono text-sm font-semibold text-term-fg">
                {fmtScore(detail.moatDecay.moatDecayScore)}/100
              </span>
              <span className="text-13 text-term-faint">
                {detail.moatDecay.honestYears} honest {financial ? "ROE" : "ROCE"} years
              </span>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat
                label="Moat-decay score"
                value={`${fmtScore(detail.moatDecay.moatDecayScore)}/100`}
                tone={scoreTone(detail.moatDecay.moatDecayScore)}
                sub="100 = rising / durable"
              />
              <Stat
                label="Fade (last 3 − first 3)"
                value={`${detail.moatDecay.fadePp !== null && detail.moatDecay.fadePp > 0 ? "+" : ""}${fmtNum(detail.moatDecay.fadePp, 1)} pp`}
                sub="median vs median, percentage points"
              />
              <Stat
                label="Trend"
                value={`${detail.moatDecay.slopePpPerYear !== null && detail.moatDecay.slopePpPerYear > 0 ? "+" : ""}${fmtNum(detail.moatDecay.slopePpPerYear, 2)} pp/yr`}
                sub="least-squares; gap years elapse"
              />
              <Stat
                label="Persistence"
                value={fmtPct(detail.moatDecay.persistencePct, 1)}
                sub={
                  detail.moatDecay.persistencePct === null
                    ? "median 0% — band degenerate, weight redistributed"
                    : "years within 30% of own median"
                }
              />
            </div>
            <ul className="mt-2 space-y-1 text-13 leading-relaxed text-term-subtle">
              {detail.moatDecay.reasons.map((r, i) => (
                <li key={i}>· {r}</li>
              ))}
            </ul>
          </>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Moat-decay score" value="—" sub="needs ≥ 5 years of returns history" />
            <Stat label="Fade (last 3 − first 3)" value="—" sub="needs ≥ 5 years of returns history" />
            <Stat label="Trend" value="—" sub="needs ≥ 5 years of returns history" />
            <Stat label="Persistence" value="—" sub="needs ≥ 5 years of returns history" />
          </div>
        )}
        <WhyExpander
          why={
            "How fast returns fade — the single most Saurabh-Mukherjea-relevant number. A Saurabh-Mukherjea holding is a bet that today's high " +
            (financial ? "ROE" : "ROCE") +
            " is permanent, so the engine measures the fade three ways: the first-3-year median vs the last-3-year median (robust to one bad year), the least-squares trend (pp/yr — a gap year still elapses, never compressed away), and persistence (the share of years within 30% of the series' own median). The score weights them 45/35/20; a null persistence leg (a zero-median series) redistributes its weight, never guesses. Verdict ladder: durable ≥ 70 · slow fade 45–69.9 · fading 25–44.9 · collapsing < 25. With only 5–7 honest years, a fade and a trend pointing in OPPOSITE directions withhold the verdict as DATA THIN (the score is still shown). Fewer than 5 honest years is no read at all — an honest “—”, never a zero."
          }
        />
      </DossierSection>

      <DossierSection {...dossierProps}
        num={null}
        id="market-signals"
        title="Momentum · Sentiment · Consensus (NEW)"
        subtitle="The scored market-signal engines — 12-1 momentum, AI-scored stored news, and the 4-year analyst consensus — computed from the terminal's own stored data"
      >
        <div className="grid gap-4 lg:grid-cols-2">
          <MomentumSection ticker={p.ticker} />
          <SentimentCard ticker={p.ticker} />
          <AnalystConsensusCard ticker={p.ticker} companyName={p.name} />
          <EstimateHistoryCard ticker={p.ticker} companyName={p.name} />
          {financial ? <LenderMetricsCard ticker={p.ticker} companyName={p.name} /> : null}
          <ConcallPanel ticker={p.ticker} />
        </div>
        <WhyExpander why="These cards complete the research list's market-signal gaps: momentum is the strongest proven India factor (now a scored 0-100 engine feeding the prediction), sentiment turns the stored announcements into a number, the consensus card shows 4 years of EPS estimates (Yahoo + AI-filled +2y/+3y), the estimates-history card tracks how that consensus moves (latest target/EPS/recommendation plus the revision trend across the daily snapshots — upgrades start with revisions), and financial companies get the lender-metrics card (NIM/CASA/CRAR…) that the sector rules score." />
      </DossierSection>

      <EventStudyCard ticker={p.ticker} companyName={p.name} />

      <div id="saurabh-mukherjea">
        <SaurabhMukherjeaPanel cc={cc} />
      </div>

      <div id="ii-score">
        <Scorecard title="Defensive Strength Score" score={detail.intelligentInvestor} accent="border-teal-500/30 bg-teal-500/10 text-teal-700 dark:text-teal-300" />
      </div>

      <div id="bq-score">
        <Scorecard title="Business Quality Score" score={detail.businessQuality} accent="border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" />
      </div>

      <div id="compounder">
        {detail.compounder ? (
          <Scorecard
            title="Long-Term Compounder Score"
            score={detail.compounder}
            accent="border-teal-500/30 bg-teal-500/10 text-teal-700 dark:text-teal-300"
          />
        ) : (
          <DossierSection {...dossierProps} num={13} title="Long-Term Compounder Score">
            <p className="text-xs text-term-faint">Compounder score unavailable.</p>
          </DossierSection>
        )}
      </div>

      <div id="red-flags">
        <RedFlagsPanel report={detail.redFlags} />
      </div>

      <div id="factor-scores">
        <FactorScoresPanel factorScores={detail.factorScores ?? []} />
      </div>

      <div id="investor-rules" className="space-y-3">
        {detail.investorRules && detail.lynchRules ? (
          <InvestorRulesPanel
            summary={detail.investorRules}
            lynch={detail.lynchRules}
            mukherjea={detail.mukherjeaRules}
            greenblatt={detail.greenblattRules}
            ticker={p.ticker}
            honesty={detail.scoringHonesty ?? null}
          />
        ) : (
          <section className="rounded-lg border border-term-border bg-term-surface p-4 text-xs text-term-subtle">
            Investor rules unavailable — the engine block did not run for this dossier.
          </section>
        )}
        <LtAiDeepReadCard ticker={p.ticker} />
      </div>

      <div id="valuation">
        <ValuationPanel valuation={detail.valuation} price={p.price} />
      </div>

      {detail.relativeValuation && <RelativeValuationPanel rel={detail.relativeValuation} financial={financial} />}

      <SectorBenchmarkPanel ticker={p.ticker} />

      {detail.valuationStage && <ValuationStagePanel stage={detail.valuationStage} />}

      {detail.pead && (
        <PeadStrip pead={detail.pead} />
      )}
      {detail.priceScenarios && (
        <ScenarioPanel ps={detail.priceScenarios} pa={detail.priceAnalysis} />
      )}

      <TechnicalRiskPanel ticker={p.ticker} />

      {detail.dcf && <DcfStudio companyId={p.id} initial={detail.dcf} financial={financial} />}

      {detail.reverseDcf && <ReverseDcfPanel rev={detail.reverseDcf} financial={financial} />}

      {detail.marginOfSafety && <MarginOfSafetyPanel mos={detail.marginOfSafety} />}

      {detail.returnDecomposition && <ReturnDecompositionPanel rd={detail.returnDecomposition} />}

      {detail.finalReport && <FinalReportPanel report={detail.finalReport} />}

      {detail.thesisBreakers && <ThesisBreakersPanel report={detail.thesisBreakers} />}

      {detail.compoundingTest && <CompoundingTestPanel test={detail.compoundingTest} />}

      <DossierSection {...dossierProps} num={22} id="risks" title="Risks & What Could Break the Thesis" subtitle="Qualitative risks + flagged patterns in one place">
        <p className="text-xs leading-relaxed text-term-muted">{p.riskNotes}</p>
        {detail.redFlags.flags.length > 0 && (
          <div className="mt-3 rounded-md border border-term-border bg-term-bg/50 p-3">
            <p className="text-13 font-semibold text-term-faint">Cross-reference: flagged patterns</p>
            <ul className="mt-2 space-y-1 text-13 text-term-muted">
              {detail.redFlags.flags.map((f) => (
                <li key={f.key} className="flex gap-2">
                  <ShieldQuestion className={cn("mt-1 h-4 w-4 shrink-0", f.severity === "high" ? "text-rose-700 dark:text-rose-300" : "text-amber-700 dark:text-amber-300")} />
                  <span title={`Flag severity: ${f.severity}`}>
                    <span className="text-12 text-term-faint">{f.severity}</span> · {f.message.replace("Potential Risk — Requires Investigation: ", "")}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        <WhyExpander why="Read the business risks and the flagged patterns together: a cyclical company with falling margins is expressing its stated risk in numbers; a 'growth' company with receivables growing faster than sales is telling you whose money is funding the growth. Every flag is a question, and the annual report is where the answers live." />
      </DossierSection>

      <DossierSection {...dossierProps} title="Full Yearly Record" subtitle="Every computed metric per year — the audit trail behind all charts and scores">
        <YearlyTable computed={detail.computed} financials={detail.financials} />
        <p className="mt-2 flex items-start gap-2 text-12 leading-relaxed text-term-faint">
          <Database className="mt-1 h-3 w-3 shrink-0" />
          Source: {prov.source} · as of {prov.asOf} · row-level references in each company&apos;s provenance block.
          A dash means the value was never collected — it is not zero and was never estimated.
        </p>
      </DossierSection>
    </div>
  );
}
