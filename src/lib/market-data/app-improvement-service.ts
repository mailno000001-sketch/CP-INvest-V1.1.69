import { db } from "@/lib/db";
import {
  APP_IMPROVEMENT_DESCRIPTION,
  improvementScore,
  improvementVerdict,
  onDemandFetchEngines,
  enginesWithoutTests,
  autoEngineCensus,
  prioritizeSuggestions,
  type SuggestionInput,
  type ImprovementPassResult,
  type ImprovementStatus,
} from "@/lib/engine/app-improvement";
import { DATA_SOURCE_DIRECTORY } from "./data-source-directory";
import { autoFetchEnabled } from "@/lib/auto-fetch-control";
import { bootGraceRemainingMs, bootDeferNote, BOOT_STAGGER_MS } from "@/lib/boot-grace";
import { errBrief } from "./problem-log";
import { httpFetch } from "./http";

export { APP_IMPROVEMENT_DESCRIPTION };

const PASS_SETTING_KEY = "app-improvement.status";
const HOURLY_TICK_MS = 60 * 60_000;

interface ServiceState {
  running: boolean;
  lastPass: ImprovementPassResult | null;
  lastPassAt: number | null;
  timerArmed: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  nextRunAt: number | null;

  bootDeferLogged?: boolean;
}

const g = globalThis as unknown as { __appImprovement?: ServiceState };
const state: ServiceState = (g.__appImprovement ??= {
  running: false,
  lastPass: null,
  lastPassAt: null,
  timerArmed: false,
  timer: null,
  nextRunAt: null,
});

const PROBE_ROUTES: Array<{ path: string; label: string }> = [
  { path: "/api/companies", label: "screener universe" },
  { path: "/api/meta", label: "sectors + data-source status" },
  { path: "/api/methodology", label: "methodology + formula book" },
  { path: "/api/math-audit", label: "formula self-audit" },
  { path: "/api/self-heal", label: "self-heal status" },
  { path: "/api/data-sources", label: "website directory" },
  { path: "/api/engines", label: "engine registry" },
  { path: "/api/exit-signals", label: "portfolio + watchlist signals" },

  { path: "/api/corporate-intel", label: "corporate-intel panels (segments/capex/subsidiaries/deals/ratings + F&O positioning)" },
];

const PROBE_TIMEOUT_MS = 6_000;
const SLOW_ROUTE_MS = 3_000;

function probeBase(): string {
  return process.env.CC_SELF_PROBE_BASE ?? "http://127.0.0.1:3000";
}

interface ProbeOutcome {
  path: string;
  ok: boolean;
  ms: number;
  status: number | null;
  error?: string;
}

async function probeOnce(path: string): Promise<ProbeOutcome> {
  const started = Date.now();
  try {

    const res = await httpFetch(`${probeBase()}${path}`, { timeoutMs: PROBE_TIMEOUT_MS, noCircuit: true, cache: "no-store" });
    const ms = Date.now() - started;
    return { path, ok: res.ok, ms, status: res.status };
  } catch (e) {
    const err = e as Error & { code?: string; cause?: { code?: string; message?: string; errno?: string } };
    const parts = [err.message, err.code, err.cause?.code, err.cause?.errno, err.cause?.message]
      .filter((x): x is string => typeof x === "string" && x.length > 0);
    return { path, ok: false, ms: Date.now() - started, status: null, error: parts.join(" · ").slice(0, 160) };
  }
}

async function probeRoute(path: string): Promise<ProbeOutcome> {
  const first = await probeOnce(path);
  if (first.ok) return first;
  const second = await probeOnce(path);
  if (second.ok) return second;

  return { ...second, error: [first.error, second.error].filter(Boolean).join("; ").slice(0, 160) || undefined };
}

