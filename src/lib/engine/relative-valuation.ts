import type { CompanyProfile, YearlyFinancials, RelativeValuation, PeerRow } from "./types";
import { safeDiv, mean } from "./math";
import { industryGroup } from "./industry";

import { robustZ } from "./robust-statistics";

export interface SectorContext {
  medianPe?: number | null;
  medianEvEbitda?: number | null;
  medianPb?: number | null;
  peers: PeerRow[];

  peerPeSample?: number[] | null;

  peerPbSample?: number[] | null;

  fencedPeerCount?: number | null;
}

function median(nums: number[]): number | null {
  if (nums.length < 3) return null;

  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function buildRelativeValuation(
  profile: CompanyProfile,
  fys: YearlyFinancials[],
  sectorCtx: SectorContext
): RelativeValuation {
  const financial = profile.companyType === "financial";
  const latest = fys[fys.length - 1];
  const mcap = profile.marketCapCr ?? null;
  const notes: string[] = [];

  if (!latest || mcap === null) {
    return {
      peers: sectorCtx.peers,
      interpretation: "Market data or the latest annual result is unavailable — no relative valuation is attempted (missing data is never estimated).",
      notes: ["Current price/market cap unavailable."],
    };
  }

  const pat3 = (() => {
    const pats = fys.slice(-3).map((f) => f.pat ?? null).filter((p): p is number => p !== null);
    return pats.length ? mean(pats) : null;
  })();
  const cyclical = industryGroup(profile) === "cyclical";
  const normalizedPat = cyclical ? (pat3 ?? latest.pat ?? null) : (latest.pat ?? null);

  const currentPeRaw = safeDiv(mcap, normalizedPat) ?? null;
  const currentPe = currentPeRaw !== null && currentPeRaw > 0 ? currentPeRaw : null;
  if (cyclical) notes.push("Cyclical: P/E computed on 3-yr NORMALISED earnings — the trailing year flatters cyclicals at exactly the wrong time.");

  const histPe = fys.map((f) => f.histPe ?? null).filter((v): v is number => v !== null && v > 0);
  const medianPe5y = median(histPe.slice(-5));
  const medianPe10y = median(histPe.slice(-10));
  if (histPe.length < 3) notes.push("Fewer than 3 historical P/E observations on record — own-history medians are withheld rather than guessed.");

  const histPb = fys.map((f) => f.histPb ?? null).filter((v): v is number => v !== null && v > 0);
  const medianPb5y = median(histPb.slice(-5));
  const medianPb10y = median(histPb.slice(-10));

  const currentPbRaw = safeDiv(mcap, latest.equity ?? null) ?? null;
  const currentPb = currentPbRaw !== null && currentPbRaw > 0 ? currentPbRaw : null;

  const peVs5yPct = currentPe !== null && medianPe5y !== null ? ((currentPe - medianPe5y) / medianPe5y) * 100 : null;
  const peVs10yPct = currentPe !== null && medianPe10y !== null ? ((currentPe - medianPe10y) / medianPe10y) * 100 : null;
  const pbVs5yPct = currentPb !== null && medianPb5y !== null ? ((currentPb - medianPb5y) / medianPb5y) * 100 : null;
  const pbVs10yPct = currentPb !== null && medianPb10y !== null ? ((currentPb - medianPb10y) / medianPb10y) * 100 : null;

  const peVsSectorRobustZ =
    currentPe !== null && sectorCtx.peerPeSample && sectorCtx.peerPeSample.length >= 3
      ? robustZ(currentPe, sectorCtx.peerPeSample)
      : null;
  const pbVsSectorRobustZ =
    currentPb !== null && sectorCtx.peerPbSample && sectorCtx.peerPbSample.length >= 3
      ? robustZ(currentPb, sectorCtx.peerPbSample)
      : null;
  if (peVsSectorRobustZ !== null && Math.abs(peVsSectorRobustZ) >= 3)
    notes.push(
      `P/E sits ${peVsSectorRobustZ >= 0 ? "+" : ""}${peVsSectorRobustZ.toFixed(1)} robust-σ from the sector center (winsorized 5/95 cross-section) — ${
        peVsSectorRobustZ > 0 ? "a genuine premium, not sector noise" : "a genuine discount, not sector noise"
      }.`
    );
  if (pbVsSectorRobustZ !== null && Math.abs(pbVsSectorRobustZ) >= 3)
    notes.push(
      `P/B sits ${pbVsSectorRobustZ >= 0 ? "+" : ""}${pbVsSectorRobustZ.toFixed(1)} robust-σ from the sector center (winsorized 5/95 cross-section).`
    );
  if ((sectorCtx.fencedPeerCount ?? 0) > 0)
    notes.push(
      `${sectorCtx.fencedPeerCount} of ${sectorCtx.peers.length} sector peers sit outside the Tukey fences (1.5×IQR) — flagged in the peer table; the sector statistics are winsorized (5/95) so those outliers cannot drag them.`
    );

  const evEbitda = (() => {
    if (financial) return null;
    const nd = latest.totalDebt != null ? latest.totalDebt - (latest.cash ?? 0) : null;
    const ev = mcap + (nd ?? 0);
    return safeDiv(ev, latest.ebitda ?? null);
  })();
  const pFcf = financial ? null : safeDiv(mcap, latest.fcf ?? null);
  const fcfYieldPct = financial ? null : safeDiv(latest.fcf ?? null, mcap) !== null ? ((latest.fcf as number) / mcap) * 100 : null;

  const interpretation = (() => {
    if (financial) {
      const vs5 = pbVs5yPct !== null ? `${currentPb?.toFixed(1)}× vs 5-yr own median ${medianPb5y?.toFixed(1)}× (${pbVs5yPct >= 0 ? "+" : ""}${pbVs5yPct.toFixed(0)}%)` : "own-history P/B comparison unavailable";
      const vsSector = sectorCtx.medianPb != null && currentPb !== null ? `sector median ${sectorCtx.medianPb.toFixed(1)}×` : "sector median unavailable";
      const verdict =
        pbVs5yPct !== null
          ? pbVs5yPct <= -15
            ? "trading BELOW its own historical book multiple — that is either value or a market verdict on asset quality; the ROE trend decides which."
            : pbVs5yPct >= 15
              ? "trading ABOVE its own history — the price already pays for the franchise; the justified-P/B cross-check (DCF panel) is the right stress test."
              : "broadly in line with its own historical book multiple."
          : "P/B history insufficient for comparison.";
      return `For a lender, price-to-book is the primary multiple. Current P/B ${vs5}, ${vsSector} — ${verdict}`;
    }
    const vs5 = peVs5yPct !== null ? `${currentPe?.toFixed(1)}× vs 5-yr own median ${medianPe5y?.toFixed(1)}× (${peVs5yPct >= 0 ? "+" : ""}${peVs5yPct.toFixed(0)}%)` : "own-history comparison unavailable";
    const vs10 = peVs10yPct !== null ? `10-yr median ${medianPe10y?.toFixed(1)}× (${peVs10yPct >= 0 ? "+" : ""}${peVs10yPct.toFixed(0)}%)` : "";
    const vsSector = sectorCtx.medianPe != null ? `sector median ${sectorCtx.medianPe.toFixed(1)}×` : "sector median unavailable";
    const verdict =
      peVs5yPct !== null
        ? peVs5yPct <= -15
          ? "the multiple has compressed versus its own history — a fallen valuation on a proven compounder is exactly what the Saurabh Mukherjea discipline hunts for, PROVIDED the fundamentals chapters (not this panel) still check out."
          : peVs5yPct >= 15
            ? "the multiple sits above its own history — you are paying a premium that future growth must justify; demand a margin of safety elsewhere."
            : "the multiple is broadly where this company has traded."
        : "P/E history insufficient for comparison.";
    return `Current P/E ${vs5}${vs10 ? `, ${vs10}` : ""}; ${vsSector}; EV/EBITDA ${evEbitda?.toFixed(1) ?? "—"}×; FCF yield ${fcfYieldPct?.toFixed(1) ?? "—"}% — ${verdict}`;
  })();

  if (sectorCtx.peers.length > 0)
    notes.push(`Peer set = ${sectorCtx.peers.length} companies in the same sector (multiples computed identically — cyclicals on normalised earnings).`);
  else notes.push("No sector peers available for comparison.");

  return {
    currentPe,
    medianPe5y,
    medianPe10y,
    peVs5yPct,
    peVs10yPct,
    currentPb,
    medianPb5y,
    medianPb10y,
    pbVs5yPct,
    pbVs10yPct,
    evEbitda,
    pFcf: pFcf !== null && pFcf > 0 ? pFcf : null,
    fcfYieldPct,
    sectorMedianPe: sectorCtx.medianPe ?? null,
    sectorMedianEvEbitda: sectorCtx.medianEvEbitda ?? null,
    sectorMedianPb: sectorCtx.medianPb ?? null,
    ...(peVsSectorRobustZ !== null ? { peVsSectorRobustZ } : {}),
    ...(pbVsSectorRobustZ !== null ? { pbVsSectorRobustZ } : {}),
    peers: sectorCtx.peers,
    interpretation,
    notes,
  };
}
