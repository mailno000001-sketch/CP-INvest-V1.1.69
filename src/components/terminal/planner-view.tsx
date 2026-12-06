"use client";

import * as React from "react";
import { sipFutureValue, sipForGoal, doublingTimeYears, realReturnPct, cagr } from "@/lib/engine/math";
import { lumpsumFV, sipInvested } from "@/lib/engine/planner-math";
import { SectionCard, Stat, Badge, NumField, parseNum, TEAL_STAT, EMERALD_STAT, ROSE_STAT } from "./ui-bits";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { fmtPct, fmtNum, fmtX } from "@/lib/format";
import { Calculator, PiggyBank, FlaskConical, AlertCircle, Target } from "lucide-react";
import { ViewHeader } from "./view-header";

function fmtINR(v: number): string {
  return `₹${Math.round(v).toLocaleString("en-IN")}`;
}

function fmtINRCompact(v: number): string {
  const abs = Math.abs(v);
  if (abs >= 1e7) return `₹${(v / 1e7).toFixed(2)} cr`;
  if (abs >= 1e5) return `₹${(v / 1e5).toFixed(2)} L`;
  if (abs >= 1e3) return `₹${(v / 1e3).toFixed(1)}k`;
  return `₹${v.toFixed(0)}`;
}

function steppedInvested(monthly: number, years: number, stepUpPct: number): number | null {
  if (monthly <= 0 || years <= 0) return null;
  const n = Math.round(years * 12);
  let total = 0;
  for (let m = 0; m < n; m++) total += monthly * Math.pow(1 + stepUpPct / 100, Math.floor(m / 12));
  return total;
}

const TRIGGER_BASE =
  "h-8 flex-none gap-2 whitespace-nowrap rounded-none border-x-0 border-t-0 border-b-2 border-transparent px-3 text-13 font-semibold text-term-subtle transition-colors hover:text-term-fg dark:text-term-subtle data-[state=active]:bg-term-surface data-[state=active]:shadow-none dark:data-[state=active]:bg-term-surface";

interface SipState {
  monthly: string;
  ret: string;
  years: string;
  stepUp: string;
  infl: string;
}
interface GoalState {
  target: string;
  years: string;
  ret: string;
}
interface WhatIfState {
  principal: string;
  ret: string;
  years: string;
  infl: string;
}

