/**
 * Cross-module AI separation audit for CP INvest.
 * Verifies, for each of the four rulebook AI engines:
 *   1. The canon each engine builds its rulebook from contains ONLY its whitelisted master(s).
 *   2. No canon id leaks into another engine's rulebook.
 *   3. The rulebook stats functions report the expected master mix.
 *   4. Each engine's message builder embeds an automated_signal block + confirmation contract.
 *   5. Each parser accepts only its own canon's rule ids (cross-master ids rejected).
 */
import {
  MINERVINI_CANON,
  GREENBLATT_CANON,
  LYNCH_CANON,
  MUKHERJEA_CANON,
  HALAN_CANON,
  MASTER_WHITELIST,
  MASTERS_CANON_COUNTS,
  type MasterCanonItem,
} from "../src/lib/engine/masters-canon";
import { LYNCH_BOOKS_CANON, MUKHERJEA_BOOKS_CANON } from "../src/lib/engine/lt-books-canon";
import {
  buildSwingAiRulebook,
  buildSwingAiMessages,
  parseSwingAiResponse,
  minerviniRulebookStats,
  type SwingAiInput,
} from "../src/lib/engine/swing-ai-engine";
import {
  buildShortTermAiRulebook,
  buildShortTermAiMessages,
  parseShortTermAiResponse,
  greenblattRulebookStats,
  type ShortTermAiInput,
} from "../src/lib/engine/shortterm-ai-engine";
import {
  buildLongTermAiRulebook,
  buildLongTermAiMessages,
  parseLongTermAiResponse,
  longTermRulebookStats,
  type LongTermAiInput,
} from "../src/lib/engine/longterm-ai-engine";
import {
  buildMutualFundAiRulebook,
  buildMutualFundAiMessages,
  parseMutualFundAiResponse,
  halanMfRulebookStats,
  type MutualFundAiInput,
} from "../src/lib/engine/mutual-fund-ai-engine";

