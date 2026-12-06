import { describe, expect, test } from "bun:test";
import { parseTopRatios } from "../../src/lib/market-data/screener";

const ul = (...items: string[]) => `<ul id="top-ratios">${items.join("")}</ul>`;

const NAME = (t: string) => `<span class="name">${t} </span>`;

describe("parseTopRatios — the 52-week High/Low pair (v4.16.5)", () => {
  test("live TCS shape: nested number spans → BOTH high and low parsed", () => {

    const html = ul(
      `<li>${NAME("High / Low")}<span class="nowrap value">₹ <span class="number">3,350</span> / <span class="number">1,976</span></span></li>`,
    );
    const r = parseTopRatios(html);
    expect(r.high52).toBe(3350);
    expect(r.low52).toBe(1976);
  });

  test("Indian-grouped pair (₹ 1,23,456 / 98,765)", () => {
    const html = ul(
      `<li>${NAME("High / Low")}<span class="nowrap value">₹ <span class="number">1,23,456</span> / <span class="number">98,765</span></span></li>`,
    );
    const r = parseTopRatios(html);
    expect(r.high52).toBe(123456);
    expect(r.low52).toBe(98765);
  });

  test("flat pair without nesting (plain text cell)", () => {
    const html = ul(`<li>${NAME("High / Low")}<span class="nowrap value">3350 / 1976</span></li>`);
    const r = parseTopRatios(html);
    expect(r.high52).toBe(3350);
    expect(r.low52).toBe(1976);
  });

  test("single disclosed value in the pair → low stays honest null", () => {
    const html = ul(`<li>${NAME("High / Low")}<span class="nowrap value">₹ <span class="number">3,350</span></span></li>`);
    const r = parseTopRatios(html);
    expect(r.high52).toBe(3350);
    expect(r.low52).toBeNull();
  });
});

describe("parseTopRatios — the single-value cells (regression guard)", () => {
  test("market cap (₹ + Cr in a sibling <small>) → Cr number only", () => {
    const html = ul(
      `<li>${NAME("Market Cap")}<span class="nowrap value">₹ <span class="number">7,96,269</span> <small>Cr</small></span></li>`,
    );
    expect(parseTopRatios(html).marketCapCr).toBe(796269);
  });

  test("current price + P/E + ROCE + ROE + face value", () => {
    const html = ul(
      `<li>${NAME("Current Price")}<span class="nowrap value">₹ <span class="number">2,201</span></span></li>`,
      `<li>${NAME("Stock P/E")}<span class="nowrap value">14.8</span></li>`,
      `<li>${NAME("ROCE")}<span class="nowrap value">66.9 %</span></li>`,
      `<li>${NAME("ROE")}<span class="nowrap value">51.9 %</span></li>`,
      `<li>${NAME("Face Value")}<span class="nowrap value">₹ <span class="number">1.00</span></span></li>`,
    );
    const r = parseTopRatios(html);
    expect(r.currentPrice).toBe(2201);
    expect(r.stockPE).toBe(14.8);
    expect(r.rocePct).toBe(66.9);
    expect(r.roePct).toBe(51.9);
    expect(r.faceValue).toBe(1);
  });

  test("dividend yield with a % suffix", () => {
    const html = ul(`<li>${NAME("Dividend Yield")}<span class="nowrap value">0.55 %</span></li>`);
    expect(parseTopRatios(html).dividendYieldPct).toBe(0.55);
  });

  test("book value", () => {
    const html = ul(`<li>${NAME("Book Value")}<span class="nowrap value">₹ <span class="number">331</span></span></li>`);
    expect(parseTopRatios(html).bookValue).toBe(331);
  });

  test("empty/dash cells fabricate nothing (null, never 0)", () => {
    const html = ul(
      `<li>${NAME("Stock P/E")}<span class="nowrap value">-</span></li>`,
      `<li>${NAME("ROCE")}<span class="nowrap value"></span></li>`,
    );
    const r = parseTopRatios(html);
    expect(r.stockPE).toBeNull();
    expect(r.rocePct).toBeNull();
  });

  test("no top-ratios ul → the honest all-null strip", () => {
    const r = parseTopRatios("<html><body>nothing here</body></html>");
    expect(r.high52).toBeNull();
    expect(r.low52).toBeNull();
    expect(r.marketCapCr).toBeNull();
    expect(r.currentPrice).toBeNull();
  });
});
