/**
 * The engine's answers about copies, in the product's words: one small state word and one
 * short line a person reads at a glance ("Held · note_5.Rect.w is 16.0 with landing 1 under
 * it, 14.0 alone"). Every value in the line is the engine's own; only its sentence is said
 * otherwise. The engine's whole sentence stays behind Why, with any folder path taken out; a
 * sentence not known here is said only by its state word ("Not landed"), its words behind Why.
 * No command name, code or path is ever the line.
 */
import type {
  EngineChangeTested,
  EngineCopyLanded,
  EngineCopyRebased,
  EngineCopyTest,
  EngineLanding,
} from "@/bindings";
import { tx } from "@/platform/i18n";

/** What a row shows of an answer: its state (for its ink), the word, the line, and Why. */
export interface Said {
  state: "landed" | "held" | "waits" | "refused" | "passes" | "fails" | "done";
  word: string;
  short: string;
  /** The engine's own sentence, for Why and the row's title; none when there is nothing more. */
  why: string | null;
}

/** The engine's sentence as Why shows it: its codes kept, a folder's path taken out. */
export function whyOf(sentence: string): string {
  return sentence
    .replace(/\s*\(in \/[^)]*\)/g, "")
    .replace(/(^|\s)\/[^\s,;)]+/g, "$1")
    .trim();
}

const said = (state: Said["state"], word: string, short: string, why?: string | null): Said => ({
  state,
  word,
  short,
  why: why ? whyOf(why) : null,
});

/** A part said and the step it first differs at. */
const fromStep = (part: string, step: number | null | undefined) =>
  step == null ? part : tx`${part} from step ${step}`;

/** Where a test found the run went another way, in short words; none when it did not say. */
function placeShort(test: EngineChangeTested): string | null {
  const d = test.differs;
  const failed = (name: string) => (test.stages ?? []).some((s) => s.name === name && s.passes === false);
  if (failed("loads")) return tx("the change does not load");
  if (!d || d.step === null || d.step === undefined) return null;
  const step = d.step;
  if (d.entity && d.component && d.field && d.value != null && d.was != null) {
    const thing = `${d.entity}.${d.component}.${d.field}`;
    const value = d.value;
    const was = d.was;
    const under = test.on?.landing ?? 0;
    // Both said the part, and together it is not what this change made it alone.
    if (failed("plays") && under > 0) return tx`${thing} is ${value} with landing ${under} under it, ${was} alone`;
    return tx`at step ${step} ${thing} is ${value} and was ${was}`;
  }
  return d.said ? tx`at step ${step} a thing came or went where it did not say` : null;
}

/** What `change.test` answered. */
export function testWords(test: EngineChangeTested): Said {
  if (test.passes === true) {
    const parts = (test.said ?? []).map((s) => fromStep(s.part, s.first_differs));
    const where = parts.join(", ");
    return said("passes", tx("Passes"), where ? tx`differs only where it said: ${where}` : "", test.line);
  }
  return said("fails", tx("Fails"), placeShort(test) ?? "", test.line);
}

/** What `copy.land` answered: landed, held by its test, or waiting for the person. */
export function landedWords(landed: EngineCopyLanded): Said {
  if (landed.landed === true) {
    const n = landed.landing ?? 0;
    const files = (landed.wrote ?? []).map((one) => one.path).join(", ");
    return said("landed", tx("Landed"), files ? tx`landing ${n}: ${files}` : tx`landing ${n}`, landed.line);
  }
  if (landed.waits) return said("waits", tx("Waits for you"), "", landed.line);
  const place = landed.test ? placeShort(landed.test) : null;
  return said("held", tx("Held"), place ?? "", landed.line);
}

/** What `copy.rebase` answered. */
export function rebasedWords(rebased: EngineCopyRebased): Said {
  const landing = rebased.base?.landing ?? 0;
  const files = (rebased.merged ?? []).join(", ");
  return said(
    "done",
    tx("Rebased"),
    files ? tx`on landing ${landing}: ${files} merged` : tx`on landing ${landing}: nothing to merge`,
  );
}

