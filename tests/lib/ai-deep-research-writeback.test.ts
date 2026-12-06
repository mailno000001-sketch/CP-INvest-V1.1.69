process.env.SKIP_DEEP_RESEARCH_EXTENSIONS = "1";

import { beforeEach, describe, expect, mock, test } from "bun:test";

interface FakeCompany {
  id: string;
  ticker: string;
  moatScore: number;
  moatNotes: string;
  managementNotes: string;
  riskNotes: string;
  businessOverview: string;
  dataProvenance: { source?: string; asOf?: string; methodology?: string; confidence?: string } | null;

  guidanceDirection?: string | null;
  guidanceSummary?: string | null;
  guidanceGrowthPct?: number | null;

  lastAuditor?: string | null;
  auditorChangedRecent?: boolean;
}

interface FakeFyRow {
  id: string;
  companyId: string;
  fiscalYear: string;
  year: number;
  auditor: string | null;
  auditorQualification: string | null;
  relatedPartyShare: number | null;
  sourceRef: string | null;

  promoterPledge?: number | null;
  gnpaPct?: number | null;
  nnpaPct?: number | null;
}

const PLACEHOLDER_MOAT = "No qualitative moat dossier yet — judge structure from the live statements below.";
const PLACEHOLDER_MGMT =
  "No qualitative management dossier yet — see governance metrics (promoter holding trend) in the live data.";
const PLACEHOLDER_RISK =
  "Standard company-specific risks are not yet documented for this live listing — review red-flag output and filings.";

const state: {
  seq: number;
  fySeq: number;
  companies: FakeCompany[];
  financialYears: FakeFyRow[];
  updates: Array<{ where: { id: string }; data: Record<string, unknown> }>;
  fyUpdates: Array<{ id: string; data: Record<string, unknown> }>;
  failNext: boolean;
  failFyNext: boolean;

  verificationLogs: Array<Record<string, unknown>>;
  failVerificationNext: boolean;
} = { seq: 0, fySeq: 0, companies: [], financialYears: [], updates: [], fyUpdates: [], failNext: false, failFyNext: false, verificationLogs: [], failVerificationNext: false };

const db = {
  company: {
    findUnique: async ({ where }: { where: { ticker: string } }): Promise<FakeCompany | null> =>
      state.companies.find((c) => c.ticker === where.ticker) ?? null,
    update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
      if (state.failNext) throw new Error("simulated DB failure");
      state.updates.push({ where, data });
      const c = state.companies.find((x) => x.id === where.id);
      if (c) Object.assign(c, data);
      return c;
    },
  },
  financialYear: {

    findMany: async ({ where }: { where: { companyId: string } }) => {
      if (state.failFyNext) throw new Error("simulated FY table failure");
      return state.financialYears
        .filter((f) => f.companyId === where.companyId)
        .slice()
        .sort((a, b) => b.year - a.year)
        .map((f) => ({ ...f }));
    },
    update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
      const row = state.financialYears.find((f) => f.id === where.id);
      if (!row) throw new Error("FY row not found");
      state.fyUpdates.push({ id: where.id, data: { ...data } });
      Object.assign(row, data);
      return row;
    },
  },

  verificationLog: {
    createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => {
      if (state.failVerificationNext) throw new Error("simulated verification-log failure");
      for (const d of data) state.verificationLogs.push({ ...d });
      return { count: data.length };
    },

    create: async ({ data }: { data: Record<string, unknown> }) => {
      if (state.failVerificationNext) throw new Error("simulated verification-log failure");
      state.verificationLogs.push({ ...data });
      return { ...data };
    },
  },
};

mock.module("@/lib/db", () => ({ db }));

mock.module(require.resolve("@/lib/db"), () => ({ db }));

const FRESH_VERIF = await import(
  require.resolve("@/lib/market-data/verification-service") + "?iso=ai-deep-research-writeback-verif-bind"
);
const verifMaskFactory = () => ({ ...FRESH_VERIF });
mock.module(require.resolve("@/lib/market-data/verification-service"), verifMaskFactory);
mock.module("@/lib/market-data/verification-service", verifMaskFactory);
const VERIFICATION_SERVICE_PATH = require.resolve("../../src/lib/market-data/verification-service");
if (require.cache[VERIFICATION_SERVICE_PATH]) delete require.cache[VERIFICATION_SERVICE_PATH];

import type { DeepResearch, DeepResearchGovernance, DeepResearchGuidance } from "../../src/lib/market-data/ai-deep-research";

const AIDR_WB_PATH = require.resolve("../../src/lib/market-data/ai-deep-research");
const AIDR_WB_FRESH = AIDR_WB_PATH + "?iso=ai-deep-research-writeback-test";
if (require.cache[AIDR_WB_PATH]) delete require.cache[AIDR_WB_PATH];
const { writeBackToCompany } = (await import(AIDR_WB_FRESH)) as typeof import("../../src/lib/market-data/ai-deep-research");

