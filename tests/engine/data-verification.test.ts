import { describe, expect, test } from "bun:test";
import {
  parseMoneyText,
  numbersAgree,
  namesAgree,
  crosscheckQuote,
  crosscheckNumericField,
  crosscheckScreenerRatios,
  validateOrderRecord,
  valueAppearsInText,
  looksLikeOrderWinText,
  extractTextDateMs,
  type OrderRecordInput,
} from "../../src/lib/engine/data-verification";

const NOW = Date.UTC(2026, 8, 7, 12, 0, 0);
const NOW_MS = NOW;
const DAY = 86_400_000;

function order(over: Partial<OrderRecordInput> = {}): OrderRecordInput {
  return {
    title: "KPIT Technologies bags order worth ₹1,200 crore",
    snippet: "The company announced the win today.",
    companyName: "KPIT Technologies",
    valueCr: 1200,
    occurredMs: NOW_MS - 2 * DAY,
    marketCapCr: 40_000,
    clientName: null,
    clientFromTitle: null,
    nowMs: NOW_MS,
    ...over,
  };
}

describe("parseMoneyText — every unit/format the tracker meets", () => {
  test("₹ with crore and thousand separators", () => {
    const m = parseMoneyText("bags ₹ 1,200 crore order");
    expect(m.length).toBe(1);
    expect(m[0].unit).toBe("crore");
    expect(m[0].currency).toBe("INR");
    expect(m[0].valueCr).toBe(1200);
  });

  test("Rs 250 Cr shorthand", () => {
    const m = parseMoneyText("wins Rs 250 Cr contract");
    expect(m[0].valueCr).toBe(250);
  });

  test("decimals with commas — ₹1,234.56 crore", () => {
    const m = parseMoneyText("secures ₹1,234.56 crore");
    expect(m[0].valueCr).toBeCloseTo(1234.56, 6);
  });

  test("million → ×0.1 crore (INR); a USD million carries NO ₹-crore value (never an invented FX conversion)", () => {

    const usd = parseMoneyText("wins $45 million order");
    expect(usd[0].unit).toBe("million");
    expect(usd[0].currency).toBe("USD");
    expect(usd[0].valueCr).toBeNull();
    const inr = parseMoneyText("wins ₹45 million order");
    expect(inr[0].unit).toBe("million");
    expect(inr[0].currency).toBe("INR");
    expect(inr[0].valueCr).toBeCloseTo(4.5, 9);
  });

  test("billion → ×100 crore (INR)", () => {
    const m = parseMoneyText("₹1.5 billion order");
    expect(m[0].valueCr).toBeCloseTo(150, 9);
  });

  test("lakh → ÷100 crore", () => {
    const m = parseMoneyText("order worth ₹250 lakh");
    expect(m[0].valueCr).toBeCloseTo(2.5, 9);
  });

  test("bare ₹1,200 without a unit stays ambiguous (never guessed)", () => {
    const m = parseMoneyText("wins ₹1,200 order");
    expect(m.length).toBe(1);
    expect(m[0].unit).toBeNull();
    expect(m[0].valueCr).toBeNull();
  });

  test("multiple figures all captured, INR separated from USD (USD valueCr null-honest)", () => {
    const m = parseMoneyText("₹1,200 crore order, part of $5 billion program");
    const inr = m.filter((x) => x.currency === "INR");
    const usd = m.filter((x) => x.currency === "USD");
    expect(inr.length).toBe(1);
    expect(usd.length).toBe(1);
    expect(inr[0].valueCr).toBe(1200);
    expect(usd[0].valueCr).toBeNull();
  });

  test("hyphenated ₹2,700-crore form", () => {

    const m = parseMoneyText("wins ₹2,700-crore contract");
    expect(m).toHaveLength(1);
    expect(m[0].valueCr).toBe(2700);
    expect(m[0].unit).toBe("crore");
  });

  test("'5 years 1,200 crore' → no fake-Rs marker; the real crore figure IS found (v4.22.0)", () => {
    const m = parseMoneyText("5 years 1,200 crore of orders");
    expect(m.some((x) => /(?:^|\s)(?:rs|inr|usd)/i.test(x.raw))).toBe(false);
    const fig = m.find((x) => x.unit === "crore");
    expect(fig?.valueCr).toBe(1200);
    expect(fig?.currency).toBe("INR");
  });
  test("'IRB wins orders 1,200 crore' → marker-less crore figure found, no fake marker", () => {
    const m = parseMoneyText("IRB wins orders 1,200 crore");
    expect(m.some((x) => /(?:^|\s)(?:rs|inr|usd)/i.test(x.raw))).toBe(false);
    expect(m.find((x) => x.unit === "crore")?.valueCr).toBe(1200);
  });
  test("'buyers/directors' classes never act as markers — but their crore figures are real (v4.22.0)", () => {
    const a = parseMoneyText("directors approved 2,000 crore plan");
    expect(a.some((x) => /(?:^|\s)(?:rs|inr|usd)/i.test(x.raw))).toBe(false);
    expect(a.find((x) => x.unit === "crore")?.valueCr).toBe(2000);
    const b = parseMoneyText("buyers purchased 500 crore of stock");
    expect(b.find((x) => x.unit === "crore")?.valueCr).toBe(500);
  });
  test("real markers keep parsing after the boundary fix", () => {
    expect(parseMoneyText("wins Rs 250 Cr contract")[0].valueCr).toBe(250);
    expect(parseMoneyText("INR1,234.56 crore order")[0].valueCr).toBeCloseTo(1234.56, 6);
    expect(parseMoneyText("USD 12 mn fee")[0].currency).toBe("USD");
    expect(parseMoneyText("USD 12 mn fee")[0].valueCr).toBeNull();
    expect(parseMoneyText("wins $45 million order")[0].valueCr).toBeNull();
  });
  test("uppercase 'YEARS 1,200 crore' — lookbehind is case-insensitive, figure still found marker-less (v4.22.0)", () => {
    const m = parseMoneyText("5 YEARS 1,200 crore");
    expect(m.some((x) => /(?:^|\s)(?:rs|inr|usd)/i.test(x.raw))).toBe(false);
    expect(m.find((x) => x.unit === "crore")?.valueCr).toBe(1200);
  });
  test("v4.22.0: bare number with NO unit still resolves to nothing (the laundering guard holds)", () => {
    expect(parseMoneyText("5 years 1,200 of orders")).toHaveLength(0);
    expect(parseMoneyText("plan approved 2,000 by directors")).toHaveLength(0);
  });

  test("v4.14 hyphen bridge: newspaper forms cross the hyphen (the value-gate blind spot fix)", () => {

    const m = parseMoneyText("TCS board approves Rs 16,000-crore buyback");
    expect(m).toHaveLength(1);
    expect(m[0].valueCr).toBe(16000);
    expect(m[0].unit).toBe("crore");
    const m2 = parseMoneyText("₹1,200-crore order from Indian Railways");
    expect(m2[0].valueCr).toBe(1200);
  });

  test("ranges stay ambiguous: Rs 5-10 crore does not resolve to a single figure", () => {
    const m = parseMoneyText("valuations in Rs 5-10 crore range discussed");
    expect(m).toHaveLength(1);
    expect(m[0].valueCr).toBeNull();
    expect(m[0].number).toBe(5);
  });

  test("empty text → no mentions", () => {
    expect(parseMoneyText("").length).toBe(0);
    expect(parseMoneyText("no money here").length).toBe(0);
  });
});

