export interface ArchiveEraInput {

  firstDay: string | null;

  lastDay: string | null;

  dayCount: number;
}

export interface ArchiveEraLabel {

  era: "EMPTY" | "LIVE";

  label: string;

  preArchiveNote: string;
}

export function archiveEraLabel(input: ArchiveEraInput): ArchiveEraLabel {
  const days = Number.isFinite(input.dayCount) && input.dayCount > 0 ? Math.floor(input.dayCount) : 0;
  if (input.firstDay == null || input.lastDay == null || days === 0) {
    return {
      era: "EMPTY",
      label: "the truth archive has no days yet — run FETCH ALL (the bhavcopy archive leg) to plant the first one",
      preArchiveNote:
        "nothing is archived: every historical backtest on this terminal is built on today's-listed companies only (full survivorship bias, stated, unavoidable until the archive accrues)",
    };
  }
  return {
    era: "LIVE",
    label: `${days} archived trading day(s): ${input.firstDay} → ${input.lastDay}`,
    preArchiveNote: `everything before ${input.firstDay} is the PRE-ARCHIVE ERA — the terminal has no record of who traded then; backtests reaching into that era see only companies that still exist today (survivorship bias by construction, labelled, never hidden)`,
  };
}

export interface PitAttritionResult {

  firstCount: number;

  latestCount: number;

  disappeared: string[];

  joined: string[];

  disappearedSharePct: number | null;
  note: string;
}

export function pitAttrition(firstTickers: readonly string[], latestTickers: readonly string[]): PitAttritionResult {
  const first = [...new Set(firstTickers.filter((t) => typeof t === "string" && t.length > 0))];
  const latestSet = new Set(latestTickers.filter((t) => typeof t === "string" && t.length > 0));
  const latest = [...latestSet];
  if (first.length === 0 || latest.length === 0) {
    return {
      firstCount: first.length,
      latestCount: latest.length,
      disappeared: [],
      joined: [],
      disappearedSharePct: null,
      note: `cannot measure attrition yet: the first freeze holds ${first.length} compan${first.length === 1 ? "y" : "ies"} and the latest holds ${latest.length} — the reading needs both sides non-empty (stated, never guessed)`,
    };
  }
  const disappeared = first.filter((t) => !latestSet.has(t)).sort();
  const firstSet = new Set(first);
  const joined = latest.filter((t) => !firstSet.has(t)).sort();
  const share = (disappeared.length / first.length) * 100;
  return {
    firstCount: first.length,
    latestCount: latest.length,
    disappeared,
    joined,
    disappearedSharePct: Math.round(share * 10) / 10,
    note: `of the first freeze's ${first.length} companies, ${disappeared.length} (${share.toFixed(1)}%) are absent from the latest freeze — the OBSERVED attrition so far; the pre-freeze era stays unknown by construction`,
  };
}

export interface ArchiveSymbolFact {
  symbol: string;

  lastSeries: string;

  lastSeenKey: string;

  firstSeenKey: string;

  inCompanyTable: boolean;
}

export type DelistedVerdict = "STILL_TRACKED" | "NOT_TRACKED_BY_TERMINAL" | "VANISHED_FROM_EXCHANGE";

export interface DelistedLedgerEntry {
  symbol: string;
  verdict: DelistedVerdict;
  lastSeenKey: string;
  firstSeenKey: string;
  inCompanyTable: boolean;

  why: string;
}

export interface DelistedLedger {
  entries: DelistedLedgerEntry[];
  counts: Record<DelistedVerdict, number>;

  vanishedBeforeIndex: number;
  note: string;
}

