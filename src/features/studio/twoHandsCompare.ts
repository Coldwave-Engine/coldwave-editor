/** A test answer can be inspected in Compare without pretending it is a retained run. */
import type { EngineComparisonRun, EngineComparisonWriter, EngineTestComparison, EngineTestDiffers } from "@/bindings";
import { tx } from "@/platform/i18n";
import { create } from "zustand";
import { currentTwoHands, useCurrentTwoHands, useTwoHands } from "./twoHands";
import { setStudioLayout } from "./layout";

const useComparison = create<{ signature: string | null }>(() => ({ signature: null }));

// Retesting requires opening Compare again, even if the new answer has the same signature.
useTwoHands.subscribe((state) => {
  if (useComparison.getState().signature !== null && state.result?.signature !== useComparison.getState().signature)
    closeTwoHandsComparison();
});

export function openTwoHandsComparison(): void {
  const result = currentTwoHands();
  if (!result) return;
  setStudioLayout("studio");
  useComparison.setState({ signature: result.signature });
}
export function closeTwoHandsComparison(): void {
  useComparison.setState({ signature: null });
}
export function useTwoHandsComparison() {
  const signature = useComparison((s) => s.signature);
  const result = useCurrentTwoHands();
  return result?.signature === signature ? result : null;
}

/** Copy ownership and the runtime writer are separate; match the copy, never the array slot. */
export function aloneComparison(comparison: EngineTestComparison | null | undefined, copy: string) {
  return comparison?.alone.find((run) => run.copy === copy);
}

export function comparisonValue(run: Pick<EngineComparisonRun, "present" | "value">): string {
  if (run.present === false) return tx("Not present");
  if (run.present !== true) return tx("Not known");
  return Object.is(run.value, -0) ? "-0" : JSON.stringify(run.value);
}

export function comparisonWriter(writer: EngineComparisonWriter | null | undefined): string | null {
  if (!writer || writer.kind === "unknown") return null;
  if (writer.file) {
    const place = writer.line == null ? writer.file : `${writer.file}:${writer.line}`;
    const at = writer.function ? `${place} (${writer.function})` : place;
    const callers = writer.callers?.map((c) => `${c.file}:${c.line}`).join(", ");
    return callers ? tx`${at}, called from ${callers}` : at;
  }
  if (writer.who) return writer.who;
  if (writer.system) return writer.system;
  if (writer.kind === "default") return tx("The part's initial value");
  if (writer.kind === "engine") return tx("The engine");
  return null;
}

export function comparisonField(differs: EngineTestDiffers | null | undefined): string | null {
  return differs?.entity && differs.component && differs.field
    ? `${differs.entity}.${differs.component}.${differs.field}`
    : null;
}
