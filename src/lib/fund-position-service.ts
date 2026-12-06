import { db } from "@/lib/db";
import { matchFifoFragments } from "@/lib/trade-ledger-service";
import { istDateKey } from "@/lib/market-data/market-indicators";

export interface ValuedFundLot {
  id: string;
  units: number;
  navRs: number;
  feesInr: number;
  dateKey: string;
}

export interface ValuedFundPosition {
  id: string;
  amfiCode: string;
  schemeName: string;
  note: string | null;
  archived: boolean;
  units: number;
  avgCostRs: number | null;
  investedRs: number | null;
  navRs: number | null;
  navDateKey: string | null;
  valueRs: number | null;
  unrealizedPnlRs: number | null;
  realizedPnlRs: number;
  lots: ValuedFundLot[];
}

export interface FundPositionsSummary {
  positions: ValuedFundPosition[];
  openPositions: number;
  unitsTotal: number;
  investedRs: number;
  valueRs: number | null;
  unvaluedPositions: number;
  unrealizedPnlRs: number | null;
  realizedTotalRs: number;
  navAsOfKey: string | null;
  note: string;
}

export async function getFundPositions(): Promise<FundPositionsSummary> {
  const positions = await db.fundPosition.findMany({
    include: { lots: true, sales: true },
    orderBy: { createdAt: "desc" },
  });
  if (positions.length === 0) {
    return {
      positions: [],
      openPositions: 0,
      unitsTotal: 0,
      investedRs: 0,
      valueRs: null,
      unvaluedPositions: 0,
      unrealizedPnlRs: null,
      realizedTotalRs: 0,
      navAsOfKey: null,
      note: "No fund units recorded yet — record a purchase and the position values itself from the terminal's own tracked NAVs.",
    };
  }

  const codes = [...new Set(positions.map((p) => p.amfiCode))];
  const funds = await db.mutualFund.findMany({
    where: { amfiCode: { in: codes } },
    select: { amfiCode: true, nav: true, navDate: true },
  });
  const fundByCode = new Map(funds.filter((f) => f.amfiCode != null).map((f) => [f.amfiCode as string, f]));
  const latestNavLists = await Promise.all(
    codes.map((code) =>
      db.fundNavPoint.findFirst({
        where: { fund: { amfiCode: code } },
        orderBy: { dateKey: "desc" },
        select: { dateKey: true, nav: true },
      }),
    ),
  );
  const latestNavByCode = new Map<string, { nav: number; dateKey: string }>();
  for (let i = 0; i < codes.length; i++) {
    const np = latestNavLists[i];
    if (np != null) latestNavByCode.set(codes[i], { nav: np.nav, dateKey: np.dateKey });
  }

  const valued: ValuedFundPosition[] = positions.map((p) => {
    const openLots = p.lots.filter((l) => l.units > 1e-9);
    const units = openLots.reduce((s, l) => s + l.units, 0);
    const invested = openLots.reduce((s, l) => s + l.units * l.navRs + l.feesInr, 0);
    const avgCost = units > 1e-9 ? invested / units : null;
    const navInfo = latestNavByCode.get(p.amfiCode) ?? (fundByCode.get(p.amfiCode)?.nav != null ? { nav: fundByCode.get(p.amfiCode)!.nav as number, dateKey: fundByCode.get(p.amfiCode)!.navDate ?? null } : null);
    const value = units > 1e-9 && navInfo != null ? units * navInfo.nav : null;
    const realized = p.sales.reduce((s, sl) => s + sl.realizedPnlInr, 0);
    return {
      id: p.id,
      amfiCode: p.amfiCode,
      schemeName: p.schemeName,
      note: p.note,
      archived: p.archivedAt != null,
      units: Math.round(units * 1e6) / 1e6,
      avgCostRs: avgCost != null ? Math.round(avgCost * 100) / 100 : null,
      investedRs: units > 1e-9 ? Math.round(invested * 100) / 100 : null,
      navRs: navInfo?.nav ?? null,
      navDateKey: navInfo?.dateKey ?? null,
      valueRs: value != null ? Math.round(value * 100) / 100 : null,
      unrealizedPnlRs: value != null && units > 1e-9 ? Math.round((value - invested) * 100) / 100 : null,
      realizedPnlRs: Math.round(realized * 100) / 100,
      lots: p.lots
        .slice()
        .sort((a, b) => (a.dateKey < b.dateKey ? -1 : 1))
        .map((l) => ({ id: l.id, units: l.units, navRs: l.navRs, feesInr: l.feesInr, dateKey: l.dateKey })),
    };
  });

  const open = valued.filter((v) => !v.archived && v.units > 1e-9);
  const unvalued = open.filter((v) => v.valueRs == null);
  const anyUnvalued = unvalued.length > 0;
  let navAsOfKey: string | null = null;
  for (const v of open) if (v.navDateKey && (!navAsOfKey || v.navDateKey > navAsOfKey)) navAsOfKey = v.navDateKey;

  return {
    positions: valued,
    openPositions: open.length,
    unitsTotal: Math.round(open.reduce((s, v) => s + v.units, 0) * 1e6) / 1e6,
    investedRs: Math.round(open.reduce((s, v) => s + (v.investedRs ?? 0), 0) * 100) / 100,
    valueRs: anyUnvalued ? null : Math.round(open.reduce((s, v) => s + (v.valueRs ?? 0), 0) * 100) / 100,
    unvaluedPositions: unvalued.length,
    unrealizedPnlRs: anyUnvalued ? null : Math.round(open.reduce((s, v) => s + (v.unrealizedPnlRs ?? 0), 0) * 100) / 100,
    realizedTotalRs: Math.round(valued.reduce((s, v) => s + v.realizedPnlRs, 0) * 100) / 100,
    navAsOfKey,
    note: "Valued from the terminal's own tracked NAVs (units × latest NAV; the AMFI snapshot fills when history is thin). A position without a tracked NAV renders unvalued — never 0. The STCG/LTCG labels use the listed-equity holding-period rule (equity-oriented schemes); debt-fund slab taxation is not modeled — stated, never guessed.",
  };
}