async function detectApiHealth(): Promise<{ suggestions: SuggestionInput[]; note: string; probes: ProbeOutcome[] }> {
  const probes = await Promise.all(PROBE_ROUTES.map((r) => probeRoute(r.path)));
  const suggestions: SuggestionInput[] = [];
  const broken = probes.filter((p) => !p.ok);

  const unreachable = broken.filter((p) => p.status === null && /econnrefused|connection\s*refused|unable to connect/i.test(p.error ?? ""));
  const failing = broken.filter((p) => !unreachable.includes(p));
  const slow = probes.filter((p) => p.ok && p.ms > SLOW_ROUTE_MS);
  const serverDown = probes.length > 0 && unreachable.length === probes.length;

  if (serverDown) {
    suggestions.push({
      area: "api-health",
      key: "http-server-down",
      title: "The HTTP server itself is not listening — routes were not truly probed",
      detail: `Every probed route failed with a connection-refused signature against ${probeBase()} (the detached FETCH ALL runner context or a server restart — JOURNAL #104). This is ONE problem, not ${probes.length} broken routes: the handlers were never called, so per-route failures are not logged. Start the server (or let the detached runner finish) and the next pass probes the routes for real.`,
      impact: "medium",
      effort: "small",
      evidence: { probeBase: probeBase(), unreachable: unreachable.length, probes: probes.length },
    });
  } else {
    for (const p of failing) {
      suggestions.push({
        area: "api-health",
        key: `route:${p.path}`,
        title: `API route not answering: ${p.path}`,
        detail: `The live probe called ${p.path} and got ${p.status ?? "no response"}${p.error ? ` (${errBrief(p.error, 120)})` : ""} — the function behind this route is failing for real users right now. Fix the route handler (see dev.log for the error), then re-run the improvement pass.`,
        impact: "high",
        effort: "small",
        evidence: { path: p.path, status: p.status, ms: p.ms },
      });
    }
  }
  for (const p of slow) {
    suggestions.push({
      area: "api-health",
      key: `slow:${p.path}`,
      title: `Slow API route: ${p.path} (${(p.ms / 1000).toFixed(1)}s)`,
      detail: `${p.path} answered in ${(p.ms / 1000).toFixed(1)}s — above the 3s comfort line. Check for a missing cache, an N+1 query or a cold compile; users feel this on every click.`,
      impact: "medium",
      effort: "medium",
      evidence: { path: p.path, ms: p.ms },
    });
  }
  let note: string;
  if (serverDown) {
    note = `the HTTP server itself is down (connection refused on all ${probes.length} probes — routes not probed; the detached FETCH ALL runner context, JOURNAL #104)`;
  } else if (failing.length) {
    note = `${failing.length} of ${probes.length} probed routes failing`;
  } else if (slow.length) {
    note = `all ${probes.length} routes answering (${slow.length} slow)`;
  } else {
    note = `all ${probes.length} core routes answering healthy and fast`;
  }
  if (!serverDown && unreachable.length) {
    note += ` · ${unreachable.length} route(s) NOT probed — the HTTP server itself is down (connection refused; the detached FETCH ALL runner context, JOURNAL #104)`;
  }
  return { suggestions, note, probes };
}

async function detectDataCompleteness(): Promise<{ suggestions: SuggestionInput[]; note: string }> {
  const [companies, withFy, deep, withCloses, funds, fundsWithHoldings, shallowNav] = await Promise.all([
    db.company.count().catch(() => 0),
    db.$queryRawUnsafe<Array<{ n: number }>>("SELECT COUNT(DISTINCT companyId) AS n FROM FinancialYear").then((r) => Number(r[0]?.n ?? 0)).catch(() => 0),
    db.$queryRawUnsafe<Array<{ n: number }>>("SELECT COUNT(*) AS n FROM ResearchResult WHERE deepJson IS NOT NULL").then((r) => Number(r[0]?.n ?? 0)).catch(() => 0),
    db.$queryRawUnsafe<Array<{ n: number }>>("SELECT COUNT(*) AS n FROM (SELECT ticker FROM StockPricePoint GROUP BY ticker HAVING COUNT(*) >= 20)").then((r) => Number(r[0]?.n ?? 0)).catch(() => 0),
    db.mutualFund.count().catch(() => 0),
    db.$queryRawUnsafe<Array<{ n: number }>>("SELECT COUNT(DISTINCT fundId) AS n FROM FundHolding").then((r) => Number(r[0]?.n ?? 0)).catch(() => 0),
    db.$queryRawUnsafe<Array<{ n: number }>>(
      "SELECT COUNT(*) AS n FROM MutualFund WHERE amfiCode IS NOT NULL AND 900 > (SELECT COUNT(*) FROM FundNavPoint WHERE fundId = MutualFund.id)",
    ).then((r) => Number(r[0]?.n ?? 0)).catch(() => 0),
  ]);

  const note =
    `STATUS (not an improvement — imports run on your schedule): ${withFy.toLocaleString("en-IN")}/${companies.toLocaleString("en-IN")} companies with fundamentals \u00b7 ` +
    `${deep.toLocaleString("en-IN")} deep dossiers \u00b7 ${withCloses.toLocaleString("en-IN")} with price history \u00b7 ` +
    `${fundsWithHoldings.toLocaleString("en-IN")}/${funds.toLocaleString("en-IN")} funds with holdings \u00b7 ` +
    `${shallowNav.toLocaleString("en-IN")} funds with thin NAV history \u2014 only import/fetch FAILURES are problems (fetch-reliability area)`;
  return { suggestions: [], note };
}

