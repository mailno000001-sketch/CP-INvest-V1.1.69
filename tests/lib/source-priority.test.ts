import { describe, expect, test } from "bun:test";
import {
  DOMAIN_CHAINS,
  ENGINE_ASSIGNMENTS,
  SOURCE_SCAN,
  ENDPOINT_SCAN,
  SOURCE_SCAN_DATE,
  APP_EXTRA_SOURCES,
  chainForDomain,
  chainSourceIds,
  enginesForDomain,
  assignmentForEngine,
  allKnownSourceIds,
  sourceMeta,
  scanSummary,
  byOwnerRule,
  sourcePriorityView,
  type DataDomain,
} from "../../src/lib/market-data/source-priority";
import { DATA_SOURCE_DIRECTORY, DATA_SOURCE_DIRECTORY_COUNT } from "../../src/lib/market-data/data-source-directory";

const LIVE_RANK: Record<string, number> = { A: 0, B: 1, C: 2, D: 3 };
const AVAIL_RANK: Record<string, number> = { high: 0, medium: 1, low: 2 };

describe("source-priority — the owner's ordering rule holds in EVERY chain", () => {
  const domains = Object.keys(DOMAIN_CHAINS) as DataDomain[];

  test("every domain chain is non-empty and sorted live-grade-first, availability tiebreak (the AI transport is exempt — always LAST)", () => {
    expect(domains.length).toBeGreaterThanOrEqual(11);
    for (const domain of domains) {
      const chain = DOMAIN_CHAINS[domain];
      expect(chain.entries.length).toBeGreaterThan(0);

      const websites = chain.entries.filter((e) => e.role !== "ai-transport");
      for (let i = 1; i < websites.length; i++) {
        const prev = websites[i - 1];
        const cur = websites[i];
        const liveDelta = LIVE_RANK[prev.liveGrade] - LIVE_RANK[cur.liveGrade];
        expect(liveDelta).toBeLessThanOrEqual(0);
        if (liveDelta === 0) {

          expect(AVAIL_RANK[prev.availability]).toBeLessThanOrEqual(AVAIL_RANK[cur.availability]);
        }
      }
    }
  });

  test("chainForDomain returns the sorted view (pure comparator agreement, AI transport pinned last)", () => {
    for (const domain of domains) {
      const sorted = chainForDomain(domain);
      expect(sorted.length).toBe(DOMAIN_CHAINS[domain].entries.length);
      const sites = sorted.filter((e) => e.role !== "ai-transport");
      for (let i = 1; i < sites.length; i++) {
        expect(byOwnerRule(sites[i - 1], sites[i])).toBeLessThanOrEqual(0);
      }
    }
  });

  test("the AI transport is ALWAYS the last entry of a chain that carries it", () => {
    for (const domain of domains) {
      const ids = chainSourceIds(domain);
      const lastAi = ids.lastIndexOf("ai-web");
      if (lastAi >= 0) expect(lastAi).toBe(ids.length - 1);
    }
  });

  test("quote chain: Yahoo primary, TradingView + Google Finance fallbacks, exchanges documented", () => {
    const ids = chainSourceIds("quotes");
    expect(ids[0]).toBe("yahoo");
    expect(ids).toContain("tradingview-in");
    expect(ids).toContain("google-finance");

    expect(ids).toContain("nseindia");
    expect(ids).toContain("bseindia");
  });

  test("fundamentals chain: screener primary, Yahoo the gap-fill, AI last", () => {
    const ids = chainSourceIds("fundamentals");
    expect(ids[0]).toBe("screener-in");
    expect(ids[1]).toBe("yahoo");
    expect(ids[ids.length - 1]).toBe("ai-web");
  });

  test("announcements chain: the exchange legs lead — the official BSE feed is #1, both live legs precede every downstream angle", () => {
    const entries = chainForDomain("announcements");

    expect(entries[0].sourceId).toBe("bseindia");
    expect(entries[0].role).toBe("live-leg");
    expect(entries[0].liveGrade).toBe("A");
    const mcLive = entries.findIndex((e) => e.sourceId === "moneycontrol-news");
    expect(mcLive).toBeGreaterThan(0);
    expect(entries[mcLive].role).toBe("live-leg");

    const firstDownstream = entries.findIndex((e) => e.liveGrade === "B");
    expect(mcLive).toBe(firstDownstream);

    expect(entries[entries.length - 1].sourceId).toBe("trendlyne");
  });

  test("fund-facts chain: groww primary; scan-verified legs, paisabazaar replaces the bot-blocked trio", () => {
    const ids = chainSourceIds("fund-facts");
    expect(ids[0]).toBe("groww");

    expect(ids).toContain("livemint-et");
    expect(ids).toContain("advisorkhoj");
    expect(ids).toContain("paisabazaar-mf");
    for (const retired of ["moneycontrol-smart", "valueresearch", "morningstar-in", "moneycontrol-mf", "vro"]) {
      expect(ids).not.toContain(retired);
    }
    expect(ids.indexOf("paisabazaar-mf")).toBeLessThan(ids.lastIndexOf("ai-web"));
    expect(ids[ids.length - 1]).toBe("ai-web");
  });
});

