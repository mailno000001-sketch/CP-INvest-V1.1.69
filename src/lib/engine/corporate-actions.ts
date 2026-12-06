export type CorporateActionKind =
  | "BUYBACK"
  | "BONUS"
  | "SPLIT"
  | "DIVIDEND"
  | "RIGHTS"
  | "DELISTING"
  | "NAME-CHANGE"
  | "AGM"
  | "ACQUISITION"
  | "DIVESTMENT";

export const CORPORATE_ACTION_KINDS: readonly CorporateActionKind[] = [
  "BUYBACK", "BONUS", "SPLIT", "DIVIDEND", "RIGHTS",
  "DELISTING", "NAME-CHANGE", "AGM", "ACQUISITION", "DIVESTMENT",
];

export interface CorporateAction {
  id: string;
  ticker: string | null;
  companyName: string;
  kind: CorporateActionKind;
  dateMs: number;
  valueCr: number | null;
  ratio?: string | null;
  title: string;
  sourceUrl: string;
}

const ACTION_KEYWORDS: Array<{ re: RegExp; kind: CorporateActionKind }> = [
  { re: /\b(buyback|buy[- ]back|share (?:buyback|repurchase)|repurchase of shares?)\b/i, kind: "BUYBACK" },
  { re: /\bbonus (?:issue|share|shares|issue of shares|entitlement)\b/i, kind: "BONUS" },
  { re: /\b(stock split|share split|sub[- ]division|subdivision of (?:shares|stock)|face value split)\b/i, kind: "SPLIT" },
  { re: /\b(rights issue|rights entitlement|rights offering|renunciation)\b/i, kind: "RIGHTS" },
  { re: /\b(delisting|delist|delisted|exit offer)\b/i, kind: "DELISTING" },
  { re: /\b(name change|renamed|renames|change of name)\b/i, kind: "NAME-CHANGE" },
  { re: /\b(AGM|annual general meeting|EGM|extra[- ]?ordinary general meeting|board meeting|postal ballot)\b/i, kind: "AGM" },
  { re: /\b(acquisition of|acquires|acquisition|to acquire|takeover|demerger)\b/i, kind: "ACQUISITION" },
  { re: /\b(divestment|divest|divested|divests|sale of (?:its |a )?(?:business|division|unit|subsidiary))\b/i, kind: "DIVESTMENT" },

  { re: /\b(dividend|interim dividend|final dividend|special dividend|dividend per share)\b/i, kind: "DIVIDEND" },
];

export function classifyActionKind(text: string): CorporateActionKind | null {
  if (!text) return null;
  for (const k of ACTION_KEYWORDS) {
    if (k.re.test(text)) return k.kind;
  }
  return null;
}

const ACTION_VERBS =
  /\b(approves?|approved|announces?|announced|declares?|declared|proposes?|proposed|considers?|recommends?|recommended|approving|board (?:approves|approving)|fixes?|fixed|sets?|scheduled|schedules?|to delist|delists?|delisted|renames?|renamed|to acquire|acquires?|acquisition|divests?|divested|divestment|AGM|EGM)\b/i;

export function looksLikeCorporateAction(text: string): boolean {
  if (!text) return false;
  return classifyActionKind(text) != null && ACTION_VERBS.test(text);
}

export function parseActionRatio(text: string): string | null {
  if (!text) return null;
  const m = text.match(/\b([1-9]\d?):([1-9]\d?)\b/);
  if (m) return `${m[1]}:${m[2]}`;
  return null;
}

const TIMEY_MINUTE_PARTS: ReadonlySet<number> = new Set([15, 20, 30, 36, 45, 50, 59]);

export function sanitizeActionRatio(ratio: string | null | undefined, contextText: string): string | null {
  if (ratio == null || ratio.trim() === "") return null;
  const r = ratio.trim();
  if (!/^\d+:\d+$/.test(r)) return null;
  const [aRaw, bRaw] = r.split(":");
  const a = Number(aRaw);
  const b = Number(bRaw);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  if (a > 100 || b > 100) return null;

  const hasTimeMarker = /\bIST\b|\b(?:am|pm)\b|\bhrs\b|\bh\.?m\.?\b/i.test(contextText);
  if (hasTimeMarker && a <= 23 && b <= 59 && (b > 12 || TIMEY_MINUTE_PARTS.has(b))) {
    return null;
  }
  return r;
}

const NOISE_PREFIX =
  /^(?:stock\s+(?:radar|in\s+focus|watch)|market\s+watch|corporate\s+action(?:s)?|buzzing\s+stocks?)\s*[:\-–—]\s*/i;