describe("numbersAgree / namesAgree", () => {
  test("relative tolerance", () => {
    expect(numbersAgree(100, 101, 1)).toBe(true);
    expect(numbersAgree(100, 103, 1)).toBe(false);
    expect(numbersAgree(null, 100, 1)).toBe(false);
    expect(numbersAgree(1200, 1201, 1)).toBe(true);
  });

  test("names — containment and word overlap", () => {
    expect(namesAgree("KPIT Technologies", "KPIT Technologies Ltd")).toBe(true);
    expect(namesAgree("Rail Vikas Nigam", "Rail Vikas Nigam Limited")).toBe(true);
    expect(namesAgree("Siemens", "Havells")).toBe(false);
    expect(namesAgree(null, "Siemens")).toBeNull();
    expect(namesAgree("Tata Power", "Tata Motors")).toBe(false);
  });

  test("v1.7.2 — the LIVE client-agreement false rejections now AGREE", () => {

    expect(namesAgree("National Highways Authority", "NHAI")).toBe(true);
    expect(namesAgree("NTPC", "NTPC's Hydrogen")).toBe(true);
  });

  test("v1.7.2 — known Indian-organisation acronyms expand before comparing", () => {
    expect(namesAgree("NHAI", "National Highways Authority of India")).toBe(true);
    expect(namesAgree("BHEL", "Bharat Heavy Electricals")).toBe(true);
    expect(namesAgree("Indian Oil Corporation", "IOCL")).toBe(true);
    expect(namesAgree("Airports Authority of India", "AAI")).toBe(true);
  });

  test("v1.7.2 — acronym awareness stays conservative (no false agrees)", () => {
    expect(namesAgree("HAL", "Haldia Petrochemicals")).toBe(false);
    expect(namesAgree("BEL", "Bharat Dynamics")).toBe(false);
    expect(namesAgree("NTPC", "NHPC")).toBe(false);
    expect(namesAgree("Tata Power", "Tata Motors")).toBe(false);
  });
});

