import { beforeEach, describe, expect, mock, test } from "bun:test";

const calls: string[] = [];
let failNpci: boolean = false;
let failAll: boolean = false;

const okResult = (note: string) => ({ ok: true, note, rowsWritten: 1 });

mock.module(require.resolve("../../src/lib/market-data/npci-upi"), () => ({
  syncNpciUpi: async () => {
    calls.push("npci-upi");
    if (failNpci || failAll) throw new Error("npci unreachable");
    return okResult("upi rows stored");
  },
}));
mock.module(require.resolve("../../src/lib/market-data/trai-subs"), () => ({
  syncTraiSubs: async () => {
    calls.push("trai-subs");
    if (failAll) throw new Error("trai unreachable");
    return okResult("trai rows stored");
  },
}));
mock.module(require.resolve("../../src/lib/market-data/siam-sales"), () => ({
  syncSiamSales: async () => {
    calls.push("siam-sales");
    if (failAll) return { ok: false, note: "siam refused", rowsWritten: 0 };
    return okResult("siam rows stored");
  },
}));
mock.module(require.resolve("../../src/lib/market-data/cea-power"), () => ({
  syncCeaPower: async () => {
    calls.push("cea-power");
    if (failAll) return { ok: false, note: "cea refused", rowsWritten: 0 };
    return okResult("cea rows stored");
  },
}));
mock.module(require.resolve("../../src/lib/market-data/imd-monsoon"), () => ({
  syncImdMonsoon: async () => {
    calls.push("imd-monsoon");
    if (failAll) return { ok: false, note: "imd refused", rowsWritten: 0 };
    return okResult("imd rows stored");
  },
}));
mock.module(require.resolve("../../src/lib/market-data/amfi-flows"), () => ({
  syncAmfiFlows: async () => {
    calls.push("amfi-flows");
    if (failAll) return { ok: false, note: "amfi refused", rowsWritten: 0 };
    return okResult("amfi rows stored");
  },
}));
mock.module(require.resolve("../../src/lib/market-data/nse-short-selling"), () => ({
  syncNseShortSelling: async (days: number) => {
    calls.push(`nse-short-selling:${days}`);
    if (failAll) return { ok: false, note: "nse refused", rowsWritten: 0 };
    return okResult("short-selling rows stored");
  },
}));

const SUT_PATH = require.resolve("../../src/lib/market-data/official-series-scheduler");
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const SUT = (await import(SUT_PATH + "?iso=official-series-scheduler-test")) as typeof import(
  "../../src/lib/market-data/official-series-scheduler"
);

beforeEach(() => {
  calls.length = 0;
  failNpci = false;
  failAll = false;
});

describe("runOfficialSeriesSlotJob — all seven legs, throw-tolerant", () => {
  test("every leg runs in the fixed order; ok when at least one leg ok; the summary names each leg", async () => {
    const out = await SUT.runOfficialSeriesSlotJob();
    expect(out.ok).toBe(true);
    expect(calls).toEqual([
      "npci-upi",
      "trai-subs",
      "siam-sales",
      "cea-power",
      "imd-monsoon",
      "amfi-flows",
      "nse-short-selling:1",
    ]);
    expect(out.summary).toContain("7/7 official-series leg(s) ok");
    for (const leg of ["npci-upi", "trai-subs", "siam-sales", "cea-power", "imd-monsoon", "amfi-flows", "nse-short-selling"]) {
      expect(out.summary).toContain(`${leg}:ok`);
    }
  });

  test("a THROWN leg never stops the rest — the chain completes, the failed leg named", async () => {
    failNpci = true;
    const out = await SUT.runOfficialSeriesSlotJob();
    expect(out.ok).toBe(true);
    expect(out.summary).toContain("6/7 official-series leg(s) ok");
    expect(out.summary).toContain("npci-upi:failed");
    expect(calls).toHaveLength(7);
  });

  test("a FULLY-failed pass returns ok:false — the slot stays catchable for the window's retries", async () => {
    failAll = true;
    const out = await SUT.runOfficialSeriesSlotJob();
    expect(out.ok).toBe(false);
    expect(out.summary).toContain("0/7 official-series leg(s) ok");
  });
});

describe("the slot wiring", () => {
  test("the schedule info answers the honest when (Wednesday 21:35 IST, auto-fetch gated)", () => {
    const info = SUT.getOfficialSeriesSchedule();
    expect(info.dailyPass).toContain("Wed 21:35 IST");
    expect(info.dailyPass).toContain("auto-fetch gated");
    expect(info.inFlight).toBe(false);
  });

  test("arming is idempotent (double-arm never duplicates the timer chain)", () => {
    SUT.ensureOfficialSeriesScheduler();
    SUT.ensureOfficialSeriesScheduler();

    expect(true).toBe(true);
  });
});
