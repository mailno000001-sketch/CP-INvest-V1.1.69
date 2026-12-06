export type RebuildStageId =
  | "wipe"
  | "universe"
  | "funds"
  | "fundamentals"
  | "history"
  | "verify";

export interface RebuildStage {
  id: RebuildStageId;
  label: string;
  action: string;
}

export const REBUILD_STAGES: RebuildStage[] = [
  {
    id: "wipe",
    label: "Wipe fetched data",
    action: "Delete every row of fetched/market data (companies, statements, funds, NAVs, prices, research, orders, insider, announcements, flags) — the owner's own rows and the heal change log are kept",
  },
  {
    id: "universe",
    label: "Re-fetch stock universe",
    action: "Rebuild the full NSE+BSE universe (static curated lists + tickertape + Yahoo screener + Kite dormant) with live quotes",
  },
  {
    id: "funds",
    label: "Re-import fund universe",
    action: "Import every mutual fund + today's NAV from the AMFI master list (single source of truth) — deep holdings sweeps follow on schedule",
  },
  {
    id: "fundamentals",
    label: "Re-import company fundamentals",
    action: "Re-import company statements from screener.in under the NEW verification rules (screener-vs-Yahoo crosscheck; conflicts rejected, never written) — first batch now, the auto-import pilot continues the rest automatically",
  },
  {
    id: "history",
    label: "Re-backfill histories",
    action: "Start price-history backfill (benchmark first, then biggest companies) + fund NAV history + deep annual history — real points only, never estimated",
  },
  {
    id: "verify",
    label: "Self-heal verification pass",
    action: "Run the self-heal engine: re-scan all health checks, log remaining gaps as open problems, apply every repair it can — repeated passes keep healing until 100%",
  },
];

export const REBUILD_WIPE_TABLES = [
  "LiveStock",
  "FinancialYear",
  "CompanyOrder",
  "OrderBookYear",
  "Company",
  "ResearchResult",
  "ResearchDay",
  "DeepResearchRow",
  "MutualFund",
  "FundNavPoint",
  "FundHolding",
  "FundProjection",
  "StockPricePoint",
  "ScoreSnapshotRow",

  "ScoreChangelog",
  "Announcement",
  "OrderWin",
  "SastTrade",
  "CorporateActionRow",
  "IpoEvent",
  "AlertEvent",
  "DataSourceFlag",
  "VerificationLog",
  "ProblemLog",
] as const;

export const REBUILD_KEEP_TABLES = [
  "AppSetting",
  "WatchlistItem",
  "Portfolio",
  "Holding",
  "ThesisReview",
  "HealAction",
] as const;

export function planProtectedDeletes(allCompanyIds: string[], holdingCompanyIds: string[]): {
  deleteIds: string[];
  protectedIds: string[];
} {
  const protectedSet = new Set(holdingCompanyIds);
  return {
    deleteIds: allCompanyIds.filter((id) => !protectedSet.has(id)),
    protectedIds: allCompanyIds.filter((id) => protectedSet.has(id)),
  };
}

export const REBUILD_KEEP_NOTE =
  "Kept: your watchlist, portfolios, holdings, theses, AI key + settings, and the complete heal/change log. " +
  "Wiped: every fetched market row — companies, statements, funds, NAVs, prices, research, orders, insider, announcements — " +
  "then re-fetched fresh under the current verification rules (conflicting data is rejected, never written). " +
  "No automatic backup is taken (backups are manual, from Settings → Data) and no AI deep research is triggered.";

export const REBUILD_CONFIRM_WORD = "WIPE-AND-REFETCH";

export function isRebuildConfirmValid(confirm: unknown): boolean {
  return confirm === REBUILD_CONFIRM_WORD;
}
