import { describe, expect, test } from "bun:test";
import {
  fmtCr,
  fmtNum,
  fmtPct,
  fmtX,
  fmtPrice,
  fmtScore,
  nullNote,
  scoreTone,
  scoreBg,
  saurabhMukherjeaTone,
  severityTone,
  pctTone,
  classificationTone,
  classificationTextTone,
  isClassification,
  classificationShort,
} from "../../src/lib/format";

describe("null honesty — every formatter renders unavailable as an em-dash", () => {
  test("numbers: null and undefined are indistinguishable and never 0", () => {

    const formatters: Array<(v: number | null | undefined) => string> = [
      (v) => fmtCr(v as number | null),
      (v) => fmtNum(v as number | null),
      (v) => fmtPct(v as number | null),
      (v) => fmtX(v as number | null),
      (v) => fmtPrice(v as number | null),
      (v) => fmtScore(v as number | null),
    ];
    for (const f of formatters) {
      expect(f(null)).toBe("—");
      expect(f(undefined)).toBe("—");
    }
  });
  test("nullNote carries its default label and honours overrides", () => {
    expect(nullNote()).toBe("Data unavailable");
    expect(nullNote("Quarterly data pending")).toBe("Quarterly data pending");
  });
});

describe("fmtCr — crore formatting", () => {
  test("full form: Indian grouping + ' cr' suffix", () => {
    expect(fmtCr(4148)).toBe("₹4,148 cr");
    expect(fmtCr(0)).toBe("₹0 cr");
    expect(fmtCr(1234567)).toBe("₹12,34,567 cr");
  });
  test("compact form: lakh / k / plain bands", () => {
    expect(fmtCr(150000, { compact: true })).toBe("₹1.50L cr");
    expect(fmtCr(2500, { compact: true })).toBe("₹2.5k cr");
    expect(fmtCr(999, { compact: true })).toBe("₹999 cr");

    expect(fmtCr(100000, { compact: true })).toBe("₹1.00L cr");
    expect(fmtCr(1000, { compact: true })).toBe("₹1.0k cr");
  });
  test("compact thresholds use ABSOLUTE value (negative small caps still band correctly)", () => {
    expect(fmtCr(-150000, { compact: true })).toBe("₹-1.50L cr");
    expect(fmtCr(-2500, { compact: true })).toBe("₹-2.5k cr");
  });
});

describe("fmtNum — en-IN numbers with configurable decimals", () => {
  test("default dp=1, trailing zeros trimmed (min 0)", () => {
    expect(fmtNum(1234.56)).toBe("1,234.6");
    expect(fmtNum(1234)).toBe("1,234");
    expect(fmtNum(12.34, 2)).toBe("12.34");
    expect(fmtNum(12.345, 2)).toBe("12.35");
  });
});

describe("fmtPct — percentages", () => {
  test("unsigned by default, plus sign only when signed && v > 0", () => {
    expect(fmtPct(12.34)).toBe("12.3%");
    expect(fmtPct(12.34, 1, true)).toBe("+12.3%");
    expect(fmtPct(-12.34, 1, true)).toBe("-12.3%");
    expect(fmtPct(0, 1, true)).toBe("0.0%");
    expect(fmtPct(5.678, 2)).toBe("5.68%");
  });
});

describe("fmtX / fmtPrice / fmtScore", () => {
  test("multiples carry the × glyph", () => {
    expect(fmtX(2.5)).toBe("2.5×");
    expect(fmtX(18.25, 2)).toBe("18.25×");
  });
  test("prices are rupee-prefixed with at most 1 decimal", () => {
    expect(fmtPrice(1234.56)).toBe("₹1,234.6");
    expect(fmtPrice(500)).toBe("₹500");
  });
  test("scores round to integers", () => {
    expect(fmtScore(87.6)).toBe("88");
    expect(fmtScore(87.4)).toBe("87");
    expect(fmtScore(0)).toBe("0");
  });
});

describe("scoreTone / scoreBg — the 5-band score colour scale", () => {
  test("band boundaries: ≥85 emerald, ≥70 teal, ≥55 amber, ≥40 orange, else rose", () => {
    expect(scoreTone(85)).toContain("emerald");
    expect(scoreTone(84)).toContain("teal");
    expect(scoreTone(70)).toContain("teal");
    expect(scoreTone(69)).toContain("amber");
    expect(scoreTone(55)).toContain("amber");
    expect(scoreTone(54)).toContain("orange");
    expect(scoreTone(40)).toContain("orange");
    expect(scoreTone(39)).toContain("rose");
  });
  test("null score → neutral subtle token, not a colour guess", () => {
    expect(scoreTone(null)).toBe("text-term-subtle");
    expect(scoreTone(undefined)).toBe("text-term-subtle");
    expect(scoreBg(null)).toBe("bg-term-inset text-term-subtle");
  });
  test("every tone class pairs a light shade with a dark variant (theme-aware)", () => {
    for (const s of [90, 75, 60, 45, 20]) {
      expect(scoreTone(s)).toMatch(/dark:text-/);
      expect(scoreBg(s)).toMatch(/dark:text-/);
    }
  });
  test("palette discipline — NEVER indigo or blue", () => {
    const all = [
      ...[90, 75, 60, 45, 20].flatMap((s) => [scoreTone(s), scoreBg(s)]),
      ...["SAURABH MUKHERJEA PASS", "NEAR PASS", "FAIL", "WEIRD"].map(saurabhMukherjeaTone),
      ...["high", "medium", "low"].map(severityTone),
    ].join(" ");
    expect(all).not.toMatch(/\b(indigo|blue|sky|azure)\b/i);
  });
});

