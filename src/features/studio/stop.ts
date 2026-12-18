/**
 * Why the game is not going on, as one thing to show: a project that will not start, a
 * script that failed at a step, or a saved script that did not load. Built from the fields
 * the engine gives (code, file, line, message), never by reading its sentences.
 */
import type { EngineNil, EngineProblem, EngineReload } from "@/platform/ipc";
import { projectFolder, relativeTo } from "./model";

export interface Stop {
  /** `tool`: the engine tool itself is missing or too old. */
  when: "tool" | "start" | "step" | "reload";
  /** The file as an absolute path, and as the project names it. */
  file: string | null;
  name: string | null;
  /** 0-based. */
  line: number | null;
  code: string | null;
  /** The engine's explanation, without the place it repeats from its own fields. */
  message: string;
  /** The thing a script was running for when it failed, as the engine names it; when it says. */
  entity?: string | null;
  /** The value that had none, when the script indexed or called it and the engine names it. */
  nil?: EngineNil | null;
}

interface From {
  phase: string;
  project: string | null;
  problem: string | null;
  problemAt: "tool" | "start" | "step" | null;
  refusal: EngineProblem | null;
  check: readonly EngineProblem[];
  reloads: readonly EngineReload[];
}

/**
 * The engine starts a message with what its fields already say (`E0301 pong.luau line 15: `).
 * That head is rebuilt from the fields and taken off when the message starts with it.
 */
export function explanation(message: string, code: string | null, name: string | null, line: number | null): string {
  const heads = [
    code && name && line !== null ? `${code} ${name} line ${line + 1}: ` : null,
    code && name ? `${code} ${name}: ` : null,
    code ? `${code}: ` : null,
    code ? `${code} ` : null,
  ];
  for (const head of heads) if (head && message.startsWith(head)) return message.slice(head.length);
  // A scene's problem names the file first, as the engine was given it (`games/bad/level.toml: E0103 line 27: `).
  const scene = code && name && line !== null ? `${name}: ${code} line ${line + 1}: ` : null;
  const at = scene ? message.indexOf(scene) : -1;
  if (scene && at >= 0 && !/\s/.test(message.slice(0, at))) return message.slice(at + scene.length);
  return message;
}

function fromProblem(when: Stop["when"], problem: EngineProblem, project: string | null): Stop {
  const name = problem.file && project ? (relativeTo(projectFolder(project), problem.file) ?? problem.file) : null;
  return {
    when,
    file: problem.file,
    name,
    line: problem.line,
    code: problem.code,
    message: explanation(problem.message, problem.code, name, problem.line),
    entity: problem.entity ?? null,
    ...(problem.nil ? { nil: problem.nil } : null),
  };
}

/** The tool names itself before its message (`frost serve: …`); that is ours to know, not the person's. */
const toolHead = /^frost [a-z]+: /;

export function stopOf(state: From): Stop | null {
  const firstError = state.check.find((p) => p.error) ?? null;
  if (state.problem !== null) {
    const when = state.problemAt ?? "step";
    if (when === "step" && state.refusal) return fromProblem("step", state.refusal, state.project);
    if (when === "start" && firstError) return fromProblem("start", firstError, state.project);
    return { when, file: null, name: null, line: null, code: null, message: state.problem.replace(toolHead, "") };
  }
  const last = state.reloads.at(-1);
  if (state.phase === "ready" && last && !last.ok) {
    if (firstError) return fromProblem("reload", firstError, state.project);
    return { when: "reload", file: null, name: last.script, line: null, code: null, message: last.error ?? "" };
  }
  return null;
}

/**
 * A script that failed part way through a step, with the game's picture still there: the
 * game is held at that step and stays in view, and the stop is said under it, not over it.
 */
export function holds(stop: Stop | null, drawn: boolean): stop is Stop {
  return stop !== null && stop.when === "step" && drawn;
}

/** The scene's name as a person says it: `room1` for `scenes/room1.toml`. */
export function sceneName(scene: string | null): string | null {
  const name = scene
    ?.split("/")
    .pop()
    ?.replace(/\.toml$/, "");
  return name || null;
}

/** The engine's own words as the end of one sentence: a full stop, and no space before it. */
export function sentenceEnd(message: string): string {
  const said = message.trim();
  return said === "" || /[.!?]$/.test(said) ? said : `${said}.`;
}

export interface ExcerptLine {
  /** 1-based, as a person counts lines. */
  number: number;
  text: string;
  /** The line the script stopped at. */
  at: boolean;
}

/**
 * The lines of a file around the one a script stopped at (0-based `line`), `around` each
 * side (or `before` it and `around` after), as the file is now. Indentation the lines share is kept: they are shown as written.
 */
export function excerpt(text: string, line: number, around = 1, before = around): ExcerptLine[] {
  const lines = text.split("\n");
  if (line < 0 || line >= lines.length) return [];
  const from = Math.max(0, line - before);
  const to = Math.min(lines.length - 1, line + around);
  return lines.slice(from, to + 1).map((text, i) => ({
    number: from + i + 1,
    text: text.replace(/\r$/, "").replace(/\t/g, "    "),
    at: from + i === line,
  }));
}

/** What to tell an agent so it can fix the stop: the place and the engine's own words. */
export function stopTask(stop: Stop): string {
  const place = stop.name ? (stop.line === null ? stop.name : `${stop.name}, line ${stop.line + 1}`) : null;
  const what =
    stop.when === "start"
      ? "The game will not start."
      : stop.when === "reload"
        ? "A saved script did not load into the running game."
        : "The game stopped while running.";
  return [
    what,
    place ? `Where: ${place}` : null,
    stop.entity ? `While running for: ${stop.entity}` : null,
    stop.code ? `Engine code: ${stop.code}` : null,
    `Engine message: ${stop.message}`,
    "Fix the cause in the project's files, then check that the game starts and keeps running.",
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * Where on a line the value that had none is written, for its mark under the words: the first
 * time the line names it whole (not inside a longer name); null when it does not.
 */
export function nilAt(text: string, name: string): { from: number; to: number } | null {
  if (!name) return null;
  let from = text.indexOf(name);
  while (from >= 0) {
    const before = text[from - 1] ?? " ";
    const after = text[from + name.length] ?? " ";
    if (!/[\w.:]/.test(before) && !/\w/.test(after)) return { from, to: from + name.length };
    from = text.indexOf(name, from + 1);
  }
  return null;
}

/**
 * Where on a line each of `names` is written whole, in the order they stand, none over
 * another: the marks of the values that may have had none.
 */
export function nilMarks(text: string, names: readonly string[]): { from: number; to: number }[] {
  const found = names.flatMap((name) => nilAt(text, name) ?? []).sort((a, b) => a.from - b.from);
  return found.filter((at, i) => i === 0 || at.from >= found[i - 1]!.to);
}
