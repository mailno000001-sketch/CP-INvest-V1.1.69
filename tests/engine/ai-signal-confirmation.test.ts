import { describe, expect, test } from "bun:test";
import {
  automatedSignalBlock,
  aiConfirmationContractFragment,
  parseAiConfirmation,
  confirmationLabel,
  confirmationLedgerNote,
  type AiSignalConfirmation,
  type AutomatedSignalContext,
} from "../../src/lib/engine/ai-signal-confirmation";

const auto: AutomatedSignalContext = {
  signal: "BUY",
  note: "swing-board engine: setup PULLBACK_TO_SUPPORT · signal BUY · conviction HIGH — trend stack up, volume confirms",
  source: "swing-board engine (deterministic Minervini structures + conviction modifiers)",
};

function parsedWith(confirmation: unknown): Record<string, unknown> {
  return { aiSignal: "BUY", confirmation };
}

describe("automatedSignalBlock — the prompt fragment", () => {
  test("a published signal renders source, signal and note inside the tag", () => {
    const block = automatedSignalBlock(auto);
    expect(block).toContain("<automated_signal>");
    expect(block).toContain("</automated_signal>");
    expect(block).toContain("signal: BUY");
    expect(block).toContain("source: swing-board engine");
    expect(block).toContain("PULLBACK_TO_SUPPORT");
  });

  test("no automated signal → the ABSTAIN instruction block", () => {
    const block = automatedSignalBlock(null);
    expect(block).toContain("no automated-engine signal is published");
    expect(block).toContain("ABSTAIN");
  });
});

describe("aiConfirmationContractFragment — the pinned output contract", () => {
  test("carries the action enum, the reason law and the rule-id law", () => {
    const frag = aiConfirmationContractFragment('"BUY" | "WATCH" | "NONE" | "SELL"');
    expect(frag).toContain('"CONFIRM" | "UPGRADE" | "DOWNGRADE" | "REJECT" | "ABSTAIN"');
    expect(frag).toContain('"BUY" | "WATCH" | "NONE" | "SELL"');
    expect(frag).toContain("rule ids");
    expect(frag).toContain("never invented numbers");
  });
});