/** The word for a refusal of each command the person can press. */
const NOT: Record<string, () => string> = {
  land: () => tx("Not landed"),
  rebase: () => tx("Not rebased"),
  drop: () => tx("Not dropped"),
  test: () => tx("Not tested"),
  undo: () => tx("Not taken back"),
  park: () => tx("Not parked"),
  wake: () => tx("Not woken"),
  give: () => tx("Not handed over"),
};

/** What the engine refused, by its known sentences; any other is the word alone, its words behind Why. */
export function refusedWords(what: keyof typeof NOT | string, message: string): Said {
  const word = (NOT[what] ?? NOT.land!)();
  const clash =
    /^E0477: [\w.]+ wrote nothing: (.+?): (?:line (\d+)|lines (\d+) to (\d+)) of this copy/.exec(message) ??
    /^E0477: [\w.]+ wrote nothing: (.+?): \S+ is .+? \(line (\d+)\) in this copy and .+? \(line \2\) in the game as it is now,/.exec(
      message,
    );
  if (clash) {
    const file = clash[1]!;
    const line = clash[2];
    const [first, last] = [clash[3], clash[4]];
    return said(
      "refused",
      word,
      line
        ? tx`line ${line} of ${file} changed on both sides since this copy began`
        : tx`lines ${first} to ${last} of ${file} changed on both sides since this copy began`,
      message,
    );
  }
  if (/^E0478\b/.test(message)) return said("refused", word, tx("nothing to land"), message);
  if (/^E0473\b/.test(message)) return said("refused", word, tx("this copy is gone"), message);
  if (/^E0474\b/.test(message)) return said("refused", word, tx("only the person who made it may"), message);
  if (/^E0470\b/.test(message)) return said("refused", word, tx("the latest landing is taken back first"), message);
  if (/^E0479\b/.test(message))
    return said("refused", word, tx("as many copies as the engine keeps: drop one first"), message);
  if (/^E0480\b/.test(message)) return said("refused", word, tx("that agent is in another copy"), message);
  if (/^E0481\b/.test(message))
    return said("refused", word, tx("busy with a command, or found with no record of where it began"), message);
  return said("refused", word, "", message);
}

/** Where a sentence of the engine's says a run went another way, in short words. */
function heldShort(line: string): string | null {
  const top = /on top of landing (\d+) \([^)]*\), at step \d+ (\S+) is (\S+) and was (\S+) with the change alone/.exec(
    line,
  );
  if (top) {
    const under = top[1]!;
    const thing = top[2]!;
    const value = top[3]!;
    const was = top[4]!;
    return tx`${thing} is ${value} with landing ${under} under it, ${was} alone`;
  }
  const at = /at step (\d+) (\S+) is (\S+) and was (\S+?)[;.]?(?:\s|$)/.exec(line);
  if (at) {
    const step = at[1]!;
    const thing = at[2]!;
    const value = at[3]!;
    const was = at[4]!;
    return tx`at step ${step} ${thing} is ${value} and was ${was}`;
  }
  const thing = /at step (\d+) the entity (\S+)/.exec(line);
  if (thing) {
    const step = thing[1]!;
    return tx`at step ${step} a thing came or went where it did not say`;
  }
  return null;
}

/** A copy's last test as `copy.list` keeps it: its verdict and where, in short words. */
export function copyTestWords(test: EngineCopyTest): Said {
  if (test.passes === true) {
    const where = (test.first ?? []).map((f) => fromStep(f.part, f.step)).join(", ");
    return said("passes", tx("Passes"), where ? tx`differs only where it said: ${where}` : "", test.line);
  }
  return said("fails", tx("Fails"), heldShort(test.line ?? "") ?? "", test.line);
}

/** One entry of the line, from its sentence and what it keeps. */
export function entryWords(entry: EngineLanding): Said {
  const line = entry.line ?? "";
  if (entry.undone) return said("done", tx("Taken back"), "", line);
  if (entry.verdict === "landed") {
    const n = entry.landing ?? entry.n;
    const files = (entry.files ?? []).map((f) => `${f.path}:${f.from}`).join(", ");
    // A landing of an earlier session: the engine keeps it in the log, not in this session's undo.
    const earlier = entry.change === null && entry.undone === null;
    return said("landed", tx`Landed ${n}`, earlier ? tx`${files} · in an earlier session` : files, line);
  }
  return said("held", tx("Held"), heldShort(line) ?? "", line);
}
