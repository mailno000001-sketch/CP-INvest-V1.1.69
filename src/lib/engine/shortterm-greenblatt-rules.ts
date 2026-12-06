export const GREENBLATT_ST_HURDLE_MIN_PCT = 6;

export const GREENBLATT_ST_ROC_ANCHOR_PCT = 15;

export const GREENBLATT_ST_ROA_PROXY_MIN_PCT = 25;

export const GREENBLATT_ST_PE_FLOOR = 5;

export const GREENBLATT_ST_SMALLCAP_ANCHOR_CR = 5000;

export const GREENBLATT_ST_PB_CHEAP_ANCHOR = 2;

export const GREENBLATT_ST_PCF_CHEAP_ANCHOR = 10;

export const GREENBLATT_ST_EVENT_WINDOW_DAYS = 365;

export const GREENBLATT_ST_INSIDER_CLUSTER_MIN = 3;

export const GREENBLATT_ST_INSIDER_WINDOW_DAYS = 90;

export interface GreenblattStValueInput {
  marketCapCr: number | null;
  ebitCr: number | null;
  totalDebtCr: number | null;
  cashCr: number | null;
  currentAssetsCr: number | null;
  currentLiabilitiesCr: number | null;
  fixedAssetsCr: number | null;
  patCr: number | null;
  totalAssetsCr: number | null;
  fcfCr: number | null;
  equityCr: number | null;
  cfoCr: number | null;
  pe: number | null;
  pb: number | null;
  gsec10yPct: number | null;
  financial: boolean;
  utilityLike: boolean;
}

export interface GreenblattStValueLeg {
  id: string;
  name: string;
  pass: boolean | null;
  actual: string;
  note: string;
}

export interface GreenblattStValueRead {
  earningsYieldPct: number | null;
  returnOnCapitalPct: number | null;
  roaPct: number | null;
  fcfYieldPct: number | null;
  hurdlePct: number | null;
  earningsYieldPass: boolean | null;
  rocPass: boolean | null;
  combinedPass: boolean | null;
  mfProxyPass: boolean | null;
  statisticalBargainPass: boolean | null;
  smallCapPass: boolean | null;
  excludedByGates: boolean;
  legs: GreenblattStValueLeg[];
  measurableLegs: number;
  passedLegs: number;
  note: string;
}

function evCr(v: GreenblattStValueInput): number | null {
  if (v.marketCapCr === null) return null;
  if (v.totalDebtCr === null) return null;
  return v.marketCapCr + v.totalDebtCr - (v.cashCr ?? 0);
}

function tangibleCapitalCr(v: GreenblattStValueInput): number | null {
  if (v.currentAssetsCr === null || v.currentLiabilitiesCr === null || v.fixedAssetsCr === null) return null;
  const nwc = v.currentAssetsCr - (v.cashCr ?? 0) - v.currentLiabilitiesCr;
  return nwc + v.fixedAssetsCr;
}

export function greenblattStHurdlePct(gsec10yPct: number | null): number | null {
  if (gsec10yPct == null || !Number.isFinite(gsec10yPct)) return GREENBLATT_ST_HURDLE_MIN_PCT;
  return Math.max(GREENBLATT_ST_HURDLE_MIN_PCT, gsec10yPct);
}