async function detectFetchReliability(): Promise<{ suggestions: SuggestionInput[]; note: string }> {
  const suggestions: SuggestionInput[] = [];
  const since = new Date(Date.now() - 2 * 86_400_000);
  const win = { createdAt: { gte: since } };

  const [openErrors, quoteOk, quoteBadPrice, quoteBadDerived, orderOk, orderBad] = await Promise.all([
    db.problemLog.count({ where: { status: "open", where: { not: { startsWith: "check:" } } } }).catch(() => 0),
    db.verificationLog.count({ where: { ...win, entityKind: "stock-quote", verdict: { in: ["VERIFIED", "PARTIAL"] } } }).catch(() => 0),
    db.verificationLog.count({ where: { ...win, entityKind: "stock-quote", verdict: "REJECTED", field: { contains: "price" } } }).catch(() => 0),
    db.verificationLog.count({ where: { ...win, entityKind: "stock-quote", verdict: "REJECTED", field: { not: { contains: "price" } } } }).catch(() => 0),
    db.verificationLog.count({ where: { ...win, entityKind: "order", verdict: { in: ["VERIFIED", "PARTIAL"] } } }).catch(() => 0),
    db.verificationLog.count({ where: { ...win, entityKind: "order", verdict: "REJECTED" } }).catch(() => 0),
  ]);
  if (openErrors > 0) {
    const rows = await db.problemLog.findMany({
      where: { status: "open", where: { not: { startsWith: "check:" } } },
      orderBy: { updatedAt: "desc" },
      take: 3,
      select: { where: true, detail: true },
    }).catch(() => [] as Array<{ where: string; detail: string | null }>);
    const names = rows.map((r) => r.where).join(", ");
    suggestions.push({
      area: "fetch-reliability",
      key: "open-engine-errors",
      title: `${openErrors} engine error(s) logged outside the health checks`,
      detail: `Recurring failures: ${names || "see ProblemLog"}. These are the engine phases/fetches that keep failing (network, throttling, or a parse bug) — each one's full text lives in ProblemLog; the self-heal engine retries them and this engine re-checks whether they closed. To IMPROVE fetch success: give the failing source a fallback site (the website directory in Settings → Websites lists alternates per category).`,
      impact: "high",
      effort: "medium",
      evidence: { openErrors, sample: rows.map((r) => r.where) },
    });
  }
  const quoteBad = quoteBadPrice + quoteBadDerived;
  const quoteChecked = quoteOk + quoteBad;

  if (quoteChecked >= 10 && quoteBadPrice / quoteChecked > 0.5) {
    suggestions.push({
      area: "fetch-reliability",
      key: "quote-feed-conflicts",
      title: `Live-quote feeds conflicting on ${Math.round((quoteBadPrice / quoteChecked) * 100)}% of checked companies`,
      detail: `${quoteBadPrice} of ${quoteChecked} quote crosschecks REJECTED on the live PRICE itself in the last 2 days — screener.in and Yahoo disagree beyond tolerance (every fallback exchange leg included; conflicting values are never written). A burst like this means a price feed or a source page genuinely changed — re-check the source-registry angles for the quote layer or the screener.in page shape in Settings → Websites.`,
      impact: "medium",
      effort: "medium",
      evidence: { quoteOk, quoteBadPrice, quoteBadDerived },
    });
  }

  if (orderBad >= 20 && orderOk <= 0) {
    suggestions.push({
      area: "fetch-reliability",
      key: "order-extraction-collapse",
      title: `Order extraction rejecting every record (${orderBad} blocked, 0 implemented)`,
      detail: `The order sweep keeps finding candidates but every extraction fails the raw-text crosscheck (value/date/client vs what the article actually says) — nothing was written. When it is EVERY record the extraction layer itself is out of sync: tighten the order-tracker prompt or the news sites' article shapes changed (switch that source's angle in the site directory).`,
      impact: "medium",
      effort: "medium",
      evidence: { orderBad, orderOk },
    });
  }
  const note =
    (openErrors === 0 ? "no open engine errors" : `${openErrors} open engine error(s)`) +
    `; quote crosschecks ${quoteOk} agreed · ${quoteBadPrice} price conflicts${quoteBadDerived > 0 ? ` · ${quoteBadDerived} derived-field conflicts (price unverifiable)` : ""}; order extraction ${orderBad} blocked · ${orderOk} sweep(s) implemented`;
  return { suggestions, note };
}