function freshCompany(overrides: Partial<FakeCompany> = {}): FakeCompany {
  return {
    id: `c-${++state.seq}`,
    ticker: "TESTCO",
    moatScore: 5,
    moatNotes: PLACEHOLDER_MOAT,
    managementNotes: PLACEHOLDER_MGMT,
    riskNotes: PLACEHOLDER_RISK,
    businessOverview: "",
    dataProvenance: {
      source: "Universe expansion — awaiting live import",
      asOf: new Date(0).toISOString(),
      methodology: "Provisional row created from the live universe directory; financials not yet imported.",
      confidence: "unverified",
    },
    ...overrides,
  };
}

function pushFyRows(companyId: string, overrides: Partial<FakeFyRow> = {}): FakeFyRow[] {
  const rows: FakeFyRow[] = [
    {
      id: `fy-${++state.fySeq}`,
      companyId,
      fiscalYear: "FY2024",
      year: 2024,
      auditor: null,
      auditorQualification: null,
      relatedPartyShare: null,
      sourceRef: null,
      promoterPledge: null,
      gnpaPct: null,
      nnpaPct: null,
      ...overrides,
    },
    {
      id: `fy-${++state.fySeq}`,
      companyId,
      fiscalYear: "FY2025",
      year: 2025,
      auditor: null,
      auditorQualification: null,
      relatedPartyShare: null,
      sourceRef: null,
      promoterPledge: null,
      gnpaPct: null,
      nnpaPct: null,
      ...overrides,
    },
  ];
  state.financialYears.push(...rows);
  return rows;
}

function fullResearch(): DeepResearch {
  return {
    ticker: "TESTCO",
    companyName: "Test Company Limited",
    generatedAt: "2026-09-05T10:00:00.000Z",
    degraded: null,
    moat: "Wide moat: 70% market share in a duopoly with 12-year order visibility.",
    risks: ["Customer concentration", "Raw-material cyclicality"],
    outlook: "Revenue expected to compound at low-teens over the next three years.",
    growthDrivers: ["Export expansion"],
    quotes: [
      { text: "We see the order pipeline strengthening.", who: "CFO", source: "Q2 earnings call", url: "https://example.com/call" },
      { text: "Capex cycle is complete.", who: "MD", source: "Q1 earnings call", url: "https://example.com/call2" },
    ],
    sources: [{ title: "Annual report", url: "https://example.com/ar" }],
    confidence: "HIGH",
  };
}

function researchWithGovernance(gov: DeepResearchGovernance): DeepResearch {
  return { ...fullResearch(), governance: gov };
}

function researchWithMoat(score: number | null, rationale: string | null, generatedAt = "2026-09-05T10:00:00.000Z"): DeepResearch {
  return { ...fullResearch(), moatScore: score, moatScoreRationale: rationale, generatedAt };
}

function researchWithGuidance(
  guidance: DeepResearchGuidance | null,
  generatedAt = "2026-09-05T10:00:00.000Z",
): DeepResearch {
  return { ...fullResearch(), guidance, generatedAt };
}

beforeEach(() => {
  state.companies = [];
  state.financialYears = [];
  state.updates = [];
  state.fyUpdates = [];
  state.failNext = false;
  state.failFyNext = false;
  state.verificationLogs = [];
  state.failVerificationNext = false;
});

