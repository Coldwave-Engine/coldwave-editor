/**
 * Where a text on trial differs from the kept one, place by place: the lines that differ
 * (trialFiles.ts works them out, the fewest that turn one text into the other, which is how
 * the host counts a file's "+N −M" too) gathered into the places they stand at. What the
 * text in Code draws a change on trial from.
 */
import { countsText } from "./door";
import type { DiffLine } from "./trialFiles";
import { notAfter } from "./notAfter";

/** One place the texts differ. */
export interface Hunk {
  /** The line (from 1) of the text now where it begins: its first line put in, or the line the ones taken out stood before. */
  at: number;
  /** How many lines of the text now, from `at`, were put in. */
  added: number;
  /** The line (from 1) of the kept text its first line taken out was (or would stand at). */
  was: number;
  /** The lines taken out, as the kept text wrote them. */
  removed: string[];
}

/**
 * The places of the lines that differ, in order: lines taken out and put in with no kept line
 * between them are one place. None for texts too far apart to compare (`lines` null): nothing
 * is said rather than something wrong.
 */
export function hunksOf(lines: readonly DiffLine[] | null): Hunk[] {
  const hunks: Hunk[] = [];
  let open: Hunk | null = null;
  // How many lines further down a kept line stands now than in the kept text.
  let down = 0;
  for (const one of lines ?? []) {
    // Where the line stands, or would stand, in the text now.
    const now = one.sign === "+" ? one.line : one.line + down;
    if (!open || now !== open.at + open.added) {
      open = { at: now, added: 0, was: now - down, removed: [] };
      hunks.push(open);
    }
    if (one.sign === "+") {
      open.added++;
      down++;
    } else {
      open.removed.push(one.text);
      down--;
    }
  }
  return hunks;
}

/** How many lines the places put in and took out, in all. */
export function hunkCounts(hunks: readonly Hunk[]): { added: number; removed: number } {
  return hunks.reduce((sum, hunk) => ({ added: sum.added + hunk.added, removed: sum.removed + hunk.removed.length }), {
    added: 0,
    removed: 0,
  });
}

/** "+2 −1" as the frame writes it: the door's one wording of a file's counts, under its name here. */
export const countsWords = countsText;

const NUMBER = /-?\d+(?:\.\d+)?(?![\w.])/g;

/** The numbers standing alone in `line` (nothing of a word or a dot just before or after), and the text around them. */
function numbersIn(line: string): { values: string[]; parts: string[] } {
  const values: string[] = [];
  const parts: string[] = [];
  let last = 0;
  for (const m of notAfter(line, NUMBER, /[\w.]/)) {
    values.push(m[0]);
    parts.push(line.slice(last, m.index));
    last = m.index + m[0].length;
  }
  parts.push(line.slice(last));
  return { values, parts };
}

/**
 * The one number a line was changed in: `before` and `after` as the two lines write them, when
 * the lines are the same but for a single number. Null for any other change (words, two numbers,
 * a number put in or taken out): nothing is said rather than a guess.
 */
export function numberChange(was: string, now: string): { before: string; after: string } | null {
  const [x, y] = [numbersIn(was), numbersIn(now)];
  const [a, b] = [x.values, y.values];
  if (a.length === 0 || a.length !== b.length) return null;
  const [ra, rb] = [x.parts, y.parts];
  if (ra.length !== rb.length || ra.some((part, i) => part !== rb[i])) return null;
  const differs = a.flatMap((n, i) => (n === b[i] ? [] : [i]));
  if (differs.length !== 1) return null;
  const at = differs[0]!;
  return { before: a[at]!, after: b[at]! };
}