export function classifyDelisted(
  facts: readonly ArchiveSymbolFact[],
  archiveDays: readonly string[],
  recencyDays = 10,
): DelistedLedger {
  const days = [...archiveDays].filter((d) => typeof d === "string" && d.length > 0).sort();
  const counts: Record<DelistedVerdict, number> = { STILL_TRACKED: 0, NOT_TRACKED_BY_TERMINAL: 0, VANISHED_FROM_EXCHANGE: 0 };
  if (days.length === 0 || facts.length === 0) {
    return {
      entries: [],
      counts,
      vanishedBeforeIndex: -1,
      note: "no archived days (or no symbols) to classify yet — the ledger stays empty, never guessed",
    };
  }

  const boundaryIndex = Math.max(days.length - 1 - recencyDays, -1);
  const dayIndex = new Map<string, number>();
  days.forEach((d, i) => dayIndex.set(d, i));

  const entries: DelistedLedgerEntry[] = [];
  for (const f of facts) {
    if (typeof f.symbol !== "string" || f.symbol.length === 0) continue;
    const idx = dayIndex.get(f.lastSeenKey) ?? -1;
    let verdict: DelistedVerdict;
    let why: string;
    if (idx >= 0 && idx < boundaryIndex) {
      verdict = "VANISHED_FROM_EXCHANGE";
      why = `last archived ${f.lastSeenKey} — absent from the ${days.length - 1 - idx} archived day(s) since, while the capture kept running`;
    } else if (f.inCompanyTable) {
      verdict = "STILL_TRACKED";
      why = `last archived ${f.lastSeenKey} (recent) and present in the terminal's universe`;
    } else {
      verdict = "NOT_TRACKED_BY_TERMINAL";
      why = `last archived ${f.lastSeenKey} (recent) but absent from the terminal's Company table — still trading; the terminal's universe choice, not the exchange's`;
    }
    counts[verdict] += 1;
    entries.push({
      symbol: f.symbol,
      verdict,
      lastSeenKey: f.lastSeenKey,
      firstSeenKey: f.firstSeenKey,
      inCompanyTable: f.inCompanyTable,
      why,
    });
  }
  entries.sort((a, b) => (a.verdict === b.verdict ? a.symbol.localeCompare(b.symbol) : a.verdict.localeCompare(b.verdict)));
  return {
    entries,
    counts,
    vanishedBeforeIndex: boundaryIndex,
    note: `${entries.length} archived symbol(s) over ${days.length} day(s) — ${counts.VANISHED_FROM_EXCHANGE} vanished from the exchange (the archive's reason to exist), ${counts.NOT_TRACKED_BY_TERMINAL} trading but untracked by this terminal, ${counts.STILL_TRACKED} still tracked`,
  };
}

export interface MembershipSnapshot {
  asOfKey: string;
  indexName: string;
  ticker: string;
}

export interface MembershipEvent {
  indexName: string;
  ticker: string;
  event: "JOIN" | "EXIT";

  asOfKey: string;

  prevAsOfKey: string | null;
}

export function membershipEvents(snapshots: readonly MembershipSnapshot[]): MembershipEvent[] {

  const byIndex = new Map<string, Map<string, Set<string>>>();
  for (const s of snapshots) {
    if (!s?.indexName || !s?.ticker || !s?.asOfKey) continue;
    let days = byIndex.get(s.indexName);
    if (!days) { days = new Map(); byIndex.set(s.indexName, days); }
    let set = days.get(s.asOfKey);
    if (!set) { set = new Set(); days.set(s.asOfKey, set); }
    set.add(s.ticker);
  }
  const events: MembershipEvent[] = [];
  for (const [indexName, days] of byIndex) {
    const orderedDays = [...days.keys()].sort();
    for (let i = 1; i < orderedDays.length; i++) {
      const prev = days.get(orderedDays[i - 1])!;
      const cur = days.get(orderedDays[i])!;
      for (const t of cur) if (!prev.has(t)) events.push({ indexName, ticker: t, event: "JOIN", asOfKey: orderedDays[i], prevAsOfKey: orderedDays[i - 1] });
      for (const t of prev) if (!cur.has(t)) events.push({ indexName, ticker: t, event: "EXIT", asOfKey: orderedDays[i], prevAsOfKey: orderedDays[i - 1] });
    }
  }
  events.sort((a, b) =>
    a.indexName < b.indexName ? -1 : a.indexName > b.indexName ? 1 :
    a.asOfKey < b.asOfKey ? -1 : a.asOfKey > b.asOfKey ? 1 :
    a.ticker < b.ticker ? -1 : 1,
  );
  return events;
}

import { selfCheckRow, type GoalSelfCheck } from "./goal-math";