describe("AI DEEP-RESEARCH PROFILE WRITE-BACK", () => {
  test("fills every placeholder field from a successful dossier", async () => {
    state.companies.push(freshCompany());
    await writeBackToCompany("TESTCO", fullResearch());
    expect(state.updates).toHaveLength(1);
    const c = state.companies[0]!;
    expect(c.moatNotes).toContain("Wide moat");
    expect(c.riskNotes).toContain("• Customer concentration");
    expect(c.managementNotes).toContain("CFO");
    expect(c.businessOverview).toContain("low-teens");
    const prov = c.dataProvenance as { source?: string };
    expect(prov.source).toContain("AI deep research");
  });

  test("NEVER overwrites curated (non-placeholder) notes", async () => {
    state.companies.push(
      freshCompany({
        moatNotes: "Curated seed note: regulated utility with pricing power.",
        riskNotes: "Curated risk note.",
        managementNotes: "Curated management note.",
        businessOverview: "Curated business overview.",
      }),
    );
    await writeBackToCompany("TESTCO", fullResearch());
    const c = state.companies[0]!;
    expect(c.moatNotes).toBe("Curated seed note: regulated utility with pricing power.");
    expect(c.riskNotes).toBe("Curated risk note.");
    expect(c.managementNotes).toBe("Curated management note.");
    expect(c.businessOverview).toBe("Curated business overview.");

    expect((c.dataProvenance as { source?: string }).source).toContain("AI deep research");
  });

  test("NEVER touches provenance of a VERIFIED screener import", async () => {
    const verifiedProv = { source: "screener.in import", asOf: "2026-09-01T00:00:00.000Z", confidence: "verified" };
    state.companies.push(freshCompany({ dataProvenance: verifiedProv }));
    await writeBackToCompany("TESTCO", fullResearch());
    expect(state.companies[0]!.dataProvenance).toEqual(verifiedProv);
  });

  test("a missing Company row is a silent no-op", async () => {
    await writeBackToCompany("NOSUCHROW", fullResearch());
    expect(state.updates).toHaveLength(0);
    expect(state.fyUpdates).toHaveLength(0);
  });

  test("a DB failure is swallowed — never throws", async () => {
    state.companies.push(freshCompany());
    state.failNext = true;
    await expect(writeBackToCompany("TESTCO", fullResearch())).resolves.toBeUndefined();
  });

  test("degraded/empty dossiers write nothing meaningful (empty research → no update)", async () => {
    state.companies.push(freshCompany());
    const empty = fullResearch();
    empty.moat = null;
    empty.risks = [];
    empty.outlook = null;
    empty.quotes = [];
    await writeBackToCompany("TESTCO", empty);

    const c = state.companies[0]!;
    expect(c.moatNotes).toBe(PLACEHOLDER_MOAT);
    expect((c.dataProvenance as { source?: string }).source).toContain("AI deep research");
  });

  test("management notes only fill from quotes WITH an attributed who", async () => {
    state.companies.push(freshCompany());
    const r = fullResearch();
    r.quotes = [{ text: "anonymous quote", who: null, source: "s", url: "u" }];
    await writeBackToCompany("TESTCO", r);
    expect(state.companies[0]!.managementNotes).toBe(PLACEHOLDER_MGMT);
  });
});

