import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeTable, type Row } from "../helpers/fake-prisma-table";

const researchRows: Row[] = [
  { sector: "Energy", ticker: "ONGC" },
  { sector: "IT", ticker: "INFY" },
];

const DATA_SOURCE_HIERARCHY = ["screener", "yahoo"];
const IMPORT_PIPELINE_NOTE = "live import pipeline";

let metaFixture: Record<string, unknown> = {};
let universeFixture: Record<string, unknown> = {};
let syncFixture: Record<string, unknown> = {};
let autoFixture: Record<string, unknown> = {};
let autoCalls = 0;
let metaThrows = false;

const db = {
  researchResult: {
    ...fakeTable(researchRows),
    findMany: async (q?: { where?: Row; select?: unknown; distinct?: string[] }) => {
      const rows = researchRows.filter((r) => r.sector != null && r.sector !== "x");
      if (q?.where?.sector != null) return rows;
      return [...rows];
    },
  },
};

const realAnalyticsModule = await import("../../src/lib/analytics-service");
const realAnalyticsModuleSnapshot = { ...realAnalyticsModule };
const analyticsModule = () => ({
  ...realAnalyticsModule,
  getMeta: async () => {
    if (metaThrows) throw new Error("meta explode");
    return { ...metaFixture };
  },
  getUniverseStats: async () => ({ ...universeFixture }),
});

const realLiveImportModule = await import("../../src/lib/market-data/live-import");
const realLiveImportModuleSnapshot = { ...realLiveImportModule };
const liveImportModule = () => ({
  ...realLiveImportModule,
  maybeAutoSync: async () => {
    autoCalls++;
    return false;
  },
  getSyncStatus: () => ({ ...syncFixture }),
  getAutoImportStatus: () => ({ ...autoFixture }),
});

const realEngineTypesModule = await import("../../src/lib/engine/types");
const realEngineTypesModuleSnapshot = { ...realEngineTypesModule };
const engineTypesModule = () => ({
  ...realEngineTypesModule,
  DATA_SOURCE_HIERARCHY,
  IMPORT_PIPELINE_NOTE,
});

const realDbModule = await import("../../src/lib/db");
const realDbModuleSnapshot = { ...realDbModule };
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));
mock.module("@/lib/analytics-service", analyticsModule);
mock.module(require.resolve("@/lib/analytics-service"), analyticsModule);
mock.module("@/lib/market-data/live-import", liveImportModule);
mock.module(require.resolve("@/lib/market-data/live-import"), liveImportModule);
mock.module("@/lib/engine/types", engineTypesModule);
mock.module(require.resolve("@/lib/engine/types"), engineTypesModule);

const { GET } = await import("../../src/app/api/meta/route");
afterAll(() => {
  mock.module("@/lib/analytics-service", () => ({ ...realAnalyticsModuleSnapshot }));
  mock.module(require.resolve("@/lib/analytics-service"), () => ({ ...realAnalyticsModuleSnapshot }));
  mock.module("@/lib/market-data/live-import", () => ({ ...realLiveImportModuleSnapshot }));
  mock.module(require.resolve("@/lib/market-data/live-import"), () => ({ ...realLiveImportModuleSnapshot }));
  mock.module("@/lib/engine/types", () => ({ ...realEngineTypesModuleSnapshot }));
  mock.module(require.resolve("@/lib/engine/types"), () => ({ ...realEngineTypesModuleSnapshot }));
  mock.module("@/lib/db", () => ({ ...realDbModuleSnapshot }));
  mock.module(require.resolve("@/lib/db"), () => ({ ...realDbModuleSnapshot }));
});


beforeEach(() => {
  metaFixture = { companies: 180, sectors: ["IT"], asOfKey: "2026-12-04" };
  universeFixture = { tickers: 180, withFinancials: 95 };
  syncFixture = { running: false };
  autoFixture = { enabled: true };
  autoCalls = 0;
  metaThrows = false;
});

describe("GET /api/meta — the metadata handshake", () => {
  test("meta + universe + sectors union + sync + pipeline constants in one payload", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      companies: number;
      sectors: string[];
      universe: Record<string, unknown>;
      liveSync: Record<string, unknown>;
      autoImport: Record<string, unknown>;
      importPipeline: string;
      sourceHierarchy: string[];
      sourceNote: string;
    };
    expect(body.companies).toBe(180);
    expect(body.sectors).toEqual(["Energy", "IT"]);
    expect(body.universe).toEqual(universeFixture);
    expect(body.liveSync).toEqual(syncFixture);
    expect(body.autoImport).toEqual(autoFixture);
    expect(body.importPipeline).toBe(IMPORT_PIPELINE_NOTE);
    expect(body.sourceHierarchy).toEqual(DATA_SOURCE_HIERARCHY);
    expect(body.sourceNote).toContain("IMPORTED LIVE from screener.in");
    expect(autoCalls).toBe(1);
  });

  test("meta failure → honest 500", async () => {
    metaThrows = true;
    const res = await GET();
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("Failed to load metadata");
  });
});