describe("saurabhMukherjeaTone — verdict chip classes", () => {
  test("PASS / NEAR PASS / FAIL map to emerald / amber / rose", () => {
    expect(saurabhMukherjeaTone("SAURABH MUKHERJEA PASS")).toContain("emerald");
    expect(saurabhMukherjeaTone("NEAR PASS")).toContain("amber");
    expect(saurabhMukherjeaTone("FAIL")).toContain("rose");
  });
  test("unknown statuses (incl. INSUFFICIENT DATA) stay neutral", () => {
    expect(saurabhMukherjeaTone("INSUFFICIENT DATA")).toContain("term-");
    expect(saurabhMukherjeaTone("")).toContain("term-");
  });
});

describe("severityTone — red-flag severity", () => {
  test("high → rose, medium → amber, anything else neutral", () => {
    expect(severityTone("high")).toContain("rose");
    expect(severityTone("medium")).toContain("amber");
    expect(severityTone("low")).toContain("term-");
    expect(severityTone("HIGH")).toContain("term-");
  });
});

describe("pctTone — direction-aware percentage colouring", () => {
  test("good=high (growth): ≥15 emerald, 0–15 amber, negative rose", () => {
    expect(pctTone(15)).toContain("emerald");
    expect(pctTone(14.9)).toContain("amber");
    expect(pctTone(0)).toContain("amber");
    expect(pctTone(-0.1)).toContain("rose");
  });
  test("good=low (D/E etc.): ≤0.3 emerald, ≤1 amber, above rose", () => {
    expect(pctTone(0.3, "low")).toContain("emerald");
    expect(pctTone(0.31, "low")).toContain("amber");
    expect(pctTone(1, "low")).toContain("amber");
    expect(pctTone(1.01, "low")).toContain("rose");
  });
  test("null → subtle (data unavailable is not a verdict)", () => {
    expect(pctTone(null)).toBe("text-term-subtle");
    expect(pctTone(null, "low")).toBe("text-term-subtle");
  });
});

const EIGHT_CLASSES = [
  "Exceptional Compounder",
  "Quality Compounder",
  "Saurabh Mukherjea Candidate",
  "Quality at Reasonable Price",
  "Value Opportunity",
  "Watchlist",
  "High Risk",
  "Insufficient Data",
] as const;

describe("classification ladder — one colour per class, everywhere", () => {
  test("all 8 engine classifications are recognised by isClassification", () => {
    for (const c of EIGHT_CLASSES) expect(isClassification(c)).toBe(true);
  });
  test("non-classification strings are NOT tinted (metric-band verdicts stay prose)", () => {
    for (const c of [
      null,
      undefined,
      "",
      "moderate valuation band",
      "near 52w low",
      "loss-making (neg P/E)",
      "QUALITY COMPOUNDER",
    ]) {
      expect(isClassification(c)).toBe(false);
    }
  });
  test("classificationTone: each class has chip classes; null/unknown neutral", () => {
    for (const c of EIGHT_CLASSES) {
      const tone = classificationTone(c);
      expect(tone).toMatch(/^border-/);
      expect(tone).toMatch(/bg-/);
      expect(tone).toMatch(/text-/);
    }
    expect(classificationTone(null)).toContain("term-");
    expect(classificationTone("some random verdict")).toContain("term-");
  });
  test("classificationTextTone: text-only variant groups consistently with the chip ladder", () => {
    expect(classificationTextTone("Exceptional Compounder")).toContain("emerald");
    expect(classificationTextTone("Value Opportunity")).toContain("emerald");
    expect(classificationTextTone("Quality Compounder")).toContain("teal");
    expect(classificationTextTone("Saurabh Mukherjea Candidate")).toContain("teal");
    expect(classificationTextTone("Quality at Reasonable Price")).toContain("teal");
    expect(classificationTextTone("Watchlist")).toContain("amber");
    expect(classificationTextTone("High Risk")).toContain("rose");
    expect(classificationTextTone("Insufficient Data")).toBe("text-term-subtle");
    expect(classificationTextTone(null)).toBe("text-term-subtle");
  });
  test("chip and text tones agree on hue family for every class", () => {
    const hue = (s: string) =>
      /emerald/.test(s) ? "emerald" : /teal/.test(s) ? "teal" : /amber/.test(s) ? "amber" : /rose/.test(s) ? "rose" : "neutral";
    for (const c of EIGHT_CLASSES) {
      expect(hue(classificationTone(c))).toBe(hue(classificationTextTone(c)));
    }
  });
  test("the ladder never uses indigo or blue", () => {
    const all = [...EIGHT_CLASSES].flatMap((c) => [classificationTone(c), classificationTextTone(c)]).join(" ");
    expect(all).not.toMatch(/\b(indigo|blue|sky|azure)\b/i);
  });
});

describe("classificationShort — compact chip labels", () => {
  test("every class has a distinct short label", () => {
    const shorts = [...EIGHT_CLASSES].map(classificationShort);
    expect(new Set(shorts).size).toBe(8);
  });
  test("specific labels are stable public contract", () => {
    expect(classificationShort("Exceptional Compounder")).toBe("EXCEPTIONAL");
    expect(classificationShort("Quality at Reasonable Price")).toBe("QRP");
    expect(classificationShort("Saurabh Mukherjea Candidate")).toBe("SM CAND");
    expect(classificationShort("Insufficient Data")).toBe("NO DATA");
  });
  test("unknown/null → em-dash (never a guess)", () => {
    expect(classificationShort(null)).toBe("—");
    expect(classificationShort("whatever")).toBe("—");
  });
});