function detectWebsiteIntegration(): { suggestions: SuggestionInput[]; note: string } {
  const suggestions: SuggestionInput[] = [];
  const documented = DATA_SOURCE_DIRECTORY.filter((e) => e.integration === "DOCUMENTED");
  const byCategory = new Map<string, number>();
  for (const e of documented) byCategory.set(e.category, (byCategory.get(e.category) ?? 0) + 1);
  for (const [category, count] of [...byCategory.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5)) {
    suggestions.push({
      area: "website-integration",
      key: `documented:${category}`,
      title: `${count} documented website(s) in "${category}" not yet wired for live data`,
      detail: `The owner's website directory lists ${count} ${category} source(s) still at DOCUMENTED status (named in the app, no live fetch). Wiring the highest-value one (see Settings → Websites for names) adds an independent data leg for that category — every wired site also becomes a crosscheck source for the verification engine.`,
      impact: "medium",
      effort: "large",
      evidence: { category, count },
    });
  }
  const live = DATA_SOURCE_DIRECTORY.filter((e) => e.integration === "LIVE-FETCH").length;
  const searchAngle = DATA_SOURCE_DIRECTORY.filter((e) => e.integration === "SEARCH-ANGLE").length;
  const aiSourced = DATA_SOURCE_DIRECTORY.filter((e) => e.integration === "AI-SOURCED").length;

  const note = `${live}/${DATA_SOURCE_DIRECTORY.length} sites live-wired · ${searchAngle} via site-scoped search angles · ${aiSourced} via AI extraction · ${documented.length} unwired`;
  return { suggestions, note };
}

function detectEngineAutomation(): { suggestions: SuggestionInput[]; note: string } {
  const suggestions: SuggestionInput[] = [];
  const fetchers = onDemandFetchEngines();
  if (fetchers.length > 0) {
    const names = fetchers.slice(0, 5).map((e) => e.name.replace(/ —.*$/, ""));
    suggestions.push({
      area: "engine-automation",
      key: "on-demand-fetch-engines",
      title: `${fetchers.length} data-fetching engine(s) still run only on demand`,
      detail: `On-demand fetchers: ${names.join(", ")}${fetchers.length > 5 ? "…" : ""}. The owner's rule is every fetcher runs automatically — each of these needs its own never-dying scheduler chain (the user-list-research pattern), gated by the auto-fetch toggle. NOTE: several of these run on demand BY DESIGN (manual rebuild, one-off deep dives) — wire only the ones that should refresh on a schedule.`,
      impact: "medium",
      effort: "medium",
      evidence: { engines: fetchers.map((e) => e.id) },
    });
  }
  const census = autoEngineCensus();

  const note = census.note;
  return { suggestions, note };
}

function detectTestSync(): { suggestions: SuggestionInput[]; note: string } {
  const suggestions: SuggestionInput[] = [];
  const untested = enginesWithoutTests();
  if (untested.length > 0) {
    suggestions.push({
      area: "test-sync",
      key: "engines-without-tests",
      title: `${untested.length} engine(s) have no test file`,
      detail: `Untested: ${untested.slice(0, 5).map((e) => e.id).join(", ")}${untested.length > 5 ? "…" : ""}. The owner's sync rule: whenever anything is added or changed, tests and engines must be updated together. Each of these needs a known-answer test file so the formula audit + suite can prove it keeps working (the formula-audit engine already covers the numeric core; these are the remainder).`,
      impact: "medium",
      effort: "small",
      evidence: { engines: untested.map((e) => e.id) },
    });
  }
  const note = untested.length === 0 ? "every behavioural engine has a test file" : `${untested.length} engine(s) without tests`;
  return { suggestions, note };
}

