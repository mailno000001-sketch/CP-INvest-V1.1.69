import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { insertRelianceDemoTape } from "./insert-reliance-demo-tape";

const ROOT = path.resolve(import.meta.dir, "..");

function ensureDatabaseFile(): string {
  const url = process.env.DATABASE_URL ?? "file:../db/custom.db";
  const raw = url.startsWith("file:") ? url.slice(5) : url;
  const queryAt = raw.indexOf("?");
  let p = queryAt >= 0 ? raw.slice(0, queryAt) : raw;
  if (p.startsWith("./")) p = p.slice(2);
  const dbPath = path.resolve(ROOT, "prisma", p);
  if (existsSync(dbPath)) return dbPath;
  const template = path.resolve(ROOT, "db", "schema-template.db");
  if (!existsSync(template)) {
    throw new Error(`database file ${dbPath} missing and no template at ${template} — boot the app once first`);
  }
  mkdirSync(path.dirname(dbPath), { recursive: true });
  copyFileSync(template, dbPath);
  return dbPath;
}

const FY_BASE = {
  fiscalYear: "",
  reportingDate: null,
  ebit: null,
  otherIncome: null,
  exceptionalItems: null,
  interestExpense: null,
  tax: null,
  capex: null,
  receivables: null,
  inventory: null,
  goodwill: null,
  currentAssets: null,
  currentLiabilities: null,
  totalAssets: null,
  grossProfit: null,
  researchSpend: null,
  promoterRemunerationCr: null,
  kmpTotalPayCr: null,
  auditor: null,
  auditorQualification: null,
  relatedPartyShare: null,
  histPe: null,
  histPb: null,
  nimPct: null,
  gnpaPct: null,
  nnpaPct: null,
  creditCostPct: null,
  crarPct: null,
  casaPct: null,
  provisionCoveragePct: null,
  loanBook: null,
  deposits: null,
  costOfFundsPct: null,
  employeeCostPct: null,
  clientTopPct: null,
  depreciation: null,
  fixedAssets: null,
  grossBlock: null,
  accumulatedDepreciation: null,
  totalLiabilities: null,
  otherCostPct: null,
  materialCostPct: null,
  manufacturingCostPct: null,
  tradePayables: null,
  shortTermDebt: null,
  longTermDebt: null,
  cwip: null,
};

const TAPE_LAST_CLOSE = Math.round(2400 * Math.pow(1.008, 60) * Math.pow(0.98, 8));

function financialYear(year: number) {
  const growth = 1.08 ** (year - 2021);
  const revenue = Math.round(620000 * growth);
  const ebitda = Math.round(98000 * growth);
  const pat = Math.round(41000 * growth);
  const shares = 1354;
  const equity = Math.round(790000 * growth);
  const totalDebt = 110000;
  const cash = 32000;
  const cfo = Math.round(88000 * growth);
  const capex = Math.round(30000 * growth);
  return {
    ...FY_BASE,
    fiscalYear: `FY${String(year).slice(2)}${String((year + 1) % 100).padStart(2, "0")}`,
    year,
    revenue,
    ebitda,
    pat,
    eps: Math.round((pat / shares) * 100) / 100,
    cfo,
    capex,
    fcf: cfo - capex,
    equity,
    totalDebt,
    cash,
    shares,
    promoterHolding: 50.3,
    promoterPledge: 0,
    dividendPerShare: Math.round((9 * growth) * 10) / 10,
    sourceRef: "e2e seed (illustrative demo tape — the same honesty as the RELIANCE demo tape script)",
  };
}

async function seedRelianceCompany(db: PrismaClient): Promise<string> {
  const company = await db.company.upsert({
    where: { ticker: "RELIANCE" },
    update: {
      name: "Reliance Industries Ltd",
      sector: "Energy",
      price: TAPE_LAST_CLOSE,
      marketCapCr: 1630000,
    },
    create: {
      ticker: "RELIANCE",
      name: "Reliance Industries Ltd",
      exchanges: "NSE,BSE",
      sector: "Energy",
      industry: "Oil & Gas Refining",
      companyType: "industrial",
      listingYear: 1995,
      marketCapCr: 1630000,
      price: TAPE_LAST_CLOSE,
      description: "E2E fixture company — oil-to-telecom conglomerate stand-in seeded from the RELIANCE demo tape.",
      businessOverview: "Refining, petrochemicals, retail and digital services conglomerate — E2E demo tape numbers, illustrative only.",
      moatNotes: "Scale and integration across energy and digital — fixture text.",
      managementNotes: "Promoter-led — fixture text.",
      riskNotes: "Cyclicality and capex intensity — fixture text.",
      moatScore: 3,
      w52High: 2900,
      w52Low: 2100,
    },
  });
  for (const year of [2021, 2022, 2023, 2024, 2025]) {
    const fy = financialYear(year);
    await db.financialYear.upsert({
      where: { companyId_fiscalYear: { companyId: company.id, fiscalYear: fy.fiscalYear } },
      update: {},
      create: { companyId: company.id, ...fy },
    });
  }
  return company.id;
}

async function main(): Promise<void> {
  const dbPath = ensureDatabaseFile();
  const db = new PrismaClient();
  try {
    const companyId = await seedRelianceCompany(db);
    const tapeLine = await insertRelianceDemoTape(db);
    const fyCount = await db.financialYear.count({ where: { companyId } });
    console.log(`e2e-seed OK: db=${path.relative(ROOT, dbPath)} company=RELIANCE id=${companyId} financialYears=${fyCount}`);
    console.log(`e2e-seed tape: ${tapeLine}`);
  } finally {
    await db.$disconnect();
  }
}

if (import.meta.main) {
  main().catch((e) => {
    console.error("e2e-seed FAILED:", e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