export function greenblattStValueLegs(v: GreenblattStValueInput): GreenblattStValueRead {
  const legs: GreenblattStValueLeg[] = [];
  if (v.financial || v.utilityLike) {
    return {
      earningsYieldPct: null,
      returnOnCapitalPct: null,
      roaPct: null,
      fcfYieldPct: null,
      hurdlePct: greenblattStHurdlePct(v.gsec10yPct),
      earningsYieldPass: null,
      rocPass: null,
      combinedPass: null,
      mfProxyPass: null,
      statisticalBargainPass: null,
      smallCapPass: null,
      excludedByGates: true,
      legs: [
        {
          id: "GB-177",
          name: "Screen gates — financial and utility companies eliminated before any ranking leg",
          pass: false,
          actual: v.financial ? "a financial company — eliminated by the gates" : "a utility-like company — eliminated by the gates",
          note: "The MF proxy screen eliminates all utilities and financial stocks before ranking [GB-177, ST-15/R3]; the dossier engine (joel-greenblatt.ts, LT-FORMULA-11) applies the same exclusion, so the ST value legs abstain on this name entirely — excluded, never scored.",
        },
      ],
      measurableLegs: 0,
      passedLegs: 0,
      note: "EXCLUDED BY THE SCREEN GATES — financial and utility companies never enter the Greenblatt ranking [GB-177 · ST-15/R3]; no value leg is measured on this name.",
    };
  }

  const ev = evCr(v);
  const ey = v.ebitCr != null && ev != null && ev > 0 ? (100 * v.ebitCr) / ev : null;
  const tc = tangibleCapitalCr(v);
  const roc = v.ebitCr != null && tc != null && tc > 0 ? (100 * v.ebitCr) / tc : null;
  const roa = v.patCr != null && v.totalAssetsCr != null && v.totalAssetsCr > 0 ? (100 * v.patCr) / v.totalAssetsCr : null;
  const fcfYield = v.fcfCr != null && v.marketCapCr != null && v.marketCapCr > 0 ? (100 * v.fcfCr) / v.marketCapCr : null;
  const hurdle = greenblattStHurdlePct(v.gsec10yPct);

  const eyPass = ey == null || hurdle == null ? null : ey > hurdle;
  const rocPass = roc == null ? null : roc >= GREENBLATT_ST_ROC_ANCHOR_PCT;
  const combinedPass = eyPass == null || rocPass == null ? null : eyPass === true && rocPass === true;
  const mfProxyPass = (() => {
    if (roa == null || v.pe == null) return null;
    if (v.pe <= GREENBLATT_ST_PE_FLOOR) return false;
    return roa >= GREENBLATT_ST_ROA_PROXY_MIN_PCT;
  })();
  const pcf = v.cfoCr != null && v.marketCapCr != null && v.marketCapCr > 0 && v.cfoCr > 0 ? v.marketCapCr / v.cfoCr : null;
  const statisticalBargainPass = (() => {
    if (v.pb == null) return null;
    if (pcf == null) return null;
    return v.pb <= GREENBLATT_ST_PB_CHEAP_ANCHOR && pcf <= GREENBLATT_ST_PCF_CHEAP_ANCHOR;
  })();
  const smallCapPass = v.marketCapCr == null ? null : v.marketCapCr <= GREENBLATT_ST_SMALLCAP_ANCHOR_CR;

  legs.push({
    id: "GB-218",
    name: "Earnings yield (EBIT ÷ EV) vs the hurdle",
    pass: eyPass,
    actual:
      ey == null
        ? "DATA GAP — EBIT or enterprise value not computable from the stored statements (missing ≠ zero)"
        : `earnings yield ${ey.toFixed(2)}% (EBIT ₹${v.ebitCr?.toFixed(0) ?? "—"} Cr ÷ EV ₹${ev?.toFixed(0) ?? "—"} Cr) vs hurdle ${hurdle?.toFixed(2)}%`,
    note: "Earnings yield = EBIT ÷ (market cap + total debt − cash), the Magic Formula study definition [GB-218, F-04]; the hurdle is the 6% minimum rule [GB-003, P-03] lifted to the live 10-year G-sec yield when that is higher — never a stale 6%.",
  });
  legs.push({
    id: "GB-217",
    name: "Return on capital (EBIT ÷ tangible capital) vs the anchor",
    pass: rocPass,
    actual:
      roc == null
        ? "DATA GAP — EBIT or the tangible capital base not computable from the stored statements"
        : `return on capital ${roc.toFixed(2)}% (EBIT ₹${v.ebitCr?.toFixed(0) ?? "—"} Cr ÷ tangible capital ₹${tc?.toFixed(0) ?? "—"} Cr) vs the ${GREENBLATT_ST_ROC_ANCHOR_PCT}% anchor`,
    note: "Return on capital = EBIT ÷ (net working capital + net fixed assets) [GB-217, F-03]; the ≥15% bar is the terminal's India cost-of-capital anchor (the book ranks relatively and sets no absolute number) — the same labelled proxy the dossier engine uses: short-term interest-bearing debt is not split out of current liabilities.",
  });
  legs.push({
    id: "GB-219",
    name: "The combined cheap-AND-good rank",
    pass: combinedPass,
    actual:
      combinedPass == null
        ? "DATA GAP — at least one ranking leg unmeasured, so the combined read abstains (a one-legged rank is never a rank)"
        : `earnings yield ${eyPass ? "PASS" : "FAIL"} + return on capital ${rocPass ? "PASS" : "FAIL"} → ${combinedPass ? "cheap AND good" : "at least one leg fails"}`,
    note: "Combined rank = rank(earnings yield) + rank(return on capital) [GB-219, F-05]; the single-stock analogue demands both legs pass at once — the cross-sectional rank itself runs in the screener views, never here.",
  });
  legs.push({
    id: "GB-220",
    name: "Free cash flow yield",
    pass: fcfYield == null ? null : fcfYield > 0,
    actual:
      fcfYield == null
        ? "DATA GAP — FCF or market cap not stored"
        : `FCF yield ${fcfYield.toFixed(2)}% (FCF ₹${v.fcfCr?.toFixed(0) ?? "—"} Cr ÷ mcap ₹${v.marketCapCr?.toFixed(0) ?? "—"} Cr) — ${fcfYield > 0 ? "positive" : "negative"}`,
    note: "Free cash flow = operating cash flow − capex, the measure Greenblatt tells special-situations investors to prefer over reported earnings for asset-heavy situations [GB-220, F-06]; a negative FCF yield is a measured FAIL, a missing one an abstention.",
  });
  legs.push({
    id: "GB-175",
    name: "MF proxy screen — ROA ≥ 25% with P/E > 5",
    pass: mfProxyPass,
    actual:
      mfProxyPass == null
        ? `DATA GAP — ${roa == null ? "ROA" : "P/E"} not stored, so the proxy screen abstains`
        : v.pe != null && v.pe <= GREENBLATT_ST_PE_FLOOR
          ? `P/E ${v.pe.toFixed(1)} ≤ ${GREENBLATT_ST_PE_FLOOR} — eliminated (the prior year or the data may be unusual)`
          : `ROA ${roa?.toFixed(1) ?? "—"}% vs the ${GREENBLATT_ST_ROA_PROXY_MIN_PCT}% proxy minimum; P/E ${v.pe?.toFixed(1) ?? "—"} > ${GREENBLATT_ST_PE_FLOOR}`,
    note: "The MF proxy screen for general screeners: minimum ROA 25% [GB-175, ST-15/R1], lowest P/E from that group [GB-176, ST-15/R2], and eliminate P/E ≤ 5 as unusual data [GB-179, ST-15/R5] — the ADR elimination [GB-178] is inapplicable in the Indian-only universe, and the earnings-announcement timing rule [GB-180] needs announcement dates this read does not store, so both abstain there.",
  });
  legs.push({
    id: "GB-241",
    name: "Statistical bargain — low price/book AND low price/cash-flow",
    pass: statisticalBargainPass,
    actual:
      statisticalBargainPass == null
        ? `DATA GAP — ${v.pb == null ? "P/B" : "price/cash-flow"} not computable, so the statistical-bargain leg abstains`
        : `P/B ${v.pb?.toFixed(2) ?? "—"} (anchor ≤ ${GREENBLATT_ST_PB_CHEAP_ANCHOR}) and P/CF ${pcf?.toFixed(1) ?? "—"} (anchor ≤ ${GREENBLATT_ST_PCF_CHEAP_ANCHOR}) → ${statisticalBargainPass ? "statistically cheap" : "not cheap on both measures"}`,
    note: "The limited-time DIY blend: 15-20 stocks cheap on BOTH price/book and price/cash-flow [GB-241, PR-11]; the two anchors are the terminal's own India-market anchors (the book names the measures, not the cutoffs) — labelled app anchor, never a book number.",
  });
  legs.push({
    id: "GB-010",
    name: "Play a different game — below the institutional radar",
    pass: smallCapPass,
    actual:
      v.marketCapCr == null
        ? "DATA GAP — market cap not stored, so the smallness gate abstains"
        : `market cap ₹${v.marketCapCr.toFixed(0)} Cr — ${smallCapPass ? "BELOW" : "ABOVE"} the ₹${GREENBLATT_ST_SMALLCAP_ANCHOR_CR.toLocaleString("en-IN")} Cr institutional-radar anchor`,
    note: `Institutions usually cannot hold meaningful positions in companies below roughly $500M-$1B market cap [GB-010, P-10]; the ₹${GREENBLATT_ST_SMALLCAP_ANCHOR_CR.toLocaleString("en-IN")} Cr anchor is the terminal's India-market translation of that band — a labelled app anchor, not a book number.`,
  });

  const measurable = legs.filter((l) => l.pass !== null);
  return {
    earningsYieldPct: ey,
    returnOnCapitalPct: roc,
    roaPct: roa,
    fcfYieldPct: fcfYield,
    hurdlePct: hurdle,
    earningsYieldPass: eyPass,
    rocPass,
    combinedPass,
    mfProxyPass,
    statisticalBargainPass,
    smallCapPass,
    excludedByGates: false,
    legs,
    measurableLegs: measurable.length,
    passedLegs: measurable.filter((l) => l.pass === true).length,
    note: `${measurable.filter((l) => l.pass === true).length} of ${measurable.length} measurable ST value legs pass (${legs.length - measurable.length} abstain on data gaps) — the legs are the three-book canon's own math [GB-218 · GB-217 · GB-219 · GB-220 · GB-175 · GB-241 · GB-010] on the terminal's stored statements; every abstention is a data gap, never a guess.`,
  };
}

