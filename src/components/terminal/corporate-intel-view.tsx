"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { safeExternalHref } from "@/lib/safe-url";
import { Building2, Landmark, Factory, Network, ShieldCheck, TriangleAlert, LineChart, ExternalLink, Info, ArrowLeftRight, HandCoins } from "lucide-react";
import { ViewHeader } from "./view-header";

interface SegmentRow {
  id: string; ticker: string; periodEndKey: string; fy: number; quarter: number;
  segmentName: string; revenueCr: number | null; patCr: number | null; opmPct: number | null; sourceUrl: string | null;
}
interface CapexRow {
  id: string; ticker: string; name: string; capacity: number | null; capacityUnit: string | null;
  capexCr: number | null; status: string; announcedDateKey: string | null; commissioningDateKey: string | null; sourceUrl: string | null;
}
interface SubsidiaryRow {
  id: string; parentTicker: string; subsidiaryName: string; ownershipPct: number | null; fy: number;
  revenueCr: number | null; patCr: number | null; netWorthCr: number | null; sourceUrl: string | null;
}
interface DealRow {
  id: string; dateKey: string; dealType: string; ticker: string | null; companyName: string;
  buyerName: string | null; sellerName: string | null; quantity: number | null; priceRupees: number | null; valueCr: number | null; sourceUrl: string | null;
}
interface RatingRow {
  id: string; ticker: string; agency: string; action: string; rating: string; outlook: string | null; dateKey: string; sourceUrl: string | null;

  rationale: string | null; rationaleUrl: string | null;
}
interface FoBasisRow { symbol: string; nearExpiryKey: string; basisPct: number | null; annualisedBasisPct: number | null }
interface FoRolloverRow { symbol: string; nearExpiryKey: string; nextExpiryKey: string | null; nextSharePct: number | null; inExpiryWeek: boolean }

interface RebalanceStudyRow {
  ticker: string;
  kind: "ADD" | "REMOVE";
  effectiveDateKey: string | null;
  indexName: string | null;
  preWindowPct: number | null;
  postWindowPct: number | null;
  sample: boolean;
}
interface RebalanceBlock {
  eventCount: number;
  adds: RebalanceStudyRow[];
  removes: RebalanceStudyRow[];
  addPostDriftMedianPct: number | null;
  removePostDriftMedianPct: number | null;
  tilt: number | null;
  verdict: string;
  notes: string[];
  sourceNote: string;
  error: string | null;
}
interface SlbRow {
  symbol: string;
  lendableQty: number | null;
  borrowedQty: number | null;
  demandQty: number | null;
  lendingFeePct: number | null;
}
interface SlbBlock {
  asOfKey: string | null;
  topBorrowed: SlbRow[];
  topFees: SlbRow[];
  note: string;
  sourceNote: string;
  error: string | null;
}
interface CorpIntelData {
  ok: boolean;
  segments: SegmentRow[];
  capex: CapexRow[];
  subsidiaries: SubsidiaryRow[];
  deals: DealRow[];
  ratings: RatingRow[];

  participantOi?: {
    asOfKey: string | null;
    rows: Array<{
      clientType: string;
      indexFutNet: number | null;
      stockFutNet: number | null;
      indexOptNet: number | null;
      stockOptNet: number | null;
    }>;
    note: string;
    error: string | null;
  } | null;

  legal?: Array<{
    id: string; ticker: string; body: string; stage: string; caseNumber: string | null;
    dateKey: string; summary: string; partyName: string; sourceUrl: string | null; sourceName: string;
  }>;

  sebiOrders?: Array<{
    id: string; ticker: string; orderNo: string | null; category: string;
    dateKey: string; summary: string; partyName: string; orderUrl: string | null; sourceName: string;
  }>;
  fdaApprovals?: Array<{
    id: string; applicationNumber: string; drugName: string | null; applicantName: string | null;
    approvalDateKey: string | null; approvalType: string | null; dosageForm: string | null; note: string | null;
  }>;

  fdaRecalls?: Array<{
    id: string; recallNumber: string; recallingFirm: string; brandName: string | null; genericName: string | null;
    classification: string | null; status: string | null; reportDateKey: string | null; reasonForRecall: string | null; country: string | null;
  }>;
  quarterlyBs?: Array<{
    id: string; ticker: string; fy: number; quarter: number; periodLabel: string; periodEndKey: string;
    shareCapitalCr: number | null; reservesCr: number | null; borrowingsCr: number | null; totalAssetsCr: number | null;
    cashFromOpsCr: number | null; netCashFlowCr: number | null;
  }>;
  fo: {
    basis: { asOfKey: string | null; rows: FoBasisRow[]; note: string };
    rollover: { asOfKey: string | null; rows: FoRolloverRow[]; note: string };
    pcr: { value: number; dateKey: string } | null;
    buildup: { word: string; dateKey: string } | null;
    note: string;
  };
  rebalance?: RebalanceBlock | null;
  slb?: SlbBlock | null;
  note: string;
}

