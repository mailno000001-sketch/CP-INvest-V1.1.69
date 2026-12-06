import { describe, expect, test } from "bun:test";
import {
  parseManagerNames,
  sweepFundManagerEvents,
  FUND_MANAGER_TRACKER_SOURCE,
  FUND_MANAGER_SWEEP_DEFAULT_LIMIT,
  FUND_MANAGER_SWEEP_MAX_LIMIT,
  type FundManagerSweepResult,
} from "../../src/lib/market-data/fund-manager-tracker";

describe("parseManagerNames — the separator shapes (pure)", () => {
  test("\"Ajay & Bhavna\" → [\"Ajay\", \"Bhavna\"] — the ampersand split (the task's \"A & B\" shorthand realised with real-length names)", () => {
    expect(parseManagerNames("Ajay & Bhavna")).toEqual(["Ajay", "Bhavna"]);
  });

  test("\"Farhan Testrishnan & Girish Testattacharya\" → both full names, sorted", () => {
    expect(parseManagerNames("Farhan Testrishnan & Girish Testattacharya")).toEqual([
      "Farhan Testrishnan",
      "Girish Testattacharya",
    ]);
  });

  test("comma-separated names split and trim", () => {
    expect(parseManagerNames("Ashish, Bhavna, Chetan")).toEqual(["Ashish", "Bhavna", "Chetan"]);
  });

  test("the standalone word \"and\" splits (case-insensitive: AND / And / and)", () => {
    expect(parseManagerNames("Ashish and Bhavna")).toEqual(["Ashish", "Bhavna"]);
    expect(parseManagerNames("Ashish AND Bhavna")).toEqual(["Ashish", "Bhavna"]);
    expect(parseManagerNames("Ashish And Bhavna")).toEqual(["Ashish", "Bhavna"]);
  });

  test("\"Ashish, Bhavna and Chetan\" — comma AND \"and\" in one string (the task's \"A,B and C\" shape, real-length names)", () => {
    expect(parseManagerNames("Ashish, Bhavna and Chetan")).toEqual(["Ashish", "Bhavna", "Chetan"]);
  });

  test("newline-separated lists split (LF and CRLF)", () => {
    expect(parseManagerNames("Farhan Testrishnan\nGirish Testattacharya")).toEqual([
      "Farhan Testrishnan",
      "Girish Testattacharya",
    ]);
    expect(parseManagerNames("Farhan Testrishnan\r\nGirish Testattacharya")).toEqual([
      "Farhan Testrishnan",
      "Girish Testattacharya",
    ]);
  });

  test("all separators mixed in one string", () => {
    expect(parseManagerNames("Ashish and Bhavna, Chetan & Devika")).toEqual(["Ashish", "Bhavna", "Chetan", "Devika"]);
  });

  test("names CONTAINING \"and\" survive — the \\b word boundary does not cut inside real names", () => {
    expect(parseManagerNames("Anand & Fernandes")).toEqual(["Anand", "Fernandes"]);
    expect(parseManagerNames("Bhandari, Anand and Fernandes")).toEqual(["Anand", "Bhandari", "Fernandes"]);
    expect(parseManagerNames("Anderson")).toEqual(["Anderson"]);
  });

  test("no separators at all → the whole string is ONE name", () => {
    expect(parseManagerNames("Farhan Testrishnan")).toEqual(["Farhan Testrishnan"]);
  });
});

describe("parseManagerNames — the noise gates (pure)", () => {
  test("the null-honesty trivials: null / undefined / \"\" / whitespace → []", () => {
    expect(parseManagerNames(null)).toEqual([]);
    expect(parseManagerNames(undefined)).toEqual([]);
    expect(parseManagerNames("")).toEqual([]);
    expect(parseManagerNames("   ")).toEqual([]);
    expect(parseManagerNames(" \n \r\n ")).toEqual([]);
  });

  test("SPEC COLLISION pinned openly: \"A & B\" → [] — 1-char fragments cannot survive the < 3-char noise gate (the gate wins over the task's hand-derived shorthand; see the module header)", () => {
    expect(parseManagerNames("A & B")).toEqual([]);
  });

  test("\"A&B\" (no spaces) → [] — the ampersand still splits; the 1-char fragments still drop", () => {
    expect(parseManagerNames("A&B")).toEqual([]);
  });

  test("\"A, B and C\" → [] — placeholder letters drop; the split shape itself is pinned above with real names", () => {
    expect(parseManagerNames("A, B and C")).toEqual([]);
  });

  test("titles and initials (< 3 chars) drop; a real name in the same string survives", () => {
    expect(parseManagerNames("Mr, R. and Farhan Testrishnan")).toEqual(["Farhan Testrishnan"]);
    expect(parseManagerNames("Dr")).toEqual([]);
  });

  test("the exact 3-char boundary survives — the gate drops SHORTER, not equal", () => {
    expect(parseManagerNames("Raj")).toEqual(["Raj"]);
  });

  test("an exactly-80-char name survives; 81 chars of garbage drops (never a guess at what it meant)", () => {
    const exactly80 = "N".repeat(80);
    const tooLong = "N".repeat(81);
    expect(parseManagerNames(exactly80)).toEqual([exactly80]);
    expect(parseManagerNames(tooLong)).toEqual([]);
  });

  test("a separator-only string (\" & , and \") → [] — no phantom names from punctuation", () => {
    expect(parseManagerNames(" & , and ")).toEqual([]);
  });
});

describe("parseManagerNames — dedupe + determinism (pure)", () => {
  test("case-insensitive dedupe keeps the FIRST casing", () => {
    expect(parseManagerNames("Rajeev & RAJEEV & rajeev")).toEqual(["Rajeev"]);
  });

  test("output is SORTED regardless of input order", () => {
    expect(parseManagerNames("Zeta & Alpha")).toEqual(["Alpha", "Zeta"]);
    expect(parseManagerNames("Chetan, Ashish and Bhavna")).toEqual(["Ashish", "Bhavna", "Chetan"]);
  });

  test("unicode names survive intact (the length gates count characters, not bytes)", () => {
    expect(parseManagerNames("Fārhān Testrishnan & Girīsh Testattacharya")).toEqual([
      "Fārhān Testrishnan",
      "Girīsh Testattacharya",
    ]);
  });
});

describe("fund-manager-tracker — the exported contract", () => {

  const sweepResultShape: FundManagerSweepResult = {
    fundsScanned: 0,
    eventsWritten: 0,
    joined: 0,
    left: 0,
    firstSeen: 0,
    skippedNoManager: 0,
    note: "",
  };

  test("FundManagerSweepResult exposes exactly the seven honest fields", () => {
    expect(Object.keys(sweepResultShape).sort()).toEqual(
      ["eventsWritten", "firstSeen", "fundsScanned", "joined", "left", "note", "skippedNoManager"].sort(),
    );
  });

  test("the sweep function is exported (db work happens inside it, never at import time)", () => {
    expect(typeof sweepFundManagerEvents).toBe("function");
  });

  test("the diff path's provenance tag is the module's own name — never a fabricated upstream source", () => {
    expect(FUND_MANAGER_TRACKER_SOURCE).toBe("mutual-fund-tracker-diff");
  });

  test("the default sweep limit is 500 funds (oldest-created first), capped at 5000", () => {
    expect(FUND_MANAGER_SWEEP_DEFAULT_LIMIT).toBe(500);
    expect(FUND_MANAGER_SWEEP_MAX_LIMIT).toBe(5000);
  });
});