describe("crosscheckQuote — the implement/reject policy", () => {
  test("MATCH applies the secondary value", () => {
    const r = crosscheckQuote(
      { price: 100, marketCapCr: 10_000, week52High: 110, week52Low: 80 },
      { price: 101, marketCapCr: 10_200, week52High: 111, week52Low: 81 },
    );
    expect(r.verdict).toBe("VERIFIED");
    expect(r.accepted.price).toBe(101);
    expect(r.conflicts.length).toBe(0);
    expect(r.lagging.length).toBe(0);
  });

  test("MISMATCH keeps the primary — never silently overwritten", () => {
    const r = crosscheckQuote(
      { price: 100, marketCapCr: 10_000 },
      { price: 150, marketCapCr: 10_400 },
    );
    expect(r.verdict).toBe("CONFLICT");
    expect(r.conflicts).toContain("price");
    expect(r.accepted.price).toBe(100);
    expect(r.accepted.marketCapCr).toBe(10_400);
  });

  test("UNVERIFIED applies the only available value", () => {
    const r = crosscheckQuote({ price: 100, marketCapCr: null }, { price: null, marketCapCr: 9_500 });
    expect(r.accepted.price).toBe(100);
    expect(r.accepted.marketCapCr).toBe(9_500);
    expect(r.verdict).toBe("PARTIAL");
  });

  test("junk ₹0 quotes are treated as ABSENT — a 0 can never be written", () => {

    const r = crosscheckQuote(
      { price: 0, marketCapCr: 0, week52High: 0 },
      { price: 22.13, marketCapCr: 1_623, week52High: 35.48 },
    );

    expect(r.verdict).toBe("PARTIAL");
    expect(r.accepted.price).toBe(22.13);
    expect(r.accepted.marketCapCr).toBe(1_623);
    expect(r.accepted.week52High).toBe(35.48);
  });

  test("both null → nothing applied", () => {
    const r = crosscheckQuote({}, {});
    expect(r.accepted.price ?? null).toBeNull();
    expect(r.verdict).not.toBe("CONFLICT");
  });

  test("market cap diverging 8% while the PRICE agrees → LAG, not CONFLICT (primary kept)", () => {

    const r = crosscheckQuote(
      { price: 2574, marketCapCr: 6356, week52High: 2588 },
      { price: 2560, marketCapCr: 4502, week52High: 2588.8 },
    );
    expect(r.verdict).toBe("PARTIAL");
    expect(r.conflicts).toEqual([]);
    expect(r.lagging).toEqual(["marketCapCr"]);
    expect(r.accepted.marketCapCr).toBe(6356);
    expect(r.accepted.price).toBe(2560);
  });

  test("week52High diverging 3.7% while the PRICE agrees → LAG, not CONFLICT", () => {
    const r = crosscheckQuote(
      { price: 267, marketCapCr: 5498, week52High: 429 },
      { price: 267.3, marketCapCr: 5600, week52High: 413 },
    );
    expect(r.verdict).toBe("PARTIAL");
    expect(r.lagging).toEqual(["week52High"]);
    expect(r.accepted.week52High).toBe(429);
    expect(r.accepted.marketCapCr).toBe(5600);
  });

  test("all compared fields agree except one LAG → still PARTIAL (honest), never CONFLICT", () => {
    const r = crosscheckQuote(
      { price: 100, marketCapCr: 10_000, week52High: 110, week52Low: 80 },
      { price: 100.5, marketCapCr: 10_800, week52High: 110.5, week52Low: 80.5 },
    );
    expect(r.verdict).toBe("PARTIAL");
    expect(r.conflicts).toEqual([]);
    expect(r.lagging).toEqual(["marketCapCr"]);
    expect(r.accepted.marketCapCr).toBe(10_000);
  });

  test("market-cap divergence WITHOUT a comparable price → genuine CONFLICT (no price gate)", () => {
    const r = crosscheckQuote(
      { marketCapCr: 10_000 },
      { marketCapCr: 12_000 },
    );
    expect(r.verdict).toBe("CONFLICT");
    expect(r.conflicts).toEqual(["marketCapCr"]);
    expect(r.accepted.marketCapCr).toBe(10_000);
  });

  test("price conflicting + mcap lag is impossible — the lag REQUIRES a matched price", () => {

    const r = crosscheckQuote(
      { price: 100, marketCapCr: 10_000 },
      { price: 150, marketCapCr: 10_200 },
    );
    expect(r.verdict).toBe("CONFLICT");
    expect(r.conflicts).toContain("price");
    expect(r.lagging).toEqual([]);
  });
});

