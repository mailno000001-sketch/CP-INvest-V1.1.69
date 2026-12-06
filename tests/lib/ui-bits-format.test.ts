import { describe, expect, test } from "bun:test";
import { fmtSweep, fmtDay, fmtSourceDomain } from "../../src/components/terminal/ui-bits";

describe("fmtSweep — the IST sweep stamp", () => {
  test("null / undefined / invalid → the invalid fallback (default \"never\")", () => {
    expect(fmtSweep(null)).toBe("never");
    expect(fmtSweep(undefined)).toBe("never");
    expect(fmtSweep("not a date")).toBe("never");
    expect(fmtSweep("")).toBe("never");
  });

  test("custom invalid fallback preserved (alerts-bell renders \"\")", () => {
    expect(fmtSweep(null, "")).toBe("");
    expect(fmtSweep("garbage", "")).toBe("");
  });

  test("a real instant renders a 2-digit day + short month + HH:mm in IST", () => {

    const out = fmtSweep("2026-09-12T04:30:00Z");
    expect(out).toContain("12");
    expect(out).toContain("Sep");
    expect(out).toContain("10:00");
    expect(out).not.toContain("never");
  });

  test("day rolls over at the IST boundary (UTC 20:00 → next day 01:30 IST)", () => {
    const out = fmtSweep("2026-09-12T20:00:00Z");
    expect(out).toContain("13");
    expect(out).toContain("01:30");
  });
});

describe("fmtDay — the occurred-day formatter", () => {
  test("valid occurredAt → 2-digit day + short month", () => {
    expect(fmtDay("2026-09-10", "2026-09-10T04:00:00Z")).toBe("10 Sept");
  });

  test("invalid occurredAt falls back to the stored date key (never a NaN date)", () => {
    expect(fmtDay("2026-09-10", "junk")).toBe("2026-09-10");
  });
});

describe("fmtSourceDomain — the plain-source display formatter", () => {
  test("the z-ai web-search pattern collapses to the bare domain (www. stripped)", () => {
    expect(fmtSourceDomain("z-ai web search (www.moneycontrol.com)")).toBe("moneycontrol.com");
    expect(fmtSourceDomain("z-ai web search (financial-dictionary.thefreedictionary.com)")).toBe(
      "financial-dictionary.thefreedictionary.com",
    );
  });

  test("a domain without the www prefix still renders as itself", () => {
    expect(fmtSourceDomain("z-ai web search (economictimes.indiatimes.com)")).toBe("economictimes.indiatimes.com");
  });

  test("a bracketed value with no dot (a name, not a domain) falls back to the full raw string — never a bare word", () => {
    expect(fmtSourceDomain("z-ai web search (news)")).toBe("z-ai web search (news)");
  });

  test("no trailing bracket at all → the raw string is returned unchanged", () => {
    expect(fmtSourceDomain("ipo sweep (z-ai web search)")).toBe("ipo sweep (z-ai web search)");
  });
});

import { trackerSweepNote } from "../../src/components/terminal/ui-bits";

describe("trackerSweepNote — started is decided BEFORE inFlight (v4.16.4)", () => {
  test("a STARTED sweep says \"started\", even though the response also carries inFlight:true", () => {
    expect(trackerSweepNote({ started: true, inFlight: true })).toBe(
      "Sweep started in the background — the feed refreshes in seconds.",
    );
  });
  test("inFlight WITHOUT started is the honest \"already running\" note", () => {
    expect(trackerSweepNote({ started: false, inFlight: true })).toBe("A sweep is already running…");
  });
  test("rateLimited wins over both (the 20-min interval note)", () => {
    expect(trackerSweepNote({ started: false, inFlight: false, rateLimited: true })).toBe(
      "Sweep rate-limited (20-min interval) — try again in a little while.",
    );
  });
  test("an error response renders the failure with the server's reason", () => {
    expect(trackerSweepNote({ error: "sweep crashed" })).toBe("Sweep failed — sweep crashed");
  });
  test("an empty 200 (no fields) defaults to the started note — never a silent blank", () => {
    expect(trackerSweepNote({})).toBe("Sweep started in the background — the feed refreshes in seconds.");
  });
});

import { rfCiteTooltip } from "../../src/components/terminal/ui-bits";

describe("rfCiteTooltip — the book behind every cite prefix (Task 4-a)", () => {
  test("single-book cites name their book in the singular", () => {
    expect(rfCiteTooltip("CC-003/004/005")).toBe("R&F book rule — Coffee Can Investing (the protected R&F library)");
    expect(rfCiteTooltip("CS-012, CS-087")).toBe("R&F book rule — Common Stocks and Uncommon Profits (the protected R&F library)");
    expect(rfCiteTooltip("LTM-004")).toBe("R&F book rule — Let's Talk Money (the protected R&F library)");

    expect(rfCiteTooltip("STR-010")).toBe("R&F book rule — the R&F library (the protected R&F library)");
  });
  test("the surviving code families (OU/BTS/II/SA R&F) map to their books — prefix order matters before CC/CS", () => {
    expect(rfCiteTooltip("OU R&F-102")).toBe("R&F book rule — One Up on Wall Street (the protected R&F library)");
    expect(rfCiteTooltip("BTS R&F-234")).toBe("R&F book rule — Beating the Street (the protected R&F library)");
    expect(rfCiteTooltip("SA R&F-277")).toBe("R&F book rule — Security Analysis (the protected R&F library)");
    expect(rfCiteTooltip("II R&F-071")).toBe("R&F book rule — The Defensive Strength composite (the protected R&F library)");
  });
  test("a multi-book cite (\" · \"-joined) names BOTH books in the plural", () => {
    expect(rfCiteTooltip("OU R&F-102 · BTS R&F-058")).toBe(
      "R&F book rules — One Up on Wall Street + Beating the Street (the protected R&F library)",
    );
  });
  test("same-book multi-codes dedupe to one book, and an unknown prefix falls back to the library itself", () => {
    expect(rfCiteTooltip("OU R&F-009/067")).toBe("R&F book rule — One Up on Wall Street (the protected R&F library)");
    expect(rfCiteTooltip("XX-999")).toBe("R&F book rule — the R&F library (the protected R&F library)");
  });
});