export function extractCompanyFromActionTitle(title: string): string | null {
  if (!title) return null;
  const t = title.replace(NOISE_PREFIX, "").replace(/^Board of /i, "").trim();

  const lead = t.match(/^([A-Z0-9][A-Za-z0-9&.\-']+(?:\s+(?:of|the)?\s*[A-Z0-9][A-Za-z0-9&.\-']+)*)\s+(?:board|boards|BOD)\b/i)
    ?? t.match(/^([A-Z0-9][A-Za-z0-9&.\-']+(?:\s+[A-Z0-9][A-Za-z0-9&.\-']+){0,5})\s+(?:approves|approved|announces|announced|declares|declared|proposes|proposed|considers|recommended|recommends|said|reports?|has)\b/i);
  if (lead) {
    const name = cleanCompany(lead[1]);
    if (name) return name;
  }

  const boardOf = t.match(/\bBoard\s+of\s+([A-Z0-9][A-Za-z0-9&.\-']+(?:\s+[A-Z0-9][A-Za-z0-9&.\-']+){0,5})\b/);
  if (boardOf) {
    const name = cleanCompany(boardOf[1]);
    if (name) return name;
  }
  return null;
}

const COMPANY_STOPWORDS = new Set([
  "Board", "Boards", "Company", "Companies", "India", "Group", "Ltd",
  "Limited", "Pvt", "Results", "Q3", "Q4", "Q1", "Q2",
]);

