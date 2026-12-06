export function decodePrismaJoinRows(
  values: unknown[],
  paramsPerRow: number,
): Array<{ name: string; dateKey: string; value: number; source: string }> {
  const rows: Array<{ name: string; dateKey: string; value: number; source: string }> = [];
  for (let i = 0; i + paramsPerRow <= values.length; i += paramsPerRow) {
    rows.push({
      name: String(values[i]),
      dateKey: String(values[i + 1]),
      value: Number(values[i + 2]),
      source: String(values[i + 3]),
    });
  }
  return rows;
}