describe("crosscheckNumericField", () => {
  test("AGREE within tolerance", () => {
    const r = crosscheckNumericField(
      [
        { source: "groww", value: 18.4 },
        { source: "moneycontrol", value: 18.9 },
      ],
      25,
    );
    expect(r.verdict).toBe("AGREE");
    expect(r.sources).toBe(2);
  });

  test("CONFLICT beyond tolerance", () => {
    const r = crosscheckNumericField(
      [
        { source: "groww", value: 18 },
        { source: "et", value: 60 },
      ],
      25,
    );
    expect(r.verdict).toBe("CONFLICT");
    expect(r.spreadPct).toBeCloseTo(70, 5);
  });

  test("single value → UNVERIFIED (honest, still usable)", () => {
    const r = crosscheckNumericField([{ source: "groww", value: 18.4 }], 25);
    expect(r.verdict).toBe("UNVERIFIED");
    expect(r.consensus).toBe(18.4);
  });

  test("3-of-4 majority with ONE outlier → AGREE (the dissent is named, not a veto)", () => {

    const r = crosscheckNumericField(
      [
        { source: "groww", value: 158.38 },
        { source: "tickertape-mf", value: 158.383495 },
        { source: "et-money", value: 32591.67 },
        { source: "advisorkhoj", value: 158.38 },
      ],
      25,
    );
    expect(r.verdict).toBe("AGREE");
    expect(r.dissent).toEqual(["et-money"]);

    expect(r.consensus).toBeCloseTo(158.38, 1);
  });

  test("zero-fill outlier vs a 2-of-3 majority → AGREE (the 0 is dissent)", () => {
    const r = crosscheckNumericField(
      [
        { source: "et-money", value: 5.53 },
        { source: "advisorkhoj", value: 0 },
        { source: "groww", value: 5.6 },
      ],
      25,
    );
    expect(r.verdict).toBe("AGREE");
    expect(r.dissent).toEqual(["advisorkhoj"]);
    expect(r.consensus).toBeCloseTo(5.53, 1);
  });

  test("2-vs-2 split → CONFLICT (no strict majority, the owner's rule stands)", () => {
    const r = crosscheckNumericField(
      [
        { source: "a", value: 10 },
        { source: "b", value: 10.5 },
        { source: "c", value: 60 },
        { source: "d", value: 61 },
      ],
      25,
    );
    expect(r.verdict).toBe("CONFLICT");
  });

  test("5 sources, 2-vs-3 → the 3-cluster wins (strict majority)", () => {
    const r = crosscheckNumericField(
      [
        { source: "a", value: 100 },
        { source: "b", value: 101 },
        { source: "c", value: 99 },
        { source: "d", value: 40 },
        { source: "e", value: 41 },
      ],
      25,
    );
    expect(r.verdict).toBe("AGREE");
    expect(r.dissent).toEqual(["d", "e"]);
    expect(r.consensus).toBe(100);
  });

  test("AGREE verdicts WITHOUT dissent report no dissent array/empty", () => {
    const r = crosscheckNumericField(
      [
        { source: "a", value: 100 },
        { source: "b", value: 102 },
      ],
      25,
    );
    expect(r.verdict).toBe("AGREE");
    expect(r.dissent ?? []).toEqual([]);
    expect(r.consensus).toBe(101);
  });

  test("negative values cluster by magnitude (NAV moves −3.06 vs −3.07 vs +1.53)", () => {
    const r = crosscheckNumericField(
      [
        { source: "groww", value: -3.06 },
        { source: "tickertape-mf", value: -3.07 },
        { source: "et-money", value: 1.53 },
      ],
      25,
    );
    expect(r.verdict).toBe("AGREE");
    expect(r.dissent).toEqual(["et-money"]);
    expect(r.consensus).toBeCloseTo(-3.065, 2);
  });
});