describe("source-priority — every one of the owner's websites is accounted for", () => {
  test("every directory id appears in at least one chain", () => {
    const chained = new Set<string>();
    for (const domain of Object.keys(DOMAIN_CHAINS) as DataDomain[]) {
      for (const e of DOMAIN_CHAINS[domain].entries) chained.add(e.sourceId);
    }
    const missing = DATA_SOURCE_DIRECTORY.filter((d) => !chained.has(d.id));

    expect(missing.map((m) => m.id)).toEqual([]);
  });

  test("every chain entry's sourceId resolves to a real, name-bearing source", () => {
    const known = new Set(allKnownSourceIds());
    for (const domain of Object.keys(DOMAIN_CHAINS) as DataDomain[]) {
      for (const e of DOMAIN_CHAINS[domain].entries) {
        expect(known.has(e.sourceId)).toBe(true);
        const meta = sourceMeta(e.sourceId);
        expect(meta.name.length).toBeGreaterThan(0);
        expect(meta.name).not.toBe(e.sourceId);
      }
    }
  });

  test("the scan covers the full directory (57 probes + the app-side live legs) with honest evidence", () => {
    expect(DATA_SOURCE_DIRECTORY_COUNT).toBe(57);
    const dirIds = DATA_SOURCE_DIRECTORY.map((d) => d.id);
    for (const id of dirIds) expect(SOURCE_SCAN[id]).toBeDefined();

    expect(Object.keys(SOURCE_SCAN).length).toBe(59);

    const all = Object.values(SOURCE_SCAN);
    expect(all.some((s) => s.reachable)).toBe(true);
    expect(all.some((s) => !s.reachable)).toBe(true);
    expect(SOURCE_SCAN_DATE).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  test("endpoint probes back the scan-ordered decisions (AMFI portal, TV, screener)", () => {
    expect(ENDPOINT_SCAN["amfi-portal-navall"].reachable).toBe(true);
    expect(ENDPOINT_SCAN["amfi-www-navall"].reachable).toBe(false);
    expect(ENDPOINT_SCAN["tradingview-scanner"].reachable).toBe(true);
    expect(ENDPOINT_SCAN["screener-company-page"].reachable).toBe(true);
    expect(ENDPOINT_SCAN["bse-announcements-api"].reachable).toBe(false);
  });

  test("app-extra sources (yahoo, groww, mfapi, chittorgarh) are declared honestly", () => {
    const ids = APP_EXTRA_SOURCES.map((s) => s.id);
    expect(ids).toContain("yahoo");
    expect(ids).toContain("groww");
    expect(ids).toContain("mfapi");
    expect(ids).toContain("chittorgarh");
  });
});

describe("source-priority — engine assignments (which website for which engine)", () => {
  test("every engine assignment points at a real domain and has engines", () => {
    const domains = new Set(Object.keys(DOMAIN_CHAINS) as DataDomain[]);
    for (const e of ENGINE_ASSIGNMENTS) {
      expect(domains.has(e.domain)).toBe(true);
      expect(e.engineName.length).toBeGreaterThan(0);
      expect(["field-level", "symbol-level", "coverage-level"]).toContain(e.cascade);
    }

    for (const domain of domains) {
      expect(enginesForDomain(domain).length).toBeGreaterThan(0);
    }
  });

  test("the core engines the owner named are all assigned", () => {
    for (const id of [
      "live-quote-chain",
      "live-import",
      "deep-history",
      "universe",
      "amfi-master",
      "fund-deep-sweep",
      "ca-tracker",
      "insider-tracker",
      "order-tracker",
      "ipo-tracker",
      "intelligence",
      "deep-research",
      "price-history",
      "mf-nav-backfill",
    ]) {
      expect(assignmentForEngine(id)).not.toBeNull();
    }
  });

  test("scanSummary + sourcePriorityView serialize for the UI/API", () => {
    const s = scanSummary();

    expect(s.total).toBe(59);
    expect(s.reachable + s.blocked + s.unreachable).toBe(59);
    const v = sourcePriorityView();
    expect(v.rule.length).toBe(5);
    expect(v.chains.length).toBeGreaterThanOrEqual(11);
    expect(v.engines.length).toBeGreaterThanOrEqual(14);
    for (const c of v.chains) {
      for (const e of c.entries) {
        expect(e.name.length).toBeGreaterThan(0);
      }
    }
  });
});
