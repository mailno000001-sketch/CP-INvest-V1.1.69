import { describe, expect, test } from "bun:test";
import ExcelJS from "exceljs";
import { applyIndianNumberFormat } from "../../src/lib/export/export-utils";

function sheetFrom(rows: (string | number | null)[][]): ExcelJS.Worksheet {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("T");
  ws.addRows(rows);
  return ws;
}

describe("applyIndianNumberFormat — v4.16.2 year-like and whole-number cells (ExcelJS model, T8.3)", () => {
  test("year-like integers stay unformatted; whole numbers lose the forced .00; money keeps 2 decimals", () => {
    const ws = sheetFrom([
      ["Calendar year", "Revenue (₹ cr)", "Score"],
      [2024, 1234.5, 88],
      [2023, 987.65, 41],
    ]);
    applyIndianNumberFormat(ws);
    const year = ws.getRow(2).getCell(1);
    const money = ws.getRow(2).getCell(2);
    const money2 = ws.getRow(3).getCell(2);
    const score = ws.getRow(2).getCell(3);
    expect(year.numFmt).toBeUndefined();
    expect(money.numFmt).toBe("#,##,##0.00");
    expect(money2.numFmt).toBe("#,##,##0.00");
    expect(score.numFmt).toBe("#,##,##0");
    expect(ws.getRow(1).getCell(1).numFmt).toBeUndefined();
  });

  test("a pre-formatted cell is never overwritten", () => {
    const ws = sheetFrom([[5]]);
    ws.getRow(1).getCell(1).numFmt = "0.00%";
    applyIndianNumberFormat(ws);
    expect(ws.getRow(1).getCell(1).numFmt).toBe("0.00%");
  });

  test("null / string cells are never touched", () => {
    const ws = sheetFrom([
      ["—", 12, ""],
      [null, 7.25, "text"],
    ]);
    applyIndianNumberFormat(ws);
    expect(ws.getRow(1).getCell(1).numFmt).toBeUndefined();
    expect(ws.getRow(2).getCell(1).numFmt).toBeUndefined();
    expect(ws.getRow(1).getCell(2).numFmt).toBe("#,##,##0");
    expect(ws.getRow(2).getCell(2).numFmt).toBe("#,##,##0.00");
    expect(ws.getRow(1).getCell(3).numFmt).toBeUndefined();
  });
});