describe("validateOrderRecord — the owner's 100%-accurate gate", () => {
  test("clean record VERIFIED, all checks pass", () => {
    const v = validateOrderRecord(order());
    expect(v.verdict).toBe("VERIFIED");
    expect(v.rejectReason).toBeNull();
    expect(v.checks.every((c) => c.pass)).toBe(true);
  });

  test("value not present in the text → REJECTED (LLM hallucination guard)", () => {
    const v = validateOrderRecord(order({ valueCr: 9999 }));
    expect(v.verdict).toBe("REJECTED");
    expect(v.rejectReason).toContain("value-in-text");
  });

  test("unit-conversion slip caught — 45 million stored as 45 crore", () => {

    const v = validateOrderRecord(
      order({
        title: "Company wins $45 million order from a global client",
        valueCr: 45,
      }),
    );
    expect(v.verdict).toBe("REJECTED");
    expect(v.rejectReason).toContain("value-in-text");
  });

  test("value from a figure in the snippet also counts (words/numbers/decimals)", () => {
    const v = validateOrderRecord(
      order({
        title: "Kellton bags order",
        snippet: "The contract is valued at ₹1,234.56 crore.",
        valueCr: 1234.56,
      }),
    );
    expect(v.verdict).toBe("VERIFIED");
  });

  test("order value vs market cap sanity — >5× mcap rejected", () => {

    const v = validateOrderRecord(
      order({ title: "KPIT bags order worth ₹3,00,000 crore", valueCr: 300_000, marketCapCr: 40_000 }),
    );
    expect(v.verdict).toBe("REJECTED");
    expect(v.rejectReason).toContain("value-sanity");
  });

  test("no ₹ figure → passes with an honest null value", () => {
    const v = validateOrderRecord(order({ valueCr: null }));
    expect(v.verdict).toBe("VERIFIED");
    const valueCheck = v.checks.find((c) => c.name === "value-in-text");
    expect(valueCheck?.detail).toContain("no ₹ value");
  });

  test("date window: 1000d old ACCEPTED (owner's 3-year order window, 2026-10-03) · 1200d old REJECTED", () => {

    const inWindow = validateOrderRecord(order({ occurredMs: NOW_MS - 1000 * DAY }));
    expect(inWindow.verdict).toBe("VERIFIED");
    expect(inWindow.checks.find((c) => c.name === "date-window")?.pass).toBe(true);

    const v = validateOrderRecord(order({ occurredMs: NOW_MS - 1200 * DAY }));
    expect(v.verdict).toBe("REJECTED");
    expect(v.rejectReason).toContain("date-window");
  });

  test("explicit text date contradicting the stored date → REJECTED", () => {
    const v = validateOrderRecord(
      order({
        title: "KPIT bags ₹1,200 crore order announced on 2026-09-05",
        occurredMs: NOW_MS - 2 * DAY,
      }),
    );

    expect(v.verdict).toBe("VERIFIED");

    const v2 = validateOrderRecord(
      order({
        title: "KPIT bags ₹1,200 crore order announced on 2026-06-01",
        occurredMs: NOW_MS - 1 * DAY,
      }),
    );
    expect(v2.verdict).toBe("REJECTED");
    expect(v2.rejectReason).toContain("date-vs-text");
  });

  test("client contradiction → REJECTED; matching client passes", () => {

    const v = validateOrderRecord(
      order({
        title: "KPIT bags ₹1,200 crore order from Indian Railways",
        clientName: "Siemens",
        clientFromTitle: "Indian Railways",
      }),
    );
    expect(v.verdict).toBe("REJECTED");
    expect(v.rejectReason).toContain("client-agreement");
    const v2 = validateOrderRecord(
      order({
        title: "KPIT bags ₹1,200 crore order from Indian Railways",
        clientName: "Indian Railways",
        clientFromTitle: "Indian Railways",
      }),
    );
    expect(v2.verdict).toBe("VERIFIED");
  });

  test("language check — no order keyword+verb → REJECTED", () => {
    const v = validateOrderRecord(order({ title: "Company quarterly results update", snippet: "PAT rose 12%" }));
    expect(v.verdict).toBe("REJECTED");
    expect(v.rejectReason).toContain("language");
  });

  test("missing company → REJECTED", () => {
    const v = validateOrderRecord(order({ companyName: "" }));
    expect(v.verdict).toBe("REJECTED");
    expect(v.rejectReason).toContain("company");
  });
});