function cleanCompany(raw: string): string | null {
  let s = raw.replace(/\s+/g, " ").replace(/[\s,;:.\-–—'"]+$/, "").trim();
  s = s.replace(/\b(ltd\.?|limited|pvt\.?|private)\b\.?$/i, "").trim();

  s = s.replace(/\b(has|have|had|is|are|was|were|will|shall|today|also)\b\.?$/i, "").trim();
  if (s.length < 2 || s.length > 80) return null;
  if (!/[A-Za-z]/.test(s)) return null;
  if (COMPANY_STOPWORDS.has(s)) return null;
  return s;
}

export interface ActionImpactNote {
  significance: "MATERIAL" | "NOTABLE" | "COSMETIC" | "UNKNOWN";
  note: string;
}

export function actionImpactNote(a: CorporateAction, marketCapCr: number | null): ActionImpactNote {
  const value = a.valueCr != null && a.valueCr > 0 ? a.valueCr : null;
  const ratio = value != null && marketCapCr != null && marketCapCr > 0 ? value / marketCapCr : null;
  const pct = ratio != null ? (ratio * 100).toFixed(2) : null;

  switch (a.kind) {
    case "BUYBACK": {
      if (ratio == null) {
        return {
          significance: "UNKNOWN",
          note: `Buyback announced (₹${value != null ? `${value.toLocaleString("en-IN")} cr` : "value undisclosed"}${marketCapCr == null ? " · market cap unknown" : ""}) — size vs the company cannot be assessed, verify the offer document.`,
        };
      }
      if (ratio >= 0.01) {
        return {
          significance: "MATERIAL",
          note: `Buyback of ₹${value!.toLocaleString("en-IN")} cr ≈ ${pct}% of market cap — a genuinely large capital return. Check the price band vs the market price and the tender route (proportionate vs acceptance ratio).`,
        };
      }
      if (ratio >= 0.002) {
        return {
          significance: "NOTABLE",
          note: `Buyback of ₹${value!.toLocaleString("en-IN")} cr ≈ ${pct}% of market cap — meaningful support, not transformative. Check whether it is a tender offer or open-market purchases.`,
        };
      }
      return {
        significance: "COSMETIC",
        note: `Buyback of ₹${value!.toLocaleString("en-IN")} cr ≈ ${pct}% of market cap — token size; signals intent rather than meaningful capital return.`,
      };
    }
    case "DIVIDEND": {
      if (ratio == null) {
        return {
          significance: "UNKNOWN",
          note: `Dividend declared${value != null ? ` (₹${value.toLocaleString("en-IN")} cr)` : " (value undisclosed)"} — payout size cannot be assessed without market cap; check the record date and per-share amount.`,
        };
      }
      if (ratio >= 0.01) {
        return {
          significance: "MATERIAL",
          note: `Dividend of ₹${value!.toLocaleString("en-IN")} cr ≈ ${pct}% of market cap — special-dividend territory; ask whether it is one-off (asset sale) or sustainable from free cash flow.`,
        };
      }
      if (ratio >= 0.002) {
        return {
          significance: "NOTABLE",
          note: `Dividend of ₹${value!.toLocaleString("en-IN")} cr ≈ ${pct}% of market cap — a healthy payout; consistency across years matters more than one declaration.`,
        };
      }
      return {
        significance: "COSMETIC",
        note: `Dividend of ₹${value!.toLocaleString("en-IN")} cr ≈ ${pct}% of market cap — small payout; watch the trend, not the single declaration.`,
      };
    }
    case "RIGHTS": {
      if (ratio == null) {
        return {
          significance: value != null || a.ratio != null ? "NOTABLE" : "UNKNOWN",
          note: `Rights issue announced${a.ratio ? ` (ratio ${a.ratio})` : ""}${value != null ? ` (₹${value.toLocaleString("en-IN")} cr)` : ""} — capital is being RAISED from shareholders, not returned. Size vs mcap unknown.`,
        };
      }
      if (ratio >= 0.05) {
        return {
          significance: "MATERIAL",
          note: `Rights issue of ₹${value!.toLocaleString("en-IN")} cr ≈ ${pct}% of market cap — capital is being RAISED from shareholders (the OPPOSITE of a buyback): a major dilution/repair event. WHY the company needs the money is the question to answer from the objects of the issue.`,
        };
      }
      return {
        significance: "NOTABLE",
        note: `Rights issue of ₹${value!.toLocaleString("en-IN")} cr ≈ ${pct}% of market cap${a.ratio ? ` (ratio ${a.ratio})` : ""} — modest raise; read the stated objects and the price discount.`,
      };
    }
    case "BONUS": {
      return {
        significance: "COSMETIC",
        note: `Bonus issue${a.ratio ? ` (${a.ratio})` : ""} — capital-structure action: shareholders own MORE shares of the SAME company; nothing economic changes. Watch whether affordability/liquidity improves for retail flows.`,
      };
    }
    case "SPLIT": {
      return {
        significance: "COSMETIC",
        note: `Stock split${a.ratio ? ` (${a.ratio})` : ""} — face value divided, share count rises; ownership % and value are unchanged. Usually improves lot affordability and liquidity — nothing more.`,
      };
    }
    case "DELISTING": {
      return {
        significance: "NOTABLE",
        note: `Delisting${value != null ? ` (₹${value.toLocaleString("en-IN")} cr indicated size)` : ""} — shareholders get an EXIT route (reverse book building usually sets the price). Watch the floor price vs the market price and the promoter's acceptance timeline — material for holders even without a ₹ size.`,
      };
    }
    case "NAME-CHANGE": {
      return {
        significance: "COSMETIC",
        note: `Company name change — an identity/rebranding action; nothing economic changes. Verify the new name maps to the SAME scrip code/ticker so research history stays linked.`,
      };
    }
    case "AGM": {
      return {
        significance: "COSMETIC",
        note: `AGM / EGM / board-meeting notice — routine governance event, not value news by itself. Read the agenda: resolutions approving dividends, buybacks or capital raises are the parts that matter.`,
      };
    }
    case "ACQUISITION": {
      if (ratio == null) {
        return {
          significance: "UNKNOWN",
          note: `Acquisition / M&A announced${value != null ? ` (₹${value.toLocaleString("en-IN")} cr deal size)` : ""} — value created OR destroyed depending on the price paid and how it is funded. Read the consideration, funding and strategic rationale before judging.`,
        };
      }
      if (ratio >= 0.05) {
        return {
          significance: "MATERIAL",
          note: `Acquisition of ₹${value!.toLocaleString("en-IN")} cr ≈ ${pct}% of market cap — a TRANSFORMATION-sized deal: integration risk and funding strain are now first-order questions. M&A at this size historically destroys value more often than it creates.`,
        };
      }
      if (ratio >= 0.01) {
        return {
          significance: "NOTABLE",
          note: `Acquisition of ₹${value!.toLocaleString("en-IN")} cr ≈ ${pct}% of market cap — meaningful expansion; check the multiple paid vs the target's earnings and the cash/debt split.`,
        };
      }
      return {
        significance: "COSMETIC",
        note: `Acquisition of ₹${value!.toLocaleString("en-IN")} cr ≈ ${pct}% of market cap — small deal; unlikely to move the needle either way.`,
      };
    }
    case "DIVESTMENT": {
      if (ratio == null) {
        return {
          significance: "UNKNOWN",
          note: `Divestment / stake sale announced${value != null ? ` (₹${value.toLocaleString("en-IN")} cr)` : ""} — the direction depends on the price vs the asset's worth and the USE OF PROCEEDS (debt paydown vs value-destroying diversification).`,
        };
      }
      if (ratio >= 0.05) {
        return {
          significance: "MATERIAL",
          note: `Divestment of ₹${value!.toLocaleString("en-IN")} cr ≈ ${pct}% of market cap — a major portfolio reshaping event: check whether the sold asset was earnings-accretive and what the cash will fund.`,
        };
      }
      return {
        significance: "NOTABLE",
        note: `Divestment of ₹${value!.toLocaleString("en-IN")} cr ≈ ${pct}% of market cap${a.ratio ? ` (ratio ${a.ratio})` : ""} — routine restructuring; watch the use of proceeds.`,
      };
    }
    default:
      return { significance: "UNKNOWN", note: "Unrecognised corporate action — verify against the exchange filing." };
  }
}

export interface CorporateActionStats {
  total: number;
  byKind: Record<string, number>;
  last7d: number;
}

export function computeActionStats(actions: CorporateAction[], nowMs: number): CorporateActionStats {
  const byKind: Record<string, number> = {};
  for (const a of actions) {
    byKind[a.kind] = (byKind[a.kind] ?? 0) + 1;
  }
  const cutoff = nowMs - 7 * 86_400_000;
  return {
    total: actions.length,
    byKind,
    last7d: actions.filter((a) => a.dateMs >= cutoff && a.dateMs <= nowMs).length,
  };
}
