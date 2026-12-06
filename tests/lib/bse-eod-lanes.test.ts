import { beforeEach, describe, expect, mock, test } from "bun:test";
import { zipSync, strToU8 } from "fflate";

type BseBhavRow = {
  scripCode: string;
  series: string;
  dateKey: string;
  isin: string | null;
  ticker: string | null;
  securityName: string | null;
  prevClose: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
  lastPrice: number | null;
  totalTradedQty: bigint | null;
  totalTradedValue: number | null;
  totalTrades: bigint | null;
};

type BseDelRow = {
  scripCode: string;
  dateKey: string;
  scripName: string | null;
  deliveryQty: bigint | null;
  deliveryVal: number | null;
  daysVolume: bigint | null;
  daysTurnover: number | null;
  deliveryPct: number | null;
};

let bhavRows: BseBhavRow[] = [];
let delRows: BseDelRow[] = [];
let upsertThrows = false;

let fetchResponse: { status: number; body: string } | null = null;

const fakeDb = {
  bseBhavcopyRow: {
    upsert: async (args: { where: { scripCode_series_dateKey: { scripCode: string; series: string; dateKey: string } }; create: BseBhavRow }) => {
      if (upsertThrows) throw new Error("db blip");
      const key = `${args.where.scripCode_series_dateKey.scripCode}|${args.where.scripCode_series_dateKey.series}|${args.where.scripCode_series_dateKey.dateKey}`;
      const existing = bhavRows.find(
        (r) => `${r.scripCode}|${r.series}|${r.dateKey}` === key
      );
      if (existing) Object.assign(existing, args.create);
      else bhavRows.push({ ...args.create });
      return args.create;
    },
    count: async () => bhavRows.length,
    aggregate: async () => ({
      _min: { dateKey: bhavRows.length ? bhavRows.map((r) => r.dateKey).sort()[0]! : null },
      _max: { dateKey: bhavRows.length ? bhavRows.map((r) => r.dateKey).sort().slice(-1)[0]! : null },
    }),
    groupBy: async (args: { by: string[] }) => {
      const field = args.by[0] as keyof BseBhavRow;
      return [...new Set(bhavRows.map((r) => r[field]))].map((v) => ({ [field]: v }));
    },
  },
  bseDeliveryRow: {
    upsert: async (args: { where: { scripCode_dateKey: { scripCode: string; dateKey: string } }; create: BseDelRow }) => {
      if (upsertThrows) throw new Error("db blip");
      const key = `${args.where.scripCode_dateKey.scripCode}|${args.where.scripCode_dateKey.dateKey}`;
      const existing = delRows.find((r) => `${r.scripCode}|${r.dateKey}` === key);
      if (existing) Object.assign(existing, args.create);
      else delRows.push({ ...args.create });
      return args.create;
    },
    count: async () => delRows.length,
    aggregate: async () => ({
      _min: { dateKey: delRows.length ? delRows.map((r) => r.dateKey).sort()[0]! : null },
      _max: { dateKey: delRows.length ? delRows.map((r) => r.dateKey).sort().slice(-1)[0]! : null },
    }),
    groupBy: async (args: { by: string[] }) => {
      const field = args.by[0] as keyof BseDelRow;
      return [...new Set(delRows.map((r) => r[field]))].map((v) => ({ [field]: v }));
    },
  },

  $transaction: async (ops: unknown[] | ((tx: unknown) => Promise<unknown>), _opts?: unknown) =>
    typeof ops === "function" ? ops(fakeDb) : Promise.all(ops as Promise<unknown>[]),
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const BHAV_PATH = require.resolve("../../src/lib/market-data/bse-bhavcopy");
const DEL_PATH = require.resolve("../../src/lib/market-data/bse-delivery");

beforeEach(() => {
  bhavRows = [];
  delRows = [];
  upsertThrows = false;
  fetchResponse = null;
  globalThis.fetch = (async () => {
    if (fetchResponse === null) throw new Error("NETWORK POISONED — the lanes must never reach the network unstubbed");
    return new Response(fetchResponse.body, { status: fetchResponse.status });
  }) as unknown as typeof fetch;
  if (require.cache[BHAV_PATH]) delete require.cache[BHAV_PATH];
  if (require.cache[DEL_PATH]) delete require.cache[DEL_PATH];
});

const BHAV = (await import(BHAV_PATH + "?iso=lint-clean-fresh")) as typeof import("../../src/lib/market-data/bse-bhavcopy");
const DEL = (await import(DEL_PATH + "?iso=lint-clean-fresh")) as typeof import("../../src/lib/market-data/bse-delivery");

const UDIFF_CSV = [
  "TradDt,BizDt,Sgmt,Src,FinInstrmTp,FinInstrmId,ISIN,TckrSymb,SctySrs,XpryDt,FininstrmActlXpryDt,StrkPric,OptnTp,FinInstrmNm,OpnPric,HghPric,LwPric,ClsPric,LastPric,PrvsClsgPric,UndrlygPric,SttlmPric,OpnIntrst,ChngInOpnIntrst,TtlTradgVol,TtlTrfVal,TtlNbOfTxsExctd,SsnId,NewBrdLotQty,Rmks,Rsvd1,Rsvd2,Rsvd3,Rsvd4",
  "12-Nov-2026,12-Nov-2026,CM,WWW,STK,500325,INE002A01018,RELIANCE,EQ,,,,,Reliance Industries Ltd,1290.5,1300.75,1285.2,1298.1,1298.1,1288.4,,,0,0,8500000,11033850000.5,152000,1,1,,,,",
  "12-Nov-2026,12-Nov-2026,CM,WWW,STK,532540,INE467B01017,TCS,EQ,,,,,Tata Consultancy Services Ltd,4085.0,4110.25,4070.9,4102.3,4102.3,4090.15,,,0,0,1250000,5127875000.75,42000,1,1,,,,",

  "12-Nov-2026,12-Nov-2026,CM,WWW,STK,512559,INE610A01020,,EQ,,,,,Some BSE Only Small Cap Ltd,12.4,12.85,12.1,12.7,12.7,12.35,,,0,0,350000,4452500.0,2100,1,1,,,,",

  "12-Nov-2026,12-Nov-2026,FO,WWW,FUTIDX,,26000,,,26-Nov-2026,26-Nov-2026,,,,BANKNIFTY,51000.0,51050.0,50900.0,51010.0,51010.0,50980.0,51000.0,51000.0,0,0,1000,51010000.0,500,1,25,,,,",

  "12-Nov-2026,12-Nov-2026,CM,WWW,STK,590001,INE123A45678,NEWCO,EQ,,,,,New Co Ltd,100.0,,,,,,,,,,,,,,",

  "12-Nov-2026,12-Nov-2026,CM,WWW,STK,,,,EQ,,,,,No Code Ltd,10.0,10.5,9.9,10.2,10.2,10.0,,,0,0,1000,10200.0,50,1,1,,,,",
].join("\n");

const GROSS_CSV = [
  "SCRIP CODE|SCRIP NAME|DELIVERY QTY|DELIVERY VAL|DAY'S VOLUME|DAY'S TURNOVER|DELV. PER.|DATE",
  "500325|Reliance Industries Ltd|4250000|5516500000.00|8500000|11033850000.50|50.00|12112026",
  "532540|Tata Consultancy Services Ltd|500000|2051150000.00|1250000|5127875000.75|40.00|12112026",

  "512559|Some BSE Only Small Cap Ltd|350000|4452500.00|700000|8940000.00||12112026",

  "590001|New Co Ltd|60000|612000.00|100000|1020000.00|150.00|12112026",

  "590002|Thin Co Ltd|10000|102000.00||102000.00||12112026",

  "590003|Bad Date Co Ltd|10000|102000.00|20000|204000.00|50.00|99132026",

  "|No Code Co Ltd|10000|102000.00|20000|204000.00|50.00|12112026",
].join("\n");

describe("bse-bhavcopy · parseBseBhavcopyCsv (the UDiFF equity-cash shape)", () => {
  test("equity rows parse with the exact column mapping; non-equity + bad rows are counted", () => {
    const r = BHAV.parseBseBhavcopyCsv(UDIFF_CSV);

    expect(r.lines).toBe(6);
    expect(r.rows.length).toBe(4);
    expect(r.nonEquity).toBe(1);
    expect(r.skipped).toBe(1);

    const rel = r.rows.find((x) => x.scripCode === "500325")!;
    expect(rel.series).toBe("EQ");
    expect(rel.dateKey).toBe("2026-11-12");
    expect(rel.isin).toBe("INE002A01018");
    expect(rel.ticker).toBe("RELIANCE");
    expect(rel.securityName).toBe("Reliance Industries Ltd");
    expect(rel.open).toBe(1290.5);
    expect(rel.high).toBe(1300.75);
    expect(rel.low).toBe(1285.2);
    expect(rel.close).toBe(1298.1);
    expect(rel.prevClose).toBe(1288.4);
    expect(rel.totalTradedQty).toBe(BigInt(8500000));
    expect(rel.totalTradedValue).toBeCloseTo(11033850000.5, 2);
    expect(rel.totalTrades).toBe(BigInt(152000));

    const bseOnly = r.rows.find((x) => x.scripCode === "512559")!;
    expect(bseOnly.ticker).toBeNull();
    expect(bseOnly.close).toBe(12.7);
  });

  test("blank cells are null, never 0 (the null-honesty law)", () => {
    const r = BHAV.parseBseBhavcopyCsv(UDIFF_CSV);
    const thin = r.rows.find((x) => x.scripCode === "590001")!;
    expect(thin.high).toBeNull();
    expect(thin.low).toBeNull();
    expect(thin.close).toBeNull();
    expect(thin.totalTradedQty).toBeNull();
    expect(thin.totalTrades).toBeNull();
    expect(thin.open).toBe(100.0);
  });

  test("no recognizable header → honest empties, never guessed", () => {
    const r = BHAV.parseBseBhavcopyCsv("hello,world\n1,2");
    expect(r.rows).toEqual([]);
    expect(r.note).toContain("no recognizable header");
  });

  test("empty text → honest empties", () => {
    const r = BHAV.parseBseBhavcopyCsv("");
    expect(r.rows).toEqual([]);
    expect(r.note).toContain("empty CSV text");
  });

  test("the URL builder pins the exchange's own file shape", () => {
    expect(BHAV.bseBhavcopyUrlFor("2026-11-12")).toBe(
      "https://www.bseindia.com/download/BhavCopy/Equity/BhavCopy_BSE_CM_0_0_0_20261112_F_0000.CSV"
    );
  });
});

describe("bse-bhavcopy · fetchBseBhavcopy (stubbed)", () => {
  test("the ok path upserts the equity rows (value upserts, restated days correct)", async () => {
    fetchResponse = { status: 200, body: UDIFF_CSV };
    const r = await BHAV.fetchBseBhavcopy("2026-11-12");
    expect(r.ok).toBe(true);
    expect(r.rowsSeen).toBe(4);
    expect(r.rowsWritten).toBe(4);
    expect(r.note).toContain("deterministic, zero-AI");
    expect(bhavRows.length).toBe(4);

    const restated = UDIFF_CSV.replace("1298.1,1298.1,1288.4", "1299.9,1299.9,1288.4");
    fetchResponse = { status: 200, body: restated };
    await BHAV.fetchBseBhavcopy("2026-11-12");
    expect(bhavRows.length).toBe(4);
    expect(bhavRows.find((x) => x.scripCode === "500325")!.close).toBe(1299.9);
  });

  test("the Akamai 403 wall degrades honestly (the desktop build fetches)", async () => {
    fetchResponse = { status: 403, body: "" };
    const r = await BHAV.fetchBseBhavcopy("2026-11-12");
    expect(r.ok).toBe(false);
    expect(r.rowsWritten).toBe(0);
    expect(r.note).toContain("Akamai blocks datacenter IPs");
  });

  test("a 404 is a holiday/ahead-of-publication — counted, never an error", async () => {
    fetchResponse = { status: 404, body: "" };
    const r = await BHAV.fetchBseBhavcopy("2026-11-12");
    expect(r.ok).toBe(false);
    expect(r.note).toContain("holiday or ahead of publication");
  });

  test("a persist failure degrades honestly with the partial count", async () => {
    fetchResponse = { status: 200, body: UDIFF_CSV };
    upsertThrows = true;
    const r = await BHAV.fetchBseBhavcopy("2026-11-12");
    expect(r.ok).toBe(false);
    expect(r.note).toContain("persist failed");
    expect(r.rowsSeen).toBe(4);
  });

  test("the status line reads the archive honestly (empty + populated)", async () => {
    const empty = await BHAV.getBseBhavcopyStatus();
    expect(empty.rows).toBe(0);
    expect(empty.note).toContain("empty");

    fetchResponse = { status: 200, body: UDIFF_CSV };
    await BHAV.fetchBseBhavcopy("2026-11-12");
    const st = await BHAV.getBseBhavcopyStatus();
    expect(st.rows).toBe(4);
    expect(st.days).toBe(1);
    expect(st.scrips).toBe(4);
    expect(st.firstDay).toBe("2026-11-12");
    expect(st.lastDay).toBe("2026-11-12");
  });
});

describe("bse-delivery · splitPipeLine (the file's own delimiter)", () => {
  test("plain pipe split with quote handling", () => {
    expect(DEL.splitPipeLine("a|b|c")).toEqual(["a", "b", "c"]);
    expect(DEL.splitPipeLine('a| "b|c" |d')).toEqual(["a", "b|c", "d"]);
    expect(DEL.splitPipeLine("|")).toEqual(["", ""]);
  });
});

describe("bse-delivery · parseBseGrossDateKey (the file's DDMMYYYY date cell)", () => {
  const p = DEL.parseBseGrossDateKey;
  test("DDMMYYYY (the file's own shape) + the tolerant family", () => {
    expect(p("12112026")).toBe("2026-11-12");
    expect(p("2026-11-12")).toBe("2026-11-12");
    expect(p("12/11/2026")).toBe("2026-11-12");
    expect(p("12-Nov-2026")).toBe("2026-11-12");
  });
  test("bad shapes → null (never a guessed date)", () => {
    expect(p("99132026")).toBeNull();
    expect(p("31022026")).toBeNull();
    expect(p("")).toBeNull();
    expect(p("garbage")).toBeNull();
  });
});

describe("bse-delivery · parseBseGrossDeliveryCsv (the % ladder: printed → computed → null)", () => {
  test("the printed in-band % wins; absent → the deterministic compute; out-of-band → recomputed; no volume → null", () => {
    const r = DEL.parseBseGrossDeliveryCsv(GROSS_CSV);

    expect(r.lines).toBe(7);
    expect(r.rows.length).toBe(5);
    expect(r.skipped).toBe(2);

    expect(r.computedPct).toBe(2);

    const rel = r.rows.find((x) => x.scripCode === "500325")!;
    expect(rel.deliveryQty).toBe(BigInt(4250000));
    expect(rel.deliveryPct).toBe(50.0);
    expect(rel.dateKey).toBe("2026-11-12");

    const computed = r.rows.find((x) => x.scripCode === "512559")!;
    expect(computed.deliveryPct).toBe(50);

    const recomputed = r.rows.find((x) => x.scripCode === "590001")!;
    expect(recomputed.deliveryPct).toBe(60);

    const thin = r.rows.find((x) => x.scripCode === "590002")!;
    expect(thin.deliveryPct).toBeNull();
    expect(thin.daysVolume).toBeNull();
  });

  test("no recognizable header → honest empties", () => {
    const r = DEL.parseBseGrossDeliveryCsv("a|b\n1|2");
    expect(r.rows).toEqual([]);
    expect(r.note).toContain("no recognizable header");
  });
});

describe("bse-delivery · fetchBseGrossDelivery (stubbed)", () => {
  test("the ok path unzips + parses + upserts (a real fflate ZIP round-trip)", async () => {
    const zip = zipSync({ "SCBSEALL1211.txt": strToU8(GROSS_CSV) });
    fetchResponse = {
      status: 200,
      body: Buffer.from(zip).toString("binary"),
    };

    globalThis.fetch = (async () => {
      if (fetchResponse === null) throw new Error("NETWORK POISONED");
      return new Response(new Uint8Array(zip), { status: 200 });
    }) as unknown as typeof fetch;
    const r = await DEL.fetchBseGrossDelivery("2026-11-12");
    expect(r.ok).toBe(true);
    expect(r.rowsSeen).toBe(5);
    expect(r.rowsWritten).toBe(5);
    expect(r.note).toContain("deterministic, zero-AI");
    expect(delRows.length).toBe(5);
    expect(delRows.find((x) => x.scripCode === "500325")!.deliveryPct).toBe(50.0);

    expect(DEL.bseGrossDeliveryUrlFor("2026-11-12")).toBe(
      "https://www.bseindia.com/BSEDATA/gross/2026/SCBSEALL1211.zip"
    );
  });

  test("a non-ZIP payload is rejected whole (a guessed file is stored never)", async () => {
    fetchResponse = { status: 200, body: "this is not a zip" };
    globalThis.fetch = (async () => {
      if (fetchResponse === null) throw new Error("NETWORK POISONED");
      return new Response(fetchResponse.body, { status: fetchResponse.status });
    }) as unknown as typeof fetch;
    const r = await DEL.fetchBseGrossDelivery("2026-11-12");
    expect(r.ok).toBe(false);
    expect(r.note).toContain("not a readable ZIP");
    expect(delRows.length).toBe(0);
  });

  test("the Akamai 403 wall degrades honestly; a 404 is a holiday", async () => {
    fetchResponse = { status: 403, body: "" };
    globalThis.fetch = (async () => {
      if (fetchResponse === null) throw new Error("NETWORK POISONED");
      return new Response(fetchResponse.body, { status: fetchResponse.status });
    }) as unknown as typeof fetch;
    const r403 = await DEL.fetchBseGrossDelivery("2026-11-12");
    expect(r403.ok).toBe(false);
    expect(r403.note).toContain("Akamai blocks datacenter IPs");

    fetchResponse = { status: 404, body: "" };
    const r404 = await DEL.fetchBseGrossDelivery("2026-11-12");
    expect(r404.ok).toBe(false);
    expect(r404.note).toContain("holiday or ahead of publication");
  });

  test("a persist failure degrades honestly; the status line reads the table", async () => {
    const empty = await DEL.getBseDeliveryStatus();
    expect(empty.rows).toBe(0);
    expect(empty.note).toContain("empty");

    const zip = zipSync({ "SCBSEALL1211.txt": strToU8(GROSS_CSV) });
    globalThis.fetch = (async () => new Response(new Uint8Array(zip), { status: 200 })) as unknown as typeof fetch;
    upsertThrows = true;
    const r = await DEL.fetchBseGrossDelivery("2026-11-12");
    expect(r.ok).toBe(false);
    expect(r.note).toContain("persist failed");

    upsertThrows = false;
    await DEL.fetchBseGrossDelivery("2026-11-12");
    const st = await DEL.getBseDeliveryStatus();
    expect(st.rows).toBe(5);
    expect(st.days).toBe(1);
  });
});