describe("helpers", () => {
  test("looksLikeOrderWinText", () => {
    expect(looksLikeOrderWinText("KPIT bags ₹1,200 crore order")).toBe(true);
    expect(looksLikeOrderWinText("Result update: PAT rises")).toBe(false);
  });

  test("extractTextDateMs — ISO + long forms, null when absent", () => {
    expect(extractTextDateMs("announced on 2026-09-05", NOW_MS)).toBe(Date.UTC(2026, 8, 5));
    expect(extractTextDateMs("on 5 September 2026", NOW_MS)).toBe(Date.UTC(2026, 8, 5));
    expect(extractTextDateMs("September 5, 2026", NOW_MS)).toBe(Date.UTC(2026, 8, 5));
    expect(extractTextDateMs("no date here", NOW_MS)).toBeNull();
  });

  test("extractTextDateMs — impossible rolled-over dates are rejected to null (v4.16.8)", () => {

    expect(extractTextDateMs("order dated 2026-13-01", NOW_MS)).toBeNull();

    expect(extractTextDateMs("announced on 2026-02-30", NOW_MS)).toBeNull();

    expect(extractTextDateMs("announced on 2026-03-00", NOW_MS)).toBeNull();

    expect(extractTextDateMs("on 32 January 2026", NOW_MS)).toBeNull();

    expect(extractTextDateMs("announced on 2026-02-28", NOW_MS)).toBe(Date.UTC(2026, 1, 28));
  });
});

describe("valueAppearsInText — the shared ₹-value crosscheck", () => {
  test("a value really written in the text (plain crore) → pass", () => {
    const r = valueAppearsInText(1200, "KPIT bags ₹ 1,200 crore order from Indian Railways");
    expect(r.pass).toBe(true);
    expect(r.detail).toContain("matches a figure written in the text");
  });

  test("unit-aware: million / billion / lakh forms resolve to crore and pass", () => {
    expect(valueAppearsInText(450, "wins Rs 450 crore contract").pass).toBe(true);
    expect(valueAppearsInText(4.5, "wins Rs 45 million contract").pass).toBe(true);
    expect(valueAppearsInText(150, "₹1.5 billion fundraise").pass).toBe(true);
    expect(valueAppearsInText(2.5, "Rs 250 lakh purchase").pass).toBe(true);
  });

  test("hyphenated newspaper form passes the gate (the live blind-spot fix)", () => {
    expect(valueAppearsInText(16000, "TCS board approves Rs 16,000-crore buyback").pass).toBe(true);
  });

  test("v4.22.0: space-separated thousands pass the gate (the live BHEL blind-spot)", () => {

    const r = valueAppearsInText(13000, "bhel wins 13 000 crore order for power plant projects in mp");
    expect(r.pass).toBe(true);
    expect(r.detail).toContain("matches a figure written in the text");

    expect(valueAppearsInText(1234567, "deal worth ₹1 234 567 crore signed today").pass).toBe(true);

    expect(valueAppearsInText(1200, "KPIT bags ₹ 1,200 crore order from Indian Railways").pass).toBe(true);
  });

  test("v4.22.0: space-thousands does NOT invent figures (bare numbers stay ambiguous)", () => {

    const r = valueAppearsInText(13000, "firm wins 13 000 orders across states");
    expect(r.pass).toBe(false);
    expect(r.detail).toContain("none");
  });

  test("a hallucinated value that is not in the text → FAIL with the honest detail", () => {
    const r = valueAppearsInText(15000, "KPIT bags ₹ 1,500 crore order from Indian Railways");
    expect(r.pass).toBe(false);
    expect(r.detail).toContain("does NOT match any figure written in the text");
    expect(r.detail).toContain("1500");
  });

  test("a USD-only match fails — foreign-currency values are never stored as ₹ crore", () => {
    const r = valueAppearsInText(45, "wins $45 million contract");
    expect(r.pass).toBe(false);
    expect(r.detail).toContain("USD");
  });

  test("null value passes (an honestly missing value is not a wrong value)", () => {
    const r = valueAppearsInText(null, "Promoter bought shares — no value disclosed");
    expect(r.pass).toBe(true);
    expect(r.detail).toContain("nothing to verify");
  });

  test("tolerance: 1% round-trip passes, a 10% slip fails", () => {
    expect(valueAppearsInText(1010, "order worth ₹1,000 crore").pass).toBe(true);
    expect(valueAppearsInText(1100, "order worth ₹1,000 crore").pass).toBe(false);
  });

  test("no figures at all in the text → fail (unverifiable non-null value)", () => {
    const r = valueAppearsInText(10, "Promoter bought 2 lakh shares — no ₹ figure in the text");
    expect(r.pass).toBe(false);
    expect(r.detail).toContain("none");
  });
});

