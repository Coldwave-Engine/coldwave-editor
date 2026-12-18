/**
 * The game's copies (r195 on): each agent's own copy of the game, its change tested against the
 * game as it runs, landed in the person's game as one change, put on what has landed, and
 * dropped; and the line, the engine's log of every landing and every one held. Everything
 * shown is the engine's own answer (`copy.list`, `change.test`, `copy.land`, `copy.rebase`,
 * `copy.drop`, `copy.landed`), said in the product's words (copyWords.ts), its sentence behind Why.
 *
 * While Party shows, `copy.list` is asked once a second, beside `session.hands` (measured on
 * r195 with two copies: 0.13 ms in the engine, 1.4 KB); the log is asked again only when the
 * list's last landing moves, or after the person landed or took a landing back.
 */
import { create } from "zustand";
import type { EngineCopy, EngineCopyDiff, EngineCopyFile, EngineLanding, EngineTestStage } from "@/bindings";
import { call, commands } from "@/platform/ipc";
import { tx } from "@/platform/i18n";
import { refreshInfo } from "./adding";
import { undoProjectChange } from "./door";
import { loadLibrary } from "./library";
import { errorText } from "./model";
import { landedWords, rebasedWords, refusedWords, testWords, type Said } from "./copyWords";
import { kept } from "./settled";
import { resetGame } from "./store";

/** What the person asked of a copy last ("test", "land", "rebase", "drop"), and the answer in the product's words. */
export type CopySaid = Said & { what: string };

export const useCopies = create<{
  /** None: not asked yet, or this engine makes no copies (`error` says which). */
  copies: EngineCopy[] | null;
  /** This engine parks, wakes and hands over a copy (r196 on). */
  keeps: boolean;
  landing: number;
  log: EngineLanding[];
  error: string | null;
  /** The copy a command of the person's is running for, with the command. */
  busy: { copy: string; what: string } | null;
  said: Record<string, CopySaid>;
  /** What each entry of the line's Undo answered, by the entry's number. */
  undone: Record<number, Said>;
  /** The stages of each landing this editor asked for, by the log entry's number: the log keeps none. */
  heard: Record<number, EngineTestStage[]>;
  /** The files of each of those, with the lines added and taken out, as the copy listed them before it landed: the log keeps only where. */
  counted: Record<number, EngineCopyFile[]>;
  /**
   * A change's lines (`copy.diff`), by "copy:NAME" or "landing:N": the engine's answer; null from
   * an engine that does not give them (r198); a string, the engine's refusal.
   */
  diffs: Record<string, EngineCopyDiff | null | string>;
}>(() => ({
  copies: null,
  keeps: false,
  landing: 0,
  log: [],
  error: null,
  busy: null,
  said: {},
  undone: {},
  heard: {},
  counted: {},
  diffs: {},
}));

/** Whether a refusal says the engine has no such command (E0412): it is from before copies. */
const older = (e: unknown) => /^E0412\b/.test(errorText(e));

/** A copy's state word, from what the engine said of it: busy, behind, its test, or nothing yet. */
export function copyState(copy: EngineCopy): { word: string; state: string } {
  if (copy.busy) return { word: "busy", state: "busy" };
  if (copy.state === "parked") return { word: "parked", state: "quiet" };
  if ((copy.behind ?? 0) > 0) return { word: "", state: "behind" };
  const test = copy.test;
  if (!test) return { word: "not tested", state: "quiet" };
  if (copy.last_change && (test.n ?? 0) < (copy.last_change.n ?? 0))
    return { word: "changed since its test", state: "quiet" };
  return test.passes ? { word: "passes", state: "passes" } : { word: "fails", state: "fails" };
}

/** Asks the engine for its copies, and for the line when its last landing moved. */
export async function readCopies(): Promise<void> {
  try {
    const said = await call(commands.engineCopies());
    const moved = said.landing !== useCopies.getState().landing || useCopies.getState().copies === null;
    // Asked once a second while Party shows: a list as it was is the one held, and draws nothing.
    useCopies.setState((s) => ({
      copies: kept(s.copies, said.copies),
      keeps: said.keeps === true,
      landing: said.landing,
      error: null,
    }));
    if (moved) await readLine();
  } catch (e) {
    useCopies.setState({ copies: null, error: older(e) ? "older" : errorText(e) });
  }
}

/** Asks the engine for the line: every landing and every one held, oldest first. */
export async function readLine(): Promise<void> {
  try {
    const said = await call(commands.engineCopyLanded(null));
    useCopies.setState((s) => ({ log: kept(s.log, said.entries), landing: said.landing }));
  } catch {
    // The list says what is wrong with the engine; the line stays as it was.
  }
}

/** Runs one of the person's commands for `copy`, one at a time, and keeps what the engine said. */
async function doing(copy: string, what: string, run: () => Promise<Said>): Promise<void> {
  if (useCopies.getState().busy) return;
  useCopies.setState({ busy: { copy, what } });
  let answer: Said;
  try {
    answer = await run();
  } catch (e) {
    answer = refusedWords(what, errorText(e));
  }
  useCopies.setState((s) => ({ busy: null, said: { ...s.said, [copy]: { ...answer, what } } }));
  await readCopies();
}