describe("AI DEEP-RESEARCH MOAT-SCORE WRITE-BACK (B2-f, 2026-10-03)", () => {
  test("score + rationale → Company.moatScore written and the provenance note APPENDED under curated notes (preserved verbatim)", async () => {
    state.companies.push(
      freshCompany({
        moatNotes: "Curated seed note: regulated utility with pricing power.",
        moatScore: 5,
      }),
    );
    await writeBackToCompany(
      "TESTCO",
      researchWithMoat(7, "Duopoly with 40% market share and 5-year price agreements"),
    );
    expect(state.updates).toHaveLength(1);
    const c = state.companies[0]!;
    expect(c.moatScore).toBe(7);
    expect(c.moatNotes).toBe(
      "Curated seed note: regulated utility with pricing power.\n" +
        "[AI deep-research 2026-09-05: moat 7/10 — Duopoly with 40% market share and 5-year price agreements]",
    );

    expect(c.moatNotes.startsWith("Curated seed note: regulated utility with pricing power.")).toBe(true);
  });

  test("placeholder moatNotes + narrative + score → the researched narrative FIRST, the labelled note appended after it", async () => {
    state.companies.push(freshCompany());
    await writeBackToCompany("TESTCO", researchWithMoat(8, "45% market share, pricing ahead of input inflation for 5 years"));
    const c = state.companies[0]!;
    expect(c.moatNotes.startsWith("Wide moat: 70% market share")).toBe(true);
    expect(c.moatNotes).toContain("[AI deep-research 2026-09-05: moat 8/10 — 45% market share");
    expect(c.moatNotes.match(/\[AI deep-research/g)).toHaveLength(1);
    expect(c.moatScore).toBe(8);
  });

  test("idempotent re-run: same score + note already present → NO update at all (no duplication, no churn)", async () => {
    state.companies.push(freshCompany());
    const r = researchWithMoat(7, "Stable duopoly economics");
    await writeBackToCompany("TESTCO", r);
    expect(state.updates).toHaveLength(1);
    const notesAfterFirst = state.companies[0]!.moatNotes;
    await writeBackToCompany("TESTCO", r);
    expect(state.updates).toHaveLength(1);
    expect(state.companies[0]!.moatNotes).toBe(notesAfterFirst);
    expect(state.companies[0]!.moatNotes.match(/\[AI deep-research/g)).toHaveLength(1);
  });

  test("a NEW assessment replaces the old note IN PLACE (documented, never duplicated)", async () => {
    state.companies.push(freshCompany({ moatNotes: "Curated moat narrative." }));
    await writeBackToCompany("TESTCO", researchWithMoat(7, "Strong share, but pricing lagging", "2026-09-05T10:00:00.000Z"));
    await writeBackToCompany("TESTCO", researchWithMoat(6, "Share eroding at the edges as a third entrant scales", "2026-10-03T09:00:00.000Z"));
    const c = state.companies[0]!;
    expect(c.moatScore).toBe(6);
    expect(c.moatNotes.match(/\[AI deep-research/g)).toHaveLength(1);
    expect(c.moatNotes).toContain("[AI deep-research 2026-10-03: moat 6/10 — Share eroding at the edges");
    expect(c.moatNotes).not.toContain("moat 7/10");
    expect(c.moatNotes.startsWith("Curated moat narrative.")).toBe(true);
  });

  test("a score WITHOUT a rationale writes nothing (undocumented is not an assessment)", async () => {
    state.companies.push(freshCompany());
    await writeBackToCompany("TESTCO", researchWithMoat(8, null));
    expect(state.updates).toHaveLength(1);
    expect(state.updates[0]!.data).not.toHaveProperty("moatScore");

    expect(state.companies[0]!.moatNotes).toContain("Wide moat");
    expect(state.companies[0]!.moatNotes).not.toContain("[AI deep-research");
    expect(state.companies[0]!.moatScore).toBe(5);
  });

  test("a null/absent score leaves the stored rating untouched (never reset to neutral)", async () => {
    state.companies.push(freshCompany({ moatScore: 8, moatNotes: "Curated: wide-moat franchise." }));
    await writeBackToCompany("TESTCO", fullResearch());
    expect(state.companies[0]!.moatScore).toBe(8);
    for (const u of state.updates) expect(u.data).not.toHaveProperty("moatScore");
  });

  test("a score equal to the stored default still documents itself once (5/10 is an assessment too)", async () => {
    state.companies.push(freshCompany({ moatScore: 5 }));
    const r = researchWithMoat(5, "Commoditised product, no pricing power, share flat");
    await writeBackToCompany("TESTCO", r);
    expect(state.companies[0]!.moatNotes).toContain("moat 5/10");
    await writeBackToCompany("TESTCO", r);
    expect(state.companies[0]!.moatNotes.match(/\[AI deep-research/g)).toHaveLength(1);
  });

  test("provenance re-stamp guard: an already-AI-stamped unverified row with the SAME confidence is not re-stamped on replay", async () => {
    state.companies.push(
      freshCompany({
        moatNotes: "Curated moat note.",
        riskNotes: "Curated risk note.",
        managementNotes: "Curated management note.",
        businessOverview: "Curated overview.",
        dataProvenance: {
          source: "AI deep research — 6 angled web searches, strict-JSON LLM synthesis, quotes validated against sources",
          asOf: "2026-09-05T10:00:00.000Z",
          confidence: "high",
        },
      }),
    );

    await writeBackToCompany("TESTCO", fullResearch());
    expect(state.updates).toHaveLength(0);

    const r = fullResearch();
    r.confidence = "MEDIUM";
    await writeBackToCompany("TESTCO", r);
    expect(state.updates).toHaveLength(1);
    expect((state.companies[0]!.dataProvenance as { confidence?: string }).confidence).toBe("medium");
  });
});

describe("AI DEEP-RESEARCH GOVERNANCE WRITE-BACK (B2-c, 2026-10-03)", () => {
  test("auditor + related-party % land on the fyLabel's row; a null qualification leaves that cell untouched; sourceRef stamped", async () => {
    const company = freshCompany();
    state.companies.push(company);
    const [fy2024, fy2025] = pushFyRows(company.id);
    await writeBackToCompany(
      "TESTCO",
      researchWithGovernance({
        fyLabel: "FY2025",
        auditor: "Deloitte Haskins & Sells LLP",
        auditorQualification: null,
        relatedPartySharePct: 12.4,
      }),
    );
    expect(state.fyUpdates).toHaveLength(1);
    expect(state.fyUpdates[0]!.id).toBe(fy2025.id);
    expect(fy2025.auditor).toBe("Deloitte Haskins & Sells LLP");
    expect(fy2025.relatedPartyShare).toBe(12.4);
    expect(fy2025.auditorQualification).toBeNull();
    expect(state.fyUpdates[0]!.data).not.toHaveProperty("auditorQualification");
    expect(fy2025.sourceRef).toBe("AI deep-research governance 2026-09-05");

    expect(fy2024.auditor).toBeNull();
    expect(fy2024.sourceRef).toBeNull();
  });

  test("a reported qualification lands on the row (the red-flags rule can finally see it)", async () => {
    const company = freshCompany();
    state.companies.push(company);
    const [fy2025] = pushFyRows(company.id).slice(1);
    await writeBackToCompany(
      "TESTCO",
      researchWithGovernance({
        fyLabel: "FY2025",
        auditor: "S R Batliboi & Co LLP",
        auditorQualification: "Emphasis of matter on pending tax demands",
        relatedPartySharePct: null,
      }),
    );
    expect(fy2025.auditorQualification).toBe("Emphasis of matter on pending tax demands");
  });

  test("unpinned facts (fyLabel null) land on the company's LATEST row", async () => {
    const company = freshCompany();
    state.companies.push(company);
    const [fy2024, fy2025] = pushFyRows(company.id);
    await writeBackToCompany(
      "TESTCO",
      researchWithGovernance({ fyLabel: null, auditor: "KPMG India LLP", auditorQualification: null, relatedPartySharePct: null }),
    );
    expect(state.fyUpdates).toHaveLength(1);
    expect(state.fyUpdates[0]!.id).toBe(fy2025.id);
    expect(fy2025.auditor).toBe("KPMG India LLP");
    expect(fy2024.auditor).toBeNull();
  });

  test("facts pinned to a year with NO stored row are NEVER written onto a different year (Rule 11)", async () => {
    const company = freshCompany();
    state.companies.push(company);
    pushFyRows(company.id);
    await writeBackToCompany(
      "TESTCO",
      researchWithGovernance({
        fyLabel: "FY2026",
        auditor: "Deloitte Haskins & Sells LLP",
        auditorQualification: "Qualified accounts",
        relatedPartySharePct: 30,
      }),
    );
    expect(state.fyUpdates).toHaveLength(0);
    for (const row of state.financialYears) {
      expect(row.auditor).toBeNull();
      expect(row.auditorQualification).toBeNull();
      expect(row.relatedPartyShare).toBeNull();
    }
  });

  test("value-gated idempotency: identical facts re-run → NO second write", async () => {
    const company = freshCompany();
    state.companies.push(company);
    pushFyRows(company.id);
    const r = researchWithGovernance({
      fyLabel: "FY2025",
      auditor: "Deloitte Haskins & Sells LLP",
      auditorQualification: null,
      relatedPartySharePct: 12.4,
    });
    await writeBackToCompany("TESTCO", r);
    expect(state.fyUpdates).toHaveLength(1);
    await writeBackToCompany("TESTCO", r);
    expect(state.fyUpdates).toHaveLength(1);
  });

  test("newer evidence refreshes the stored value; the sourceRef stamp is never duplicated and the row's own provenance survives", async () => {
    const company = freshCompany();
    state.companies.push(company);
    const [, fy2025] = pushFyRows(company.id, { sourceRef: "Live import — screener.in consolidated, 2026-09-01" });
    await writeBackToCompany(
      "TESTCO",
      researchWithGovernance({ fyLabel: "FY2025", auditor: "Firm A", auditorQualification: null, relatedPartySharePct: null }),
    );
    expect(fy2025.sourceRef).toBe("Live import — screener.in consolidated, 2026-09-01 + AI deep-research governance 2026-09-05");

    await writeBackToCompany(
      "TESTCO",
      {
        ...fullResearch(),
        generatedAt: "2026-10-03T09:00:00.000Z",
        governance: { fyLabel: "FY2025", auditor: "Firm B", auditorQualification: null, relatedPartySharePct: null },
      },
    );
    expect(fy2025.auditor).toBe("Firm B");
    expect(fy2025.sourceRef).toBe("Live import — screener.in consolidated, 2026-09-01 + AI deep-research governance 2026-10-03");
    expect(fy2025.sourceRef!.match(/AI deep-research governance/g)).toHaveLength(1);
    expect(fy2025.sourceRef!.startsWith("Live import — screener.in consolidated, 2026-09-01")).toBe(true);
  });

  test("a stored qualification is NEVER cleared by a null one (null = clean-or-unknown, not verified-clean)", async () => {
    const company = freshCompany();
    state.companies.push(company);
    const [, fy2025] = pushFyRows(company.id, { auditorQualification: "Qualified accounts FY2024 (stored)" });
    await writeBackToCompany(
      "TESTCO",
      researchWithGovernance({ fyLabel: "FY2025", auditor: "New Auditor LLP", auditorQualification: null, relatedPartySharePct: null }),
    );
    expect(fy2025.auditor).toBe("New Auditor LLP");
    expect(fy2025.auditorQualification).toBe("Qualified accounts FY2024 (stored)");
    expect(state.fyUpdates[0]!.data).not.toHaveProperty("auditorQualification");
  });

  test("no FinancialYear rows at all → silent no-op (governance stays in the dossier)", async () => {
    state.companies.push(freshCompany());
    await writeBackToCompany(
      "TESTCO",
      researchWithGovernance({ fyLabel: "FY2025", auditor: "Deloitte", auditorQualification: null, relatedPartySharePct: null }),
    );
    expect(state.fyUpdates).toHaveLength(0);
  });

  test("a governance-table failure NEVER breaks the profile write (separate failure classes)", async () => {
    state.companies.push(freshCompany());
    state.failFyNext = true;
    await expect(
      writeBackToCompany(
        "TESTCO",
        researchWithGovernance({ fyLabel: "FY2025", auditor: "Deloitte", auditorQualification: null, relatedPartySharePct: null }),
      ),
    ).resolves.toBeUndefined();
    expect(state.updates).toHaveLength(1);
  });

  test("a profile-write failure never blocks the governance write", async () => {
    const company = freshCompany();
    state.companies.push(company);
    pushFyRows(company.id);
    state.failNext = true;
    await expect(
      writeBackToCompany(
        "TESTCO",
        researchWithGovernance({ fyLabel: "FY2025", auditor: "Deloitte", auditorQualification: null, relatedPartySharePct: null }),
      ),
    ).resolves.toBeUndefined();
    expect(state.fyUpdates).toHaveLength(1);
  });
});

void mock;

describe("AI DEEP-RESEARCH GUIDANCE WRITE-BACK (B3-c, Task 19)", () => {
  const GUIDANCE: DeepResearchGuidance = {
    direction: "positive",
    summary: "Management guided to mid-teens revenue growth with stable margins over FY27",
    statedGrowthPct: 15,
  };

  test("direction + provenance-prefixed summary + stated growth % all land on the Company row", async () => {
    const c = freshCompany();
    state.companies.push(c);
    await writeBackToCompany("TESTCO", researchWithGuidance(GUIDANCE));
    expect(state.updates).toHaveLength(1);
    const data = state.updates[0]!.data;
    expect(data.guidanceDirection).toBe("positive");
    expect(data.guidanceGrowthPct).toBe(15);
    expect(data.guidanceSummary).toBe(
      "AI deep-research 2026-09-05: Management guided to mid-teens revenue growth with stable margins over FY27",
    );
    expect(c.guidanceDirection).toBe("positive");
  });

  test("a row created BEFORE the feature (no guidance fields at all) is handled — undefined reads as null", async () => {
    const c = freshCompany();
    delete (c as Partial<FakeCompany>).guidanceDirection;
    state.companies.push(c);
    await writeBackToCompany("TESTCO", researchWithGuidance(GUIDANCE));
    expect(state.updates).toHaveLength(1);
    expect(state.updates[0]!.data.guidanceDirection).toBe("positive");
  });

  test("a dossier with NO guidance NEVER clears stored guidance cells (null-never-clears)", async () => {
    const c = freshCompany({
      guidanceDirection: "negative",
      guidanceSummary: "AI deep-research 2026-09-01: earlier warning of demand headwinds",
      guidanceGrowthPct: -8,
    });
    state.companies.push(c);
    await writeBackToCompany("TESTCO", researchWithGuidance(null));
    for (const u of state.updates) {
      expect(u.data).not.toHaveProperty("guidanceDirection");
      expect(u.data).not.toHaveProperty("guidanceSummary");
      expect(u.data).not.toHaveProperty("guidanceGrowthPct");
    }
    expect(c.guidanceDirection).toBe("negative");
    expect(c.guidanceGrowthPct).toBe(-8);
  });

  test("idempotent re-run: identical guidance → ZERO writes (content compared, not the dated prefix)", async () => {

    const c = freshCompany({
      moatNotes: "Curated moat notes — never touched by AI.",
      managementNotes: "Curated management notes.",
      riskNotes: "Curated risk notes.",
      businessOverview: "A filled overview.",
      dataProvenance: { source: "screener.in import", asOf: "2026-01-01", confidence: "verified" },
      guidanceDirection: "positive",
      guidanceSummary: "AI deep-research 2026-09-01: Management guided to mid-teens revenue growth with stable margins over FY27",
      guidanceGrowthPct: 15,
    });
    state.companies.push(c);

    await writeBackToCompany("TESTCO", researchWithGuidance(GUIDANCE, "2026-10-03T08:00:00.000Z"));
    expect(state.updates).toHaveLength(0);
  });

  test("genuinely NEW guidance refreshes every changed cell (and the provenance date with them)", async () => {
    const c = freshCompany({
      guidanceDirection: "positive",
      guidanceSummary: "AI deep-research 2026-09-01: Management guided to mid-teens revenue growth with stable margins over FY27",
      guidanceGrowthPct: 15,
    });
    state.companies.push(c);
    await writeBackToCompany(
      "TESTCO",
      researchWithGuidance(
        { direction: "neutral", summary: "Management turned cautious citing near-term demand softness", statedGrowthPct: null },
        "2026-10-03T08:00:00.000Z",
      ),
    );
    const data = state.updates[0]!.data;
    expect(data.guidanceDirection).toBe("neutral");
    expect(data.guidanceGrowthPct).toBeUndefined();
    expect(data.guidanceSummary).toBe("AI deep-research 2026-10-03: Management turned cautious citing near-term demand softness");
    expect(c.guidanceDirection).toBe("neutral");
    expect(c.guidanceGrowthPct).toBe(15);
  });

  test("an undocumented direction (no summary) writes NOTHING — normalizeGuidance's both-or-neither gate", async () => {
    const c = freshCompany();
    state.companies.push(c);
    const raw = { ...fullResearch(), guidance: { direction: "positive", summary: null, statedGrowthPct: 20 } } as unknown as DeepResearch;
    await writeBackToCompany("TESTCO", raw);
    for (const u of state.updates) {
      expect(u.data).not.toHaveProperty("guidanceDirection");
    }
  });

  test("a guidance-block failure NEVER blocks the profile write (own try/catch)", async () => {
    const c = freshCompany();
    state.companies.push(c);

    const r = fullResearch() as DeepResearch;
    Object.defineProperty(r, "guidance", {
      get() {
        throw new Error("simulated guidance-block failure");
      },
    });
    await writeBackToCompany("TESTCO", r);
    expect(state.updates).toHaveLength(1);
    expect(state.updates[0]!.data.moatNotes).toContain("Wide moat");
    for (const u of state.updates) {
      expect(u.data).not.toHaveProperty("guidanceDirection");
    }
  });
});

describe("AI DEEP-RESEARCH S9 AUDITOR WRITE-BACK (Task 25-e, 2026-10-04)", () => {

  function researchWithAuditor(
    auditor: string | null,
    change: { changed: boolean; note: string | null } | null,
  ): DeepResearch {
    return {
      ...fullResearch(),
      governance: auditor ? { fyLabel: "FY2025", auditor, auditorQualification: null, relatedPartySharePct: null } : null,
      auditorChange: change,
    };
  }

  test("governance.auditor lands on Company.lastAuditor + auditorChangedRecent flips true on a STATED change, with UNVERIFIED audit entries carrying the note", async () => {
    state.companies.push(freshCompany({ lastAuditor: null, auditorChangedRecent: false }));
    await writeBackToCompany(
      "TESTCO",
      researchWithAuditor("S R Batliboi & Co LLP", {
        changed: true,
        note: "MSR & Co resigned in FY2025; S R Batliboi appointed",
      }),
    );
    const c = state.companies[0]!;
    expect(c.lastAuditor).toBe("S R Batliboi & Co LLP");
    expect(c.auditorChangedRecent).toBe(true);

    const entries = state.verificationLogs.filter((v) => v.verdict === "UNVERIFIED");
    expect(entries.some((v) => v.entityKey === "TESTCO | lastAuditor")).toBe(true);
    const flagEntry = entries.find((v) => v.entityKey === "TESTCO | auditorChangedRecent");
    expect(flagEntry).toBeTruthy();
    expect(String(flagEntry!.reason)).toContain("MSR & Co resigned");
    expect(flagEntry!.entityKind).toBe("deep-research");
  });

  test("a changed: true WITHOUT a note is an undocumented claim — dropped whole (no flag, no auditor write from the change block)", async () => {
    state.companies.push(freshCompany({ lastAuditor: null, auditorChangedRecent: false }));
    await writeBackToCompany("TESTCO", researchWithAuditor(null, { changed: true, note: null }));
    expect(state.companies[0]!.auditorChangedRecent).toBe(false);
    for (const u of state.updates) {
      expect(u.data).not.toHaveProperty("auditorChangedRecent");
      expect(u.data).not.toHaveProperty("lastAuditor");
    }
  });

  test("value-gated: an identical lastAuditor writes nothing; an auditor-change flag already true is not re-flagged (idempotent)", async () => {
    state.companies.push(freshCompany({ lastAuditor: "S R Batliboi & Co LLP", auditorChangedRecent: true }));
    await writeBackToCompany(
      "TESTCO",
      researchWithAuditor("S R Batliboi & Co LLP", { changed: true, note: "same change, already recorded" }),
    );
    for (const u of state.updates) {
      expect(u.data).not.toHaveProperty("lastAuditor");
      expect(u.data).not.toHaveProperty("auditorChangedRecent");
    }

    expect(state.verificationLogs.filter((v) => v.verdict === "UNVERIFIED" && String(v.entityKey).includes("auditor"))).toHaveLength(0);
  });

  test("an EXPLICIT no-change statement refreshes a stale true; a null (not discussed) never touches it", async () => {
    state.companies.push(freshCompany({ auditorChangedRecent: true }));
    await writeBackToCompany("TESTCO", researchWithAuditor("Deloitte India LLP", { changed: false, note: null }));
    expect(state.companies[0]!.auditorChangedRecent).toBe(false);

    state.verificationLogs = [];
    state.companies.length = 0;
    state.updates.length = 0;
    state.companies.push(freshCompany({ auditorChangedRecent: true }));
    await writeBackToCompany("TESTCO", researchWithAuditor("Deloitte India LLP", null));
    expect(state.companies[0]!.auditorChangedRecent).toBe(true);
  });
});

describe("AI DEEP-RESEARCH S10 SECOND-SOURCE FILL WRITE-BACK (Task 25-e, 2026-10-04)", () => {
  function researchWithSsf(fills: DeepResearch["secondSourceFills"]): DeepResearch {
    return { ...fullResearch(), secondSourceFills: fills };
  }

  const FILLS = {
    promoterPledgePct: 0.35,
    gnpaPct: 1.42,
    nnpaPct: 0.45,

    clientTopPct: null,
    fyLabel: "FY2025",
    sourceUrl: "https://example.com/shareholding",
  } as const;

  test("fills land on the fyLabel-matched row with the provenance stamp + one UNVERIFIED entry per written cell", async () => {
    const co = freshCompany();
    state.companies.push(co);
    const fy25 = pushFyRows(co.id)[1]!;
    await writeBackToCompany("TESTCO", researchWithSsf({ ...FILLS }));
    expect(fy25.promoterPledge).toBe(0.35);
    expect(fy25.gnpaPct).toBe(1.42);
    expect(fy25.nnpaPct).toBe(0.45);
    expect(fy25.sourceRef).toContain("AI deep-research second-source 2026-09-05");
    const entries = state.verificationLogs.filter((v) => v.verdict === "UNVERIFIED");
    expect(entries.map((v) => v.field).sort()).toEqual(["gnpaPct", "nnpaPct", "promoterPledge"]);
    for (const e of entries) {
      expect(e.entityKind).toBe("deep-research");
      expect(String(e.valuesJson)).toContain("example.com/shareholding");
    }
  });

  test("fill-only: a stored first-source value is NEVER overwritten; only the still-null cells fill", async () => {
    const co = freshCompany();
    state.companies.push(co);
    const [fy24, fy25] = pushFyRows(co.id, { promoterPledge: 71.5 });
    await writeBackToCompany("TESTCO", researchWithSsf({ ...FILLS }));
    expect(fy25.promoterPledge).toBe(71.5);
    expect(fy24.promoterPledge).toBe(71.5);
    expect(fy25.gnpaPct).toBe(1.42);
    const entries = state.verificationLogs.filter((v) => v.verdict === "UNVERIFIED");
    expect(entries.map((v) => v.field).sort()).toEqual(["gnpaPct", "nnpaPct"]);
  });

  test("idempotent replay: every cell filled → zero writes, zero new audit entries", async () => {
    const co = freshCompany();
    state.companies.push(co);
    pushFyRows(co.id, { promoterPledge: 0.35, gnpaPct: 1.42, nnpaPct: 0.45 });
    await writeBackToCompany("TESTCO", researchWithSsf({ ...FILLS }));
    expect(state.fyUpdates).toHaveLength(0);
    expect(state.verificationLogs).toHaveLength(0);
  });

  test("figures WITHOUT a sourceUrl are unattributable — REJECTED entry, nothing written (Rule 11)", async () => {
    const co = freshCompany();
    state.companies.push(co);
    const fy25 = pushFyRows(co.id)[1]!;
    await writeBackToCompany("TESTCO", researchWithSsf({ ...FILLS, sourceUrl: null }));
    expect(fy25.promoterPledge).toBeNull();
    expect(fy25.gnpaPct).toBeNull();
    const rejected = state.verificationLogs.filter((v) => v.verdict === "REJECTED");
    expect(rejected).toHaveLength(1);
    expect(String(rejected[0]!.reason)).toContain("no source URL");
  });

  test("a pinned year with NO row keeps the facts in the dossier — never written onto a different year", async () => {
    const co = freshCompany();
    state.companies.push(co);

    const fy24: FakeFyRow = {
      id: `fy-${++state.fySeq}`,
      companyId: co.id,
      fiscalYear: "FY2024",
      year: 2024,
      auditor: null,
      auditorQualification: null,
      relatedPartyShare: null,
      sourceRef: null,
      promoterPledge: null,
      gnpaPct: null,
      nnpaPct: null,
    };
    state.financialYears.push(fy24);
    await writeBackToCompany("TESTCO", researchWithSsf({ ...FILLS }));
    expect(state.fyUpdates).toHaveLength(0);
    expect(fy24.promoterPledge).toBeNull();
  });

  test("no FY rows at all → honest no-op (never throws, nothing logged)", async () => {
    state.companies.push(freshCompany());
    await writeBackToCompany("TESTCO", researchWithSsf({ ...FILLS }));
    expect(state.fyUpdates).toHaveLength(0);
    expect(state.verificationLogs).toHaveLength(0);
  });

  test("a broken VerificationLog table NEVER breaks the fills (logging is best-effort)", async () => {
    const co = freshCompany();
    state.companies.push(co);
    const fy25 = pushFyRows(co.id)[1]!;
    state.failVerificationNext = true;
    await expect(writeBackToCompany("TESTCO", researchWithSsf({ ...FILLS }))).resolves.toBeUndefined();
    expect(fy25.promoterPledge).toBe(0.35);
  });
});