export function truthArchiveSelfTest(): { checks: GoalSelfCheck[]; allPass: boolean; passed: number; failed: number } {
  const checks: GoalSelfCheck[] = [];
  const c = selfCheckRow;

  const empty = archiveEraLabel({ firstDay: null, lastDay: null, dayCount: 0 });
  checks.push(c("era-empty", "no days ⇒ EMPTY", "nulls", 1, empty.era === "EMPTY" ? 1 : 0, 0.001));
  checks.push(c("era-empty-note", "the empty note names FETCH ALL", "nulls", 1, empty.label.includes("FETCH ALL") ? 1 : 0, 0.001));
  const live = archiveEraLabel({ firstDay: "2026-10-01", lastDay: "2026-10-21", dayCount: 15 });
  checks.push(c("era-live", "days present ⇒ LIVE", "15 days", 1, live.era === "LIVE" ? 1 : 0, 0.001));
  checks.push(c("era-live-span", "the label carries the span", "15 days 10-01 → 10-21", 1, live.label.includes("2026-10-01") && live.label.includes("2026-10-21") ? 1 : 0, 0.001));
  checks.push(c("era-pre-archive", "the pre-archive note names the first day and the bias", "first day 2026-10-01", 1, live.preArchiveNote.includes("2026-10-01") && live.preArchiveNote.includes("survivorship") ? 1 : 0, 0.001));

  const att = pitAttrition(["A", "B", "C", "D"], ["A", "B", "C", "E"]);
  checks.push(c("attrition-disappeared", "D vanished, E joined", "ABCD → ABCE", 1, att.disappeared.length === 1 && att.disappeared[0] === "D" ? 1 : 0, 0.001));
  checks.push(c("attrition-joined", "the joiner is named", "ABCD → ABCE", 1, att.joined.length === 1 && att.joined[0] === "E" ? 1 : 0, 0.001));
  checks.push(c("attrition-share", "1 of 4 = 25.0%", "ABCD → ABCE", 25, att.disappearedSharePct, 0.001));
  const same = pitAttrition(["X", "Y"], ["Y", "X"]);
  checks.push(c("attrition-none", "identical sets ⇒ 0 disappeared, 0.0%", "XY → YX", 1, same.disappeared.length === 0 && same.disappearedSharePct === 0 ? 1 : 0, 0.001));
  const noFirst = pitAttrition([], ["A"]);
  checks.push(c("attrition-null-share", "empty first freeze ⇒ share null (never 0-filled)", "[] → [A]", null, noFirst.disappearedSharePct));

  const dup = pitAttrition(["A", "A", "B"], ["A", "B", "B"]);
  checks.push(c("attrition-dedupe", "duplicate tickers collapse", "AAB → ABB", 2, dup.firstCount, 0.001));

  const days = Array.from({ length: 21 }, (_, i) => `2026-10-${String(i + 1).padStart(2, "0")}`);

  const facts = [
    { symbol: "RELIANCE", lastSeries: "EQ", lastSeenKey: "2026-10-21", firstSeenKey: "2026-10-01", inCompanyTable: true },
    { symbol: "NEWIPO", lastSeries: "SM", lastSeenKey: "2026-10-21", firstSeenKey: "2026-10-08", inCompanyTable: false },
    { symbol: "DEADCO", lastSeries: "BE", lastSeenKey: "2026-10-05", firstSeenKey: "2026-10-01", inCompanyTable: false },
    { symbol: "EDGE10", lastSeries: "EQ", lastSeenKey: "2026-10-11", firstSeenKey: "2026-10-01", inCompanyTable: true },
    { symbol: "EDGE09", lastSeries: "EQ", lastSeenKey: "2026-10-10", firstSeenKey: "2026-10-01", inCompanyTable: true },
  ];
  const ledger = classifyDelisted(facts, days, 10);
  const bySym = new Map(ledger.entries.map((e) => [e.symbol, e]));
  checks.push(c("ledger-tracked", "recent + in Company ⇒ STILL_TRACKED", "RELIANCE 10-21", 1, bySym.get("RELIANCE")?.verdict === "STILL_TRACKED" ? 1 : 0, 0.001));
  checks.push(c("ledger-untracked", "recent + not in Company ⇒ NOT_TRACKED_BY_TERMINAL", "NEWIPO 10-21", 1, bySym.get("NEWIPO")?.verdict === "NOT_TRACKED_BY_TERMINAL" ? 1 : 0, 0.001));
  checks.push(c("ledger-vanished", "last seen 10-05 (index 4 < 10) ⇒ VANISHED", "DEADCO", 1, bySym.get("DEADCO")?.verdict === "VANISHED_FROM_EXCHANGE" ? 1 : 0, 0.001));
  checks.push(c("ledger-boundary-in", "last seen AT the boundary index 10 ⇒ still recent", "EDGE10 10-11", 1, bySym.get("EDGE10")?.verdict === "STILL_TRACKED" ? 1 : 0, 0.001));
  checks.push(c("ledger-boundary-out", "last seen one day BEFORE the boundary ⇒ VANISHED", "EDGE09 10-10", 1, bySym.get("EDGE09")?.verdict === "VANISHED_FROM_EXCHANGE" ? 1 : 0, 0.001));
  checks.push(c("ledger-counts", "2 vanished · 1 untracked · 2 tracked", "the fixture", 2, ledger.counts.VANISHED_FROM_EXCHANGE, 0.001));
  checks.push(c("ledger-boundary-index", "boundary index = 21 − 1 − 10 = 10", "21 days, recency 10", 10, ledger.vanishedBeforeIndex, 0.001));
  checks.push(c("ledger-vanished-why", "the why names the absence span", "DEADCO absent since 10-05", 1, (bySym.get("DEADCO")?.why ?? "").includes("2026-10-05") ? 1 : 0, 0.001));

  const tiny = classifyTinyArchiveGuard();
  checks.push(c("ledger-tiny-archive", "fewer days than the recency window ⇒ nobody vanished (the holiday guard)", "5 days, recency 10", 1, tiny ? 1 : 0, 0.001));

  const none = classifyDelisted([], days, 10);
  checks.push(c("ledger-empty-facts", "no facts ⇒ empty ledger, zero counts", "[]", 1, none.entries.length === 0 && none.counts.STILL_TRACKED === 0 ? 1 : 0, 0.001));

  const snaps = [
    { asOfKey: "2026-01-01", indexName: "NIFTY 50", ticker: "A" },
    { asOfKey: "2026-01-01", indexName: "NIFTY 50", ticker: "B" },
    { asOfKey: "2026-01-01", indexName: "NIFTY 50", ticker: "C" },
    { asOfKey: "2026-06-01", indexName: "NIFTY 50", ticker: "A" },
    { asOfKey: "2026-06-01", indexName: "NIFTY 50", ticker: "B" },
    { asOfKey: "2026-06-01", indexName: "NIFTY 50", ticker: "D" },
    { asOfKey: "2027-01-01", indexName: "NIFTY 50", ticker: "A" },
    { asOfKey: "2027-01-01", indexName: "NIFTY 50", ticker: "D" },
  ];
  const ev = membershipEvents(snaps);
  const evKey = (e: (typeof ev)[number]) => `${e.event}:${e.ticker}@${e.asOfKey}`;
  checks.push(c("memb-events-count", "1 join + 2 exits across the 3 snapshots; the first day's members carry none", "3 snapshots", 3, ev.length, 0.001));
  checks.push(c("memb-join-d", "D joined at the 2026-06-01 snapshot (prior = 2026-01-01)", "D in day2 not day1", 1, ev.some((e) => evKey(e) === "JOIN:D@2026-06-01" && e.prevAsOfKey === "2026-01-01") ? 1 : 0, 0.001));
  checks.push(c("memb-exit-c", "C exited at 2026-06-01 (prior = 2026-01-01)", "C in day1 not day2", 1, ev.some((e) => evKey(e) === "EXIT:C@2026-06-01") ? 1 : 0, 0.001));
  checks.push(c("memb-exit-b", "B exited at 2027-01-01 (prior = 2026-06-01)", "B in day2 not day3", 1, ev.some((e) => evKey(e) === "EXIT:B@2027-01-01" && e.prevAsOfKey === "2026-06-01") ? 1 : 0, 0.001));
  checks.push(c("memb-first-day-silent", "A (present in every snapshot) carries NO event", "A all days", 0, ev.filter((e) => e.ticker === "A").length, 0.001));
  checks.push(c("memb-sorted", "events sorted by (index, asOfKey, ticker): C-exit before D-join on the same day", "sort order", 1, evKey(ev[0]) === "EXIT:C@2026-06-01" && evKey(ev[1]) === "JOIN:D@2026-06-01" ? 1 : 0, 0.001));
  checks.push(c("memb-empty", "no snapshots ⇒ no events (honest empty)", "[]", 0, membershipEvents([]).length, 0.001));

  const passed = checks.filter((x) => x.pass).length;
  return { checks, allPass: passed === checks.length, passed, failed: checks.length - passed };
}

function classifyTinyArchiveGuard(): boolean {
  const days5 = Array.from({ length: 5 }, (_, i) => `2026-09-${String(i + 1).padStart(2, "0")}`);
  const f = [{ symbol: "OLDCO", lastSeries: "EQ", lastSeenKey: "2026-09-01", firstSeenKey: "2026-09-01", inCompanyTable: true }];
  const r = classifyDelisted(f, days5, 10);
  return r.counts.VANISHED_FROM_EXCHANGE === 0 && r.entries[0]?.verdict === "STILL_TRACKED";
}