export interface BuyFundInput {
  amfiCode: string;
  units: number;
  navRs: number;
  feesInr?: number;
  dateKey?: string;
  note?: string;
}

export async function buyFundUnits(input: BuyFundInput, now: Date = new Date()): Promise<{ ok: true; positionId: string; unitsAfter: number }> {
  const amfiCode = String(input.amfiCode ?? "").trim();
  if (!/^\d{4,12}$/.test(amfiCode)) throw new Error("amfiCode must be the scheme's AMFI code");
  const units = Number(input.units);
  const navRs = Number(input.navRs);
  if (!(units > 0)) throw new Error("Units must be positive");
  if (!(navRs > 0)) throw new Error("Purchase NAV must be a positive ₹ per unit");
  const feesInr = Number.isFinite(Number(input.feesInr)) ? Math.max(0, Number(input.feesInr)) : 0;
  const dateKey = /^\d{4}-\d{2}-\d{2}$/.test(input.dateKey ?? "") ? (input.dateKey as string) : istDateKey(now);

  const fund = await db.mutualFund.findUnique({ where: { amfiCode }, select: { schemeName: true } });
  if (!fund) throw new Error("No scheme with that AMFI code in the terminal's fund table — import the AMFI list first (Mutual Funds view)");

  const position = await db.fundPosition.upsert({
    where: { amfiCode },
    update: { archivedAt: null, updatedAt: now, ...(input.note ? { note: input.note } : {}) },
    create: { amfiCode, schemeName: fund.schemeName, note: input.note ?? null },
  });
  await db.fundLot.create({
    data: { positionId: position.id, units, navRs, feesInr, dateKey },
  });
  const lots = await db.fundLot.findMany({ where: { positionId: position.id } });
  return { ok: true, positionId: position.id, unitsAfter: Math.round(lots.reduce((s, l) => s + l.units, 0) * 1e6) / 1e6 };
}

export interface FundSellResult {
  ok: true;
  positionId: string;
  schemeName: string;
  soldUnits: number;
  proceedsRupees: number;
  realizedPnlRupees: number;
  byTax: { STCG: number; LTCG: number };
  fragments: Array<{ lotId: string; units: number; taxLabel: string; realizedPnlRupees: number }>;
  remainingUnits: number;
  archived: boolean;
}

