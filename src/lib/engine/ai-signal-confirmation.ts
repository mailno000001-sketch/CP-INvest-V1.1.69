export type AiConfirmationAction = "CONFIRM" | "UPGRADE" | "DOWNGRADE" | "REJECT" | "ABSTAIN";

export type AiFinalSignal = "BUY" | "WATCH" | "NONE" | "SELL";

export interface AiSignalConfirmation {
  action: AiConfirmationAction;
  automatedSignal: string;
  aiSignal: "BUY" | "WATCH" | "NONE" | null;
  finalSignal: AiFinalSignal;
  reason: string;
  ruleIds: string[];
  conviction: "HIGH" | "MEDIUM" | "LOW" | null;
}

export interface AutomatedSignalContext {
  signal: string;
  note: string;
  source: string;
}

const ACTIONS: ReadonlySet<string> = new Set(["CONFIRM", "UPGRADE", "DOWNGRADE", "REJECT", "ABSTAIN"]);
const FINAL_SIGNALS: ReadonlySet<string> = new Set(["BUY", "WATCH", "NONE", "SELL"]);

export const AI_CONFIRMATION_INPUT_TAG = "automated_signal";

export function automatedSignalBlock(auto: AutomatedSignalContext | null): string {
  if (auto == null) {
    return `<${AI_CONFIRMATION_INPUT_TAG}>
no automated-engine signal is published for this name — the confirmation block must be ABSTAIN with finalSignal NONE
</${AI_CONFIRMATION_INPUT_TAG}>`;
  }
  return `<${AI_CONFIRMATION_INPUT_TAG}>
source: ${auto.source}
signal: ${auto.signal}
note: ${auto.note}
</${AI_CONFIRMATION_INPUT_TAG}>`;
}

export function aiConfirmationContractFragment(finalSignalEnum: string): string {
  return `"confirmation": { "action": "CONFIRM" | "UPGRADE" | "DOWNGRADE" | "REJECT" | "ABSTAIN", "finalSignal": ${finalSignalEnum}, "reason": "2-4 sentences: exactly WHY the automated signal stands, is strengthened, is weakened or is overturned — every claim must cite the decisive rule ids and the supplied deterministic readings; never invented numbers", "ruleIds": ["the 2-6 decisive rule ids from the rulebook"] }
Confirmation rules:
- CONFIRM: the rulebook agrees with the supplied automated signal — finalSignal restates it (a BUY stays BUY, an EXIT REVIEW stays SELL).
- UPGRADE: the rulebook is MORE constructive than the automated signal — finalSignal is one step stronger (WATCH to BUY, NONE to WATCH or BUY, an exhausted EXIT REVIEW to WATCH).
- DOWNGRADE: the rulebook is LESS constructive — finalSignal is one step weaker (BUY to WATCH or NONE, CANDIDATE to WATCH).
- REJECT: the rulebook positively opposes the automated signal — finalSignal flips to the opposite side (a BUY that fails a hard rulebook gate becomes NONE; a SELL whose breakdown thesis is absent becomes WATCH or NONE).
- ABSTAIN: only when the supplied readings cannot decide at all — finalSignal NONE.
- reason must name the rule ids that decided the call and tie every number to the supplied data.`;
}

export function parseAiConfirmation(
  parsed: Record<string, unknown>,
  auto: AutomatedSignalContext | null,
  aiSignal: "BUY" | "WATCH" | "NONE" | null,
  aiConviction: "HIGH" | "MEDIUM" | "LOW" | null,
  allowedFinal: readonly AiFinalSignal[],
): AiSignalConfirmation | null {
  const raw = parsed.confirmation;
  if (raw == null || typeof raw !== "object") return null;
  const c = raw as Record<string, unknown>;
  const action = typeof c.action === "string" && ACTIONS.has(c.action) ? (c.action as AiConfirmationAction) : null;
  if (action == null) return null;
  const finalRaw = typeof c.finalSignal === "string" ? (c.finalSignal as AiFinalSignal) : null;
  const finalSignal =
    finalRaw != null && FINAL_SIGNALS.has(finalRaw) && allowedFinal.includes(finalRaw) ? finalRaw : null;
  if (finalSignal == null) return null;
  const ruleIds = Array.isArray(c.ruleIds)
    ? c.ruleIds.filter((r): r is string => typeof r === "string" && r.length > 0).slice(0, 8)
    : [];
  const reason = typeof c.reason === "string" && c.reason.length > 0 ? c.reason.slice(0, 900) : "";
  if (action !== "ABSTAIN" && reason.length === 0) return null;
  return {
    action,
    automatedSignal: auto != null ? auto.signal : "NONE",
    aiSignal,
    finalSignal,
    reason: reason.length > 0 ? reason : "the supplied readings cannot decide this confirmation — abstained rather than guessed",
    ruleIds,
    conviction: aiConviction,
  };
}

export function confirmationTone(action: string): string {
  if (action === "CONFIRM") return "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
  if (action === "UPGRADE") return "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300";
  if (action === "DOWNGRADE") return "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300";
  if (action === "REJECT") return "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300";
  return "border-term-border bg-term-inset text-term-muted";
}

export function confirmationLabel(c: AiSignalConfirmation): string {
  if (c.action === "CONFIRM") return `AI CONFIRMS ${c.finalSignal}`;
  if (c.action === "UPGRADE") return `AI UPGRADES to ${c.finalSignal}`;
  if (c.action === "DOWNGRADE") return `AI DOWNGRADES to ${c.finalSignal}`;
  if (c.action === "REJECT") return `AI REJECTS — ${c.finalSignal}`;
  return "AI abstains";
}

export function confirmationLedgerNote(c: AiSignalConfirmation): string {
  return `AI confirmation over the ${c.automatedSignal} automated signal: ${c.action} → ${c.finalSignal} — ${c.reason}${c.ruleIds.length > 0 ? ` [${c.ruleIds.join(", ")}]` : ""}`;
}
