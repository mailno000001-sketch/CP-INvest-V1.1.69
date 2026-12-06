interface VerificationStatsLite {
  total: number;

  verified: number;

  partial?: number;
  rejected: number;
  unverified: number;
  byKind?: Array<{ entityKind: string; verified: number; partial?: number; rejected: number; unverified: number }>;
  recentRejected?: Array<{ entityKind: string; entityKey: string; field: string | null; reason: string | null; createdAt: string }>;
  error?: string;
}

interface SelfHealPayload {
  ok: boolean;
  health: {
    score: number;
    verdict: string;
    passed: number;
    info: number;
    warned: number;
    failed: number;
    checks: Array<{ id: string; label: string; category: string; status: "PASS" | "INFO" | "WARN" | "FAIL"; detail: string }>;
  };
  lastPass: HealPassLite | null;
  history: Array<{ at: string; scoreBefore: number; scoreAfter: number; reason: string }>;
  openProblems: Array<{ id: string; kind: string; where: string; detail: string | null; severity: string; updatedAt: string }>;
  recentActions: Array<{ id: string; category: string; routine: string; action: string; rowsAffected: number; outcome: string; note: string | null; createdAt: string }>;
  scheduler: { intervalMinutes: number; note: string };
  rebuilding: boolean;
}

interface HealPassLite {
  ranAt: string;
  reason: string;
  scoreBefore: number;
  scoreAfter: number;
  verdictAfter: string;
  found: number;
  fixed: number;
  openAfter: number;
  convergence: number;
  repairs: Array<{ routine: string; outcome: string; rowsAffected: number; note: string }>;
}

interface RebuildPayload {
  ok: boolean;
  status: {
    status: "never" | "running" | "done" | "error" | "interrupted";
    stage: string | null;
    stages: Array<{ id: string; label: string; action: string; status: string; note?: string }>;
    startedAt: string | null;
    finishedAt: string | null;
    error?: string | null;
    backupFile?: string | null;
    counts?: Record<string, Record<string, number>>;
  };
}

interface DataDeleteStatusLite {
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

interface DataFetchAllStatusLite {
  status: "never" | "running" | "done" | "error" | "interrupted";
  stage: string | null;
  stages: Array<{ id: string; label: string; action: string; status: string; note?: string }>;
  startedAt: string | null;
  finishedAt: string | null;
  error?: string | null;
  counts?: Record<string, Record<string, number>>;
}

interface ContinuousSweepStatusLite {
  mode: "off" | "catch-up" | "steady";
  detail: string;
  sweepInFlight: boolean;
  fetchAllInFlight: boolean;
  lastSweepKind: "full" | "refresh" | null;
  lastSweepStartedAt: string | null;
  lastSweepEndedAt: string | null;
  lastSweepStages: Array<{ id: string; ok: boolean; ms: number; note: string }>;
  sweepsCompleted: number;
  nextSweepAt: string | null;
  dataComplete: boolean | null;
  probeSummary: string | null;
  probeFailures: Array<{ id: string; note: string }>;
  stallGuardTripped: boolean;
  onSince: string | null;
}

interface SettingsPayload {
  ai: {
    configured: boolean;
    source: string | null;
    baseUrl: string | null;
    maskedKey: string | null;
    savedInApp: boolean;
    provider: { id: string; label: string; defaultModel: string; webSearch: string; hint: string; keyUrl: string | null; keyGuide: string[] } | null;
    model: string | null;

    modelAuto?: boolean;
    modelLatest?: string | null;
    modelLatestAt?: string | null;
  };
  autoFetch?: { enabled?: boolean; gatedEngines?: string[] };
  continuousSweep?: ContinuousSweepStatusLite | null;
  tour?: { completedAt: string | null };
  storage?: {
    dbFile: string;
    companies: number;
    liveStocks: number;
    researchResults: number;
    mutualFunds: number;
    fundNavPoints: number;
    orderWins: number;
    announcements: number;
    deepResearchRows: number;
    ipoEvents: number;
    lastResearchDay: string | null;
    lastDeepResearchAt: string | null;
  };
  saved?: string;
  test?: { ok: boolean; latencyMs: number; reply: string | null; note: string };
  error?: string;
}

export type { VerificationStatsLite, SelfHealPayload, HealPassLite, RebuildPayload, DataDeleteStatusLite, DataFetchAllStatusLite, ContinuousSweepStatusLite, SettingsPayload };
