import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  ENGINES,
  ENGINE_CATEGORIES,
  ENGINE_REGISTRY_VERSION,
  enginesByCategory,
  getEngine,
  type EngineCategory,
} from "../../src/lib/engine/registry";

const ROOT = resolve(import.meta.dir, "../..");
const ENGINE_DIR = join(ROOT, "src/lib/engine");
const RULES_DIR = join(ENGINE_DIR, "rules");

const CATEGORY_KEYS = new Set(ENGINE_CATEGORIES.map((c) => c.key));
const ids = () => ENGINES.map((e) => e.id);

describe("ENGINE REGISTRY — structural integrity", () => {
  test("ids are unique", () => {
    expect(new Set(ids()).size).toBe(ENGINES.length);
  });

  test("ids are kebab-case (stable machine identifiers)", () => {
    for (const e of ENGINES) {
      expect(e.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    }
  });

  test("names and purposes are non-empty, purposes DISTINCT", () => {
    const purposes = new Set<string>();
    for (const e of ENGINES) {
      expect(e.name.trim().length).toBeGreaterThan(0);
      expect(e.purpose.trim().length).toBeGreaterThan(3);
      purposes.add(e.purpose);
    }
    expect(purposes.size).toBe(ENGINES.length);
  });

  test("every category is one of the declared categories", () => {
    for (const e of ENGINES) {
      expect(CATEGORY_KEYS.has(e.category)).toBe(true);
    }
  });

  test("versions are semver and match the registry version (this refinement pass)", () => {
    expect(ENGINE_REGISTRY_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    expect(ENGINE_REGISTRY_VERSION).toBe("1.0.139");

    for (const e of ENGINES) {
      expect(e.version).toMatch(/^\d+\.\d+\.\d+$/);
      expect(e.version).toBe(ENGINE_REGISTRY_VERSION);
    }
  });

  test("entry points are non-empty lists of non-empty names", () => {
    for (const e of ENGINES) {
      expect(Array.isArray(e.entryPoints)).toBe(true);
      expect(e.entryPoints.length).toBeGreaterThan(0);
      for (const fn of e.entryPoints) {
        expect(typeof fn).toBe("string");
        expect(fn.trim().length).toBeGreaterThan(0);
      }
    }
  });
});

describe("ENGINE REGISTRY — filesystem truth (paths must exist)", () => {
  test("every registered engine FILE exists on disk", () => {
    for (const e of ENGINES) {
      const p = join(ROOT, e.file);
      expect(existsSync(p), `missing engine file: ${e.file}`).toBe(true);
    }
  });

  test("v1.9.2-review (REV-E F6): identifier-shaped entry points resolve to REAL exports in the entry's own file (a dead symbol can never ship)", () => {

    const identifierShaped = /^[A-Za-z_$][A-Za-z0-9$_]*$/;
    const allCapsWord = /^[A-Z0-9_$]+$/;
    let checked = 0;
    for (const e of ENGINES) {
      const src = readFileSync(join(ROOT, e.file), "utf8");
      for (const p of e.entryPoints) {
        if (!identifierShaped.test(p) || allCapsWord.test(p)) continue;
        checked++;
        const asExport =
          new RegExp(`export (?:async )?(?:function|const|class|type|interface|enum) ${p}\\b`).test(src) ||
          new RegExp(`export \\{[^}]*\\b${p}\\b[^}]*\\}`).test(src);
        expect(asExport, `${e.id} entryPoint "${p}" is not an exported symbol of ${e.file}`).toBe(true);
      }
    }

    expect(checked).toBeGreaterThanOrEqual(200);
  });

  test("every non-types engine has an EXISTING test file (coverage audit)", () => {
    for (const e of ENGINES) {
      if (e.id === "types") {
        expect(e.testFile).toBeNull();
        continue;
      }
      expect(e.testFile, `${e.id} must declare a test file`).not.toBeNull();
      const p = join(ROOT, e.testFile as string);
      expect(existsSync(p), `missing test file: ${e.testFile}`).toBe(true);
    }
  });

  test("COVERAGE: every module under src/lib/engine/ is registered (all engines separate AND listed)", () => {

    const RETIRED_FROM_REGISTRY = new Set([
      "src/lib/engine/fracdiff.ts",
      "src/lib/engine/quality-minus-junk.ts",
      "src/lib/engine/rank-aggregation.ts",
      "src/lib/engine/fama-macbeth.ts",

      "src/lib/engine/capital-allocation.ts",
      "src/lib/engine/dupont.ts",
      "src/lib/engine/ece.ts",
      "src/lib/engine/factor-turnover.ts",
      "src/lib/engine/gjr-garch.ts",
      "src/lib/engine/learning-to-rank.ts",
      "src/lib/engine/meta-labeling.ts",
    ]);
    const registered = new Set(ENGINES.map((e) => e.file));
    for (const f of readdirSync(ENGINE_DIR)) {
      if (!f.endsWith(".ts")) continue;
      if (f === "registry.ts") continue;
      const rel = `src/lib/engine/${f}`;
      if (RETIRED_FROM_REGISTRY.has(rel)) continue;
      expect(registered.has(rel), `engine module not registered: ${rel}`).toBe(true);
    }

    expect(registered.has("src/lib/engine/rules/index.ts")).toBe(true);
    expect(registered.has("src/lib/research/daily-engine.ts")).toBe(true);
  });

  test("the rule-engine entry covers the whole rules family on disk", () => {
    const ruleModules = readdirSync(RULES_DIR).filter((f) => f.endsWith(".ts"));
    expect(ruleModules.length).toBeGreaterThanOrEqual(22);
    const entry = getEngine("rule-engine");
    expect(entry?.file).toBe("src/lib/engine/rules/index.ts");

    expect(entry?.entryPoints.some((p) => p.startsWith("buildRuleReport"))).toBe(true);
    expect(entry?.entryPoints.some((p) => p.startsWith("assessHardGates"))).toBe(true);
    expect(entry?.entryPoints.some((p) => p.startsWith("assessValuationStage"))).toBe(true);
    expect(entry?.entryPoints.some((p) => p.startsWith("buildRanker"))).toBe(true);
  });
});

describe("ENGINE REGISTRY — flagship entries", () => {
  test("includes order-tracking, order-impact, daily-research and rule-engine", () => {
    for (const id of ["order-tracking", "order-impact", "daily-research", "rule-engine"]) {
      expect(ids()).toContain(id);
    }
  });

  test("AUTO engines: order-tracking + daily-research run on a schedule", () => {
    expect(getEngine("order-tracking")?.auto).toBe(true);
    expect(getEngine("daily-research")?.auto).toBe(true);
    expect(getEngine("order-tracking")?.category).toBe("TRACKING");
    expect(getEngine("daily-research")?.category).toBe("PIPELINE");
  });

  test("the pure-type module is the ONLY one without a test file", () => {
    const noTest = ENGINES.filter((e) => e.testFile == null).map((e) => e.id);
    expect(noTest).toEqual(["types"]);
  });

  test("registry size: exactly the engines of this pass, all accounted for", () => {
    expect(ENGINES.length).toBe(235);
    const sum = ENGINE_CATEGORIES.reduce((n, c) => n + enginesByCategory(c.key).length, 0);
    expect(sum).toBe(ENGINES.length);
  });

  test("v4.26.0 (10-a): the band-calibration engine is registered as a user-input TRACKING engine (the one band system)", () => {
    const e = getEngine("band-calibration")!;
    expect(e).toBeDefined();
    expect(e.category).toBe("TRACKING");
    expect(e.auto).toBe(false);
    expect(e.file).toBe("src/lib/engine/band-calibration.ts");
    expect(e.testFile).toBe("tests/engine/band-calibration.test.ts");
    expect(e.purpose).toContain("one band system");
    expect(e.purpose).toContain("never silently");
    expect(e.autoNote).toContain("runs on user input");
    expect(e.entryPoints.some((p) => p.includes("computeBandHalfWidth"))).toBe(true);

    const fp = getEngine("forward-prediction")!;
    expect(fp.purpose).toContain("band-calibration");
  });

  test("v4.26.0 (10-b): the event & expectations loop engines are registered as user-input TRACKING engines (the prediction-companion family)", () => {
    for (const [id, file, testFile, entryPoint] of [
      ["event-tilt-calibration", "src/lib/engine/event-tilt-calibration.ts", "tests/engine/event-tilt-calibration.test.ts", "calibrateEventTilt"],
      ["expectations-gap", "src/lib/engine/expectations-gap.ts", "tests/engine/expectations-gap.test.ts", "computeExpectationsGap"],
      ["pead-event-risk", "src/lib/engine/pead-event-risk.ts", "tests/engine/pead-event-risk.test.ts", "computePeadEffect"],
    ] as const) {
      const e = getEngine(id)!;
      expect(e, id).toBeDefined();
      expect(e.category).toBe("TRACKING");
      expect(e.auto).toBe(false);
      expect(e.file).toBe(file);
      expect(e.testFile).toBe(testFile);
      expect(e.autoNote).toContain("runs on user input");
      expect(e.entryPoints.some((p) => p.includes(entryPoint))).toBe(true);
    }

    expect(getEngine("event-tilt-calibration")!.purpose).toContain("small samples NEVER rewrite the rule");

    const fp = getEngine("forward-prediction")!;
    expect(fp.purpose).toContain("calibrateEventTilt");
    expect(fp.purpose).toContain("computeExpectationsGap");
    expect(fp.purpose).toContain("computePeadEffect");
  });

  test("v4.26.0 (10-c): the decomposition & bias layer engines are registered as user-input TRACKING engines (the prediction-companion family)", () => {
    for (const [id, file, testFile, entryPoint] of [
      ["decomposition", "src/lib/engine/decomposition.ts", "tests/engine/decomposition.test.ts", "decomposeExpectedReturn"],
      ["cycle-normalization", "src/lib/engine/cycle-normalization.ts", "tests/engine/cycle-normalization.test.ts", "computeCyclePosition"],
    ] as const) {
      const e = getEngine(id)!;
      expect(e, id).toBeDefined();
      expect(e.category).toBe("TRACKING");
      expect(e.auto).toBe(false);
      expect(e.file).toBe(file);
      expect(e.testFile).toBe(testFile);
      expect(e.autoNote).toContain("runs on user input");
      expect(e.entryPoints.some((p) => p.includes(entryPoint))).toBe(true);
    }

    expect(getEngine("decomposition")!.purpose).toContain("which leg carries the call");
    expect(getEngine("cycle-normalization")!.purpose).toContain("never passed off as measured");

    const fp = getEngine("forward-prediction")!;
    expect(fp.purpose).toContain("decomposeExpectedReturn");
    expect(fp.purpose).toContain("computeCyclePosition");
    expect(fp.purpose).toContain("Learned bias correction");
    expect(fp.purpose).toContain("consensusTiltSuppressed");
  });

  test("v4.26.0 (10-g): the decision-journal engine is registered as a user-input TRACKING engine (the habits layer)", () => {
    const e = getEngine("decision-journal")!;
    expect(e).toBeDefined();
    expect(e.category).toBe("TRACKING");
    expect(e.auto).toBe(false);
    expect(e.file).toBe("src/lib/engine/decision-journal.ts");
    expect(e.testFile).toBe("tests/engine/decision-journal.test.ts");
    expect(e.purpose).toContain("never the model");
    expect(e.purpose).toContain("a resize is not a directional call");
    expect(e.purpose).toContain("assumption-broken:TICKER");
    expect(e.autoNote).toContain("runs on user input");
    expect(e.autoNote).toContain("LOG THIS DECISION");
    for (const fn of ["linkDecisionToPrediction", "gradeDecision", "isJournalEntryMature", "assessAssumptionBreak"]) {
      expect(e.entryPoints.some((p) => p.includes(fn)), fn).toBe(true);
    }
  });

  test("v4.24.0 Part D: the self-learning-weights engine is registered as a user-input ANALYSIS engine", () => {
    const e = getEngine("self-learning-weights")!;
    expect(e.category).toBe("ANALYSIS");
    expect(e.auto).toBe(false);
    expect(e.file).toBe("src/lib/engine/self-learning-weights.ts");
    expect(e.testFile).toBe("tests/engine/self-learning-weights.test.ts");
    expect(e.purpose).toContain("[0.50, 1.50]");
    expect(e.autoNote).toContain("LEARN FROM LEDGER");
    expect(e.entryPoints.some((p) => p.includes("computeLearnedWeights"))).toBe(true);

    const pa = getEngine("prediction-accuracy")!;
    expect(pa.purpose).toContain("buildMethodLeague");
    expect(pa.purpose).toContain("buildCalibrationCurve");
  });

  test("v4.16.9 data-actions: the delete-all/fetch-all engine is registered with its plan + service halves", () => {
    const e = getEngine("data-actions")!;
    expect(e.category).toBe("PIPELINE");
    expect(e.auto).toBe(false);
    expect(e.file).toBe("src/lib/engine/data-actions-plan.ts");
    expect(e.testFile).toBe("tests/engine/data-actions-plan.test.ts");
    expect(e.entryPoints.some((p) => p.includes("/api/data-actions"))).toBe(true);
    expect(e.purpose).toContain("DELETE ALL DATA");
    expect(e.purpose).toContain("FETCH ALL DATA");
  });
});

describe("ENGINE REGISTRY — v4 auto engines (delta / IPO / mutual fund)", () => {
  test("delta-sync, ipo-tracking and mutual-fund are registered TRACKING engines with truthful autoNotes", () => {
    const expectedTestFiles: Record<string, string> = {
      "delta-sync": "tests/engine/delta.test.ts",
      "ipo-tracking": "tests/engine/ipo-tracking.test.ts",
      "mutual-fund": "tests/engine/mutual-fund.test.ts",
    };
    for (const id of Object.keys(expectedTestFiles)) {
      const e = getEngine(id)!;
      expect(e.category).toBe("TRACKING");
      expect(e.auto).toBe(true);
      expect(e.autoNote!.length).toBeGreaterThan(15);
      expect(e.testFile).toBe(expectedTestFiles[id]);
    }
    expect(getEngine("delta-sync")?.autoNote).toContain("zero new sources = zero tokens");
    expect(getEngine("ipo-tracking")?.autoNote).toContain("20:00 IST");
    expect(getEngine("mutual-fund")?.autoNote).toContain("20:30 IST");
  });
});

describe("ENGINE REGISTRY — Part-4 factor & tracker engines", () => {
  const FACTOR_IDS = ["dividend-consistency", "promoter-behaviour"];
  const TRACKER_IDS = ["insider-tracking", "corporate-actions", "alerts", "score-history"];

  test("the Part-4 factor & tracker engines are registered with the right categories", () => {
    for (const id of FACTOR_IDS) {
      expect(getEngine(id)?.category).toBe("SCORING");
    }
    for (const id of ["pead", "backtest"]) {
      expect(getEngine(id)?.category).toBe("ANALYSIS");
    }
    for (const id of TRACKER_IDS) {
      expect(getEngine(id)?.category).toBe("TRACKING");
    }
  });

  test("every engine automatic: factor engines + pead + trackers are auto with truthful notes", () => {
    for (const id of [...FACTOR_IDS, "pead"]) {
      const e = getEngine(id)!;
      expect(e.auto, `${id} must be auto`).toBe(true);
      expect(e.autoNote).toContain("18:45 IST");
    }
    for (const id of TRACKER_IDS) {
      const e = getEngine(id)!;
      expect(e.auto, `${id} must be auto`).toBe(true);
      expect(e.autoNote).toContain("daily master pass");
    }
    expect(getEngine("order-tracking")?.autoNote).toContain("09:30");
    expect(getEngine("daily-research")?.autoNote).toContain("18:45 IST");
  });

  test("backtest is the honest exception: user input by design, never scheduled", () => {
    const e = getEngine("backtest")!;
    expect(e.auto).toBe(false);
    expect(e.autoNote).toContain("runs on user input");
    expect(e.autoNote).toContain("no schedule");
  });

  test("EVERY auto engine carries a non-empty truthful autoNote (no silent schedules)", () => {
    for (const e of ENGINES) {
      if (e.auto) {
        expect(e.autoNote, `${e.id} is auto but has no autoNote`).toBeTruthy();
        expect((e.autoNote as string).length).toBeGreaterThan(15);
      }
    }
  });

  test("test files for the Part-4 factor & tracker engines exist and are pinned", () => {
    for (const id of [...FACTOR_IDS, "pead", "backtest", ...TRACKER_IDS]) {
      const e = getEngine(id)!;
      expect(e.testFile).toBe(`tests/engine/${id}.test.ts`);
      expect(existsSync(join(ROOT, e.testFile as string)), `missing: ${e.testFile}`).toBe(true);
    }
  });
});

describe("ENGINE REGISTRY — lookups", () => {
  test("getEngine finds by id and returns undefined for unknown ids", () => {
    expect(getEngine("saurabh-mukherjea")?.name).toContain("Saurabh Mukherjea");
    expect(getEngine("coffee-can")).toBeUndefined(); // merged into saurabh-mukherjea (owner 2026-12-03 order)
    expect(getEngine("no-such-engine")).toBeUndefined();
  });

  test("enginesByCategory returns ONLY that category's engines", () => {
    for (const cat of ENGINE_CATEGORIES) {
      const list = enginesByCategory(cat.key);
      expect(list.length).toBeGreaterThan(0);
      for (const e of list) expect(e.category).toBe(cat.key);
    }
    const empty = enginesByCategory("NOPE" as EngineCategory);
    expect(empty).toEqual([]);
  });

  test("every declared category is populated (no dead categories)", () => {
    for (const c of ENGINE_CATEGORIES) {
      expect(enginesByCategory(c.key).length, `empty category: ${c.key}`).toBeGreaterThan(0);
      expect(c.label.trim().length).toBeGreaterThan(0);
      expect(c.blurb.trim().length).toBeGreaterThan(0);
    }
  });
});

describe("ENGINE REGISTRY — v4.1 math kernel + forward prediction", () => {
  test("math is the numeric kernel with the runtime self-audit entry point", () => {
    const e = getEngine("math")!;
    expect(e.name).toContain("Numeric Kernel");
    expect(e.entryPoints).toContain("mathSelfTest");
    expect(e.entryPoints).toContain("weightedAvg");
    expect(e.entryPoints).toContain("geoMeanPct");
    expect(e.autoNote).toContain("self-audit");
  });

  test("forward-prediction is a registered ANALYSIS engine, AUTO via the engine-refresh pass, zero tokens", () => {
    const e = getEngine("forward-prediction")!;
    expect(e.category).toBe("ANALYSIS");
    expect(e.auto).toBe(true);
    expect(e.autoNote).toContain("engine-refresh pass");
    expect(e.autoNote).toContain("zero AI tokens");
    expect(e.entryPoints).toContain("predictForward");
    expect(e.entryPoints).toContain("projectFundForward");
    expect(e.entryPoints).toContain("blendGrowthBase");
    expect(e.testFile).toBe("tests/engine/forward-prediction.test.ts");
  });

  test("v4.24.0 (Part B): the three prediction-power engines are registered with honest on-demand autoNotes", () => {
    const long = getEngine("long-horizon-projection")!;
    expect(long.category).toBe("ANALYSIS");
    expect(long.auto).toBe(false);
    expect(long.autoNote).toContain("runs on user input");
    expect(long.autoNote).toContain("3–20 year mode");
    expect(long.autoNote).toContain("method \"long-horizon\"");
    expect(long.entryPoints).toContain("projectStockLongHorizon");
    expect(long.testFile).toBe("tests/engine/long-horizon-projection.test.ts");

    const analogue = getEngine("analogue-engine")!;
    expect(analogue.category).toBe("ANALYSIS");
    expect(analogue.auto).toBe(false);
    expect(analogue.autoNote).toContain("runs on user input");
    expect(analogue.autoNote).toContain("matches fill as the owner sweeps more companies");
    expect(analogue.entryPoints).toContain("buildAnalogues");
    expect(analogue.testFile).toBe("tests/engine/analogue-engine.test.ts");

    const diff = getEngine("prediction-diff")!;
    expect(diff.category).toBe("ANALYSIS");
    expect(diff.auto).toBe(false);
    expect(diff.autoNote).toContain("runs on user input");
    expect(diff.autoNote).toContain("12m prediction view");
    expect(diff.entryPoints).toContain("diffPredictionSnapshots");
    expect(diff.testFile).toBe("tests/engine/prediction-diff.test.ts");
  });
});

describe("ENGINE REGISTRY — v4.2 risk & technical analytics", () => {
  test("risk-analytics is a registered ANALYSIS engine, AUTO via the engine-refresh pass, zero tokens", () => {
    const e = getEngine("risk-analytics")!;
    expect(e.name).toBe("Risk & Technical Analytics");
    expect(e.category).toBe("ANALYSIS");
    expect(e.auto).toBe(true);
    expect(e.autoNote).toContain("engine-refresh pass");
    expect(e.autoNote).toContain("zero AI tokens");
    expect(e.entryPoints).toContain("/api/risk");
    expect(e.entryPoints).toContain("stock dossier → Risk & Technicals section");
  });

  test("risk-analytics is honest about its tracked history: accumulates, files on disk", () => {
    const e = getEngine("risk-analytics")!;
    expect(e.autoNote).toContain("accumulating");
    expect(e.purpose).toContain("terminal's own tracked daily closes");
    expect(e.testFile).toBe("tests/engine/risk-analytics.test.ts");
    expect(existsSync(join(ROOT, e.file)), `missing engine file: ${e.file}`).toBe(true);
    expect(existsSync(join(ROOT, e.testFile as string)), `missing test file: ${e.testFile}`).toBe(true);
  });
});

describe("ENGINE REGISTRY — v1.0.109 the ai-dependency flag (the autonomy order)", () => {
  test("every ai flag is one of the three declared values (absent = none)", () => {
    for (const e of ENGINES) {
      if (e.ai == null) continue;
      expect(["none", "optional", "required"]).toContain(e.ai);
    }
  });

  test("the pure engine layer carries NO flag by construction: exactly the 15 service-side entries declare one", () => {
    const flagged = ENGINES.filter((e) => e.ai != null);
    expect(flagged.map((e) => e.id).sort()).toEqual([
      "ai-signal-confirmation",
      "capex-projects",
      "concall-guidance",
      "continuous-sweep",
      "corporate-actions",
      "daily-research",
      "insider-tracking",
      "ipo-tracking",
      "longterm-ai-engine",
      "mf-dividend-history",
      "mutual-fund",
      "mutual-fund-ai-engine",
      "order-tracking",
      "shortterm-ai-engine",
      "subsidiary-financials",
      "swing-ai-engine",
    ]);
  });

  test("the OPTIONAL set: full honest output with NO AI key (deterministic lanes / keyless search / regex fallbacks carry them)", () => {
    for (const id of [
      "order-tracking",
      "insider-tracking",
      "corporate-actions",
      "ipo-tracking",
      "mutual-fund",
      "capex-projects",
      "mf-dividend-history",
      "daily-research",
      "continuous-sweep",
    ]) {
      expect(getEngine(id)!.ai).toBe("optional");
    }
  });

  test("the REQUIRED set: the primary output needs the AI gateway (no safe deterministic pattern) — keyless they honestly no-op or abstain", () => {
    expect(getEngine("subsidiary-financials")!.ai).toBe("required");
    expect(getEngine("concall-guidance")!.ai).toBe("required");
  });

  test("the engines route serves the flag through (the Engines view can render it): /api/engines returns the raw spec list", async () => {
    const { GET } = await import("../../src/app/api/engines/route");
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { engines: Array<{ id: string; ai?: string }> };
    const byId = new Map(body.engines.map((e) => [e.id, e.ai ?? "none"]));
    expect(byId.get("order-tracking")).toBe("optional");
    expect(byId.get("subsidiary-financials")).toBe("required");
    expect(byId.get("saurabh-mukherjea")).toBe("none");
    expect(byId.get("coffee-can")).toBeUndefined(); // merged into saurabh-mukherjea (owner 2026-12-03 order)
  });
});