async function detectFeatureGaps(): Promise<{ suggestions: SuggestionInput[]; note: string }> {
  const suggestions: SuggestionInput[] = [];

  let benchmarkSnapshots = -1;
  try {
    benchmarkSnapshots = await db.peerBenchmarkSnapshot.count();
  } catch {
    benchmarkSnapshots = -1;
  }
  if (benchmarkSnapshots === 0) {
    suggestions.push({
      area: "feature-gap",
      key: "peer-benchmark-history",
      title: "Weekly peer-benchmark history layer produced no snapshots yet",
      detail:
        "The SECTOR BENCHMARK card (company dossier) benchmarks the company against its own listed peers, and the WEEKLY DRIFT section reads stored PeerBenchmarkSnapshot rows (one per company per ISO week — Monday 20:00 IST automatic pass + manual 'Snapshot now'). Zero snapshots are stored so far: the weekly pass has not produced any yet — check its scheduler in the Health tab, or run a manual 'Snapshot now' from a company dossier to start the history.",
      impact: "low",
      effort: "small",
      evidence: { benchmarkSnapshots },
    });
  }
  const note =
    benchmarkSnapshots < 0
      ? "3 shipped features activated (daily briefing · peer benchmark cards · weekly drift history) — snapshot count unreadable (broker auto-sync and briefing delivery were removed by the owner's 2026-10-22 order)"
      : `3 shipped features activated (daily briefing · peer benchmark cards · weekly drift history · ${benchmarkSnapshots.toLocaleString("en-IN")} weekly snapshots stored) — broker auto-sync and briefing delivery were removed by the owner's 2026-10-22 order`;
  return { suggestions, note };
}

async function upsertSuggestion(s: SuggestionInput): Promise<"created" | "refreshed" | "reopened"> {
  try {
    const existing = await db.improvementSuggestion.findUnique({ where: { area_key: { area: s.area, key: s.key } } });
    if (!existing) {
      await db.improvementSuggestion.create({
        data: {
          area: s.area,
          key: s.key,
          title: s.title,
          detail: s.detail,
          impact: s.impact,
          effort: s.effort,
          status: "open",
          evidenceJson: s.evidence ? JSON.stringify(s.evidence).slice(0, 900) : null,
        },
      });
      return "created";
    }
    if (existing.status === "dismissed") return "refreshed";
    const reopened = existing.status === "resolved" || existing.status === "auto-applied";
    await db.improvementSuggestion.update({
      where: { id: existing.id },
      data: {
        title: s.title,
        detail: s.detail,
        impact: s.impact,
        effort: s.effort,
        evidenceJson: s.evidence ? JSON.stringify(s.evidence).slice(0, 900) : null,
        status: "open",
        updatedAt: new Date(),
      },
    });
    return reopened ? "reopened" : "refreshed";
  } catch (e) {
    console.warn("[app-improvement] suggestion upsert failed:", (e as Error).message);
    return "refreshed";
  }
}

async function resolveMissing(detected: SuggestionInput[]): Promise<number> {
  const keys = new Set(detected.map((s) => `${s.area}|${s.key}`));
  let closed = 0;
  try {
    const open = await db.improvementSuggestion.findMany({ where: { status: "open" }, select: { id: true, area: true, key: true } });
    for (const row of open) {
      if (!keys.has(`${row.area}|${row.key}`)) {
        await db.improvementSuggestion.update({ where: { id: row.id }, data: { status: "resolved", updatedAt: new Date() } });
        closed++;
      }
    }
  } catch {
  }
  return closed;
}