const fmtNum = (v: number | null | undefined, dp = 1): string =>
  v == null || !Number.isFinite(v) ? "—" : v.toLocaleString("en-IN", { maximumFractionDigits: dp, minimumFractionDigits: dp });

const sampledCount = (rows: ReadonlyArray<{ sample: boolean }>): number => rows.filter((r) => r.sample).length;

function SrcLink({ url }: { url: string | null }) {

  let host: string | null = null;
  if (url) {
    try {
      host = new URL(url).hostname.replace(/^www\./, "");
    } catch {
      host = null;
    }
  }
  if (host == null || !url) return null;
  const safeUrl = safeExternalHref(url);
  if (!safeUrl) return null;
  return (
    <a
      href={safeUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="ml-2 inline-flex items-center gap-1 rounded-md text-11 text-teal-700 underline decoration-dotted underline-offset-2 hover:text-teal-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300 dark:hover:text-teal-400"
      title={`source: ${host}`}
    >
      <ExternalLink className="h-3 w-3" aria-hidden /> {host}
    </a>
  );
}

function Panel({
  icon,
  title,
  subtitle,
  children,
  count,
}: {
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  children: React.ReactNode;
  count: number;
}) {
  return (
    <section className="rounded-lg border border-term-border bg-term-surface" aria-label={title}>
      <header className="flex flex-wrap items-baseline gap-2 border-b border-term-border/70 px-3 py-2">
        <span className="flex items-center gap-2 text-14 font-semibold text-term-fg">
          {icon} {title}
          <span className="rounded-md border border-term-border bg-term-inset px-1 font-mono text-11 text-term-muted">{count.toLocaleString("en-IN")}</span>
        </span>
        <span className="text-12 text-term-faint">{subtitle}</span>
      </header>
      {children}
    </section>
  );
}

function Empty({ what, how }: { what: string; how: string }) {
  return (
    <p className="px-3 py-4 text-13 leading-relaxed text-term-faint">
      No {what} stored yet — {how}. This panel never guesses; an empty table is the honest "not fetched yet" state.
    </p>
  );
}

function RebalanceStudyList({ label, hint, rows, onOpenTicker }: { label: string; hint: string; rows: RebalanceStudyRow[]; onOpenTicker: (t: string) => void }) {
  return (
    <div>
      <p className="text-12 font-semibold text-term-faint">{label}</p>
      {rows.length === 0 ? (
        <p className="mt-1 text-12 leading-relaxed text-term-faint">{hint}</p>
      ) : (
        <ul className="mt-1 max-h-56 space-y-1 overflow-y-auto pr-1">
          {rows.slice(0, 40).map((r, i) => (
            <li key={`${r.kind}-${i}-${r.ticker}`} className="font-mono text-12 leading-snug text-term-subtle">
              <button type="button" onClick={() => onOpenTicker(r.ticker)} className="font-semibold text-term-fg hover:text-teal-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:text-teal-300" title="Open the live dossier">
                {r.ticker}
              </button>{" "}
              {r.effectiveDateKey ?? "—"} · pre {fmtNum(r.preWindowPct, 1)}% → post {fmtNum(r.postWindowPct, 1)}%{r.indexName != null ? ` · ${r.indexName}` : ""}{r.sample ? "" : " · unsampled (bars missing)"}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function CorporateIntelView({ onOpenTicker, onMethodology }: { onOpenTicker: (t: string) => void; onMethodology?: () => void }) {
  const [data, setData] = React.useState<CorpIntelData | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    let alive = true;
    setLoading(true);
    fetch("/api/corporate-intel", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: CorpIntelData | null) => {
        if (alive) setData(j);
      })
      .catch(() => {
        if (alive) setData(null);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div className="space-y-4">
      <ViewHeader
        icon={<Building2 className="h-5 w-5 text-teal-700 dark:text-teal-300" aria-hidden />}
        title="Corporate Intel"
        subtitle="The company-level event layers the nightly fetchers collect — segment results, capex projects, subsidiaries, the deal registers, rating actions — plus the market-wide F&O positioning reads (futures basis · rollover · the NIFTY index PCR)"
        plain="Every panel below reads its own stored tables — nothing is fetched from this view. Empty panels mean the nightly fetchers have not run yet; run FETCH ALL or the matching fetch card in Settings → Data."
        help="Six read-only panels over the terminal's own stored tables: SEGMENT RESULTS (quarterly product-line revenue/PAT from the Trendlyne segment pages — the weekly Monday 21:15 sweep) · CAPEX PROJECTS (the announced/planned capex pipeline extracted nightly from stored announcements) · SUBSIDIARY FINANCIALS (the weekly Sunday AI extraction over deep-research dossiers) · BULK & BLOCK DEALS (the daily 20:15 exchange deal-register sweep — the smart-money layer) · RATING ACTIONS (the weekly Monday credit-rating feed — the earliest objective trouble signal) · F&O POSITIONING (the futures basis, the rollover migration and the NIFTY index-level PCR + OI build-up — market-wide research reads the owner's D-A order admits; per-strike option rows are NOT stored, and the ban on F&O trading features, intraday and leverage stands)."
        onMethodology={onMethodology}
      />

      {loading ? (
        <p className="animate-pulse text-13 text-term-muted">Reading the corporate-event layers…</p>
      ) : data == null ? (
        <p className="text-13 text-term-muted">The corporate-intel read failed — every panel stays unsaid (never a guessed row).</p>
      ) : (
        <>
          <Panel
            icon={<LineChart className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />}
            title="F&O positioning (market-wide research reads)"
            subtitle={`as of ${data.fo.basis.asOfKey ?? "—"} · basis ${data.fo.basis.rows.length} symbol(s) · rollover ${data.fo.rollover.rows.length} symbol(s)${data.fo.pcr ? ` · NIFTY PCR ${data.fo.pcr.value.toFixed(2)} (${data.fo.pcr.dateKey})` : ""}${data.fo.buildup ? ` · build-up ${data.fo.buildup.word} (${data.fo.buildup.dateKey})` : ""}`}
            count={data.fo.basis.rows.length + data.fo.rollover.rows.length}
          >
            <div className="px-3 py-3">
              <p className="text-12 leading-relaxed text-term-faint">
                <Info className="mr-1 inline h-3 w-3 align-[-2px]" aria-hidden /> {data.fo.note}
              </p>
              {(data.fo.basis.rows.length === 0 && data.fo.rollover.rows.length === 0) ? (
                <p className="mt-2 text-13 leading-relaxed text-term-faint">
                  No F&O bhavcopy days stored yet — the futures basis and rollover reads abstain. Run FETCH ALL (the market stage's F&O leg); the NSE derivatives archive is desktop-probe territory (the datacenter is 403-walled, labelled honestly).
                </p>
              ) : (
                <div className="mt-2 grid gap-3 lg:grid-cols-2">
                  <div>
                    <p className="text-12 font-semibold text-term-faint">Futures basis (near-expiry settle vs spot, %)</p>
                    <ul className="mt-1 max-h-72 space-y-1 overflow-y-auto pr-1">
                      {data.fo.basis.rows.slice(0, 40).map((r) => (
                        <li key={`b-${r.symbol}`} className="font-mono text-12 leading-snug text-term-subtle">
                          <button type="button" onClick={() => onOpenTicker(r.symbol)} className="font-semibold text-term-fg hover:text-teal-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:text-teal-300" title="Open the live dossier">
                            {r.symbol}
                          </button>{" "}
                          near {r.nearExpiryKey} · basis {fmtNum(r.basisPct, 2)}%{r.annualisedBasisPct != null ? ` · ann. ${fmtNum(r.annualisedBasisPct, 1)}%` : ""}
                        </li>
                      ))}
                    </ul>
                    <p className="mt-1 text-11 text-term-faint">{data.fo.basis.note}</p>
                  </div>
                  <div>
                    <p className="text-12 font-semibold text-term-faint">Rollover migration (next-expiry share of the front-two OI)</p>
                    <ul className="mt-1 max-h-72 space-y-1 overflow-y-auto pr-1">
                      {data.fo.rollover.rows.slice(0, 40).map((r) => (
                        <li key={`r-${r.symbol}`} className="font-mono text-12 leading-snug text-term-subtle">
                          <button type="button" onClick={() => onOpenTicker(r.symbol)} className="font-semibold text-term-fg hover:text-teal-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:text-teal-300" title="Open the live dossier">
                            {r.symbol}
                          </button>{" "}
                          {fmtNum(r.nextSharePct, 1)}% to {r.nextExpiryKey ?? "—"}{r.inExpiryWeek ? " · expiry week" : ""}
                        </li>
                      ))}
                    </ul>
                    <p className="mt-1 text-11 text-term-faint">{data.fo.rollover.note}</p>
                  </div>
                </div>
              )}
            </div>
          </Panel>

          <Panel
            icon={<ArrowLeftRight className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />}
            title="Index Rebalance Flows"
            subtitle={`the weekly NSE index-membership diffs — pre/post 20-bar windows around each effective date · ${sampledCount(data.rebalance?.adds ?? [])} sampled ADD(s) / ${sampledCount(data.rebalance?.removes ?? [])} sampled REMOVE(s)`}
            count={(data.rebalance?.adds.length ?? 0) + (data.rebalance?.removes.length ?? 0)}
          >
            {data.rebalance == null || data.rebalance.error != null ? (
              <p className="px-3 py-4 text-13 leading-relaxed text-term-faint">
                {data.rebalance == null
                  ? "The index-rebalance flow read is not available yet — nothing measured, nothing guessed."
                  : data.rebalance.error}
              </p>
            ) : data.rebalance.eventCount === 0 ? (
              <Empty what="index-rebalance events" how="the weekly NSE index-membership diff sweep has not stored any yet (run FETCH ALL or the index-rebalances card in Settings → Data)" />
            ) : (
              <div className="px-3 py-3">
                <p className="text-13 leading-snug text-term-subtle">
                  tilt <span className="font-mono font-semibold text-term-fg">{fmtNum(data.rebalance.tilt, 2)}</span> (clamped −1…+1; withheld below 3 sampled events per side) · ADD post-drift median <span className="font-mono text-term-fg">{fmtNum(data.rebalance.addPostDriftMedianPct, 1)}%</span> · REMOVE post-drift median <span className="font-mono text-term-fg">{fmtNum(data.rebalance.removePostDriftMedianPct, 1)}%</span>
                </p>
                <p className="mt-1 text-12 leading-relaxed text-term-faint">
                  <Info className="mr-1 inline h-3 w-3 align-[-2px]" aria-hidden /> {data.rebalance.verdict}
                </p>
                <div className="mt-2 grid gap-3 lg:grid-cols-2">
                  <RebalanceStudyList label="ADDs — the forced-buying side" hint="no ADD events stored — the honest empty side" rows={data.rebalance.adds} onOpenTicker={onOpenTicker} />
                  <RebalanceStudyList label="REMOVEs — the forced-selling side" hint="no REMOVE events stored — the honest empty side" rows={data.rebalance.removes} onOpenTicker={onOpenTicker} />
                </div>
                <details className="mt-2">
                  <summary className="cursor-pointer rounded-md text-12 text-term-faint focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50">methodology &amp; caveats ({data.rebalance.notes.length} engine notes)</summary>
                  <ul className="mt-1 space-y-1">
                    {data.rebalance.notes.map((n, i) => (
                      <li key={`rebalance-note-${i}`} className="text-11 leading-relaxed text-term-faint">{n}</li>
                    ))}
                  </ul>
                </details>
                <p className="mt-2 text-11 leading-relaxed text-term-faint">{data.rebalance.sourceNote}</p>
              </div>
            )}
          </Panel>

          <Panel
            icon={<HandCoins className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />}
            title="SLB / Securities Lending"
            subtitle={`the NSE securities-lending session — which names are expensive to short (as of ${data.slb?.asOfKey ?? "—"})`}
            count={(data.slb?.topBorrowed.length ?? 0) + (data.slb?.topFees.length ?? 0)}
          >
            {data.slb == null || data.slb.error != null ? (
              <p className="px-3 py-4 text-13 leading-relaxed text-term-faint">
                {data.slb == null ? "The SLB read is not available yet — nothing fetched, nothing guessed." : data.slb.error}
              </p>
            ) : data.slb.topBorrowed.length === 0 && data.slb.topFees.length === 0 ? (
              <p className="px-3 py-4 text-13 leading-relaxed text-term-faint">
                {data.slb.note} This panel never guesses; an empty session list is the honest "not fetched yet" state.
              </p>
            ) : (
              <div className="px-3 py-3">
                <p className="text-12 leading-relaxed text-term-faint">
                  <Info className="mr-1 inline h-3 w-3 align-[-2px]" aria-hidden /> {data.slb.note}
                </p>
                <div className="mt-2 grid gap-3 lg:grid-cols-2">
                  <div>
                    <p className="text-12 font-semibold text-term-faint">Most borrowed of the session (the concentrated-borrow list)</p>
                    <ul className="mt-1 max-h-56 space-y-1 overflow-y-auto pr-1">
                      {data.slb.topBorrowed.map((r) => (
                        <li key={`slb-b-${r.symbol}`} className="font-mono text-12 leading-snug text-term-subtle">
                          <button type="button" onClick={() => onOpenTicker(r.symbol)} className="font-semibold text-term-fg hover:text-teal-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:text-teal-300" title="Open the live dossier">
                            {r.symbol}
                          </button>{" "}
                          borrowed {fmtNum(r.borrowedQty, 0)} sh{r.lendableQty != null ? ` · lendable ${fmtNum(r.lendableQty, 0)} sh` : ""}{r.demandQty != null ? ` · demand ${fmtNum(r.demandQty, 0)} sh` : ""}{r.lendingFeePct != null ? ` · fee ${fmtNum(r.lendingFeePct, 2)}%` : ""}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <p className="text-12 font-semibold text-term-faint">Highest lending fees (the expensive-to-short list)</p>
                    <ul className="mt-1 max-h-56 space-y-1 overflow-y-auto pr-1">
                      {data.slb.topFees.map((r) => (
                        <li key={`slb-f-${r.symbol}`} className="font-mono text-12 leading-snug text-term-subtle">
                          <button type="button" onClick={() => onOpenTicker(r.symbol)} className="font-semibold text-term-fg hover:text-teal-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:text-teal-300" title="Open the live dossier">
                            {r.symbol}
                          </button>{" "}
                          fee {fmtNum(r.lendingFeePct, 2)}%{r.borrowedQty != null ? ` · borrowed ${fmtNum(r.borrowedQty, 0)} sh` : ""}{r.demandQty != null ? ` · demand ${fmtNum(r.demandQty, 0)} sh` : ""}{r.lendableQty != null ? ` · lendable ${fmtNum(r.lendableQty, 0)} sh` : ""}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
                <p className="mt-2 text-11 leading-relaxed text-term-faint">{data.slb.sourceNote}</p>
              </div>
            )}
          </Panel>

          <div className="grid gap-4 xl:grid-cols-2">
            <Panel
              icon={<Landmark className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />}
              title="Segment results"
              subtitle="quarterly product-line revenue & PAT (weekly Monday 21:15 Trendlyne sweep)"
              count={data.segments.length}
            >
              {data.segments.length === 0 ? (
                <Empty what="segment results" how="the weekly Monday 21:15 sweep has not run/stored yet (Settings → Data)" />
              ) : (
                <ul className="max-h-96 space-y-1 overflow-y-auto px-3 py-2">
                  {data.segments.map((s) => (
                    <li key={s.id} className="text-13 leading-snug text-term-subtle">
                      <button type="button" onClick={() => onOpenTicker(s.ticker)} className="font-mono font-semibold text-term-fg hover:text-teal-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:text-teal-300" title="Open the live dossier">
                        {s.ticker}
                      </button>{" "}
                      · Q{s.quarter} FY{s.fy} (to {s.periodEndKey}) — <span className="text-term-fg">{s.segmentName}</span>: revenue {fmtNum(s.revenueCr)} ₹cr · PAT {fmtNum(s.patCr)} ₹cr{s.opmPct != null ? ` · OPM ${fmtNum(s.opmPct, 1)}%` : ""}
                      <SrcLink url={s.sourceUrl} />
                    </li>
                  ))}
                </ul>
              )}
            </Panel>

            <Panel
              icon={<Factory className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />}
              title="Capex projects"
              subtitle="the announced/planned capacity pipeline (nightly announcement-scan extraction)"
              count={data.capex.length}
            >
              {data.capex.length === 0 ? (
                <Empty what="capex projects" how="the nightly 20:45 announcement scan has not extracted any yet" />
              ) : (
                <ul className="max-h-96 space-y-1 overflow-y-auto px-3 py-2">
                  {data.capex.map((c) => (
                    <li key={c.id} className="text-13 leading-snug text-term-subtle">
                      <button type="button" onClick={() => onOpenTicker(c.ticker)} className="font-mono font-semibold text-term-fg hover:text-teal-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:text-teal-300" title="Open the live dossier">
                        {c.ticker}
                      </button>{" "}
                      — <span className="text-term-fg">{c.name}</span>: {c.capexCr != null ? `${fmtNum(c.capexCr, 0)} ₹cr ` : ""}{c.capacity != null ? `· ${fmtNum(c.capacity, 0)} ${c.capacityUnit ?? "units"} ` : ""}· {c.status}{c.commissioningDateKey ? ` (commissioning ${c.commissioningDateKey})` : c.announcedDateKey ? ` (announced ${c.announcedDateKey})` : ""}
                      <SrcLink url={c.sourceUrl} />
                    </li>
                  ))}
                </ul>
              )}
            </Panel>

            <Panel
              icon={<Network className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />}
              title="Subsidiary financials"
              subtitle="subsidiary/JV annual numbers (weekly Sunday AI extraction over deep-research dossiers)"
              count={data.subsidiaries.length}
            >
              {data.subsidiaries.length === 0 ? (
                <Empty what="subsidiary financials" how="the weekly Sunday 21:15 AI extraction needs stored deep-research dossiers (and an AI key)" />
              ) : (
                <ul className="max-h-96 space-y-1 overflow-y-auto px-3 py-2">
                  {data.subsidiaries.map((s) => (
                    <li key={s.id} className="text-13 leading-snug text-term-subtle">
                      <button type="button" onClick={() => onOpenTicker(s.parentTicker)} className="font-mono font-semibold text-term-fg hover:text-teal-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:text-teal-300" title="Open the live dossier">
                        {s.parentTicker}
                      </button>{" "}
                      → <span className="text-term-fg">{s.subsidiaryName}</span> (FY{s.fy}{s.ownershipPct != null ? `, ${fmtNum(s.ownershipPct, 0)}% owned` : ""}): revenue {fmtNum(s.revenueCr)} ₹cr · PAT {fmtNum(s.patCr)} ₹cr · net worth {fmtNum(s.netWorthCr)} ₹cr
                      <SrcLink url={s.sourceUrl} />
                    </li>
                  ))}
                </ul>
              )}
            </Panel>

            <Panel
              icon={<ShieldCheck className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />}
              title="Bulk & block deals"
              subtitle="the exchange deal registers — the smart-money layer (daily 20:15 sweep)"
              count={data.deals.length}
            >
              {data.deals.length === 0 ? (
                <Empty what="bulk/block deals" how="the daily 20:15 register sweep has not run/stored yet" />
              ) : (
                <ul className="max-h-96 space-y-1 overflow-y-auto px-3 py-2">
                  {data.deals.map((d) => (
                    <li key={d.id} className="text-13 leading-snug text-term-subtle">
                      <span className="rounded-md border border-term-border bg-term-inset px-1 font-mono text-11 text-term-muted">{d.dealType}</span>{" "}
                      {d.dateKey} — <span className="text-term-fg">{d.companyName}</span>
                      {d.ticker ? (
                        <>
                          {" "}
                          <button type="button" onClick={() => onOpenTicker(d.ticker!)} className="font-mono text-12 text-teal-700 underline decoration-dotted underline-offset-2 hover:text-teal-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300 dark:hover:text-teal-400" title="Open the live dossier">
                            {d.ticker}
                          </button>
                        </>
                      ) : null}
                      {d.valueCr != null ? ` · ${fmtNum(d.valueCr)} ₹cr` : ""}{d.quantity != null ? ` · ${Number(d.quantity).toLocaleString("en-IN")} sh` : ""}{d.priceRupees != null ? ` @ ₹${fmtNum(d.priceRupees, 2)}` : ""}
                      {d.buyerName ? ` · buyer ${d.buyerName}` : ""}{d.sellerName ? ` · seller ${d.sellerName}` : ""}
                      <SrcLink url={d.sourceUrl} />
                    </li>
                  ))}
                </ul>
              )}
            </Panel>

            <Panel
              icon={<ShieldCheck className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />}
              title="Rating actions"
              subtitle="the credit-rating feed — the earliest objective trouble signal (weekly Monday sweep)"
              count={data.ratings.length}
            >
              {data.ratings.length === 0 ? (
                <Empty what="rating actions" how="the weekly Monday 21:00 credit-rating sweep has not run/stored yet" />
              ) : (
                <ul className="max-h-96 space-y-1 overflow-y-auto px-3 py-2">
                  {data.ratings.map((r) => (
                    <li key={r.id} className="text-13 leading-snug text-term-subtle">
                      <span className={cn("rounded-md border px-1 font-mono text-11", r.action === "DOWNGRADE" ? "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300" : r.action === "UPGRADE" ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "border-term-border bg-term-inset text-term-muted")}>
                        {r.action}
                      </span>{" "}
                      <button type="button" onClick={() => onOpenTicker(r.ticker)} className="font-mono font-semibold text-term-fg hover:text-teal-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:text-teal-300" title="Open the live dossier">
                        {r.ticker}
                      </button>{" "}
                      {r.dateKey} — {r.agency} {r.rating}{r.outlook ? ` · outlook ${r.outlook}` : ""}
                      <SrcLink url={r.sourceUrl} />
                      {r.rationale ? (
                        <details className="mt-1">
                          <summary className="cursor-pointer rounded-md text-11 text-term-faint focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50">why (the agency&apos;s own rationale)</summary>
                          <p className="mt-1 max-w-3xl text-12 leading-relaxed text-term-faint">{r.rationale}</p>
                        </details>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>

          <Panel
            icon={<LineChart className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />}
            title="Participant-wise OI (net contracts by class)"
            subtitle={`as of ${data.participantOi?.asOfKey ?? "—"} · the five NSE client classes`}
            count={data.participantOi?.rows.length ?? 0}
          >
            {data.participantOi == null || data.participantOi.error != null ? (
              <p className="px-3 py-4 text-13 leading-relaxed text-term-faint">
                {data.participantOi == null
                  ? "The participant-OI read is not available yet — nothing guessed."
                  : data.participantOi.error}
              </p>
            ) : data.participantOi.rows.length === 0 ? (
              <Empty what="participant-wise OI rows" how="the daily participant-OI sweep has not stored any yet (run FETCH ALL or the matching fetch card in Settings → Data)" />
            ) : (
              <div className="px-3 py-3">
                <ul className="space-y-1">
                  {data.participantOi.rows.map((r) => (
                    <li key={`poi-${r.clientType}`} className="font-mono text-12 leading-snug text-term-subtle">
                      <span className="inline-block w-20 font-semibold text-term-fg">{r.clientType}</span>
                      index fut{" "}
                      <span className={(r.indexFutNet ?? 0) > 0 ? "text-emerald-700 dark:text-emerald-300" : (r.indexFutNet ?? 0) < 0 ? "text-rose-700 dark:text-rose-300" : "text-term-fg"}>
                        {r.indexFutNet == null ? "—" : r.indexFutNet.toLocaleString("en-IN")}
                      </span>{" "}
                      · stock fut{" "}
                      <span className={(r.stockFutNet ?? 0) > 0 ? "text-emerald-700 dark:text-emerald-300" : (r.stockFutNet ?? 0) < 0 ? "text-rose-700 dark:text-rose-300" : "text-term-fg"}>
                        {r.stockFutNet == null ? "—" : r.stockFutNet.toLocaleString("en-IN")}
                      </span>{" "}
                      · index opt{" "}
                      <span className={(r.indexOptNet ?? 0) > 0 ? "text-emerald-700 dark:text-emerald-300" : (r.indexOptNet ?? 0) < 0 ? "text-rose-700 dark:text-rose-300" : "text-term-fg"}>
                        {r.indexOptNet == null ? "—" : r.indexOptNet.toLocaleString("en-IN")}
                      </span>{" "}
                      · stock opt{" "}
                      <span className={(r.stockOptNet ?? 0) > 0 ? "text-emerald-700 dark:text-emerald-300" : (r.stockOptNet ?? 0) < 0 ? "text-rose-700 dark:text-rose-300" : "text-term-fg"}>
                        {r.stockOptNet == null ? "—" : r.stockOptNet.toLocaleString("en-IN")}
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-11 leading-relaxed text-term-faint">{data.participantOi.note}</p>
              </div>
            )}
          </Panel>

          <Panel
            icon={<ShieldCheck className="h-4 w-4 text-rose-700 dark:text-rose-300" aria-hidden />}
            title="Legal proceedings — NCLT/NCLAT/SAT (latest 40)"
            subtitle="the insolvency + enforcement tail — stored only when a listed-universe company is among the parties"
            count={data.legal?.length ?? 0}
          >
            {(data.legal ?? []).length === 0 ? (
              <Empty what="legal proceedings" how="the weekly Monday 21:50 legal-proceedings sweep has not stored rows for your universe yet (ibbi.gov.in + sat.gov.in are free — run FETCH ALL)" />
            ) : (
              <ul className="max-h-96 space-y-1 overflow-y-auto px-3 py-2">
                {(data.legal ?? []).map((l) => (
                  <li key={l.id} className="text-13 leading-snug text-term-subtle">
                    <span className={cn("rounded-md border px-1 font-mono text-11", l.body === "NCLT" ? "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300" : l.body === "NCLAT" ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300" : "border-violet-500/40 bg-violet-500/10 text-violet-700 dark:text-violet-300")}>
                      {l.body}
                    </span>{" "}
                    <button type="button" onClick={() => onOpenTicker(l.ticker)} className="font-mono font-semibold text-term-fg hover:text-teal-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:text-teal-300" title="Open the live dossier">
                      {l.ticker}
                    </button>{" "}
                    {l.dateKey} — {l.stage}
                    {l.caseNumber ? ` · ${l.caseNumber}` : ""} · party: {l.partyName}
                    <SrcLink url={l.sourceUrl} />
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel
            icon={<ShieldCheck className="h-4 w-4 text-rose-700 dark:text-rose-300" aria-hidden />}
            title="SEBI enforcement orders (latest 40)"
            subtitle="the securities regulator's own orders — categories verbatim from the listing, stored only when a listed-universe company is among the respondents"
            count={data.sebiOrders?.length ?? 0}
          >
            {(data.sebiOrders ?? []).length === 0 ? (
              <Empty what="SEBI enforcement orders" how="the weekly Monday 22:10 SEBI orders sweep has not stored rows for your universe yet (sebi.gov.in is free — run FETCH ALL or the deep-layers sweep)" />
            ) : (
              <ul className="max-h-96 space-y-1 overflow-y-auto px-3 py-2">
                {(data.sebiOrders ?? []).map((o) => (
                  <li key={o.id} className="text-13 leading-snug text-term-subtle">
                    <span className="rounded-md border border-rose-500/40 bg-rose-500/10 px-1 font-mono text-11 text-rose-700 dark:text-rose-300">
                      SEBI
                    </span>{" "}
                    <button type="button" onClick={() => onOpenTicker(o.ticker)} className="font-mono font-semibold text-term-fg hover:text-teal-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:text-teal-300" title="Open the live dossier">
                      {o.ticker}
                    </button>{" "}
                    {o.dateKey} — {o.category}
                    {o.orderNo ? ` · ${o.orderNo}` : ""} · respondent: {o.partyName}
                    <span className="block text-11 text-term-faint">{o.summary}</span>
                    <SrcLink url={o.orderUrl} />
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel
            icon={<ShieldCheck className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />}
            title="US-FDA approvals (latest 40)"
            subtitle="the drugsfda approvals feed — ANDA/NDA/BLA actions, India-relevant applicants matched"
            count={data.fdaApprovals?.length ?? 0}
          >
            {(data.fdaApprovals ?? []).length === 0 ? (
              <Empty what="US-FDA approval rows" how="the usfda-approvals sweep has not stored any yet (run FETCH ALL or the matching fetch card in Settings → Data)" />
            ) : (
              <ul className="max-h-72 space-y-1 overflow-y-auto px-3 py-3">
                {(data.fdaApprovals ?? []).map((r) => (
                  <li key={r.id} className="font-mono text-12 leading-snug text-term-subtle">
                    <span className="font-semibold text-term-fg">{r.approvalDateKey ?? "—"}</span>{" "}
                    {r.drugName ?? "(unnamed)"}{r.approvalType ? ` · ${r.approvalType}` : ""}{r.dosageForm ? ` · ${r.dosageForm}` : ""}
                    {r.applicantName ? <span className="block text-11 text-term-faint">{r.applicantName}</span> : null}
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel
            icon={<TriangleAlert className="h-4 w-4 text-rose-700 dark:text-rose-300" aria-hidden />}
            title="US-FDA recalls (latest 40)"
            subtitle="the openFDA enforcement feed — India-linked recall classifications, statuses and reasons"
            count={data.fdaRecalls?.length ?? 0}
          >
            {(data.fdaRecalls ?? []).length === 0 ? (
              <Empty what="US-FDA recall rows" how="the fda-recalls sweep has not stored any yet (run FETCH ALL or the matching fetch card in Settings → Data)" />
            ) : (
              <ul className="max-h-72 space-y-1 overflow-y-auto px-3 py-3">
                {(data.fdaRecalls ?? []).map((r) => (
                  <li key={r.id} className="font-mono text-12 leading-snug text-term-subtle">
                    <span className="font-semibold text-term-fg">{r.reportDateKey ?? "—"}</span>{" "}
                    {r.recallingFirm}{r.classification ? ` · ${r.classification}` : ""}{r.status ? ` · ${r.status}` : ""}
                    {r.brandName || r.genericName ? <span className="block text-11 text-term-faint">{[r.brandName, r.genericName].filter(Boolean).join(" / ")}{r.reasonForRecall ? ` — ${r.reasonForRecall}` : ""}</span> : null}
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel
            icon={<Landmark className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />}
            title="Quarterly balance-sheet legs (latest 60)"
            subtitle="screener's quarterly BS+cash-flow columns — borrowings, reserves, cash from ops per quarter"
            count={data.quarterlyBs?.length ?? 0}
          >
            {(data.quarterlyBs ?? []).length === 0 ? (
              <Empty what="quarterly balance-sheet rows" how="the quarterly balance-sheet sweep has not stored any yet (it rides the company imports — run FETCH ALL or import a company)" />
            ) : (
              <ul className="max-h-72 space-y-1 overflow-y-auto px-3 py-3">
                {(data.quarterlyBs ?? []).map((r) => (
                  <li key={r.id} className="font-mono text-12 leading-snug text-term-subtle">
                    <button type="button" onClick={() => onOpenTicker(r.ticker)} className="font-semibold text-term-fg hover:text-teal-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:text-teal-300" title="Open the live dossier">
                      {r.ticker}
                    </button>{" "}
                    {r.periodLabel} · borrowings <span className="text-term-fg">{fmtNum(r.borrowingsCr, 0)}</span> cr · reserves <span className="text-term-fg">{fmtNum(r.reservesCr, 0)}</span> · CFO <span className="text-term-fg">{fmtNum(r.cashFromOpsCr, 0)}</span> cr{r.totalAssetsCr != null ? ` · assets ${fmtNum(r.totalAssetsCr, 0)} cr` : ""}
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <p className="text-12 leading-relaxed text-term-faint">{data.note}</p>
        </>
      )}
    </div>
  );
}