let failures = 0;
function check(label: string, ok: boolean, detail = ""): void {
  if (ok) {
    console.log(`  PASS ${label}${detail ? ` — ${detail}` : ""}`);
  } else {
    failures++;
    console.error(`  FAIL ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

function sourcesOf(items: MasterCanonItem[]): string {
  return [...new Set(items.map((i) => i.source))].sort().join("; ");
}

// ---------- 1. Canon separation ----------
console.log("\n[1] Canon separation (each master's canon holds only that master's items)");

const minerviniIds = new Set(MINERVINI_CANON.map((i) => i.id));
const greenblattStIds = new Set(GREENBLATT_CANON.filter((i) => i.category === "ST").map((i) => i.id));
const greenblattLtIds = new Set(GREENBLATT_CANON.filter((i) => i.category === "LT").map((i) => i.id));
const lynchIds = new Set([...LYNCH_CANON, ...LYNCH_BOOKS_CANON].map((i) => i.id));
const mukherjeaIds = new Set([...MUKHERJEA_CANON, ...MUKHERJEA_BOOKS_CANON].map((i) => i.id));
const halanIds = new Set(HALAN_CANON.map((i) => i.id));

check("MINERVINI_CANON is non-empty", MINERVINI_CANON.length > 0, `${MINERVINI_CANON.length} items`);
check(
  "MINERVINI_CANON is all Mark Minervini sources",
  MINERVINI_CANON.every((i) => /minervini|minirvini|champion|wizard|sepa/i.test(i.source)),
  sourcesOf(MINERVINI_CANON).slice(0, 120),
);
check("MINERVINI_CANON is all category SW", MINERVINI_CANON.every((i) => i.category === "SW"));

const greenblattSt = GREENBLATT_CANON.filter((i) => i.category === "ST");
check("GREENBLATT_CANON ST slice is non-empty", greenblattSt.length > 0, `${greenblattSt.length} items`);
check(
  "GREENBLATT_CANON ST slice is all Joel Greenblatt sources",
  greenblattSt.every((i) => /greenblatt|stock market genius|little book|big secret/i.test(i.source)),
  sourcesOf(greenblattSt).slice(0, 120),
);
check("GREENBLATT_CANON ST slice is category ST", greenblattSt.every((i) => i.category === "ST"));

const ltCanon = [...LYNCH_CANON, ...LYNCH_BOOKS_CANON, ...MUKHERJEA_CANON, ...MUKHERJEA_BOOKS_CANON];
check("Lynch + Mukherjea canon is non-empty", ltCanon.length > 0, `${ltCanon.length} items`);
check(
  "Lynch canon is all Peter Lynch sources",
  [...LYNCH_CANON, ...LYNCH_BOOKS_CANON].every((i) => /lynch|one up|beating the street/i.test(i.source)),
  sourcesOf([...LYNCH_CANON, ...LYNCH_BOOKS_CANON]).slice(0, 120),
);
check(
  "Mukherjea canon is all Saurabh Mukherjea sources",
  [...MUKHERJEA_CANON, ...MUKHERJEA_BOOKS_CANON].every((i) => /mukherjea|coffee can|unusual billionaires|consolidation/i.test(i.source)),
  sourcesOf([...MUKHERJEA_CANON, ...MUKHERJEA_BOOKS_CANON]).slice(0, 120),
);
check("LT canon is category LT", ltCanon.every((i) => i.category === "LT"));

check("HALAN_CANON is non-empty", HALAN_CANON.length > 0, `${HALAN_CANON.length} items`);
check(
  "HALAN_CANON is all Monika Halan sources",
  HALAN_CANON.every((i) => /halan|let's talk/i.test(i.source)),
  sourcesOf(HALAN_CANON).slice(0, 120),
);
check("HALAN_CANON is category MF", HALAN_CANON.every((i) => i.category === "MF"));

// id-set disjointness
const overlap = (a: Set<string>, b: Set<string>): string[] => [...a].filter((x) => b.has(x));
check("Minervini ids ∩ Greenblatt-ST ids = ∅", overlap(minerviniIds, greenblattStIds).length === 0);
check("Minervini ids ∩ Lynch ids = ∅", overlap(minerviniIds, lynchIds).length === 0);
check("Minervini ids ∩ Mukherjea ids = ∅", overlap(minerviniIds, mukherjeaIds).length === 0);
check("Minervini ids ∩ Halan ids = ∅", overlap(minerviniIds, halanIds).length === 0);
check("Greenblatt-ST ids ∩ Lynch ids = ∅", overlap(greenblattStIds, lynchIds).length === 0);
check("Greenblatt-ST ids ∩ Mukherjea ids = ∅", overlap(greenblattStIds, mukherjeaIds).length === 0);
check("Greenblatt-ST ids ∩ Halan ids = ∅", overlap(greenblattStIds, halanIds).length === 0);
check("Lynch ids ∩ Halan ids = ∅", overlap(lynchIds, halanIds).length === 0);
check("Mukherjea ids ∩ Halan ids = ∅", overlap(mukherjeaIds, halanIds).length === 0);
check("Lynch ids ∩ Mukherjea ids = ∅", overlap(lynchIds, mukherjeaIds).length === 0);

// ---------- 2. Rulebooks contain only their own master ----------
console.log("\n[2] Rulebook text audit (what the AI is actually taught)");

const swingRulebook = buildSwingAiRulebook();
const stRulebook = buildShortTermAiRulebook();
const ltRulebook = buildLongTermAiRulebook();
const mfRulebook = buildMutualFundAiRulebook();

// Rulebook lines are formatted as `${id} · ${conceptName}: ...` — match at a line start
// so a numeric Lynch id like "60" cannot false-positive inside "SW-160 ·" or "MH-060 ·".
const idLinesOf = (rulebook: string): Set<string> =>
  new Set(
    rulebook
      .split("\n")
      .filter((l) => /^[A-Za-z0-9-]+ · /.test(l))
      .map((l) => l.split(" ·")[0]!),
  );
const swingIdLines = idLinesOf(swingRulebook);
const stIdLines = idLinesOf(stRulebook);
const ltIdLines = idLinesOf(ltRulebook);
const mfIdLines = idLinesOf(mfRulebook);
const hasForeign = (lines: Set<string>, ids: Set<string>): string[] => [...ids].filter((x) => lines.has(x));

check("Swing rulebook mentions Minervini canon ids", [...minerviniIds].some((id) => swingIdLines.has(id)));
check("Swing rulebook has NO Lynch ids", hasForeign(swingIdLines, lynchIds).length === 0);
check("Swing rulebook has NO Mukherjea ids", hasForeign(swingIdLines, mukherjeaIds).length === 0);
check("Swing rulebook has NO Halan ids", hasForeign(swingIdLines, halanIds).length === 0);
check("Swing rulebook has NO Greenblatt-ST ids", hasForeign(swingIdLines, greenblattStIds).length === 0);

check("Short-term rulebook mentions Greenblatt ST ids", [...greenblattStIds].some((id) => stIdLines.has(id)));
check("Short-term rulebook has NO Minervini ids", hasForeign(stIdLines, minerviniIds).length === 0);
check("Short-term rulebook has NO Lynch ids", hasForeign(stIdLines, lynchIds).length === 0);
check("Short-term rulebook has NO Halan ids", hasForeign(stIdLines, halanIds).length === 0);

check("Long-term rulebook mentions Lynch ids", [...lynchIds].some((id) => ltIdLines.has(id)));
check("Long-term rulebook mentions Mukherjea ids", [...mukherjeaIds].some((id) => ltIdLines.has(id)));
check("Long-term rulebook has NO Minervini ids", hasForeign(ltIdLines, minerviniIds).length === 0);
check("Long-term rulebook has NO Greenblatt-ST ids", hasForeign(ltIdLines, greenblattStIds).length === 0);
check("Long-term rulebook has NO Halan ids", hasForeign(ltIdLines, halanIds).length === 0);
check("Long-term rulebook has NO Greenblatt-LT ids", hasForeign(ltIdLines, greenblattLtIds).length === 0);

check("Mutual-fund rulebook mentions Halan ids", [...halanIds].some((id) => mfIdLines.has(id)));
check("Mutual-fund rulebook has NO Minervini ids", hasForeign(mfIdLines, minerviniIds).length === 0);
check("Mutual-fund rulebook has NO Lynch ids", hasForeign(mfIdLines, lynchIds).length === 0);
check("Mutual-fund rulebook has NO Mukherjea ids", hasForeign(mfIdLines, mukherjeaIds).length === 0);
check("Mutual-fund rulebook has NO Greenblatt ids", hasForeign(mfIdLines, greenblattStIds).length === 0);

// Every id line in each rulebook must belong to that engine's own canon (no stray additions)
const ownIdsOnly = (label: string, lines: Set<string>, allowed: Set<string>): void => {
  const stray = [...lines].filter((l) => !allowed.has(l));
  check(`${label}: every rulebook id line belongs to its own canon`, stray.length === 0, stray.length > 0 ? `stray ids: ${stray.slice(0, 5).join(", ")}` : "");
};
ownIdsOnly("Swing rulebook", swingIdLines, minerviniIds);
ownIdsOnly("Short-term rulebook", stIdLines, greenblattStIds);
ownIdsOnly("Long-term rulebook", ltIdLines, new Set([...lynchIds, ...mukherjeaIds]));
ownIdsOnly("Mutual-fund rulebook", mfIdLines, halanIds);

// ---------- 3. Rulebook stats ----------
console.log("\n[3] Rulebook stats (what each API reports)");

const swStats = minerviniRulebookStats();
const stStats = greenblattRulebookStats();
const ltStats = longTermRulebookStats();
const mfStats = halanMfRulebookStats();

const expectedMinervini = MASTERS_CANON_COUNTS["mark-minervini"].SW;
const expectedGreenblattSt = MASTERS_CANON_COUNTS["joel-greenblatt"].ST;
const expectedLynch = MASTERS_CANON_COUNTS["peter-lynch"].LT + LYNCH_BOOKS_CANON.length;
const expectedMukherjea = MASTERS_CANON_COUNTS["saurabh-mukherjea"].LT + MUKHERJEA_BOOKS_CANON.length;
const expectedHalan = MASTERS_CANON_COUNTS["monika-halan"].MF;

check(`Swing rulebook total = ${expectedMinervini} (all Minervini)`, swStats.totalItems === expectedMinervini, `got ${swStats.totalItems}`);
check(`Short-term rulebook total = ${expectedGreenblattSt} (Greenblatt ST only)`, stStats.totalItems === expectedGreenblattSt, `got ${stStats.totalItems}`);
check(
  `Long-term rulebook total = ${expectedLynch + expectedMukherjea} (Lynch ${expectedLynch} + Mukherjea ${expectedMukherjea})`,
  ltStats.totalItems === expectedLynch + expectedMukherjea,
  `got ${ltStats.totalItems}`,
);
check(`Mutual-fund rulebook total = ${expectedHalan} (all Halan)`, mfStats.totalItems === expectedHalan, `got ${mfStats.totalItems}`);

// ---------- 4. Automated-signal crosscheck wiring ----------
console.log("\n[4] Automated-signal crosscheck + reason wiring");

const autoCtx = { signal: "BUY", note: "test automated signal", source: "test source" };
const swingMessages = buildSwingAiMessages({
  ticker: "TEST",
  companyName: "Test Co",
  asOfKey: "2026-01-01",
  lastClose: 100,
  pctFrom52wHigh: 5,
  pctAbove52wLow: 20,
  deterministicNotes: ["Trend Template: 7/8"],
  fundamentalsNote: "EPS 3-yr CAGR 25%",
  automatedSignal: autoCtx,
} satisfies SwingAiInput);
check("Swing messages embed the automated_signal block", swingMessages.some((m) => m.content.includes("<automated_signal>") && m.content.includes("test automated signal")));
check("Swing contract demands the confirmation block", swingMessages.some((m) => m.content.includes('"confirmation"') && m.content.includes("CONFIRM")));

const stMessages = buildShortTermAiMessages({
  ticker: "TEST",
  companyName: "Test Co",
  asOfKey: "2026-01-01",
  lastClose: 100,
  marketCapCr: 1000,
  deterministicNotes: ["ST value legs: 5/7"],
  fundamentalsNote: "EBIT 100 Cr",
  eventsNote: "buyback on 2025-11-01",
  longTermNote: null,
  automatedSignal: autoCtx,
} satisfies ShortTermAiInput);
check("Short-term messages embed the automated_signal block", stMessages.some((m) => m.content.includes("<automated_signal>")));
check("Short-term contract demands the confirmation block", stMessages.some((m) => m.content.includes('"confirmation"')));

const ltMessages = buildLongTermAiMessages({
  ticker: "TEST",
  companyName: "Test Co",
  asOfKey: "2026-01-01",
  lastClose: 100,
  marketCapCr: 1000,
  deterministicNotes: ["Lynch engine: PASS"],
  fundamentalsNote: "revenue 1000 Cr",
  automatedSignal: autoCtx,
} satisfies LongTermAiInput);
check("Long-term messages embed the automated_signal block", ltMessages.some((m) => m.content.includes("<automated_signal>")));
check("Long-term contract demands the confirmation block", ltMessages.some((m) => m.content.includes('"confirmation"')));

const mfMessages = buildMutualFundAiMessages({
  fundId: "F123",
  schemeName: "Test Fund",
  fundHouse: "Test House",
  category: "Equity: Flexi Cap",
  asOfKey: "2026-01-01",
  fundFactsNote: "AUM 1000 Cr",
  shelfContextNote: null,
  deterministicNotes: ["Halan fit legs: 6/8"],
  holdingsNote: null,
  riskMetricsNote: null,
  automatedSignal: autoCtx,
} satisfies MutualFundAiInput);
check("Mutual-fund messages embed the automated_signal block", mfMessages.some((m) => m.content.includes("<automated_signal>")));
check("Mutual-fund contract demands the confirmation block", mfMessages.some((m) => m.content.includes('"confirmation"')));

// ---------- 5. Parsers reject foreign rule ids ----------
console.log("\n[5] Parser isolation (findings citing another master's ids are dropped)");

const aMinerviniId = [...minerviniIds][0]!;
const aGreenblattStId = [...greenblattStIds][0]!;
const aLynchId = [...lynchIds][0]!;
const aHalanId = [...halanIds][0]!;

const swingParsed = parseSwingAiResponse(
  JSON.stringify({
    aiSignal: "WATCH",
    aiConviction: "LOW",
    scorePct: 50,
    findings: [
      { ruleId: aMinerviniId, verdict: "PASS", evidence: "own canon id accepted" },
      { ruleId: aLynchId, verdict: "PASS", evidence: "foreign id must be dropped" },
      { ruleId: aHalanId, verdict: "PASS", evidence: "foreign id must be dropped" },
    ],
  }),
  { ticker: "TEST", companyName: "T", asOfKey: null, lastClose: null, pctFrom52wHigh: null, pctAbove52wLow: null, deterministicNotes: [], fundamentalsNote: null, automatedSignal: null },
  null,
);
check("Swing parser keeps only Minervini findings", swingParsed != null && swingParsed.findings.length === 1 && swingParsed.findings[0]!.ruleId === aMinerviniId);

const stParsed = parseShortTermAiResponse(
  JSON.stringify({
    aiSignal: "WATCH",
    aiConviction: "LOW",
    scorePct: 50,
    findings: [
      { ruleId: aGreenblattStId, verdict: "PASS", evidence: "own canon id accepted" },
      { ruleId: aMinerviniId, verdict: "PASS", evidence: "foreign id must be dropped" },
      { ruleId: aLynchId, verdict: "PASS", evidence: "foreign id must be dropped" },
    ],
  }),
  { ticker: "TEST", companyName: "T", asOfKey: null, lastClose: null, marketCapCr: null, deterministicNotes: [], fundamentalsNote: null, eventsNote: null, longTermNote: null, automatedSignal: null },
  null,
);
check("Short-term parser keeps only Greenblatt ST findings", stParsed != null && stParsed.findings.length === 1 && stParsed.findings[0]!.ruleId === aGreenblattStId);

const ltParsed = parseLongTermAiResponse(
  JSON.stringify({
    aiSignal: "WATCH",
    aiConviction: "LOW",
    scorePct: 50,
    findings: [
      { ruleId: aLynchId, verdict: "PASS", evidence: "own canon id accepted" },
      { ruleId: aMinerviniId, verdict: "PASS", evidence: "foreign id must be dropped" },
      { ruleId: aHalanId, verdict: "PASS", evidence: "foreign id must be dropped" },
    ],
  }),
  { ticker: "TEST", companyName: "T", asOfKey: null, lastClose: null, marketCapCr: null, deterministicNotes: [], fundamentalsNote: null, automatedSignal: null },
  null,
);
check("Long-term parser keeps only Lynch/Mukherjea findings", ltParsed != null && ltParsed.findings.length === 1 && ltParsed.findings[0]!.ruleId === aLynchId);

const mfParsed = parseMutualFundAiResponse(
  JSON.stringify({
    aiSignal: "WATCH",
    aiConviction: "LOW",
    scorePct: 50,
    findings: [
      { ruleId: aHalanId, verdict: "PASS", evidence: "own canon id accepted" },
      { ruleId: aMinerviniId, verdict: "PASS", evidence: "foreign id must be dropped" },
      { ruleId: aLynchId, verdict: "PASS", evidence: "foreign id must be dropped" },
    ],
  }),
  { fundId: "F1", schemeName: "S", fundHouse: null, category: null, asOfKey: null, fundFactsNote: "x", shelfContextNote: null, deterministicNotes: [], holdingsNote: null, riskMetricsNote: null, automatedSignal: null },
  null,
);
check("Mutual-fund parser keeps only Halan findings", mfParsed != null && mfParsed.findings.length === 1 && mfParsed.findings[0]!.ruleId === aHalanId);

// ---------- 6. Confirmation repair semantics ----------
console.log("\n[6] Confirmation block (repair + reason semantics)");

const repairCases: Array<{ action: string; finalSignal: string; automated: string; expect: string }> = [
  { action: "CONFIRM", finalSignal: "BUY", automated: "BUY", expect: "stands" },
  { action: "UPGRADE", finalSignal: "BUY", automated: "WATCH", expect: "strengthened" },
  { action: "DOWNGRADE", finalSignal: "WATCH", automated: "BUY", expect: "weakened" },
  { action: "REJECT", finalSignal: "NONE", automated: "BUY", expect: "overturned" },
];
for (const rc of repairCases) {
  const v = parseSwingAiResponse(
    JSON.stringify({
      aiSignal: rc.finalSignal,
      aiConviction: "HIGH",
      scorePct: 75,
      findings: [],
      confirmation: { action: rc.action, finalSignal: rc.finalSignal, reason: `rulebook ${rc.expect} the automated ${rc.automated} signal`, ruleIds: [aMinerviniId] },
    }),
    { ticker: "TEST", companyName: "T", asOfKey: null, lastClose: null, pctFrom52wHigh: null, pctAbove52wLow: null, deterministicNotes: [], fundamentalsNote: null, automatedSignal: { signal: rc.automated, note: "auto", source: "test" } },
    null,
  );
  check(
    `Confirmation ${rc.action} repairs ${rc.automated} → ${rc.finalSignal} with reason + rule ids`,
    v?.confirmation != null && v.confirmation.action === rc.action && v.confirmation.finalSignal === rc.finalSignal && v.confirmation.reason.length > 0 && v.confirmation.ruleIds.length > 0,
  );
}
const noReason = parseSwingAiResponse(
  JSON.stringify({ aiSignal: "WATCH", findings: [], confirmation: { action: "CONFIRM", finalSignal: "WATCH", reason: "", ruleIds: [] } }),
  { ticker: "TEST", companyName: "T", asOfKey: null, lastClose: null, pctFrom52wHigh: null, pctAbove52wLow: null, deterministicNotes: [], fundamentalsNote: null, automatedSignal: { signal: "BUY", note: "auto", source: "test" } },
  null,
);
check("Confirmation without a reason is rejected (reason is mandatory)", noReason?.confirmation == null);

// ---------- 7. Master whitelist ----------
console.log("\n[7] Master whitelist mapping");

check("Whitelist: swing → Mark Minervini only", MASTER_WHITELIST["mark-minervini"]?.categories.join(",") === "SW");
check("Whitelist: short-term → Joel Greenblatt (ST slice)", MASTER_WHITELIST["joel-greenblatt"]?.categories.includes("ST") === true);
check("Whitelist: long-term → Lynch + Mukherjea (LT)", MASTER_WHITELIST["peter-lynch"]?.categories.join(",") === "LT" && MASTER_WHITELIST["saurabh-mukherjea"]?.categories.join(",") === "LT");
check("Whitelist: mutual funds → Monika Halan only", MASTER_WHITELIST["monika-halan"]?.categories.join(",") === "MF");

console.log(`\n${failures === 0 ? "ALL CHECKS PASSED" : `${failures} CHECK(S) FAILED`}`);
process.exit(failures === 0 ? 0 : 1);