async function autoApplyRepairs(): Promise<number> {
  let applied = 0;

  try {
    const { rebuildRunning } = await import("./rebuild-service");
    if (rebuildRunning()) return 0;
  } catch {
  }
  try {
    const shallow = await db
      .$queryRawUnsafe<Array<{ n: number }>>(
        "SELECT COUNT(*) AS n FROM MutualFund WHERE amfiCode IS NOT NULL AND 900 > (SELECT COUNT(*) FROM FundNavPoint WHERE fundId = MutualFund.id) AND (SELECT COUNT(*) FROM FundNavPoint WHERE fundId = MutualFund.id) < 30",
      )
      .catch(() => [] as Array<{ n: number }>);
    if (Number(shallow[0]?.n ?? 0) > 0) {
      const { backfillNavBatch } = await import("./mf-nav-backfill");
      const batch = await backfillNavBatch(25).catch(() => null);
      if (batch && batch.backfilled > 0) {
        applied++;
        console.log(`[app-improvement] auto-applied NAV backfill: ${batch.backfilled} fund(s) deepened (${batch.pointsWritten} real points)`);
      }
    }
  } catch (e) {
    console.warn("[app-improvement] NAV auto-apply skipped:", (e as Error).message);
  }
  return applied;
}

export interface ImprovementPassOptions {
  reason: "manual" | "scheduled" | "boot";

  dryRun?: boolean;
}

export async function runImprovementPass(opts: ImprovementPassOptions): Promise<ImprovementPassResult> {
  if (state.running) {
    return state.lastPass ?? {
      ranAt: new Date().toISOString(),
      reason: opts.reason,
      suggestionsOpen: 0,
      suggestionsNew: 0,
      autoApplied: 0,
      areaSummaries: [],
    };
  }
  state.running = true;
  try {
    const [api, data, fetchRel, web, auto, tests, features] = await Promise.all([
      detectApiHealth(),
      detectDataCompleteness(),
      detectFetchReliability(),
      Promise.resolve(detectWebsiteIntegration()),
      Promise.resolve(detectEngineAutomation()),
      Promise.resolve(detectTestSync()),
      Promise.resolve(detectFeatureGaps()),
    ]);

    const detected = prioritizeSuggestions([
      ...api.suggestions,
      ...data.suggestions,
      ...fetchRel.suggestions,
      ...web.suggestions,
      ...auto.suggestions,
      ...tests.suggestions,
      ...features.suggestions,
    ]);

    let created = 0;
    for (const s of detected) {
      if ((await upsertSuggestion(s)) === "created") created++;
    }
    await resolveMissing(detected);
    const autoApplied = opts.dryRun ? 0 : await autoApplyRepairs();

    const openCount = await db.improvementSuggestion.count({ where: { status: "open" } }).catch(() => 0);

    const pass: ImprovementPassResult = {
      ranAt: new Date().toISOString(),
      reason: opts.reason,
      suggestionsOpen: openCount,
      suggestionsNew: created,
      autoApplied,
      areaSummaries: [
        { area: "api-health", note: api.note },
        { area: "data-completeness", note: data.note },
        { area: "fetch-reliability", note: fetchRel.note },
        { area: "website-integration", note: web.note },
        { area: "engine-automation", note: auto.note },
        { area: "test-sync", note: tests.note },
        { area: "feature-gap", note: features.note },
      ],
    };
    state.lastPass = pass;
    state.lastPassAt = Date.now();

    try {
      await db.appSetting.upsert({
        where: { key: PASS_SETTING_KEY },
        update: { value: JSON.stringify({ lastPass: pass }) },
        create: { key: PASS_SETTING_KEY, value: JSON.stringify({ lastPass: pass }) },
      });
    } catch {
    }

    console.log(
      `[app-improvement] pass (${opts.reason}): ${created} new · ${openCount} open · ${autoApplied} auto-applied · probes: ${api.note}`,
    );
    return pass;
  } finally {
    state.running = false;
  }
}

interface StatusSuggestionRow {
  id: string; area: string; key: string; title: string; detail: string;
  impact: string; effort: string; status: string; updatedAt: string;
}

interface DbSuggestionRow {
  id: string; area: string; key: string; title: string; detail: string;
  impact: string; effort: string; status: string; updatedAt: Date;
}

const toStatusRow = (r: DbSuggestionRow): StatusSuggestionRow => ({
  id: r.id, area: r.area, key: r.key, title: r.title, detail: r.detail,
  impact: r.impact, effort: r.effort, status: r.status, updatedAt: r.updatedAt.toISOString(),
});

export async function getImprovementStatus(): Promise<
  ImprovementStatus & {
    suggestions: StatusSuggestionRow[];

    dismissedRows: StatusSuggestionRow[];
    scheduled: { armed: boolean; intervalMinutes: number; nextRunAt: string | null };
  }
