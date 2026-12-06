export interface ShareholderYieldInput {
  price?: number | null;
  mcapCr?: number | null;

  dpsSum12m?: number | null;

  buybackCr12m?: number | null;

  unknownBuybackCount?: number | null;
  sharesLatest?: number | null;
  sharesYearAgo?: number | null;
}

export interface ShareholderYieldComponent {
  key: string;
  label: string;

  value: number | null;
  note: string;
}

export type ShareholderYieldVerdict = "STRONG RETURNER" | "RETURNING" | "NEUTRAL" | "DILUTING";

export interface ShareholderYieldResult {
  dividendYieldPct: number | null;
  buybackYieldPct: number | null;
  dilutionPct: number | null;

  netShareholderYieldPct: number | null;
  verdict: ShareholderYieldVerdict | null;

  components: ShareholderYieldComponent[];

  notes: string[];

  unknownBuybackCount: number;
}

const round2 = (x: number): number => Math.round(x * 100) / 100;
const num = (x: number | null | undefined): x is number =>
  typeof x === "number" && Number.isFinite(x);

export function computeShareholderYield(input: ShareholderYieldInput): ShareholderYieldResult {
  const notes: string[] = [];

  let dividendYieldPct: number | null = null;
  if (!num(input.dpsSum12m)) {
    notes.push("No dividend history for the last 12 months is computable — the dividend leg is absent (never treated as zero).");
  } else if (input.dpsSum12m === 0) {
    dividendYieldPct = 0;
  } else if (!num(input.price) || input.price <= 0) {
    notes.push("Dividends exist in the last 12 months but no usable price is stored — the dividend yield is not computable.");
  } else {
    dividendYieldPct = (input.dpsSum12m / input.price) * 100;
  }

  let buybackYieldPct: number | null = null;
  if (!num(input.buybackCr12m)) {
    notes.push("Buyback spend for the last 12 months is not computable — the buyback leg is absent (never treated as zero).");
  } else if (input.buybackCr12m === 0) {
    buybackYieldPct = 0;
  } else if (!num(input.mcapCr) || input.mcapCr <= 0) {
    notes.push("Buybacks exist in the last 12 months but no market cap is stored — the buyback yield is not computable.");
  } else {
    buybackYieldPct = (input.buybackCr12m / input.mcapCr) * 100;
  }
  const unknownBuybackCount = num(input.unknownBuybackCount) ? Math.max(0, Math.round(input.unknownBuybackCount)) : 0;
  if (unknownBuybackCount > 0) {
    notes.push(
      `${unknownBuybackCount} buyback event${unknownBuybackCount === 1 ? "" : "s"} in the last 12 months did not disclose a size — excluded from the buyback sum (an undisclosed buyback is an unknown, not a zero).`,
    );
  }

  let dilutionPct: number | null = null;
  if (num(input.sharesLatest) && num(input.sharesYearAgo) && input.sharesYearAgo > 0 && input.sharesLatest > 0) {
    dilutionPct = (input.sharesLatest / input.sharesYearAgo - 1) * 100;
  } else {
    notes.push("Share-count history for the last year is incomplete — dilution is not computable (new share issuance would go unmeasured).");
  }

  const buybackCounted = buybackYieldPct !== null && buybackYieldPct > 0;
  const dilutionInNet =
    dilutionPct === null ? null : buybackCounted ? Math.max(0, dilutionPct) : dilutionPct;
  const legs: number[] = [];
  if (dividendYieldPct !== null) legs.push(dividendYieldPct);
  if (buybackYieldPct !== null) legs.push(buybackYieldPct);
  let netShareholderYieldPct: number | null = null;
  if (legs.length > 0 || dilutionPct !== null) {
    netShareholderYieldPct = round2(
      (dividendYieldPct ?? 0) + (buybackYieldPct ?? 0) - (dilutionInNet ?? 0),
    );
    if (buybackCounted && dilutionPct !== null && dilutionPct < 0) {
      notes.push(
        "The buyback cash leg already counts the returned cash, so the net's dilution leg counts ISSUANCE ONLY (floored at zero) — the falling share count is shown in the dilution component but is not added to the net again.",
      );
    }
    const missing: string[] = [];
    if (dividendYieldPct === null) missing.push("dividend yield");
    if (buybackYieldPct === null) missing.push("buyback yield");
    if (dilutionPct === null) missing.push("dilution");
    if (missing.length > 0) {
      notes.push(
        `Net shareholder yield is PARTIAL: the ${missing.join(", ")} leg${missing.length === 1 ? " is" : "s are"} missing, so the net covers only the legs that could be measured.`,
      );
    }
  } else {
    notes.push("Net shareholder yield is not computable — no leg (dividend, buyback, dilution) could be measured.");
  }

  let verdict: ShareholderYieldVerdict | null = null;
  if (netShareholderYieldPct !== null) {
    verdict =
      netShareholderYieldPct >= 3
        ? "STRONG RETURNER"
        : netShareholderYieldPct >= 1
          ? "RETURNING"
          : netShareholderYieldPct >= -1
            ? "NEUTRAL"
            : "DILUTING";
  }

  const components: ShareholderYieldComponent[] = [
    {
      key: "dividendYieldPct",
      label: "Dividend yield (12m)",
      value: dividendYieldPct === null ? null : round2(dividendYieldPct),
      note:
        dividendYieldPct === null
          ? "needs the last-12-month dividend per share AND a stored price"
          : "sum of dividends gone ex in the last 12 months ÷ price",
    },
    {
      key: "buybackYieldPct",
      label: "Buyback yield (12m)",
      value: buybackYieldPct === null ? null : round2(buybackYieldPct),
      note:
        buybackYieldPct === null
          ? num(input.buybackCr12m) && input.buybackCr12m > 0 && (!num(input.mcapCr) || input.mcapCr <= 0)
            ? "buybacks exist but no market cap is stored"
            : "the 12-month buyback sum is not computable"
          : `disclosed buyback spend ÷ market cap${unknownBuybackCount > 0 ? ` (${unknownBuybackCount} undisclosed buyback${unknownBuybackCount === 1 ? "" : "s"} excluded)` : ""}`,
    },
    {
      key: "dilutionPct",
      label: "Share-count dilution (1y)",
      value: dilutionPct === null ? null : round2(dilutionPct),
      note:
        dilutionPct === null
          ? "needs share counts from the latest FY AND the year before"
          : dilutionPct < 0
            ? buybackCounted
              ? "share count FELL — the retirement is already counted in the buyback cash leg; only issuance (a rising count) enters the net"
              : "share count FELL — net retirement of shares (a return of cash)"
            : dilutionPct > 0
              ? "share count ROSE — new issuance dilutes existing holders"
              : "share count unchanged over the year",
    },
    {
      key: "netShareholderYieldPct",
      label: "Net shareholder yield",
      value: netShareholderYieldPct,
      note:
        netShareholderYieldPct === null
          ? "no measurable leg — dividends + buybacks − dilution cannot be netted"
          : "dividends + buybacks − dilution (issuance-only when a buyback is counted), over the legs that could be measured",
    },
  ];

  return {
    dividendYieldPct: dividendYieldPct === null ? null : round2(dividendYieldPct),
    buybackYieldPct: buybackYieldPct === null ? null : round2(buybackYieldPct),
    dilutionPct: dilutionPct === null ? null : round2(dilutionPct),
    netShareholderYieldPct,
    verdict,
    components,
    notes,
    unknownBuybackCount,
  };
}