export interface GreenblattStEventFlag {
  kind: "RIGHTS_ISSUE" | "BUYBACK" | "DEMERGER" | "DIVESTMENT" | "GOING_PRIVATE" | "INSIDER_CLUSTER" | "RECENT_IPO";
  cite: string;
  title: string;
  dateKey: string;
  note: string;
}

export interface GreenblattStEventInput {
  rightsIssues: ReadonlyArray<{ dateKey: string; title: string }>;
  buybacks: ReadonlyArray<{ dateKey: string; title: string; tenderedPct: number | null }>;
  demergers: ReadonlyArray<{ dateKey: string; title: string }>;
  divestments: ReadonlyArray<{ dateKey: string; title: string }>;
  delistings: ReadonlyArray<{ dateKey: string; title: string }>;
  insiderBuyCount90d: number | null;
  insiderSellCount90d: number | null;
  recentIpo: { listingDateKey: string; title: string } | null;
}

export interface GreenblattStEventRead {
  flags: GreenblattStEventFlag[];
  situationCount: number;
  verdict: "SITUATION_PRESENT" | "NO_STORED_SITUATION" | "ABSTAINS";
  note: string;
}

export function greenblattStEventScreen(e: GreenblattStEventInput): GreenblattStEventRead {
  const flags: GreenblattStEventFlag[] = [];
  for (const r of e.rightsIssues) {
    flags.push({
      kind: "RIGHTS_ISSUE",
      cite: "GB-057",
      title: r.title,
      dateKey: r.dateKey,
      note: "A rights offering is the rare event Greenblatt says to drop everything for — 'any time you read about a spinoff being accomplished through a rights offering, stop whatever you are doing and take a look' [GB-057, R-RO1]; oversubscription privileges [GB-059, R-RO3] and the true-cost arithmetic [GB-062, R-RO6] ride the AI judgment layer because the terms live in the offer documents, not the stored rows.",
    });
  }
  for (const b of e.buybacks) {
    flags.push({
      kind: "BUYBACK",
      cite: "GB-099",
      title: b.title,
      dateKey: b.dateKey,
      note: `A large buyback is the restructuring chapter's undervaluation tell [GB-099, R-R4] — management most familiar with the prospects keep their shares${b.tenderedPct != null ? ` (stored tendered share: ${b.tenderedPct.toFixed(1)}%)` : ""}; whether INSIDERS tendered is exactly the judgment call the AI layer reads from filings.`,
    });
  }
  for (const d of e.demergers) {
    flags.push({
      kind: "DEMERGER",
      cite: "GB-016",
      title: d.title,
      dateKey: d.dateKey,
      note: "A demerger is the Indian form of the spinoff — the event that distributes shares to holders who never asked for them [GB-016, ST-01]; the Penn State study read says spinoffs and their parents beat the indices by ~10%/6% a year over three years [GB-281, SR-01]; the seven-point selection checklist (institutions don't want it, insiders do, hidden opportunity, leverage) is the AI layer's job on the Form 10/proxy equivalents.",
    });
  }
  for (const d of e.divestments) {
    flags.push({
      kind: "DIVESTMENT",
      cite: "GB-096",
      title: d.title,
      dateKey: d.dateKey,
      note: "Announced plans to sell noncore businesses can leave the remaining core 'created' at a large discount to peers [GB-096, R-R1] — the restructuring magnitude test (significant relative to the whole company) needs the division numbers from the filings, so the deterministic flag only points the AI layer at it.",
    });
  }
  for (const d of e.delistings) {
    flags.push({
      kind: "GOING_PRIVATE",
      cite: "GB-080",
      title: d.title,
      dateKey: d.dateKey,
      note: "A going-private/delisting move is the merger-securities chapter's conviction signal — insiders buying the whole equity [GB-080, R-M3]; the consideration's fine print (bonds, preferreds, warrants) is precisely what the AI layer must read next.",
    });
  }
  if (e.insiderBuyCount90d != null) {
    const cluster =
      e.insiderBuyCount90d >= GREENBLATT_ST_INSIDER_CLUSTER_MIN &&
      (e.insiderSellCount90d ?? 0) < e.insiderBuyCount90d;
    if (cluster) {
      flags.push({
        kind: "INSIDER_CLUSTER",
        cite: "GB-026",
        title: `${e.insiderBuyCount90d} insider BUY filings in the last ${GREENBLATT_ST_INSIDER_WINDOW_DAYS} days`,
        dateKey: "",
        note: `Insiders wanting the stock is the single most important selection area of the spinoff checklist [GB-026, R-S2] and the insiders principle [GB-012, P-12] — a cluster of ${e.insiderBuyCount90d} buys vs ${e.insiderSellCount90d ?? 0} sells in ${GREENBLATT_ST_INSIDER_WINDOW_DAYS} days trips the deterministic cluster flag; compensation structure and intent stay with the AI layer.`,
      });
    }
  }
  if (e.recentIpo != null) {
    flags.push({
      kind: "RECENT_IPO",
      cite: "GB-049",
      title: e.recentIpo.title,
      dateKey: e.recentIpo.listingDateKey,
      note: "A recent listing is the partial-spinoff arithmetic's entry point — once a piece trades publicly, subtraction reveals the implied value of the rest [GB-049, ST-03]; the subtraction math itself needs segment values the stored rows do not carry, so the AI layer does it on the offer documents.",
    });
  }
  if (flags.length === 0) {
    const abstain = e.insiderBuyCount90d == null;
    return {
      flags,
      situationCount: 0,
      verdict: abstain ? "ABSTAINS" : "NO_STORED_SITUATION",
      note: abstain
        ? "The event screen ABSTAINS — no corporate-action rows AND no insider rows are stored for this name, so a 'no situation' verdict would be a guess [GB-011, P-11 keeps the door open]."
        : "No stored special-situation flag on this name — the sweep tables carry no rights issue, buyback, demerger, divestment, delisting, insider cluster or recent listing inside the lookback windows; that is a measured NO_STORED_SITUATION, not a proof none exists [GB-011, P-11].",
    };
  }
  return {
    flags,
    situationCount: flags.length,
    verdict: "SITUATION_PRESENT",
    note: `${flags.length} stored special-situation flag(s): ${flags.map((f) => `${f.kind} [${f.cite}]`).join(" · ")} — extraordinary corporate change is the underlying theme of the most profitable situations [GB-011, P-11]; every flag is a stored row, never an inference.`,
  };
}

