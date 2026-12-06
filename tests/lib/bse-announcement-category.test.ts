import { describe, expect, test } from "bun:test";
import { mapBseCategory } from "../../src/lib/market-data/data-actions-service";

describe("mapBseCategory — the AGM/EGM voting branch (lane 1)", () => {
  test("the BSE attachment names that carry the governance signal all file to \"voting\"", () => {
    expect(mapBseCategory("AGM/EGM")).toBe("voting");
    expect(mapBseCategory("Outcome of AGM/EGM")).toBe("voting");
    expect(mapBseCategory("Voting Results")).toBe("voting");
    expect(mapBseCategory("E-voting")).toBe("voting");
    expect(mapBseCategory("Postal Ballot")).toBe("voting");
    expect(mapBseCategory("Outcome of Postal Ballot")).toBe("voting");

    expect(mapBseCategory("agm/egm")).toBe("voting");
    expect(mapBseCategory("VOTING RESULTS")).toBe("voting");
  });

  test("THE ORDERING PIN: \"Voting Results\" contains \"result\" — the voting branch MUST fire first (a mis-filed governance row is a lost signal)", () => {
    expect(mapBseCategory("Voting Results")).not.toBe("result");
  });

  test("the pre-existing branches keep their exact mapping (byte-identical for every non-voting name)", () => {
    expect(mapBseCategory("Result")).toBe("result");
    expect(mapBseCategory("Financial Result")).toBe("result");
    expect(mapBseCategory("Order")).toBe("order");
    expect(mapBseCategory("Insider Trading / SAST")).toBe("insider");
    expect(mapBseCategory("Corp. Action")).toBe("corporate-action");
    expect(mapBseCategory("New Listing")).toBe("ipo");
    expect(mapBseCategory("Board Meeting")).toBe("regulatory");
    expect(mapBseCategory("")).toBe("regulatory");
    expect(mapBseCategory(null)).toBe("regulatory");
  });
});
