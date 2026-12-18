/** Two copies tested alone and together. No joined picture or series is inferred from a test. */
import { create } from "zustand";
import type { EngineChangeTested, EngineCopy } from "@/bindings";
import { call, commands } from "@/platform/ipc";
import { tx } from "@/platform/i18n";
import { useCopies } from "./copies";
import { useGameSaves } from "./gameSaves";
import { errorText } from "./model";
import { useParty } from "./party";
import { seekRecorded } from "./scrub";
import { useStudio } from "./store";

interface TwoHandsResult {
  copies: [EngineCopy, EngineCopy];
  alone: [EngineChangeTested, EngineChangeTested];
  together: EngineChangeTested | null;
  signature: string;
}

export const useTwoHands = create<{
  result: TwoHandsResult | null;
  busy: boolean;
  error: string | null;
  /** The two copies the error is about: it is said on their cards, not on whichever hand is picked. */
  errorOf: string[] | null;
  held: boolean;
}>(() => ({ result: null, busy: false, error: null, errorOf: null, held: false }));

/** What is said when the copies or the game changed under a test or a note. */
export const movedOn = () => tx("The two changes moved on. Test them together again.");

/**
 * A new landing, a changed copy, a different game, or the game's own files changed by hand
 * (a save in Code, an Inspector edit written to the scene: gameSaves.ts) makes earlier evidence
 * stale. The engine's list of copies does not move for the last: the test read the files.
 */
function signature(copies: readonly EngineCopy[], landing: number, project: string | null, files: number): string {
  return JSON.stringify([
    project,
    landing,
    files,
    copies.map((c) => [c.copy, c.base, c.last_change, c.files, c.says, c.state]),
  ]);
}
function current(copies: readonly EngineCopy[]): string {
  const state = useCopies.getState();
  const found = copies.map((c) => state.copies?.find((now) => now.copy === c.copy));
  return found.some((c) => !c)
    ? ""
    : signature(found as EngineCopy[], state.landing, useStudio.getState().project, useGameSaves.getState().changes);
}

/** The same guard applies to actions invoked outside the visible card. */
export function currentTwoHands(): TwoHandsResult | null {
  const result = useTwoHands.getState().result;
  return result && current(result.copies) === result.signature ? result : null;
}

// Invalidate when the store changes, even between renders. A later list refresh or
// return to the earlier game must never revive evidence already known to be stale.
function discardStaleEvidence(): void {
  // What was said about that evidence goes with it.
  if (useTwoHands.getState().result && !currentTwoHands())
    useTwoHands.setState({ result: null, held: false, error: null, errorOf: null });
}
useCopies.subscribe((state, previous) => {
  if (state.copies !== previous.copies || state.landing !== previous.landing) discardStaleEvidence();
});
useStudio.subscribe((state, previous) => {
  if (state.project !== previous.project) discardStaleEvidence();
});
useGameSaves.subscribe(discardStaleEvidence);

/** Retained evidence is shown only for the same versions of the copies and game. */
export function useCurrentTwoHands(): TwoHandsResult | null {
  const result = useTwoHands((s) => s.result);
  const copies = useCopies((s) => s.copies);
  const landing = useCopies((s) => s.landing);
  const project = useStudio((s) => s.project);
  const files = useGameSaves((s) => s.changes);
  if (!result) return null;
  const found = result.copies.map((c) => copies?.find((now) => now.copy === c.copy));
  return found.every(Boolean) && signature(found as EngineCopy[], landing, project, files) === result.signature
    ? result
    : null;
}

/** The evidence while its card is on screen: Party shown, and one of the two hands picked there. */
export function useTwoHandsShown(): TwoHandsResult | null {
  const result = useCurrentTwoHands();
  const picked = useParty((s) => (s.tab === "party" ? s.picked : null));
  return result?.copies.some((c) => c.hand != null && picked === `hand:${c.hand}`) ? result : null;
}

/**
 * Sequential reads: both must pass alone before a together verdict can mean a conflict.
 * Answers whether it asked the engine at all: not while a copy is busy with a command, or another
 * test or write is on its way, and then nothing kept is touched. Who acts on a fresh answer
 * (twoHandsActions) must stop on false: what is kept is then the earlier answer.
 */
export async function compareHands(first: string, second: string): Promise<boolean> {
  const state = useCopies.getState();
  if (first === second || state.busy || useTwoHands.getState().busy) return false;
  const a = state.copies?.find((c) => c.copy === first);
  const b = state.copies?.find((c) => c.copy === second);
  if (!a || !b || a.busy || b.busy) return false;
  const copies: [EngineCopy, EngineCopy] = [a, b];
  const before = current(copies);
  const lock = { copy: b.copy, what: "test together" };
  useCopies.setState({ busy: lock });
  useTwoHands.setState({ busy: true, result: null, error: null, errorOf: [a.copy, b.copy], held: false });
  try {
    const one = await call(commands.engineCopyTest(a.copy, a.says ?? [], []));
    const two = await call(commands.engineCopyTest(b.copy, b.says ?? [], []));
    const together =
      one.passes === true && two.passes === true
        ? await call(commands.engineCopyTest(b.copy, [...new Set([...(a.says ?? []), ...(b.says ?? [])])], [a.copy]))
        : null;
    // The answer is about copies or a game that are no longer these: it is not kept, and that is said.
    if (current(copies) !== before) {
      useTwoHands.setState({ error: movedOn() });
      return true;
    }
    useTwoHands.setState({ result: { copies, alone: [one, two], together, signature: before } });
    // The playhead goes to the step of the recorded run where the two part (agents frame 8).
    if (together?.passes === false && together.differs?.step != null) await seekRecorded(together.differs.step);
  } catch (e) {
    useTwoHands.setState({ error: current(copies) === before ? errorText(e) : movedOn() });
  } finally {
    if (useCopies.getState().busy === lock) useCopies.setState({ busy: null });
    useTwoHands.setState({ busy: false });
  }
  return true;
}

/** Only steps the engine supplied: declared first differences, the passing end, the failing step. */
export function twoHandLanes(result: TwoHandsResult) {
  const lanes = result.alone.map((test, i) => ({
    name: result.copies[i]!.who ?? result.copies[i]!.copy,
    together: false,
    marks: [
      ...(test.said ?? []).flatMap((said) =>
        said.first_differs == null
          ? []
          : [
              {
                step: said.first_differs,
                label: tx`${said.part} from step ${said.first_differs}`,
                failed: false,
                start: true,
              },
            ],
      ),
      ...(test.passes === true && test.steps != null
        ? [{ step: test.steps, label: tx`passes at step ${test.steps}`, failed: false }]
        : []),
      ...(test.passes === false && test.differs?.step != null
        ? [{ step: test.differs.step, label: tx`step ${test.differs.step}: fails`, failed: true }]
        : []),
    ],
  }));
  if (result.together)
    lanes.push({
      name: tx("Together"),
      together: true,
      marks:
        result.together.passes === false && result.together.differs?.step != null
          ? [
              {
                step: result.together.differs.step,
                label: tx`step ${result.together.differs.step}: fails`,
                failed: true,
              },
            ]
          : [],
    });
  return lanes;
}
