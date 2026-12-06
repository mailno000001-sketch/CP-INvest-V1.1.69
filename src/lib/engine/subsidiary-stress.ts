export interface ConsolidatedFinancials {

  pat: number | null;

  revenue: number | null;
}

export interface SubsidiaryFinancialRow {

  subsidiaryName: string;

  patCr: number | null;

  revenueCr: number | null;

  ownershipPct?: number | null;
}

export interface SubsidiaryStressResult {

  stressScore: 0 | 1 | 2 | null;

  lossPct: number | null;

  revenueShare: number | null;

  lossMakers: string[];

  note: string;
}

const LOSS_PCT_DISPLAY_CAP = 999;

const LOSS_PCT_SEVERE = 50;
const LOSS_PCT_MODERATE = 25;

const REVENUE_SHARE_ADD = 50;

const OWNERSHIP_NOTE_MAX_NAMES = 3;

function finiteOrNull(v: number | null | undefined): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

export function subsidiaryStress(
  consolidated: ConsolidatedFinancials,
  subsidiaries: ReadonlyArray<SubsidiaryFinancialRow>,
): SubsidiaryStressResult {

  const pat = finiteOrNull(consolidated.pat);
  if (pat === null || pat <= 0) {
    return {
      stressScore: null,
      lossPct: null,
      revenueShare: null,
      lossMakers: [],
      note: "CONSOLIDATED PAT MISSING/NON_POSITIVE — cannot scale",
    };
  }

  const usable = subsidiaries.filter(
    (s) => finiteOrNull(s.patCr) !== null || finiteOrNull(s.revenueCr) !== null,
  );
  if (usable.length === 0) {
    return {
      stressScore: null,
      lossPct: null,
      revenueShare: null,
      lossMakers: [],
      note: "NO_SUBSIDIARY_DATA",
    };
  }

  const patNullRows = usable.filter((s) => finiteOrNull(s.patCr) === null).length;

  const lossMakerRows = usable.filter((s) => {
    const p = finiteOrNull(s.patCr);
    return p !== null && p < 0;
  });
  const names = lossMakerRows.map((s) => s.subsidiaryName);

  if (lossMakerRows.length === 0) {
    const revenue = finiteOrNull(consolidated.revenue);
    const caveats: string[] = [];
    if (patNullRows > 0) {
      caveats.push(
        `PAT_NULL_ROWS(${patNullRows}) — subsidiary PAT not reported, the row cannot be classified`,
      );
    }
    return {
      stressScore: 0,
      lossPct: 0,
      revenueShare: revenue !== null && revenue > 0 ? 0 : null,
      lossMakers: [],
      note:
        caveats.length > 0
          ? "NO_LOSS_MAKING_SUBSIDIARIES · " + caveats.join(" · ")
          : "NO_LOSS_MAKING_SUBSIDIARIES",
    };
  }

  let lossAbsSum = 0;
  for (const s of lossMakerRows) {
    const p = finiteOrNull(s.patCr);
    if (p !== null) lossAbsSum += Math.abs(p);
  }
  const rawLossPct = (lossAbsSum / Math.abs(pat)) * 100;
  const capped = !Number.isFinite(rawLossPct) || rawLossPct > LOSS_PCT_DISPLAY_CAP;
  const lossPct = capped ? LOSS_PCT_DISPLAY_CAP : rawLossPct;

  const revenue = finiteOrNull(consolidated.revenue);
  let revenueShare: number | null = null;
  let lmRevenueNull = 0;
  if (revenue !== null && revenue > 0) {
    let lmRev = 0;
    for (const s of lossMakerRows) {
      const r = finiteOrNull(s.revenueCr);
      if (r !== null) lmRev += r;
      else lmRevenueNull++;
    }
    const share = (lmRev / revenue) * 100;
    revenueShare = Number.isFinite(share) ? share : null;
  }

  let score = 0;
  if (lossPct >= LOSS_PCT_SEVERE) score = 2;
  else if (lossPct >= LOSS_PCT_MODERATE) score = 1;
  if (revenueShare !== null && revenueShare >= REVENUE_SHARE_ADD) score += 1;
  const stressScore: 0 | 1 | 2 = score >= 2 ? 2 : score === 1 ? 1 : 0;

  const shown = names.slice(0, OWNERSHIP_NOTE_MAX_NAMES);
  const more = names.length - shown.length;
  const parts: string[] = [
    `Loss-makers (${names.length}): ${shown.join(", ")}${more > 0 ? ` +${more} more` : ""}`,
  ];
  if (capped) {
    parts.push(
      `LOSS_PCT_CAPPED_AT_${LOSS_PCT_DISPLAY_CAP} (raw ${rawLossPct.toFixed(2)}% of consolidated PAT)`,
    );
  }
  if (revenueShare === null) {
    parts.push(
      "REVENUE_SHARE_UNAVAILABLE — consolidated revenue missing or non-positive; the revenue leg of the score is skipped",
    );
  }
  if (lmRevenueNull > 0) {
    parts.push(
      `LOSS_MAKER_REVENUE_NULL(${lmRevenueNull}) — treated as 0 in the revenue share (understates the locked-up revenue)`,
    );
  }
  if (patNullRows > 0) {
    parts.push(
      `PAT_NULL_ROWS(${patNullRows}) — subsidiary PAT not reported, the row cannot be classified`,
    );
  }

  return {
    stressScore,
    lossPct,
    revenueShare,
    lossMakers: names,
    note: parts.join(" · "),
  };
}
