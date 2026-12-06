export type DataActionStageStatus = "pending" | "running" | "done" | "error" | "skipped";

export interface DataActionStage {
  id: string;
  label: string;

  action: string;
}

export interface DataActionStageState extends DataActionStage {
  status: DataActionStageStatus;
  note?: string;
}

export const DELETE_ALL_CONFIRM_WORD = "DELETE-ALL-DATA";

export function isDeleteAllConfirmValid(confirm: unknown): boolean {
  return confirm === DELETE_ALL_CONFIRM_WORD;
}

export const DELETE_ALL_NOTE =
  "Deletes EVERY fetched market row (companies, statements, funds, NAVs, prices, research, orders, insider, corporate actions, IPO events, announcements) " +
  "and compacts the database file so the space is actually freed. NOTHING is re-fetched — not automatically: the auto-fetch master switch is switched OFF and even the boot-time universe warmup stays off " +
  "until you press FETCH ALL DATA or re-enable auto-fetch yourself. " +
  "Kept: your watchlist, portfolios, holdings, theses, AI key + settings, and the complete heal/change log. No backup is taken (backups are manual — Settings → Data → BACKUP DATA).";

export const FETCH_ALL_STAGES: DataActionStage[] = [
  {
    id: "universe",
    label: "Stock universe + live quotes",
    action: "Re-fetch the full NSE+BSE universe (static curated lists + tickertape + Yahoo screener + Kite dormant) with live quotes",
  },
  {
    id: "funds",
    label: "Mutual-fund universe (AMFI)",
    action: "Import every mutual fund + today's NAV from the AMFI master list (single source of truth) and re-link your starred funds",
  },
  {
    id: "fundamentals",
    label: "Company fundamentals deep sweep",
    action: "Queue the WHOLE universe for the screener.in deep sweep under the verification rules — imports in rate-limit-aware batches for a few hours (live progress on the AUTO-IMPORT chip); does not depend on the auto-fetch switch",
  },
  {
    id: "history",
    label: "Price / NAV / annual history backfills",
    action: "Start price-history backfill (benchmark first, then biggest companies) + fund NAV history + deep annual history — real points only, never estimated",
  },
  {
    id: "market",
    label: "Market context (FII/DII · G-sec · ASM/GSM · NIFTY 50 · analyst estimates)",
    action: "Sweep the market-context layers the predictions read: 30 days of FII/DII cash-market flows, today's 10Y G-sec yield, the NSE ASM/GSM surveillance lists, the NIFTY 50 benchmark index series (~5 years of daily levels for the fund-vs-benchmark line) and analyst-estimate snapshots for EVERY stored company, chunked politely — nothing dropped (each layer degrades honestly if its source is unreachable)",
  },
  {
    id: "announcements",
    label: "Announcements (BSE feed + watchlist news)",
    action: "Fetch the BSE exchange announcements feed (every row kept, resolved to listed companies) and refresh news for every watchlist company",
  },
  {
    id: "orders",
    label: "Order tracker sweep",
    action: "Market-wide order-win sweep: BSE live leg first, then searches — new big-order wins and completion matches, verification-gated",
  },
  {
    id: "insider",
    label: "Insider / SAST sweep",
    action: "Promoter & insider dealing disclosures, persisted + mirrored into the announcement feed",
  },
  {
    id: "corporate",
    label: "Corporate actions sweep",
    action: "Buybacks, bonus issues, splits, dividends, rights — persisted + mirrored into the announcement feed",
  },
  {
    id: "deep-layers",
    label: "Deep governance layers (pledge · segments · ratings · index membership · bulk/block deals)",
    action: "The five deep disclosure layers in one pass: promoter-pledge % (Trendlyne + NSE corp-pledge), quarterly segment results (Trendlyne), credit-rating actions (Trendlyne), NSE index membership lists and the BSE/NSE bulk & block deals registers — each leg degrades honestly when its source is unreachable from the current network",
  },
  {
    id: "ipo",
    label: "IPO launch sweep",
    action: "Market-wide new-IPO detection: announced → open → subscribed → listed; detected listings queue full deep research",
  },
  {
    id: "mf-deep",
    label: "Mutual-fund deep sweep (ALL pending funds)",
    action: "Deep-dive every pending equity fund — holdings + returns + ranking + predictions — sized from the live pending total, no cap",
  },
  {
    id: "deep-research",
    label: "AI deep research (your list)",
    action: "Refresh the AI deep-research dossiers for every portfolio holding's company + every watched stock (needs your AI key — degrades honestly without one)",
  },
  {
    id: "master-pass",
    label: "Daily research master pass",
    action: "The 18:45-style master pass on demand: research snapshot rows for the whole universe, delta announcements, alerts, score snapshots, PDF reports, self-heal and the improvement sweep",
  },
  {
    id: "verify",
    label: "Self-heal verification pass",
    action: "Run the self-heal engine once more: re-scan all health checks, log remaining gaps as open problems, apply every repair it can",
  },
];

export type FetchAllStageId =
  | "universe"
  | "funds"
  | "fundamentals"
  | "history"
  | "market"
  | "announcements"
  | "orders"
  | "insider"
  | "corporate"
  | "deep-layers"
  | "ipo"
  | "mf-deep"
  | "deep-research"
  | "master-pass"
  | "verify";

export function isFetchAllStageId(id: string): id is FetchAllStageId {
  return FETCH_ALL_STAGES.some((s) => s.id === id);
}

export const FETCH_ALL_NOTE =
  "One button that fetches EVERYTHING the terminal can fetch: stock universe + live quotes, the AMFI fund universe, the company-fundamentals deep sweep, price/NAV/annual history backfills, market context (FII/DII flows, 10Y G-sec, ASM/GSM surveillance, the NIFTY 50 benchmark index series, analyst estimates for every stored company), " +
  "announcements (BSE feed + watchlist news), the order tracker, insider/SAST trades, corporate actions, new IPOs, the mutual-fund deep sweep (ALL pending funds), AI deep research for your own list, " +
  "the daily research master pass and a final self-heal verification. Runs in the background — the app stays usable and each stage lands in the list as it finishes. " +
  "Works whether auto-fetch is ON or OFF (it is YOUR manual button). Fundamentals import in batches for a few hours; the analyst-estimate loop-all paces through the stored universe in polite chunks; the tracker sweeps use web searches; deep research needs your AI key.";

export interface DataDeleteStatus {
  status: "never" | "running" | "done" | "error" | "interrupted";
  startedAt: string | null;
  finishedAt: string | null;
  error?: string | null;

  before?: Record<string, number>;
  after?: Record<string, number>;

  dbBytesBefore?: number;
  dbBytesAfter?: number;
  freedBytes?: number;
  vacuum?: "pending" | "done" | "failed";
  vacuumError?: string | null;

  autoFetchOff?: boolean;
}

export interface DataFetchAllStatus {
  status: "never" | "running" | "done" | "error" | "interrupted";
  stage: FetchAllStageId | null;
  stages: DataActionStageState[];
  startedAt: string | null;
  finishedAt: string | null;
  error?: string | null;
  counts?: Record<string, Record<string, number>>;
}

export const DATA_DELETE_STATUS_KEY = "dataDeleteStatus";

export const DATA_FETCH_ALL_STATUS_KEY = "dataFetchAllStatus";

export const DATA_WIPED_AT_KEY = "dataWipedAt";
