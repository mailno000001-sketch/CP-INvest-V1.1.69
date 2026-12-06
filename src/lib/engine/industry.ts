import type { CompanyProfile } from "./types";

export type IndustryGroup = "financial" | "cyclical" | "consumer" | "standard";

const CYCLICAL_SECTORS = new Set(["Materials", "Automobiles", "Metals", "Metals & Mining"]);
const CYCLICAL_HINTS = ["steel", "metal", "mining", "coal", "auto components", "capital goods", "forging", "components", "engineering"];
const CONSUMER_SECTORS = new Set(["Consumer"]);
const CONSUMER_HINTS = ["fmcg", "paint", "retail", "apparel", "innerwear", "personal care", "adhesives", "consumer"];

const SECTOR_CANON: Record<string, string> = {
  it: "Information Technology",
  "it services": "Information Technology",
  "it services & consulting": "Information Technology",
  "software & services": "Information Technology",
  "software services": "Information Technology",
  "application software": "Information Technology",
  "technology hardware": "Information Technology",
  metals: "Materials",
  "metals & mining": "Materials",
};

export function canonicalSector(sector: string): string {
  return SECTOR_CANON[sector.trim().toLowerCase()] ?? sector;
}

export function industryGroup(profile: CompanyProfile): IndustryGroup {
  if (profile.companyType === "financial") return "financial";
  const sector = profile.sector.toLowerCase();
  const industry = profile.industry.toLowerCase();

  if (CONSUMER_HINTS.some((h) => industry.includes(h))) return "consumer";
  if (CYCLICAL_SECTORS.has(profile.sector)) {

    return "cyclical";
  }
  if (CYCLICAL_HINTS.some((h) => industry.includes(h) || sector.includes(h))) return "cyclical";
  if (CONSUMER_SECTORS.has(profile.sector)) return "consumer";
  return "standard";
}

export function industryNote(profile: CompanyProfile): string {
  const g = industryGroup(profile);
  switch (g) {
    case "financial":
      return "Financial company (bank/NBFC): scored on ROE, P/B and book compounding. EBITDA, EV/EBITDA, interest coverage and net-debt ratios are intentionally not used — leverage is the business model, not a red flag.";
    case "cyclical":
      return "Cyclical/commodity company: valuation uses normalised (3-year average) earnings and a conservative multiple band. A low P/E at a cycle peak can be a trap; the score deliberately avoids rewarding peak-cycle profitability.";
    case "consumer":
      return "Consumer franchise: a quality premium is allowed within a defined multiple band, but only for proven compounders — premium pricing must be paid only with demonstrated reinvestment runways.";
    default:
      return "Standard industrial/services company: conventional multiple bands with sector-median context.";
  }
}
