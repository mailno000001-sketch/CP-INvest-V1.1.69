import { describe, expect, test } from "bun:test";
import {
  bseResultsListingUrl,
  BSE_RESULTS_MAX_PAGES,
} from "../../src/lib/market-data/bse-xbrl-results";
import { BSE_ANNOUNCEMENTS_URL } from "../../src/lib/market-data/exchange-feeds";

describe("bseResultsListingUrl — the results-category ladder", () => {
  test("page 1 is the results-category listing", () => {
    expect(bseResultsListingUrl(1)).toBe(
      "https://api.bseindia.com/BseIndiaAPI/api/AnnSubCategoryGetData/Page?pageno=1&strCat=results&strSrc=notification&strSearch=",
    );
  });
  test("the page number threads (the depth walk)", () => {
    expect(bseResultsListingUrl(2)).toContain("pageno=2");
    expect(bseResultsListingUrl(3)).toContain("pageno=3");
  });
  test("the category is results — NOT the announcements lane's all-categories -1", () => {
    expect(bseResultsListingUrl(1)).toContain("strCat=results");
    expect(bseResultsListingUrl(1)).not.toContain("strCat=-1");

    expect(BSE_ANNOUNCEMENTS_URL).toContain("strCat=-1");
  });
});

describe("the lane's own contracts", () => {
  test("the depth bound is the documented 3 pages", () => {
    expect(BSE_RESULTS_MAX_PAGES).toBe(3);
  });
});