export async function sellFundUnits(
  positionId: string,
  input: { units: number; navRs: number; dateKey?: string; feesInr?: number },
  now: Date = new Date(),
): Promise<FundSellResult> {
  const units = Number(input.units);
  const navRs = Number(input.navRs);
  const fee = Number.isFinite(Number(input.feesInr)) ? Math.max(0, Number(input.feesInr)) : 0;
  const saleDateKey = /^\d{4}-\d{2}-\d{2}$/.test(input.dateKey ?? "") ? (input.dateKey as string) : istDateKey(now);
  if (!(units > 0)) throw new Error("Units must be positive");
  if (!(navRs > 0)) throw new Error("Redemption NAV must be a positive ₹ per unit");

  return db.$transaction(async (tx) => {
    const position = await tx.fundPosition.findUnique({
      where: { id: positionId },
      include: { lots: true },
    });
    if (!position) throw new Error("Fund position not found");

    const openUnits = position.lots.reduce((s, l) => s + l.units, 0);
    if (units > openUnits + 1e-9) {
      throw new Error(`Cannot redeem ${units} units — only ${Math.round(openUnits * 1e6) / 1e6} open in the lot ledger`);
    }

    const result = matchFifoFragments(
      position.lots.map((l) => ({ id: l.id, qty: l.units, price: l.navRs, dateKey: l.dateKey })),
      { qty: units, price: navRs, feeRupees: fee, saleDateKey },
    );
    if (result.unmetQty > 1e-9) throw new Error("FIFO could not cover the redemption from open lots");

    for (const f of result.fragments) {
      await tx.fundSale.create({
        data: {
          positionId: position.id,
          lotId: f.lotId,
          units: f.qty,
          navRs,
          feesInr: f.feeShareRupees,
          realizedPnlInr: f.realizedPnlRupees,
          taxLabel: f.taxLabel,
          dateKey: saleDateKey,
        },
      });
      const lot = position.lots.find((l) => l.id === f.lotId);
      const newUnits = Math.max(0, (lot?.units ?? 0) - f.qty);
      await tx.fundLot.update({ where: { id: f.lotId }, data: { units: newUnits } });
    }
    if (result.remainingQty <= 1e-9) {
      await tx.fundPosition.update({ where: { id: position.id }, data: { archivedAt: now, updatedAt: now } });
    } else {
      await tx.fundPosition.update({ where: { id: position.id }, data: { updatedAt: now } });
    }

    return {
      ok: true,
      positionId: position.id,
      schemeName: position.schemeName,
      soldUnits: units,
      proceedsRupees: result.proceedsRupees,
      realizedPnlRupees: result.realizedPnlRupees,
      byTax: result.byTax,
      fragments: result.fragments.map((f) => ({ lotId: f.lotId, units: f.qty, taxLabel: f.taxLabel, realizedPnlRupees: f.realizedPnlRupees })),
      remainingUnits: result.remainingQty,
      archived: result.remainingQty <= 1e-9,
    };
  });
}

export async function archiveFundPosition(positionId: string, now: Date = new Date()): Promise<{ ok: true; openUnits: number }> {
  const position = await db.fundPosition.findUnique({ where: { id: positionId }, include: { lots: true } });
  if (!position) throw new Error("Fund position not found");
  const openUnits = position.lots.reduce((s, l) => s + l.units, 0);
  await db.fundPosition.update({ where: { id: positionId }, data: { archivedAt: now, updatedAt: now } });
  return { ok: true, openUnits: Math.round(openUnits * 1e6) / 1e6 };
}

export async function recentFundSales(limit = 50): Promise<
  Array<{ id: string; schemeName: string; amfiCode: string; units: number; navRs: number; feesInr: number; realizedPnlInr: number; taxLabel: string; dateKey: string }>
> {
  const rows = await db.fundSale.findMany({
    orderBy: { dateKey: "desc" },
    take: limit,
    include: { position: { select: { schemeName: true, amfiCode: true } } },
  });
  return rows.map((r) => ({
    id: r.id,
    schemeName: r.position.schemeName,
    amfiCode: r.position.amfiCode,
    units: r.units,
    navRs: r.navRs,
    feesInr: r.feesInr,
    realizedPnlInr: r.realizedPnlInr,
    taxLabel: r.taxLabel,
    dateKey: r.dateKey,
  }));
}
