const ADMIN_TOKEN_ENV = "CP_INVEST_ADMIN_TOKEN";
const ADMIN_TOKEN_HEADER = "x-admin-token";

export function adminGateEnabled(): boolean {
  return (process.env[ADMIN_TOKEN_ENV] ?? "").trim().length > 0;
}

function tokensEqual(a: string, b: string): boolean {
  const n = Math.max(a.length, b.length);
  let diff = a.length === b.length ? 0 : 1;
  for (let i = 0; i < n; i++) {
    diff |= (a.charCodeAt(i) ^ b.charCodeAt(i));
  }
  return diff === 0;
}

export function adminGateOk(headers: Headers): boolean {
  const want = (process.env[ADMIN_TOKEN_ENV] ?? "").trim();
  if (!want) return true;
  const got = (headers.get(ADMIN_TOKEN_HEADER) ?? "").trim();
  return tokensEqual(want, got);
}