/** The game was loaded again from its files: the window is brought to it, as after a rename. */
async function loadedAgain(): Promise<void> {
  await resetGame();
  await refreshInfo();
  await loadLibrary();
}

/** Tests the copy's change against the game as it runs, held to what it says. Changes nothing. */
export function testCopy(copy: EngineCopy): Promise<void> {
  return doing(copy.copy, "test", async () =>
    testWords(await call(commands.engineCopyTest(copy.copy, copy.says ?? [], []))),
  );
}

/** Lands the copy's change in the person's game, held to what it says; one change Undo takes back. */
export function landCopy(copy: EngineCopy): Promise<void> {
  return doing(copy.copy, "land", async () => {
    const landed = await call(commands.engineCopyLand(copy.copy, copy.says ?? []));
    if (landed.landed === true) await loadedAgain();
    await readLine();
    // The entry the engine just logged for this copy keeps the stages it was held to, for its cells.
    const entry = useCopies.getState().log.findLast((e) => e.copy === copy.copy);
    const stages = landed.test?.stages;
    const files = copy.files ?? [];
    if (entry && stages && !landed.waits)
      useCopies.setState((s) => ({
        heard: { ...s.heard, [entry.n]: stages },
        counted: { ...s.counted, [entry.n]: files },
      }));
    return landedWords(landed);
  });
}

/** Puts the copy on what has landed; the person's files are not touched. */
export function rebaseCopy(copy: EngineCopy): Promise<void> {
  return doing(copy.copy, "rebase", async () => rebasedWords(await call(commands.engineCopyRebase(copy.copy))));
}

/** Drops the copy: its game stops and its folder is removed. */
export function dropCopy(copy: EngineCopy): Promise<void> {
  return doing(copy.copy, "drop", async () => {
    const dropped = await call(commands.engineCopyDrop(copy.copy));
    return { state: "done", word: tx("Dropped"), short: "", why: dropped.problem ?? null };
  });
}

/** Takes a landing back: one undo of the engine's, every file byte for byte as it was before. */
export async function undoLanding(entry: EngineLanding): Promise<void> {
  if (entry.change === null || entry.change === undefined || useCopies.getState().busy) return;
  useCopies.setState({ busy: { copy: entry.copy, what: "undo" } });
  let answer: Said;
  try {
    const back = await undoProjectChange(entry.change);
    if (back.reloaded) await loadedAgain();
    const files = (back.wrote ?? []).join(", ");
    answer = { state: "done", word: tx("Taken back"), short: tx`${files} as before`, why: back.problem ?? null };
  } catch (e) {
    answer = refusedWords("undo", errorText(e));
  }
  useCopies.setState((s) => ({ busy: null, undone: { ...s.undone, [entry.n]: answer } }));
  await readLine();
  await readCopies();
}

/** Parks the copy: its game let go, its folder and one moment kept, to wake where it was. */
export function parkCopy(copy: EngineCopy): Promise<void> {
  return doing(copy.copy, "park", async () => {
    const parked = await call(commands.engineCopyPark(copy.copy));
    const step = parked.step ?? 0;
    return { state: "done", word: tx("Parked"), short: tx`kept at step ${step}`, why: null };
  });
}

/** Wakes the parked copy where it was. */
export function wakeCopy(copy: EngineCopy): Promise<void> {
  return doing(copy.copy, "wake", async () => {
    const step = await call(commands.engineCopyWake(copy.copy));
    return { state: "done", word: tx("Woken"), short: tx`where it was, step ${step}`, why: null };
  });
}

/** Hands the copy to the conversation `task`, whose agent joins it from its next session. */
export function giveCopy(copy: EngineCopy, task: string, name: string): Promise<void> {
  return doing(copy.copy, "give", async () => {
    await call(commands.engineCopyGive(copy.copy, task));
    return { state: "done", word: tx("Handed over"), short: tx`to ${name}, from its next session`, why: null };
  });
}

/**
 * The key a change's lines are kept by: a landing's (it never changes), else the copy's at its
 * latest change, so a copy changed again is asked again.
 */
export const diffKey = (copy: EngineCopy, landing: number | null | undefined) =>
  landing === null || landing === undefined ? `copy:${copy.copy}:${copy.last_change?.n ?? 0}` : `landing:${landing}`;

const asking = new Set<string>();

/** Asks the engine for a change's lines, once each: the copy's against its base, or the landing's. */
export async function readDiff(copy: EngineCopy, landing: number | null | undefined): Promise<void> {
  const key = diffKey(copy, landing);
  if (key in useCopies.getState().diffs || asking.has(key)) return;
  asking.add(key);
  let said: EngineCopyDiff | null | string;
  try {
    said = await call(commands.engineCopyDiff(landing == null ? copy.copy : null, landing ?? null));
  } catch (e) {
    said = errorText(e);
  }
  asking.delete(key);
  useCopies.setState((s) => ({ diffs: { ...s.diffs, [key]: said } }));
}