> {
  const rows = await db.improvementSuggestion
    .findMany({
      where: { status: { in: ["open", "auto-applied"] } },
      orderBy: [{ updatedAt: "desc" }],
      take: 60,
    })
    .catch(() => [] as DbSuggestionRow[]);

  const IMPACT_RANK: Record<string, number> = { high: 3, medium: 2, low: 1 };
  rows.sort(
    (a, b) =>
      (IMPACT_RANK[b.impact] ?? 0) - (IMPACT_RANK[a.impact] ?? 0) ||
      new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
  );
  const open = rows.filter((r) => r.status === "open");
  const score = improvementScore(open.map((r) => ({ area: r.area, impact: r.impact })));
  let lastPass: ImprovementPassResult | null = state.lastPass;
  if (!lastPass) {
    try {
      const row = await db.appSetting.findUnique({ where: { key: PASS_SETTING_KEY } });
      if (row) lastPass = (JSON.parse(row.value) as { lastPass: ImprovementPassResult }).lastPass ?? null;
    } catch {
    }
  }
  const [openAll, autoApplied, dismissed, dismissedList] = await Promise.all([
    db.improvementSuggestion.count({ where: { status: "open" } }).catch(() => 0),
    db.improvementSuggestion.count({ where: { status: "auto-applied" } }).catch(() => 0),
    db.improvementSuggestion.count({ where: { status: "dismissed" } }).catch(() => 0),

    db.improvementSuggestion
      .findMany({ where: { status: "dismissed" }, orderBy: [{ updatedAt: "desc" }], take: 100 })
      .catch(() => [] as DbSuggestionRow[]),
  ]);
  return {
    score,
    verdict: improvementVerdict(score),
    open: openAll,
    autoApplied,
    dismissed,
    lastPass,
    suggestions: rows.map(toStatusRow),
    dismissedRows: dismissedList.map(toStatusRow),
    scheduled: {
      armed: state.timerArmed,
      intervalMinutes: HOURLY_TICK_MS / 60_000,
      nextRunAt: state.timerArmed && state.nextRunAt != null ? new Date(state.nextRunAt).toISOString() : null,
    },
  };
}

export async function dismissSuggestion(id: string): Promise<boolean> {
  try {
    await db.improvementSuggestion.update({ where: { id }, data: { status: "dismissed", updatedAt: new Date() } });
    return true;
  } catch {
    return false;
  }
}

export async function restoreSuggestion(id: string): Promise<boolean> {
  try {
    const row = await db.improvementSuggestion.findUnique({ where: { id } });
    if (!row || row.status !== "dismissed") return false;
    await db.improvementSuggestion.update({ where: { id }, data: { status: "open", updatedAt: new Date() } });
    return true;
  } catch {
    return false;
  }
}

export async function improvementAutoTick(): Promise<{ ran: boolean }> {
  let deferredByGraceMs = 0;
  try {
    if (!state.timerArmed) return { ran: false };
    const autoOn = await autoFetchEnabled();

    const graceLeft = bootGraceRemainingMs(BOOT_STAGGER_MS.improvement);
    if (graceLeft > 0) {
      deferredByGraceMs = graceLeft;
      if (!state.bootDeferLogged) {
        state.bootDeferLogged = true;
        bootDeferNote("self app improvement engine", graceLeft);
      }
      return { ran: false };
    }
    await runImprovementPass({ reason: "scheduled", dryRun: !autoOn });
    return { ran: true };
  } catch (err) {
    console.error("[app-improvement] auto tick failed (re-arming anyway):", (err as Error).message);
    return { ran: false };
  } finally {

    if (state.timerArmed) {
      scheduleNext(deferredByGraceMs > 0 ? deferredByGraceMs + 90_000 : HOURLY_TICK_MS);
    }
  }
}

function scheduleNext(ms: number): void {
  if (state.timer != null) return;
  state.nextRunAt = Date.now() + ms;
  state.timer = setTimeout(() => {
    state.timer = null;
    void improvementAutoTick();
  }, ms);
}

export function ensureAppImprovementScheduler(): void {
  state.timerArmed = true;
  if (state.timer != null) return;
  scheduleNext(75_000);
}

export function isImprovementPassRunning(): boolean {
  return state.running === true;
}