export interface GreenblattStSignalRead {
  verdict: "CANDIDATE" | "WATCH" | "NONE" | "ABSTAINS";
  scorePct: number | null;
  situationCount: number;
  valuePassed: number;
  valueMeasurable: number;
  reason: string;
  cites: string[];
}

export function greenblattStSignal(value: GreenblattStValueRead, events: GreenblattStEventRead): GreenblattStSignalRead {
  const cites = [
    ...new Set([...value.legs.map((l) => l.id), ...events.flags.map((f) => f.cite), "GB-011"]),
  ];
  if (value.excludedByGates) {
    return {
      verdict: "NONE",
      scorePct: null,
      situationCount: events.situationCount,
      valuePassed: 0,
      valueMeasurable: 0,
      reason: "EXCLUDED BY THE SCREEN GATES — the financial/utility elimination runs before any leg [GB-177]; the ST signal engine abstains entirely on this name.",
      cites,
    };
  }
  if (events.verdict === "ABSTAINS" && value.measurableLegs === 0) {
    return {
      verdict: "ABSTAINS",
      scorePct: null,
      situationCount: 0,
      valuePassed: 0,
      valueMeasurable: 0,
      reason: "Nothing measurable — no stored event rows and no computable value leg; an honest abstention, never a guessed signal [GB-003 · GB-011].",
      cites,
    };
  }
  const situationWeight = Math.min(events.situationCount, 3);
  const valueShare = value.measurableLegs === 0 ? 0 : value.passedLegs / value.measurableLegs;
  const rawScore = value.measurableLegs === 0 ? situationWeight * 25 : 100 * (0.6 * valueShare + 0.4 * Math.min(1, situationWeight / 2));
  const scorePct = Math.round(rawScore);
  const verdict: GreenblattStSignalRead["verdict"] =
    events.situationCount >= 1 && (value.combinedPass === true || value.measurableLegs === 0 || value.passedLegs >= Math.ceil(value.measurableLegs / 2))
      ? "CANDIDATE"
      : events.situationCount >= 1 || value.passedLegs >= Math.ceil(value.measurableLegs / 2)
        ? "WATCH"
        : "NONE";
  return {
    verdict,
    scorePct,
    situationCount: events.situationCount,
    valuePassed: value.passedLegs,
    valueMeasurable: value.measurableLegs,
    reason:
      verdict === "CANDIDATE"
        ? `CANDIDATE — ${events.situationCount} stored situation flag(s) plus ${value.passedLegs}/${value.measurableLegs} value legs: the event-driven edge and the value math agree [GB-011 · GB-218 · GB-217]; the deal-level questions (spread, terms, insider intent) go to the AI rulebook deep read before any human decision.`
        : verdict === "WATCH"
          ? `WATCH — ${events.situationCount} situation flag(s) and ${value.passedLegs}/${value.measurableLegs} value legs do not yet agree; keep it on the situations list [GB-011 · GB-218 · GB-217].`
          : `NONE — no stored situation flag and the value legs do not clear the bar (${value.passedLegs}/${value.measurableLegs}); the read is a measured no, not a punishment [GB-011 · GB-218].`,
    cites,
  };
}

