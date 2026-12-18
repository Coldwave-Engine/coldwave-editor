/**
 * Send back (agents frame 9): a third answer beside Keep and Not this one. The change goes back to
 * the hand that made it with chips: the common reasons, and the thing, the moment and the place
 * the person is looking at. A change on trial comes off it (Not this one); a copy's change does
 * not land; and the hand's conversation opens with the chips in its composer, where the person's
 * own words are written and sent (one composer), and it goes on from that moment in its copy.
 */
import { create } from "zustand";
import { tx } from "@/platform/i18n";
import { useStudio } from "./store";

/** The common reasons a change is sent back, one press each. */
export const REASONS: readonly string[] = [
  "Too soon for a new player",
  "Too hard",
  "Too easy",
  "Hard to read",
  "Not what I asked",
];

/** A chip of what the person is looking at: the thing, the moment, the place. */
export interface Chip {
  kind: "thing" | "moment" | "place";
  /** As the chip shows it and the message says it: "bat", "step 131", "x 412, y 200". */
  text: string;
  /** The moment's step, for the message's "go on from". */
  step?: number;
}

/** Where a send back goes and what it ends: a copy's change, or the change on trial in the game. */
export interface SendBackTarget {
  /** "copy:NAME" or "trial". */
  key: string;
  /** The hand's name, as the card says it. */
  who: string;
  /** Its conversation, by task id; null when the editor has none for it. */
  task: string | null;
  /** What else the target shows as its place (a changed file and line), when nothing is picked. */
  file: string | null;
}

/** The chips of what the person is looking at now: the picked thing, the game's step, the place. */
export function lookingAt(file: string | null): Chip[] {
  const { entities, selection, values, step } = useStudio.getState();
  const chips: Chip[] = [];
  const thing = entities.find((e) => e.id === selection)?.name;
  if (thing) chips.push({ kind: "thing", text: thing });
  chips.push({ kind: "moment", text: tx`step ${step}`, step });
  const at = values.find((c) => c.component === "Transform")?.fields ?? [];
  const num = (name: string) => {
    const v = at.find((f) => f.name === name)?.value;
    return v && (v.kind === "number" || v.kind === "int") && v.value !== null ? Math.round(v.value) : null;
  };
  const [x, y] = [num("x"), num("y")];
  if (thing && x !== null && y !== null) chips.push({ kind: "place", text: tx`x ${x}, y ${y}` });
  else if (file) chips.push({ kind: "place", text: file });
  return chips;
}

/** What goes in the hand's composer, before the person's own words: why, the chips, what happens now. */
export function sendBackText(reasons: readonly string[], chips: readonly Chip[], ended: "trial" | "copy"): string {
  const why = reasons.map((r) => tx(r)).join(". ");
  const named = chips.map((c) =>
    c.kind === "thing"
      ? tx`The thing: ${c.text}`
      : c.kind === "moment"
        ? tx`The moment: ${c.text}`
        : tx`The place: ${c.text}`,
  );
  const step = chips.find((c) => c.kind === "moment")?.step;
  const now =
    ended === "trial" ? tx("Your change came off trial; nothing was kept.") : tx("Nothing of your copy landed.");
  const from = step === undefined ? tx("Go on in your copy.") : tx`Go on from step ${step} in your copy.`;
  return [why ? tx`Sent back: ${why}` : tx("Sent back."), named.join(" · "), `${now} ${from}`]
    .filter(Boolean)
    .join("\n");
}

/** The send back being written: for which target, its words, reasons and chips; and what was said after. */
export const useSendBack = create<{
  open: SendBackTarget | null;
  reasons: string[];
  chips: Chip[];
  /** Chips the person took off, by kind. */
  off: Chip["kind"][];
  busy: boolean;
  /** After a send, by target key: sent, or why not. */
  said: Record<string, { sent: boolean; line: string; chips?: number }>;
}>(() => ({ open: null, reasons: [], chips: [], off: [], busy: false, said: {} }));

export function openSendBack(target: SendBackTarget): void {
  useSendBack.setState({ open: target, reasons: [], chips: lookingAt(target.file), off: [], busy: false });
}

export function closeSendBack(): void {
  useSendBack.setState({ open: null });
}

export function toggleReason(reason: string): void {
  useSendBack.setState((s) => ({
    reasons: s.reasons.includes(reason) ? s.reasons.filter((r) => r !== reason) : [...s.reasons, reason],
  }));
}

export function toggleChip(kind: Chip["kind"]): void {
  useSendBack.setState((s) => ({ off: s.off.includes(kind) ? s.off.filter((k) => k !== kind) : [...s.off, kind] }));
}
