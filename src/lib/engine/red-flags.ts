import type { CompanyProfile, YearlyFinancials, RedFlag, RedFlagReport, RedFlagSeverity } from "./types";
import { benfordAnalysis } from "./benford";
import { fieldCagr, sharesCagr } from "./metrics";
import { prevAdjacent, roundTo } from "./math";

function cagrOf(fys: YearlyFinancials[], field: keyof YearlyFinancials, years: number): number | null {
  return fieldCagr(fys, field, years);
}

const BENFORD_FIELDS = [
  "revenue",
  "pat",
  "ebitda",
  "cfo",
  "fcf",
  "eps",
  "totalDebt",
  "equity",
  "cash",
] as const;

export function redFlagScan(
  profile: CompanyProfile,
  fys: YearlyFinancials[]
): RedFlagReport {
  const flags: RedFlag[] = [];
  const financial = profile.companyType === "financial";
  let checked = 0;
  let clean = 0;
  let insufficient = 0;

  const lastN = (n: number) => fys.slice(-n);

  checked++;
  if (!financial) {
    const debtC = cagrOf(fys, "totalDebt", 3);
    const revC = cagrOf(fys, "revenue", 3);
    const deNow = fys[fys.length - 1];
    const de = deNow && deNow.equity ? (deNow.totalDebt ?? 0) / deNow.equity : null;
    if (debtC !== null && revC !== null && debtC > revC + 10 && (de ?? 0) > 0.8) {
      const sev: RedFlagSeverity = debtC > revC + 20 ? "high" : "medium";
      flags.push({
        key: "debt-growth",
        rule: "Debt growing materially faster than revenue (3-yr CAGR) with D/E above 0.8×",
        severity: sev,
        message: `Potential Risk — Requires Investigation: borrowings have compounded at ${debtC.toFixed(1)}%/yr over 3 years while revenue compounded at ${revC.toFixed(1)}%/yr. Leverage is growing ahead of the business.`,
        evidence: [
          `Total debt CAGR 3Y ${debtC.toFixed(1)}% vs revenue CAGR 3Y ${revC.toFixed(1)}%`,
          de !== null ? `Debt/Equity now ${de.toFixed(2)}×` : "D/E not computable",
        ],
        yearsAffected: lastN(3).map((f) => f.fiscalYear),
      });
    } else clean++;
  } else clean++;

  checked++;
  if (!financial) {
    const recC = cagrOf(fys, "receivables", 3);
    const revC = cagrOf(fys, "revenue", 3);
    if (recC !== null && revC !== null && recC > revC + 10) {
      const last = [...fys].reverse().find((f) => f.receivables != null);
      const windowStartYear = (last ? last.year : (fys[fys.length - 1]?.year ?? 0)) - 3;
      const first =
        fys.find((f) => f.receivables != null && f.year >= windowStartYear) ??
        fys.find((f) => f.receivables != null);
      const dsoFirst = first && first.revenue ? (first.receivables! / first.revenue) * 365 : null;
      const dsoLast = last && last.revenue ? (last.receivables! / last.revenue) * 365 : null;
      flags.push({
        key: "receivables-growth",
        rule: "Trade receivables CAGR (3Y) exceeds revenue CAGR by more than 10pp",
        severity: recC > revC + 20 ? "high" : "medium",
        message: `Potential Risk — Requires Investigation: receivables are compounding at ${recC.toFixed(1)}%/yr vs revenue at ${revC.toFixed(1)}%/yr${dsoFirst && dsoLast ? `; collection days stretched from ${dsoFirst.toFixed(0)} to ${dsoLast.toFixed(0)} days` : ""}. Sales may be increasingly financed by the company rather than paid for by customers.`,
        evidence: [
          `Receivables CAGR 3Y ${recC.toFixed(1)}% vs revenue CAGR 3Y ${revC.toFixed(1)}%`,
          dsoFirst && dsoLast ? `DSO ${dsoFirst.toFixed(0)} → ${dsoLast.toFixed(0)} days` : "DSO not computable",
        ],
        yearsAffected: lastN(3).map((f) => f.fiscalYear),
      });
    } else clean++;
  } else clean++;

  checked++;
  if (!financial) {
    const invC = cagrOf(fys, "inventory", 3);
    const revC = cagrOf(fys, "revenue", 3);
    if (invC !== null && revC !== null && invC > revC + 10) {
      flags.push({
        key: "inventory-buildup",
        rule: "Inventory CAGR (3Y) exceeds revenue CAGR by more than 10pp",
        severity: invC > revC + 20 ? "medium" : "low",
        message: `Potential Risk — Requires Investigation: inventory is compounding at ${invC.toFixed(1)}%/yr vs revenue at ${revC.toFixed(1)}%/yr. Stock may be building ahead of real demand (or channel stuffing) — check management commentary and obsolescence provisions.`,
        evidence: [
          `Inventory CAGR 3Y ${invC.toFixed(1)}% vs revenue CAGR 3Y ${revC.toFixed(1)}%`,
        ],
        yearsAffected: lastN(3).map((f) => f.fiscalYear),
      });
    } else clean++;
  } else clean++;

  checked++;
  {
    if (financial) {
      clean++;
    } else {
      const last5 = lastN(5).filter((f) => f.pat != null && f.pat > 0 && f.cfo != null);
      const weak = last5.filter((f) => (f.cfo! / f.pat!) < 0.8);
      if (last5.length >= 3 && weak.length >= 3) {
        const avg = last5.reduce((s, f) => s + f.cfo! / f.pat!, 0) / last5.length;
        flags.push({
          key: "cfo-below-pat",
          rule: "CFO/PAT below 0.8× in at least 3 of the last 5 profitable years",
          severity: "high",
          message: `Potential Risk — Requires Investigation: operating cash flow has stayed below 80% of reported profit in ${weak.length} of the last ${last5.length} profitable years (average CFO/PAT ${avg.toFixed(2)}×). Earnings are accrual-heavy — reconcile working capital in the cash-flow statement before trusting the P&L.`,
          evidence: weak.map((f) => `${f.fiscalYear}: CFO/PAT ${((f.cfo! / f.pat!) as number).toFixed(2)}×`),
          yearsAffected: weak.map((f) => f.fiscalYear),
        });
      } else if (last5.length >= 3) clean++;
      else insufficient++;
    }
  }

  checked++;
  {
    const dil = sharesCagr(fys, 5);
    if (dil !== null && dil > 3) {
      flags.push({
        key: "dilution",
        rule: "Share count CAGR (5Y) above 3%/yr",
        severity: dil > 8 ? "high" : "medium",
        message: `Potential Risk — Requires Investigation: shares outstanding have compounded ${dil.toFixed(1)}%/yr over 5 years — roughly ${Math.round(Math.pow(1 + dil / 100, 5) * 100 - 100)}% more shares in circulation. Per-share compounding lags business growth; examine whether the issuance funded genuine value-creating growth, ESOPs, or survival.`,
        evidence: [`Share count CAGR 5Y ${dil.toFixed(1)}%/yr`],
        yearsAffected: lastN(5).map((f) => f.fiscalYear),
      });
    } else if (dil !== null) clean++;
    else insufficient++;
  }

  checked++;
  {
    const latest = fys[fys.length - 1];
    const pledge = latest?.promoterPledge ?? null;
    const promoter = latest?.promoterHolding ?? null;
    if (pledge !== null && promoter !== null) {
      if (pledge > 25) {
        flags.push({
          key: "pledge",
          rule: "Promoter pledge above 25% of promoter holding",
          severity: "high",
          message: `Potential Risk — Requires Investigation: ${pledge.toFixed(0)}% of the promoter's ${promoter.toFixed(0)}% holding is pledged. A price fall can trigger margin calls, forcing promoter sales and destabilising control — read the pledge disclosures and their stated purpose.`,
          evidence: [`Pledge ${pledge.toFixed(0)}% of promoter holding (latest disclosed year)`],
          yearsAffected: [latest!.fiscalYear],
        });
      } else if (pledge > 10) {
        flags.push({
          key: "pledge",
          rule: "Promoter pledge above 10% of promoter holding",
          severity: "medium",
          message: `Potential Risk — Requires Investigation: ${pledge.toFixed(0)}% of the promoter holding is pledged. Moderate, but the collateral chain deserves monitoring every quarter.`,
          evidence: [`Pledge ${pledge.toFixed(0)}% of promoter holding`],
          yearsAffected: [latest!.fiscalYear],
        });
      } else clean++;
    } else clean++;
  }

  checked++;
  if (!financial) {
    const series: { year: string; roce: number }[] = [];
    for (let i = 1; i < fys.length; i++) {
      const f = fys[i];
      const p = prevAdjacent(fys, i);
      if (!p) continue;

      if (f.ebit == null || f.equity == null || f.totalDebt == null) continue;
      if (p.equity == null || p.totalDebt == null) continue;
      const ce = (f.equity + f.totalDebt + p.equity + p.totalDebt) / 2;
      if (ce > 0) series.push({ year: f.fiscalYear, roce: (f.ebit / ce) * 100 });
    }
    if (series.length >= 5) {
      const last3 = series.slice(-3);
      const before = series.slice(0, -3);
      const avgBefore = before.length ? before.reduce((s, x) => s + x.roce, 0) / before.length : null;
      const declining = last3.length === 3 && last3[0].roce > last3[1].roce && last3[1].roce > last3[2].roce;
      const drop = avgBefore !== null ? avgBefore - last3[last3.length - 1].roce : null;
      if (declining || (drop !== null && drop > 3)) {
        flags.push({
          key: "falling-roce",
          rule: "ROCE declined 3 consecutive years, or latest ROCE is >300bps below the earlier-period average",
          severity: drop !== null && drop > 6 ? "high" : "medium",
          message: `Potential Risk — Requires Investigation: returns on capital are eroding${declining ? " (three consecutive down years)" : ""}${drop !== null ? ` — latest ROCE ${last3[last3.length - 1].roce.toFixed(1)}% vs ${avgBefore!.toFixed(1)}% average in the earlier period` : ""}. Competitive position or pricing power may be weakening, or capital is being parked in low-return assets.`,
          evidence: series.slice(-5).map((s) => `${s.year}: ROCE ${s.roce.toFixed(1)}%`),
          yearsAffected: last3.map((s) => s.year),
        });
      } else clean++;
    } else clean++;
  } else clean++;

  checked++;
  {
    const marginField = financial ? "pat" : "ebitda";
    const series: { year: string; m: number }[] = [];
    for (const f of fys) {
      const rev = f.revenue;
      const m = f[marginField] as number | null;
      if (rev != null && rev > 0 && m != null) series.push({ year: f.fiscalYear, m: (m / rev) * 100 });
    }
    if (series.length >= 6) {
      const last = series[series.length - 1].m;
      const y3 = series[series.length - 4]?.m ?? null;
      if (y3 !== null && y3 - last > 3) {
        flags.push({
          key: "falling-margins",
          rule: `${financial ? "Net" : "EBITDA"} margin down more than 300bps vs 3 years ago`,
          severity: y3 - last > 6 ? "high" : "medium",
          message: `Potential Risk — Requires Investigation: ${financial ? "net" : "EBITDA"} margin has compressed from ${y3.toFixed(1)}% to ${last.toFixed(1)}% over three years — ${((y3 - last)).toFixed(1)}pp of pricing power or cost position lost. Identify whether it is input costs, competition, or mix.`,
          evidence: series.slice(-4).map((s) => `${s.year}: ${s.m.toFixed(1)}%`),
          yearsAffected: series.slice(-3).map((s) => s.year),
        });
      } else clean++;
    } else clean++;
  }

  checked++;
  {
    const hits = fys
      .filter((f) => f.exceptionalItems != null && f.pat != null && Math.abs(f.pat!) > 0)
      .filter((f) => Math.abs(f.exceptionalItems!) > 0.1 * Math.abs(f.pat!))
      .map((f) => ({ year: f.fiscalYear, exc: f.exceptionalItems!, pat: f.pat! }));
    const recent = hits.filter((h) => {
      const yr = parseInt(h.year.replace("FY", ""));
      return yr >= (fys[fys.length - 1]?.year ?? 2024) - 2;
    });
    if (recent.length > 0) {
      flags.push({
        key: "exceptional-items",
        rule: "Exceptional/one-off items exceed 10% of PAT in any of the last 3 years",
        severity: recent.some((h) => Math.abs(h.exc) > 0.3 * Math.abs(h.pat)) ? "high" : "medium",
        message: `Potential Risk — Requires Investigation: large exceptional items appear in ${recent.map((h) => h.year).join(", ")} (${recent.map((h) => `${h.exc >= 0 ? "+" : ""}${h.exc.toLocaleString("en-IN")} cr vs PAT ${h.pat.toLocaleString("en-IN")} cr`).join("; ")}). Recurring "one-offs" blur the true run-rate earnings — normalise them yourself and read the notes to accounts.`,
        evidence: recent.map((h) => `${h.year}: exceptional ${h.exc.toLocaleString("en-IN")} cr (${((h.exc / Math.abs(h.pat)) * 100).toFixed(0)}% of |PAT|)`),
        yearsAffected: recent.map((h) => h.year),
      });
    } else clean++;
  }

  checked++;
  {
    if (financial) {
      clean++;
    } else {
      const hits = fys.filter((f) => {
        if (f.otherIncome == null || f.revenue == null || f.revenue <= 0) return false;
        const pbtProxy = (f.pat ?? 0) + (f.tax ?? 0);
        if (pbtProxy <= 0) return false;
        return f.otherIncome > 0.15 * pbtProxy;
      });
      const recent = hits.filter((h) => fys.indexOf(h) >= fys.length - 5);
      if (recent.length >= 3) {
        flags.push({
          key: "other-income",
          rule: "Other income above 15% of PBT in at least 3 of the last 5 years",
          severity: "medium",
          message: `Potential Risk — Requires Investigation: non-operating "other income" has consistently exceeded 15% of pre-tax profit (${recent.map((h) => h.fiscalYear).join(", ")}). Core operations may be earning less than the headline — identify whether it is treasury income on a genuinely large cash pile, or something less benign, and value the two streams separately.`,
          evidence: recent.map((h) => `${h.fiscalYear}: other income ${h.otherIncome!.toLocaleString("en-IN")} cr`),
          yearsAffected: recent.map((h) => h.fiscalYear),
        });
      } else clean++;
    }
  }

  checked++;
  {
    const latest = fys[fys.length - 1];
    const auditors = new Set(fys.map((f) => f.auditor).filter((a): a is string => a != null));
    const changeYears: string[] = [];
    for (let i = 1; i < fys.length; i++) {
      if (fys[i].auditor && fys[i - 1].auditor && fys[i].auditor !== fys[i - 1].auditor) {
        changeYears.push(fys[i].fiscalYear);
      }
    }
    const qualYears = fys.filter((f) => f.auditorQualification != null).map((f) => f.fiscalYear);

    if (qualYears.length > 0) {
      flags.push({
        key: "auditor-qualification",
        rule: "Auditor qualification or emphasis of matter present",
        severity: "high",
        message: `Potential Risk — Requires Investigation: the statutory auditor has recorded a qualification/emphasis of matter in ${qualYears.join(", ")} — "${latest?.auditorQualification ?? "see auditor's report"}". This is the auditor formally flagging uncertainty; read the full auditor's report in the annual report before acting.`,
        evidence: qualYears.map((y) => `${y}: qualification on record`),
        yearsAffected: qualYears,
      });
    } else if (changeYears.length > 0) {
      flags.push({
        key: "auditor-change",
        rule: "Statutory auditor changed during the 10-year window",
        severity: "low",
        message: `Potential Risk — Requires Investigation: the statutory auditor changed in ${changeYears.join(", ")}. Auditor rotation is often routine (regulatory rotation), but an unexpected mid-tenure change warrants checking the outgoing auditor's parting remarks.`,
        evidence: [`Auditors on record: ${[...auditors].join(" → ")}`],
        yearsAffected: changeYears,
      });
    } else clean++;
  }

  checked++;
  {
    const latest = fys[fys.length - 1];
    const rpt = latest?.relatedPartyShare ?? null;
    if (rpt !== null && rpt > 10) {
      flags.push({
        key: "rpt",
        rule: "Related-party transactions above 10% of revenue",
        severity: rpt > 18 ? "high" : "medium",
        message: `Potential Risk — Requires Investigation: related-party transactions are ${rpt.toFixed(0)}% of revenue. Group entities dominate the value chain — assess whether terms are at arm's length (AS-18/Ind-AS 24 disclosures) and whether minority shareholders share symmetric economics.`,
        evidence: [`RPT share of revenue (latest): ${rpt.toFixed(0)}%`],
        yearsAffected: [latest!.fiscalYear],
      });
    } else clean++;
  }

  checked++;
  if (!financial) {
    const last5 = fys.slice(-5).filter((f) => f.fcf != null);
    const neg = last5.filter((f) => (f.fcf as number) < 0);
    if (last5.length >= 4 && neg.length >= 3) {
      flags.push({
        key: "negative-fcf",
        rule: "Negative free cash flow in at least 3 of the last 5 years",
        severity: neg.length >= 4 ? "high" : "medium",
        message: `Potential Risk — Requires Investigation: free cash flow was negative in ${neg.length} of the last ${last5.length} years. Growth (or operations) is being funded externally — debt or equity — rather than by the business itself. Decide whether this is a temporary build-out or a structural feature.`,
        evidence: last5.map((f) => `${f.fiscalYear}: FCF ${(f.fcf as number).toLocaleString("en-IN")} cr`),
        yearsAffected: neg.map((f) => f.fiscalYear),
      });
    } else if (last5.length >= 3) clean++;
    else insufficient++;
  } else clean++;

  checked++;
  if (!financial) {
    const gwC = cagrOf(fys, "goodwill", 3);
    const latest = fys[fys.length - 1];
    const gwRatio = latest && latest.equity ? (latest.goodwill ?? 0) / latest.equity : null;
    if (gwC !== null && gwC > 20 && (gwRatio ?? 0) > 0.1) {
      flags.push({
        key: "goodwill-growth",
        rule: "Goodwill CAGR (3Y) above 20% and goodwill above 10% of net worth",
        severity: "medium",
        message: `Potential Risk — Requires Investigation: goodwill has compounded ${gwC.toFixed(0)}%/yr over 3 years${gwRatio !== null ? ` and now stands at ${(gwRatio * 100).toFixed(0)}% of net worth` : ""}. Acquisition-led expansion is accumulating intangible value — check impairment history and whether acquired earnings actually materialised.`,
        evidence: [
          `Goodwill CAGR 3Y ${gwC.toFixed(0)}%`,
          gwRatio !== null ? `Goodwill / net worth ${(gwRatio * 100).toFixed(0)}%` : "",
        ].filter(Boolean),
        yearsAffected: lastN(3).map((f) => f.fiscalYear),
      });
    } else clean++;
  } else clean++;

  checked++;
  {
    const figures: number[] = [];
    const yearsTested: string[] = [];
    for (const f of fys) {
      let contributed = 0;
      for (const field of BENFORD_FIELDS) {
        const v = f[field];
        if (typeof v === "number" && Number.isFinite(v)) {
          figures.push(v);
          contributed++;
        }
      }
      if (contributed > 0) yearsTested.push(f.fiscalYear);
    }
    const b = benfordAnalysis(figures);
    if (b.verdict === "benford-suspect" && b.chiSq !== null && b.madAbs !== null) {
      const chiTxt = roundTo(b.chiSq, 2) ?? b.chiSq;
      const madTxt = roundTo(b.madAbs, 4) ?? b.madAbs;
      const sharesTxt = b.digitShares
        .map((s, d) => `${(s * 100).toFixed(1)}/${(b.expectedShares[d] * 100).toFixed(1)}`)
        .join(" · ");

      const basisLine =
        b.verdictBasis === "mad-null-95"
          ? `MAD ${madTxt} > the null-calibrated 95% rail 0.3355/√n (n = ${b.n} < 110 — the small-sample MAD is the verdict basis; χ² ${chiTxt} vs the 15.507 critical value at df = 8 stays reported)`
          : `χ² ${chiTxt} vs the 15.507 critical value (5%, df = 8)`;
      flags.push({
        key: "benford-digits",
        rule:
          b.verdictBasis === "mad-null-95"
            ? "Leading digits deviate from Benford's Law (null-calibrated MAD screen)"
            : "Leading digits deviate from Benford's Law (χ² screen)",
        severity: "medium",
        message: `Potential Risk — Requires Investigation: the leading digits of ${b.n} reported figures deviate from Benford's law — ${basisLine}, mean absolute share deviation ${madTxt}. Figures arising from genuine multiplicative growth carry Benford's descending digit staircase; a flattened or spiked distribution can reflect round-number reporting, a narrow magnitude band, or accounts smoothed toward targets. This is a forensic screen that says investigate the primary statements — never an accusation.`,
        evidence: [
          `${b.n} figures tested`,
          b.verdictBasis === "mad-null-95"
            ? `MAD = ${madTxt} vs the null-calibrated rail (0.3355/√n, small-n verdict basis)`
            : `χ² = ${chiTxt} vs crit 15.507 (df=8)`,
          `χ² = ${chiTxt} (reported)`,
          `MAD = ${madTxt}`,
          `Digit shares 1-9 observed/expected %: ${sharesTxt}`,
        ],
        yearsAffected: yearsTested,
      });
    } else if (b.verdict === "benford-consistent") clean++;
    else insufficient++;
  }

  const highCount = flags.filter((f) => f.severity === "high").length;
  const mediumCount = flags.filter((f) => f.severity === "medium").length;
  const lowCount = flags.filter((f) => f.severity === "low").length;

  return {
    flags,
    highCount,
    mediumCount,
    lowCount,
    cleanCount: clean,
    checkedRules: checked,
    insufficientCount: insufficient,
  };
}