export interface GreenblattStCandidateRow {
  ticker: string;
  name: string;
  situationCount: number;
  valuePassed: number;
  valueMeasurable: number;
  signal: GreenblattStSignalRead["verdict"];
  scorePct: number | null;
  flagKinds: string[];
}

export interface GreenblattStBoardRead {
  rows: GreenblattStCandidateRow[];
  scanned: number;
  withSituation: number;
  candidates: number;
  watch: number;
  note: string;
}

export function rankGreenblattStCandidates(candidates: ReadonlyArray<GreenblattStCandidateRow & { lastFlagDateKey?: string | null }>): GreenblattStBoardRead {
  const rows = [...candidates].sort((a, b) => {
    const av = a.signal === "CANDIDATE" ? 2 : a.signal === "WATCH" ? 1 : 0;
    const bv = b.signal === "CANDIDATE" ? 2 : b.signal === "WATCH" ? 1 : 0;
    if (bv !== av) return bv - av;
    if (b.situationCount !== a.situationCount) return b.situationCount - a.situationCount;
    const bs = b.scorePct ?? -1;
    const as = a.scorePct ?? -1;
    if (bs !== as) return bs - as;
    return a.ticker < b.ticker ? -1 : a.ticker > b.ticker ? 1 : 0;
  });
  return {
    rows,
    scanned: candidates.length,
    withSituation: candidates.filter((c) => c.situationCount > 0).length,
    candidates: candidates.filter((c) => c.signal === "CANDIDATE").length,
    watch: candidates.filter((c) => c.signal === "WATCH").length,
    note: `${candidates.length} names scanned on the stored corporate-event + value tables: ${candidates.filter((c) => c.situationCount > 0).length} carry at least one special-situation flag [GB-011], ${candidates.filter((c) => c.signal === "CANDIDATE").length} read CANDIDATE, ${candidates.filter((c) => c.signal === "WATCH").length} WATCH — every row is stored data, never an inference; the rank order is situation-first (the event edge is the edge), then the value legs [GB-218 · GB-217], then the deterministic score.`,
  };
}