describe("crosscheckScreenerRatios — the L6 per-field audit (hand-derived)", () => {
  const leg = {
    screener: { stockPE: 25, currentPrice: 1000, bookValue: 400, dividendYieldPct: 1.2 },
    yahoo: { trailingPE: 26, priceToBook: 2.6, dividendYieldPct: 1.1 },
  };

  test("the agreeing strip: PE 25 vs 26 (spread 1/26 = 3.8%), P/B 1000/400 = 2.5 vs 2.6 (3.8%), DY 1.2 vs 1.1 (8.3%) — all VERIFIED", () => {
    const rows = crosscheckScreenerRatios({ ticker: "TEST", ...leg });
    expect(rows.length).toBe(3);
    for (const r of rows) {
      expect(r.verdict).toBe("VERIFIED");
      expect(r.entityKey).toBe("TEST");
      expect(r.reason).toContain("agree within tolerance");
    }
    const pe = rows.find((r) => r.field === "stockPE")!;
    expect(pe.values.screener).toBe(25);
    expect(pe.values.yahoo).toBe(26);
    expect(pe.reason).toContain("3.8");
    const pb = rows.find((r) => r.field === "priceToBook")!;
    expect(pb.values.screener).toBe(2.5);
    expect(pb.reason).toContain("3.8");
  });

  test("the conflicts: PE 25 vs 40 (37.5% > 20%), P/B 2.5 vs 4.0 (37.5% > 20%), DY 1.2 vs 2.6 (53.8% > 40%) — all PARTIAL, the screener value stays", () => {
    const rows = crosscheckScreenerRatios({
      ticker: "TEST",
      screener: leg.screener,
      yahoo: { trailingPE: 40, priceToBook: 4.0, dividendYieldPct: 2.6 },
    });
    expect(rows.length).toBe(3);
    for (const r of rows) {
      expect(r.verdict).toBe("PARTIAL");
      expect(r.reason).toContain("DISAGREE beyond tolerance");
      expect(r.reason).toContain("stays screener-sourced");
    }
    expect(rows.find((r) => r.field === "stockPE")!.reason).toContain("37.5");
    expect(rows.find((r) => r.field === "dividendYieldPct")!.reason).toContain("53.8");
  });

  test("one-sided fields produce NO rows (no log noise); a null Yahoo strip → []", () => {

    expect(
      crosscheckScreenerRatios({
        ticker: "TEST",
        screener: leg.screener,
        yahoo: { trailingPE: null, priceToBook: null, dividendYieldPct: null },
      }),
    ).toEqual([]);

    const rows = crosscheckScreenerRatios({
      ticker: "TEST",
      screener: leg.screener,
      yahoo: { trailingPE: null, priceToBook: 2.6, dividendYieldPct: 1.1 },
    });
    expect(rows.map((r) => r.field).sort()).toEqual(["dividendYieldPct", "priceToBook"]);

    expect(
      crosscheckScreenerRatios({
        ticker: "TEST",
        screener: { stockPE: null, currentPrice: 1000, bookValue: 0, dividendYieldPct: null },
        yahoo: { trailingPE: null, priceToBook: 2.6, dividendYieldPct: null },
      }),
    ).toEqual([]);
  });

  test("a sub-half-point dividend yield is SKIPPED whole (rounding noise, never a conflict)", () => {
    const rows = crosscheckScreenerRatios({
      ticker: "TEST",
      screener: { ...leg.screener, stockPE: null, bookValue: null, dividendYieldPct: 0.3 },
      yahoo: { trailingPE: null, priceToBook: null, dividendYieldPct: 0.5 },
    });
    expect(rows).toEqual([]);
  });
});
