/**
 * What a place in a script's text is about, read from the text alone: the `[tuning]` numbers a
 * script names (`tuning.speed`) and the project file writes (`speed = 48` under `[tuning]`), the
 * parts' fields a line reads or writes (`set(player, "Transform", "x", x)`), and the change on
 * trial a line stands in. Code's keys (⌥W, ⌥K, ⌥N), its scrubbed numbers and what a line last
 * wrote are worked out from these; nothing here knows the page or the engine.
 */
import type { Hunk } from "./trialDiff";

/** A stretch of one line, columns from 0, `to` past its end. */
export interface Span {
  from: number;
  to: number;
}

/** A tuning number named on a line: `name` as `[tuning]` writes it, `span` the whole `tuning.name`. */
export interface TuningName extends Span {
  name: string;
}

/** A part's field a line reads (`get`) or writes (`set`). */
export interface FieldUse extends Span {
  write: boolean;
  component: string;
  field: string;
}

/** What Why? is asked of at a place: a tuning number, a part's field, or nothing it can say. */
export type WhyAsk =
  | { kind: "tuning"; name: string }
  | { kind: "value"; component: string; field: string }
  | { kind: "nothing" };

/** Where a line's code ends: a `--` comment outside a string is not code. */
export function codeEnd(line: string): number {
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    else if (ch === "-" && line[i + 1] === "-") return i;
  }
  return line.length;
}

const TUNING = /\btuning\s*\.\s*([A-Za-z_]\w*)/g;
const FIELD = /(?:^|[^\w.])((get|set)\s*\(\s*[^,()]+,\s*["']([^"']+)["']\s*,\s*["']([^"']+)["'])/g;

/** The tuning numbers a line of a script names, in its code (not in a comment). */
export function tuningNames(line: string): TuningName[] {
  const code = line.slice(0, codeEnd(line));
  return [...code.matchAll(TUNING)].map((m) => ({ name: m[1]!, from: m.index, to: m.index + m[0].length }));
}

/** The parts' fields a line of a script reads and writes, in its code. */
export function fieldUses(line: string): FieldUse[] {
  const code = line.slice(0, codeEnd(line));
  return [...code.matchAll(FIELD)].map((m) => {
    const from = m.index + m[0].length - m[1]!.length;
    return { write: m[2] === "set", component: m[3]!, field: m[4]!, from, to: m.index + m[0].length };
  });
}

/**
 * The numbers the project file writes under `[tuning]`: on each such line, the number's name and
 * the stretch of its value (`speed = 48`, or `jump = { value = 280, … }`). Lines from 1.
 */
export function tuningLines(text: string): Map<number, TuningName> {
  const out = new Map<number, TuningName>();
  let table = "";
  text.split("\n").forEach((raw, at) => {
    const head = /^\s*\[([\w.-]+)\]/.exec(raw);
    if (head) return void (table = head[1]!);
    if (table !== "tuning") return;
    const one = /^(\s*)([\w-]+)(\s*=\s*(?:\{[^}]*?\bvalue\s*=\s*)?)(-?\d[\d_]*(?:\.\d+)?)/.exec(raw);
    if (!one) return;
    const from = one[1]!.length + one[2]!.length + one[3]!.length;
    out.set(at + 1, { name: one[2]!, from, to: from + one[4]!.length });
  });
  return out;
}

/** The one of `spans` the column `at` stands in or at the end of; else the line's first. */
function under<S extends Span>(spans: readonly S[], at: number): S | null {
  return spans.find((s) => at >= s.from && at <= s.to) ?? spans[0] ?? null;
}

/**
 * What Why? (⌥W) asks about at column `at` of `line`: the tuning number or part's field the caret
 * is on, else the first of them on the line. `tuning` is the project file's `[tuning]` line
 * there, when the text is the project file's.
 */
export function whyAt(line: string, at: number, tuning?: TuningName | null): WhyAsk {
  if (tuning) return { kind: "tuning", name: tuning.name };
  const asks: (Span & { ask: WhyAsk })[] = [
    ...tuningNames(line).map((n) => ({ ...n, ask: { kind: "tuning" as const, name: n.name } })),
    ...fieldUses(line).map((f) => ({
      ...f,
      ask: { kind: "value" as const, component: f.component, field: f.field },
    })),
  ].sort((a, b) => a.from - b.from);
  return under(asks, at)?.ask ?? { kind: "nothing" };
}

/**
 * The change on trial line `line` (from 1) stands in: one that put lines in holds them; one that
 * only took lines out is drawn before its line, so that line is its. Null: none here.
 */
export function hunkAt(hunks: readonly Hunk[], line: number): Hunk | null {
  return hunks.find((h) => (h.added > 0 ? line >= h.at && line < h.at + h.added : line === h.at)) ?? null;
}

/** What a line last wrote, as its end says it: the field's own name and the value. */
export interface Wrote {
  field: string;
  value: string;
}

/**
 * Of the writes the engine names for a thing (`writer` file and line of each field's last write),
 * the ones the lines of `file` made, by line: what each line last wrote to that thing. A line
 * that wrote several fields says them in the order it names them.
 */
export function wroteByLine(
  file: string,
  text: string,
  writers: readonly { component: string; field: string; file: string | null; line: number | null; value: string }[],
): Map<number, Wrote[]> {
  const out = new Map<number, Wrote[]>();
  const lines = text.split("\n");
  for (const w of writers) {
    if (w.file !== file || w.line === null || w.line < 1 || w.line > lines.length) continue;
    // The engine's line is the call that wrote: it must name that field there.
    const named = fieldUses(lines[w.line - 1]!).some(
      (u) => u.write && u.component === w.component && u.field === w.field,
    );
    if (!named) continue;
    const said = out.get(w.line) ?? [];
    said.push({ field: w.field, value: w.value });
    out.set(w.line, said);
  }
  return out;
}

/** The fields a script's text writes, each once: what to ask the engine about a thing. */
export function writtenFields(text: string): { component: string; field: string }[] {
  const seen = new Map<string, { component: string; field: string }>();
  for (const line of text.split("\n"))
    for (const use of fieldUses(line))
      if (use.write) seen.set(`${use.component}.${use.field}`, { component: use.component, field: use.field });
  return [...seen.values()];
}
