import { NextResponse } from "next/server";
import { formulaAudit, formulaAuditVerdictLine } from "@/lib/engine/formula-audit";
import { ENGINE_REGISTRY_VERSION } from "@/lib/engine/registry";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const result = formulaAudit();
    return NextResponse.json({
      allPass: result.allPass,
      formulas: result.formulas,
      passed: result.passed,
      failed: result.failed,
      enginesAudited: result.enginesAudited,
      kernel: {
        formulas: result.kernel.formulas,
        passed: result.kernel.passed,
        failed: result.kernel.failed,
      },
      engines: result.engines.map((e) => ({
        engine: e.engine,
        checks: e.checks.length,
        failed: e.checks.filter((c) => !c.pass).length,
        failures: e.checks.filter((c) => !c.pass).map((c) => ({ fn: c.fn, input: c.input, expected: c.expected, actual: c.actual })),
      })),
      verdict: formulaAuditVerdictLine(result),
      engine: "formula-audit",

      version: ENGINE_REGISTRY_VERSION,
    });
  } catch (err) {
    console.error("[api/math-audit] GET failed:", (err as Error).message);
    return NextResponse.json({ ok: false, error: (err as Error).message.slice(0, 200) }, { status: 500 });
  }
}