describe("parseAiConfirmation — the validating parser", () => {
  test("a well-formed CONFIRM parses with every field", () => {
    const c = parseAiConfirmation(
      parsedWith({ action: "CONFIRM", finalSignal: "BUY", reason: "Stage 2 read supplied, no fundamental FAIL, template passed [SW-42].", ruleIds: ["SW-42", "SW-17"] }),
      auto,
      "BUY",
      "HIGH",
      ["BUY", "WATCH", "NONE", "SELL"],
    );
    expect(c).not.toBeNull();
    expect(c!.action).toBe("CONFIRM");
    expect(c!.finalSignal).toBe("BUY");
    expect(c!.automatedSignal).toBe("BUY");
    expect(c!.aiSignal).toBe("BUY");
    expect(c!.conviction).toBe("HIGH");
    expect(c!.ruleIds).toEqual(["SW-42", "SW-17"]);
    expect(c!.reason).toContain("SW-42");
  });

  test("an UPGRADE from a WATCH automated signal parses", () => {
    const c = parseAiConfirmation(
      parsedWith({ action: "UPGRADE", finalSignal: "BUY", reason: "VCP pivot reclaimed with volume expansion [SW-201].", ruleIds: ["SW-201"] }),
      { ...auto, signal: "WATCH" },
      "BUY",
      "MEDIUM",
      ["BUY", "WATCH", "NONE", "SELL"],
    );
    expect(c!.action).toBe("UPGRADE");
    expect(c!.finalSignal).toBe("BUY");
    expect(c!.automatedSignal).toBe("WATCH");
  });

  test("a REJECT with a SELL final signal parses (the exit side)", () => {
    const c = parseAiConfirmation(
      parsedWith({ action: "REJECT", finalSignal: "SELL", reason: "The thesis broke: prediction negative, price below the 50-SMA [SW-330].", ruleIds: ["SW-330"] }),
      { ...auto, signal: "HOLD" },
      "NONE",
      "LOW",
      ["BUY", "WATCH", "NONE", "SELL"],
    );
    expect(c!.action).toBe("REJECT");
    expect(c!.finalSignal).toBe("SELL");
  });

  test("a finalSignal outside the module's allowed set is dropped (null)", () => {
    const c = parseAiConfirmation(
      parsedWith({ action: "CONFIRM", finalSignal: "SELL", reason: "x", ruleIds: [] }),
      auto,
      "BUY",
      null,
      ["BUY", "WATCH", "NONE"],
    );
    expect(c).toBeNull();
  });

  test("an unknown action is dropped (null)", () => {
    expect(parseAiConfirmation(parsedWith({ action: "MAYBE", finalSignal: "BUY", reason: "x", ruleIds: [] }), auto, "BUY", null, ["BUY"])).toBeNull();
  });

  test("a non-ABSTAIN action without a reason is dropped (null) — the reason is mandatory", () => {
    expect(parseAiConfirmation(parsedWith({ action: "CONFIRM", finalSignal: "BUY", reason: "", ruleIds: [] }), auto, "BUY", null, ["BUY"])).toBeNull();
  });

  test("an ABSTAIN without a reason still parses with the honest stand-in note", () => {
    const c = parseAiConfirmation(parsedWith({ action: "ABSTAIN", finalSignal: "NONE", reason: "", ruleIds: [] }), auto, "NONE", null, ["BUY", "WATCH", "NONE", "SELL"]);
    expect(c!.action).toBe("ABSTAIN");
    expect(c!.reason).toContain("cannot decide");
  });

  test("a missing confirmation block → null (the caller treats it as not supplied)", () => {
    expect(parseAiConfirmation({ aiSignal: "BUY" }, auto, "BUY", null, ["BUY"])).toBeNull();
  });

  test("rule ids are capped at 8 and non-strings filtered", () => {
    const c = parseAiConfirmation(
      parsedWith({ action: "CONFIRM", finalSignal: "BUY", reason: "ok [SW-1]", ruleIds: ["SW-1", 42, "", "SW-3", "SW-4", "SW-5", "SW-6", "SW-7", "SW-8", "SW-9", "SW-10"] }),
      auto,
      "BUY",
      null,
      ["BUY", "WATCH", "NONE", "SELL"],
    );
    expect(c!.ruleIds).toHaveLength(8);
    expect(c!.ruleIds.every((r) => typeof r === "string" && r.length > 0)).toBe(true);
  });
});

describe("labels — the UI + ledger text", () => {
  const c: AiSignalConfirmation = {
    action: "CONFIRM",
    automatedSignal: "BUY",
    aiSignal: "BUY",
    finalSignal: "BUY",
    reason: "Stage 2 with volume confirmation [SW-42].",
    ruleIds: ["SW-42"],
    conviction: "HIGH",
  };

  test("confirmationLabel names the action and the final signal", () => {
    expect(confirmationLabel(c)).toBe("AI CONFIRMS BUY");
    expect(confirmationLabel({ ...c, action: "UPGRADE", finalSignal: "BUY" })).toBe("AI UPGRADES to BUY");
    expect(confirmationLabel({ ...c, action: "DOWNGRADE", finalSignal: "WATCH" })).toBe("AI DOWNGRADES to WATCH");
    expect(confirmationLabel({ ...c, action: "REJECT", finalSignal: "NONE" })).toBe("AI REJECTS — NONE");
    expect(confirmationLabel({ ...c, action: "ABSTAIN" })).toBe("AI abstains");
  });

  test("confirmationLedgerNote carries action, both signals, the reason and the rule ids", () => {
    const note = confirmationLedgerNote(c);
    expect(note).toContain("CONFIRM");
    expect(note).toContain("BUY");
    expect(note).toContain("SW-42");
    expect(note).toContain("Stage 2");
  });
});