export const GREENBLATT_ST_STRUCTURE_RULES: ReadonlyArray<{ name: string; rules: readonly string[] }> = [
  {
    name: "value-legs",
    rules: ["GB-218", "GB-217", "GB-219", "GB-220"],
  },
  {
    name: "hurdle-and-gates",
    rules: ["GB-003", "GB-177", "GB-179"],
  },
  {
    name: "proxy-screen-and-bargains",
    rules: ["GB-175", "GB-176", "GB-241", "GB-010"],
  },
  {
    name: "event-flags",
    rules: ["GB-011", "GB-016", "GB-026", "GB-057", "GB-080", "GB-096", "GB-099", "GB-049"],
  },
  {
    name: "legacy-st-bridge",
    rules: ["ST-RULE-18", "ST-STRATEGY-06"],
  },
];

export interface GreenblattStSelfTestCheck {
  id: number;
  label: string;
  pass: boolean;
  detail: string;
}

export function greenblattStRulesSelfTest(): { checks: GreenblattStSelfTestCheck[]; passed: number; total: number; note: string } {
  const checks: GreenblattStSelfTestCheck[] = [];
  const healthy: GreenblattStValueInput = {
    marketCapCr: 850,
    ebitCr: 90,
    totalDebtCr: 100,
    cashCr: 50,
    currentAssetsCr: 80,
    currentLiabilitiesCr: 30,
    fixedAssetsCr: 180,
    patCr: 60,
    totalAssetsCr: 600,
    fcfCr: 40,
    equityCr: 400,
    cfoCr: 100,
    pe: 12,
    pb: 1.2,
    gsec10yPct: 7,
    financial: false,
    utilityLike: false,
  };
  const v1 = greenblattStValueLegs(healthy);
  checks.push({
    id: 1,
    label: "earnings yield EBIT 90 ÷ EV 900 = 10.00% vs hurdle 7% (the live G-sec lifts the 6% floor)",
    pass: Math.abs((v1.earningsYieldPct ?? 0) - 10) < 1e-9 && v1.earningsYieldPass === true,
    detail: `measured ${(v1.earningsYieldPct ?? NaN).toFixed(2)}%, pass ${String(v1.earningsYieldPass)}`,
  });
  checks.push({
    id: 2,
    label: "return on capital EBIT 90 ÷ tangible capital 180 = 50.00% ≥ the 15% anchor",
    pass: Math.abs((v1.returnOnCapitalPct ?? 0) - 50) < 1e-9 && v1.rocPass === true,
    detail: `measured ${(v1.returnOnCapitalPct ?? NaN).toFixed(2)}%, pass ${String(v1.rocPass)}`,
  });
  checks.push({
    id: 3,
    label: "ROA 60 ÷ 600 = 10% with P/E 12 > 5 ⇒ the MF proxy leg fails on ROA < 25 (a measured FAIL, not an abstention)",
    pass: Math.abs((v1.roaPct ?? 0) - 10) < 1e-9 && v1.mfProxyPass === false,
    detail: `ROA ${(v1.roaPct ?? NaN).toFixed(2)}%, mfProxyPass ${String(v1.mfProxyPass)}`,
  });
  checks.push({
    id: 4,
    label: "P/B 1.2 ≤ 2 and P/CF 850/100 = 8.5 ≤ 10 ⇒ the statistical-bargain leg passes",
    pass: v1.statisticalBargainPass === true,
    detail: `statisticalBargainPass ${String(v1.statisticalBargainPass)}`,
  });
  checks.push({
    id: 5,
    label: "mcap 850 ≤ 5000 ⇒ below the institutional-radar anchor",
    pass: v1.smallCapPass === true,
    detail: `smallCapPass ${String(v1.smallCapPass)}`,
  });
  const lowGsec = greenblattStValueLegs({ ...healthy, gsec10yPct: 4 });
  checks.push({
    id: 6,
    label: "the 6% floor holds when the G-sec yields less (4% → hurdle 6%, P-03)",
    pass: lowGsec.hurdlePct === 6,
    detail: `hurdle ${String(lowGsec.hurdlePct)}`,
  });
  const thin = greenblattStValueLegs({
    marketCapCr: null,
    ebitCr: null,
    totalDebtCr: null,
    cashCr: null,
    currentAssetsCr: null,
    currentLiabilitiesCr: null,
    fixedAssetsCr: null,
    patCr: null,
    totalAssetsCr: null,
    fcfCr: null,
    equityCr: null,
    cfoCr: null,
    pe: null,
    pb: null,
    gsec10yPct: null,
    financial: false,
    utilityLike: false,
  });
  checks.push({
    id: 7,
    label: "a thin record abstains on every leg (0 measurable, no score guessed)",
    pass: thin.measurableLegs === 0 && thin.legs.every((l) => l.pass === null),
    detail: `measurable ${String(thin.measurableLegs)}`,
  });
  const bank = greenblattStValueLegs({ ...healthy, financial: true });
  checks.push({
    id: 8,
    label: "a financial company is excluded by the gates before any leg",
    pass: bank.excludedByGates === true && bank.measurableLegs === 0 && bank.legs[0]?.id === "GB-177",
    detail: `excluded ${String(bank.excludedByGates)}`,
  });
  const ev1 = greenblattStEventScreen({
    rightsIssues: [{ dateKey: "2026-11-02", title: "Board approves rights issue" }],
    buybacks: [],
    demergers: [],
    divestments: [],
    delistings: [],
    insiderBuyCount90d: 0,
    insiderSellCount90d: 0,
    recentIpo: null,
  });
  checks.push({
    id: 9,
    label: "a stored rights issue trips the R-RO1 flag (stop whatever you are doing)",
    pass: ev1.verdict === "SITUATION_PRESENT" && ev1.flags.some((f) => f.kind === "RIGHTS_ISSUE" && f.cite === "GB-057"),
    detail: `${String(ev1.flags.length)} flags, verdict ${ev1.verdict}`,
  });
  const ev2 = greenblattStEventScreen({
    rightsIssues: [],
    buybacks: [{ dateKey: "2026-10-01", title: "Buyback opens", tenderedPct: 41.5 }],
    demergers: [{ dateKey: "2026-09-15", title: "Demerger of consumer division" }],
    divestments: [],
    delistings: [],
    insiderBuyCount90d: 4,
    insiderSellCount90d: 1,
    recentIpo: null,
  });
  checks.push({
    id: 10,
    label: "buyback + demerger + a 4-vs-1 insider cluster in 90 days = 3 flags (R-R4 · ST-01 · R-S2)",
    pass: ev2.situationCount === 3 && ev2.flags.some((f) => f.kind === "INSIDER_CLUSTER" && f.cite === "GB-026"),
    detail: `${String(ev2.situationCount)} flags`,
  });
  const ev3 = greenblattStEventScreen({
    rightsIssues: [],
    buybacks: [],
    demergers: [],
    divestments: [],
    delistings: [],
    insiderBuyCount90d: null,
    insiderSellCount90d: null,
    recentIpo: null,
  });
  checks.push({
    id: 11,
    label: "no stored rows at all ⇒ ABSTAINS (never a false NO_SITUATION)",
    pass: ev3.verdict === "ABSTAINS",
    detail: `verdict ${ev3.verdict}`,
  });
  const ev4 = greenblattStEventScreen({
    rightsIssues: [],
    buybacks: [],
    demergers: [],
    divestments: [],
    delistings: [],
    insiderBuyCount90d: 2,
    insiderSellCount90d: 3,
    recentIpo: null,
  });
  checks.push({
    id: 12,
    label: "insider sells outweigh buys ⇒ no cluster flag, verdict NO_STORED_SITUATION",
    pass: ev4.verdict === "NO_STORED_SITUATION" && ev4.situationCount === 0,
    detail: `${String(ev4.situationCount)} flags, verdict ${ev4.verdict}`,
  });
  const s1 = greenblattStSignal(v1, ev1);
  checks.push({
    id: 13,
    label: "healthy value legs + a rights flag ⇒ CANDIDATE with a numeric score",
    pass: s1.verdict === "CANDIDATE" && s1.scorePct != null && s1.scorePct > 60,
    detail: `${s1.verdict} ${String(s1.scorePct)}`,
  });
  const s2 = greenblattStSignal(thin, ev3);
  checks.push({
    id: 14,
    label: "nothing measurable ⇒ ABSTAINS with score null",
    pass: s2.verdict === "ABSTAINS" && s2.scorePct === null,
    detail: `${s2.verdict} ${String(s2.scorePct)}`,
  });
  const board = rankGreenblattStCandidates([
    { ticker: "AAA", name: "A", situationCount: 0, valuePassed: 1, valueMeasurable: 6, signal: "WATCH", scorePct: 40, flagKinds: [] },
    { ticker: "BBB", name: "B", situationCount: 2, valuePassed: 5, valueMeasurable: 6, signal: "CANDIDATE", scorePct: 82, flagKinds: ["RIGHTS_ISSUE"] },
    { ticker: "CCC", name: "C", situationCount: 1, valuePassed: 2, valueMeasurable: 6, signal: "WATCH", scorePct: 55, flagKinds: ["BUYBACK"] },
  ]);
  checks.push({
    id: 15,
    label: "the board ranks CANDIDATE > situation count > score (BBB first, AAA last)",
    pass: board.rows[0]?.ticker === "BBB" && board.rows[1]?.ticker === "CCC" && board.rows[2]?.ticker === "AAA",
    detail: board.rows.map((r) => r.ticker).join(","),
  });
  const structureIds = GREENBLATT_ST_STRUCTURE_RULES.flatMap((s) => s.rules);
  checks.push({
    id: 16,
    label: "the measured-coverage map carries 21 distinct canon ids across 5 structures",
    pass: structureIds.length === 21 && new Set(structureIds).size === 21,
    detail: `${String(structureIds.length)} entries, ${String(new Set(structureIds).size)} distinct`,
  });
  const passed = checks.filter((c) => c.pass).length;
  return {
    checks,
    passed,
    total: checks.length,
    note: `${passed}/${checks.length} self-test checks pass — the value legs are the three-book canon's own arithmetic on hand-derived fixtures (10% EY, 50% ROC, 10% ROA, 8.5 P/CF), the event screen is flag-per-stored-row, and every abstention is a data gap, never a guess.`,
  };
}