export function PlannerView() {

  const [sip, setSip] = React.useState<SipState>({ monthly: "10000", ret: "22", years: "30", stepUp: "10", infl: "6" });
  const [goal, setGoal] = React.useState<GoalState>({ target: "5000000000", years: "30", ret: "22" });
  const [whatif, setWhatIf] = React.useState<WhatIfState>({ principal: "5000000", ret: "22", years: "30", infl: "6" });

  const setSipField = (key: keyof SipState, v: string) => setSip((prev) => ({ ...prev, [key]: v }));
  const setGoalField = (key: keyof GoalState, v: string) => setGoal((prev) => ({ ...prev, [key]: v }));
  const setWhatIfField = (key: keyof WhatIfState, v: string) => setWhatIf((prev) => ({ ...prev, [key]: v }));

  const sipCalc = React.useMemo(() => {
    const m = parseNum(sip.monthly);
    const r = parseNum(sip.ret);
    const y = parseNum(sip.years);
    const step = parseNum(sip.stepUp);
    const infl = parseNum(sip.infl);

    const errMonthly = m === null ? "Enter the monthly SIP amount." : m <= 0 ? "Monthly SIP must be above ₹0." : null;
    const errRet =
      r === null
        ? "Enter the expected annual return."
        : r <= -100
          ? "Rate must be above −100%."
          : r > 50
            ? "Above 50%/yr is an extraordinary assumption — enter a defensible long-run rate."
            : null;
    const errYears = y === null ? "Enter the investment period." : y <= 0 ? "Years must be above 0." : y > 50 ? "Keep the horizon within 50 years." : null;
    const errStep =
      step === null && sip.stepUp.trim() !== ""
        ? "Step-up must be a number."
        : step !== null && (step < 0 || step > 25)
          ? "Step-up must be between 0% and 25% per year."
          : null;
    const errInfl =
      infl === null
        ? "Enter an inflation assumption (use 0 to see the nominal value)."
        : infl < 0 || infl > 25
          ? "Inflation must be between 0% and 25%."
          : null;

    const ok = m !== null && r !== null && y !== null && !errMonthly && !errRet && !errYears && !errStep && !errInfl;
    if (!ok || m === null || r === null || y === null) {
      return { errMonthly, errRet, errYears, errStep, errInfl, values: null };
    }

    const stepUp = step !== null && step > 0 ? step : 0;
    const inflV = infl !== null ? infl : 0;
    const fv = sipFutureValue(m, r, y, stepUp > 0 ? stepUp : undefined);
    const fvFlat = stepUp > 0 ? sipFutureValue(m, r, y) : null;
    const invested = stepUp > 0 ? steppedInvested(m, y, stepUp) : sipInvested(m, y);
    const gained = fv !== null && invested !== null ? fv - invested : null;
    const multiple = fv !== null && invested !== null && invested > 0 ? fv / invested : null;
    const realFv = fv !== null ? fv / Math.pow(1 + inflV / 100, y) : null;
    const realRate = realReturnPct(r, inflV);
    const dbl = doublingTimeYears(r);
    return { errMonthly, errRet, errYears, errStep, errInfl, values: { m, r, y, stepUp, inflV, fv, fvFlat, invested, gained, multiple, realFv, realRate, dbl } };
  }, [sip]);

  const goalCalc = React.useMemo(() => {
    const t = parseNum(goal.target);
    const y = parseNum(goal.years);
    const r = parseNum(goal.ret);

    const errTarget = t === null ? "Enter the target corpus." : t <= 0 ? "Target corpus must be above ₹0." : null;
    const errYears = y === null ? "Enter the time horizon." : y <= 0 ? "Years must be above 0." : y > 50 ? "Keep the horizon within 50 years." : null;
    const errRet =
      r === null
        ? "Enter the expected annual return."
        : r <= -100
          ? "Rate must be above −100%."
          : r > 50
            ? "Above 50%/yr is an extraordinary assumption — enter a defensible long-run rate."
            : null;

    const ok = t !== null && y !== null && r !== null && !errTarget && !errYears && !errRet;
    if (!ok || t === null || y === null || r === null) return { errTarget, errYears, errRet, values: null };

    const monthly = sipForGoal(t, r, y);
    const invested = monthly !== null ? sipInvested(monthly, y) : null;
    const growth = monthly !== null && invested !== null ? t - invested : null;
    return { errTarget, errYears, errRet, values: { monthly, invested, growth, target: t } };
  }, [goal]);

  const whatifCalc = React.useMemo(() => {
    const p = parseNum(whatif.principal);
    const r = parseNum(whatif.ret);
    const y = parseNum(whatif.years);
    const infl = parseNum(whatif.infl);

    const errP = p === null ? "Enter the lumpsum amount." : p <= 0 ? "Lumpsum must be above ₹0." : null;
    const errRet =
      r === null
        ? "Enter the annual return."
        : r <= -100
          ? "Rate must be above −100%."
          : r > 50
            ? "Above 50%/yr is an extraordinary assumption — enter a defensible long-run rate."
            : null;
    const errYears = y === null ? "Enter the holding period." : y < 0 ? "Years cannot be negative." : y > 50 ? "Keep the horizon within 50 years." : null;
    const errInfl =
      infl === null
        ? "Enter an inflation assumption (use 0 to see the nominal value)."
        : infl < 0 || infl > 25
          ? "Inflation must be between 0% and 25%."
          : null;

    const ok = p !== null && r !== null && y !== null && !errP && !errRet && !errYears && !errInfl;
    if (!ok || p === null || r === null || y === null) {
      return { errP, errRet, errYears, errInfl, values: null };
    }

    const inflV = infl !== null ? infl : 0;
    const fv = lumpsumFV(p, r, y);
    const multiple = fv !== null ? fv / p : null;
    const cagrCheck = fv !== null ? cagr(p, fv, y) : null;
    const cagrMatches = cagrCheck !== null && r !== null ? Math.abs(cagrCheck - r) < 0.05 : false;
    const realFv = fv !== null ? fv / Math.pow(1 + inflV / 100, y) : null;
    const realRate = realReturnPct(r, inflV);
    const dbl = doublingTimeYears(r);
    const growth = fv !== null ? fv - p : null;
    return { errP, errRet, errYears, errInfl, values: { p, r, y, inflV, fv, multiple, cagrCheck, cagrMatches, realFv, realRate, dbl, growth } };
  }, [whatif]);

  return (
    <div className="space-y-4">
      <ViewHeader
        icon={<Calculator className="h-5 w-5 text-teal-600 dark:text-teal-400" />}
        plain="Plain-number planning: what a monthly SIP grows to, what to save for a goal, what one deposit becomes."
        title="Planner"
        subtitle="SIP & goal planning · what-if compounding — every number is arithmetic on YOUR assumptions, never a forecast."
        help="Savings calculators: SIP compounding with optional annual step-ups, goal-to-SIP inversion, inflation-adjusted values, and lumpsum what-if compounding. Everything runs client-side on the same audited math kernel the engines use. Every output is a model estimate from the assumptions you type — not a prediction and not advice. The fixed-risk position sizer now lives in the Portfolio view, beside your holdings. There is no F&O / options math here: this is savings planning only."
        actions={
          <Badge className="border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-13 font-semibold">
            Model estimate — not advice
          </Badge>
        }
      />

      <Tabs defaultValue="sip" className="gap-0">
        <TabsList className="h-auto w-full justify-start gap-1 overflow-x-auto rounded-none border-b border-term-border bg-term-inset/40 p-0 px-1 sm:px-2">
          <TabsTrigger value="sip" className={cn(TRIGGER_BASE, "data-[state=active]:border-b-teal-600 dark:data-[state=active]:border-b-teal-400 data-[state=active]:text-teal-700 dark:data-[state=active]:text-teal-300")}>
            <PiggyBank className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />
            <span className="hidden sm:inline">SIP &amp; goal planner</span>
            <span className="sm:hidden">SIP &amp; goal</span>
          </TabsTrigger>
          <TabsTrigger value="whatif" className={cn(TRIGGER_BASE, "data-[state=active]:border-b-emerald-600 dark:data-[state=active]:border-b-emerald-400 data-[state=active]:text-emerald-700 dark:data-[state=active]:text-emerald-300")}>
            <FlaskConical className="h-4 w-4 text-emerald-700 dark:text-emerald-300" aria-hidden />
            <span className="hidden sm:inline">What-if compounding</span>
            <span className="sm:hidden">What-if</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="sip" className="space-y-4 pt-4">
          <SectionCard
            num={1}
            title="SIP growth"
            subtitle="Monthly compounding on the entered rate — deposits at the start of each month (annuity-due), optional annual step-up"
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <NumField
                label="Monthly SIP"
                suffix="₹"
                value={sip.monthly}
                onChange={(v) => setSipField("monthly", v)}
                error={sipCalc.errMonthly}
              />
              <NumField
                label="Expected annual return"
                suffix="%/yr"
                value={sip.ret}
                onChange={(v) => setSipField("ret", v)}
                error={sipCalc.errRet}
                hint="long-run equity expectation, not a promise"
              />
              <NumField label="Years" suffix="yrs" value={sip.years} onChange={(v) => setSipField("years", v)} error={sipCalc.errYears} />
              <NumField
                label="Annual step-up (optional)"
                suffix="%/yr"
                value={sip.stepUp}
                onChange={(v) => setSipField("stepUp", v)}
                error={sipCalc.errStep}
                hint="0 = constant instalments; deposits grow each year"
              />
              <NumField
                label="Inflation"
                suffix="%/yr"
                value={sip.infl}
                onChange={(v) => setSipField("infl", v)}
                error={sipCalc.errInfl}
                hint="for the real (today's-₹) value line"
              />
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              <Stat
                className="border-teal-500/40 bg-teal-500/10"
                label="Future value"
                value={sipCalc.values?.fv != null ? fmtINRCompact(sipCalc.values.fv) : "—"}
                sub={
                  sipCalc.values?.fv != null
                    ? sipCalc.values.stepUp > 0 && sipCalc.values.fvFlat != null
                      ? `with step-up · ${fmtINR(sipCalc.values.fv)}`
                      : fmtINR(sipCalc.values.fv)
                    : "enter valid inputs"
                }
                tone={TEAL_STAT}
              />
              {sipCalc.values && sipCalc.values.stepUp > 0 && (
                <Stat
                  label="Same SIP, no step-up"
                  value={sipCalc.values.fvFlat != null ? fmtINRCompact(sipCalc.values.fvFlat) : "—"}
                  sub={sipCalc.values.fvFlat != null ? fmtINR(sipCalc.values.fvFlat) : undefined}
                />
              )}
              <Stat
                label="Total invested"
                value={sipCalc.values?.invested != null ? fmtINRCompact(sipCalc.values.invested) : "—"}
                sub={
                  sipCalc.values?.invested != null
                    ? `${fmtINR(sipCalc.values.invested)}${sipCalc.values.stepUp > 0 ? " · deposits stepped up" : ""}`
                    : undefined
                }
              />
              <Stat
                label="Wealth gained"
                value={sipCalc.values?.gained != null ? fmtINRCompact(sipCalc.values.gained) : "—"}
                sub={
                  sipCalc.values?.multiple != null
                    ? `${fmtX(sipCalc.values.multiple, 2)} your invested amount`
                    : "compounding minus deposits"
                }
                tone={sipCalc.values?.gained == null ? undefined : sipCalc.values.gained >= 0 ? EMERALD_STAT : ROSE_STAT}
              />
              <Stat
                label="Real value (today's ₹)"
                value={sipCalc.values?.realFv != null ? fmtINRCompact(sipCalc.values.realFv) : "—"}
                sub={
                  sipCalc.values?.realFv != null
                    ? `${fmtINR(sipCalc.values.realFv)} · real rate ${fmtPct(sipCalc.values.realRate, 1)}/yr`
                    : undefined
                }
              />
              <div
                className="contents"
                title="Doubling time = ln(2) / ln(1 + r) — the classic log formula for how many years money takes to double; needs a positive rate"
              >
                <Stat
                  label="Doubling time"
                  value={sipCalc.values?.dbl != null ? `${fmtNum(sipCalc.values.dbl, 1)} yrs` : "—"}
                  sub={sipCalc.values?.dbl != null ? "years for the money to double at this rate" : "rate must be positive"}
                />
              </div>
            </div>

            <div className="mt-3 flex items-start gap-2 text-13 leading-relaxed text-amber-700/90 dark:text-amber-300/90">
              <AlertCircle className="mt-1 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden />
              <span>
                <span className="font-semibold">Model estimate — assumes smooth monthly compounding at the entered rate; real markets do not move smoothly.</span>{" "}
                <details className="mt-1 inline">
                  <summary className="cursor-pointer select-none rounded-sm text-12 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">What this ignores</summary>
                  <span className="mt-1 block">Sequence risk (good and bad years arriving in an unlucky order), missed instalments, taxes and exit loads are all outside this arithmetic.</span>
                </details>
              </span>
            </div>
          </SectionCard>

          <SectionCard
            num={2}
            title="Goal mode"
            subtitle="Work backwards: the target corpus and horizon decide the monthly instalment"
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <NumField label="Target corpus" suffix="₹" value={goal.target} onChange={(v) => setGoalField("target", v)} error={goalCalc.errTarget} />
              <NumField label="Years to goal" suffix="yrs" value={goal.years} onChange={(v) => setGoalField("years", v)} error={goalCalc.errYears} />
              <NumField
                label="Expected annual return"
                suffix="%/yr"
                value={goal.ret}
                onChange={(v) => setGoalField("ret", v)}
                error={goalCalc.errRet}
                hint="same monthly-compounding assumption as above"
              />
            </div>

            {goalCalc.values ? (
              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
                <Stat
                  className="border-teal-500/40 bg-teal-500/10"
                  label="Required monthly SIP"
                  value={goalCalc.values.monthly != null ? fmtINRCompact(goalCalc.values.monthly) : "—"}
                  sub={goalCalc.values.monthly != null ? fmtINR(goalCalc.values.monthly) : "unreachable at these inputs"}
                  tone={TEAL_STAT}
                />
                <Stat
                  label="Total you invest"
                  value={goalCalc.values.invested != null ? fmtINRCompact(goalCalc.values.invested) : "—"}
                  sub={goalCalc.values.invested != null ? fmtINR(goalCalc.values.invested) : undefined}
                />
                <Stat
                  label="Growth does the rest"
                  value={goalCalc.values.growth != null ? fmtINRCompact(goalCalc.values.growth) : "—"}
                  sub={
                    goalCalc.values.invested != null && goalCalc.values.invested > 0
                      ? `${fmtPct(((goalCalc.values.growth ?? 0) / goalCalc.values.target) * 100, 0)} of the corpus`
                      : undefined
                  }
                  tone={EMERALD_STAT}
                />
              </div>
            ) : (
              <p className="mt-4 text-13 text-term-faint">Fix the inputs above — the required instalment is computed only from valid assumptions.</p>
            )}

            <p className="mt-3 flex items-start gap-2 text-13 leading-relaxed text-term-faint">
              <Target className="mt-1 h-4 w-4 shrink-0 text-teal-700 dark:text-teal-300" aria-hidden />
              <span>
                The required SIP is the constant instalment (no step-up) that compounds at the entered rate with no missed
                months. A step-up plan would start lower and rise — the number shown is the honest flat baseline.
              </span>
            </p>
          </SectionCard>

          <SectionCard
            title="The three ways to fund it — side by side"
            subtitle="Same rate, same horizon: a flat monthly SIP, the same SIP with your step-up, and the same yearly total deposited once a year"
          >
            {(() => {
              const m = parseNum(sip.monthly);
              const r = parseNum(sip.ret);
              const y = parseNum(sip.years);
              const step = parseNum(sip.stepUp) ?? 0;
              const infl = parseNum(sip.infl) ?? 0;
              if (m == null || r == null || y == null || m <= 0 || y <= 0 || r <= -100) {
                return <p className="text-13 text-term-faint">Fix the inputs above — the comparison computes only from valid assumptions.</p>;
              }
              const fvFlat = sipFutureValue(m, r, y) ?? 0;
              const fvStep = sipFutureValue(m, r, y, step) ?? 0;

              const yearly = m * 12;
              let fvAnnual = 0;
              for (let k = 0; k < Math.floor(y); k++) fvAnnual += yearly * Math.pow(1 + r / 100, y - k);
              const defl = Math.pow(1 + infl / 100, y);
              const fmtReal = (fv: number) => (infl > 0 ? fmtINRCompact(fv / defl) : "— (inflation 0)");
              const rows: Array<{ name: string; how: string; invested: number; fv: number; real: string }> = [
                { name: "Monthly SIP — flat", how: `${fmtINR(m)}/mo, never rising`, invested: m * 12 * y, fv: fvFlat, real: fmtReal(fvFlat) },
                { name: `Monthly SIP + ${step}% step-up`, how: `starts ${fmtINR(m)}/mo, rises each year`, invested: (() => { let t = 0; let cur = m; for (let k = 0; k < Math.floor(y); k++) { t += cur * 12; cur *= 1 + step / 100; } return t; })(), fv: fvStep, real: fmtReal(fvStep) },
                { name: "Yearly deposit — same total", how: `${fmtINR(yearly)} once a year, year-start`, invested: yearly * Math.floor(y), fv: fvAnnual, real: fmtReal(fvAnnual) },
              ];
              const best = Math.max(fvFlat, fvStep, fvAnnual);
              return (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-140 text-left text-13">
                    <thead>
                      <tr className="border-b border-term-border text-12 text-term-faint">
                        <th className="py-3 pr-3 font-medium">Strategy</th>
                        <th className="py-3 pr-3 font-medium">How it works</th>
                        <th className="py-3 pr-3 text-right font-medium">You invest</th>
                        <th className="py-3 pr-3 text-right font-medium">Future value</th>
                        <th className="py-3 text-right font-medium" title={`What the corpus buys in today's money at ${infl}% inflation`}>Real value (today's ₹)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-term-border/60">
                      {rows.map((row) => (
                        <tr key={row.name}>
                          <td className="py-3 pr-3 font-medium text-term-fg">{row.name}</td>
                          <td className="py-3 pr-3 text-term-faint">{row.how}</td>
                          <td className="py-3 pr-3 text-right font-mono tabular-nums text-term-muted">{fmtINRCompact(row.invested)}</td>
                          <td className={cn("py-3 pr-3 text-right font-mono font-semibold tabular-nums", row.fv === best ? "text-teal-700 dark:text-teal-300" : "text-term-fg")}>
                            {fmtINRCompact(row.fv)}
                          </td>
                          <td className="py-3 text-right font-mono tabular-nums text-term-subtle">{row.real}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="mt-2 text-12 leading-snug text-term-faint">
                    Monthly instalments compound monthly (the kernel&apos;s sipFutureValue); the yearly row deposits the same
                    total at each year&apos;s start. The step-up row invests MORE over the years — its higher future value is
                    bought with higher deposits, not a better rate. Real value divides by (1+inflation)^years.
                  </p>
                </div>
              );
            })()}
          </SectionCard>
        </TabsContent>

        <TabsContent value="whatif" className="space-y-4 pt-4">
          <SectionCard
            title="What-if · lumpsum compounding"
            subtitle="One deposit, geometric growth, your rate — the purest compounding arithmetic there is"
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <NumField label="Lumpsum" suffix="₹" value={whatif.principal} onChange={(v) => setWhatIfField("principal", v)} error={whatifCalc.errP} />
              <NumField label="Annual return" suffix="%/yr" value={whatif.ret} onChange={(v) => setWhatIfField("ret", v)} error={whatifCalc.errRet} />
              <NumField label="Years" suffix="yrs" value={whatif.years} onChange={(v) => setWhatIfField("years", v)} error={whatifCalc.errYears} />
              <NumField
                label="Inflation"
                suffix="%/yr"
                value={whatif.infl}
                onChange={(v) => setWhatIfField("infl", v)}
                error={whatifCalc.errInfl}
                hint="for the real (today's-₹) value"
              />
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              <Stat
                className="border-emerald-500/40 bg-emerald-500/10"
                label="Future value"
                value={whatifCalc.values?.fv != null ? fmtINRCompact(whatifCalc.values.fv) : "—"}
                sub={whatifCalc.values?.fv != null ? fmtINR(whatifCalc.values.fv) : "enter valid inputs"}
                tone={EMERALD_STAT}
              />
              <Stat
                label="Multiple"
                value={whatifCalc.values?.multiple != null ? fmtX(whatifCalc.values.multiple, 2) : "—"}
                sub="FV ÷ principal"
              />
              <Stat
                label="CAGR (verified)"
                value={whatifCalc.values?.cagrCheck != null ? fmtPct(whatifCalc.values.cagrCheck, 1) : "—"}
                sub={
                  whatifCalc.values?.cagrCheck != null
                    ? whatifCalc.values.cagrMatches
                      ? "independent CAGR formula cross-check — matches the entered rate"
                      : "independent CAGR formula cross-check — differs from the entered rate"
                    : undefined
                }
                tone={whatifCalc.values?.cagrMatches ? TEAL_STAT : undefined}
              />
              <Stat
                label="Real value (today's ₹)"
                value={whatifCalc.values?.realFv != null ? fmtINRCompact(whatifCalc.values.realFv) : "—"}
                sub={
                  whatifCalc.values?.realFv != null
                    ? `${fmtINR(whatifCalc.values.realFv)} · real rate ${fmtPct(whatifCalc.values.realRate, 1)}/yr`
                    : undefined
                }
              />
              <div
                className="contents"
                title="Doubling time = ln(2) / ln(1 + r) — the classic log formula for how many years money takes to double; needs a positive rate"
              >
                <Stat
                  label="Doubling time"
                  value={whatifCalc.values?.dbl != null ? `${fmtNum(whatifCalc.values.dbl, 1)} yrs` : "—"}
                  sub={whatifCalc.values?.dbl != null ? "years for the money to double at this rate" : "rate must be positive"}
                />
              </div>
            </div>

            {whatifCalc.values && whatifCalc.values.fv != null && whatifCalc.values.fv >= whatifCalc.values.p && whatifCalc.values.fv > 0 && (
              <div className="mt-4">
                <p className="mb-2 text-13 font-medium text-term-faint">
                  Corpus split — what you put in vs what compounding added
                </p>
                <div
                  className="flex h-7 w-full overflow-hidden rounded-md border border-term-border"
                  role="img"
                  aria-label={`Corpus split: principal ${fmtINR(whatifCalc.values.p)}, compounding ${fmtINR(whatifCalc.values.growth ?? 0)}`}
                >
                  <div
                    className="bg-teal-600/70 dark:bg-teal-500/60"
                    style={{ width: `${(whatifCalc.values.p / whatifCalc.values.fv) * 100}%` }}
                    title={`Principal ${fmtINR(whatifCalc.values.p)} (${((whatifCalc.values.p / whatifCalc.values.fv) * 100).toFixed(1)}%)`}
                  />
                  <div
                    className="bg-emerald-600/70 dark:bg-emerald-500/60"
                    style={{ width: `${((whatifCalc.values.fv - whatifCalc.values.p) / whatifCalc.values.fv) * 100}%` }}
                    title={`Compounding ${fmtINR(whatifCalc.values.growth ?? 0)} (${(((whatifCalc.values.fv - whatifCalc.values.p) / whatifCalc.values.fv) * 100).toFixed(1)}%)`}
                  />
                </div>
                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-13 text-term-faint">
                  <span className="flex items-center gap-2">
                    <span className="h-3 w-3 rounded-sm bg-teal-600/70 dark:bg-teal-500/60" aria-hidden />
                    principal {fmtINR(whatifCalc.values.p)} ({((whatifCalc.values.p / whatifCalc.values.fv) * 100).toFixed(1)}%)
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="h-3 w-3 rounded-sm bg-emerald-600/70 dark:bg-emerald-500/60" aria-hidden />
                    compounding {fmtINR(whatifCalc.values.growth ?? 0)} (
                    {(((whatifCalc.values.fv - whatifCalc.values.p) / whatifCalc.values.fv) * 100).toFixed(1)}%)
                  </span>
                </div>
              </div>
            )}

            {whatifCalc.values && whatifCalc.values.fv != null && whatifCalc.values.fv < whatifCalc.values.p && (
              <p className="mt-3 text-12 leading-relaxed text-rose-700 dark:text-rose-300" role="note">
                At this rate the corpus shrinks to {fmtINR(whatifCalc.values.fv)} — compounding needs a positive rate, so the
                split bar would show a loss, not growth. Shown honestly instead of a misleading chart.
              </p>
            )}

            <div className="mt-3 flex items-start gap-2 text-13 leading-relaxed text-amber-700/90 dark:text-amber-300/90">
              <AlertCircle className="mt-1 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden />
              <span>
                <span className="font-semibold">Model estimate — single-rate geometric growth.</span>{" "}
                Real decade-long returns arrive in lumps and drawdowns, not a smooth curve; the entered rate is an
                assumption, not a forecast.
                <details className="mt-1 inline">
                  <summary className="cursor-pointer select-none rounded-sm text-12 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">The fine print</summary>
                  <span className="mt-1 block">Taxes and exit costs are outside this arithmetic.</span>
                </details>
              </span>
            </div>
          </SectionCard>
        </TabsContent>
      </Tabs>
    </div>
  );
}
