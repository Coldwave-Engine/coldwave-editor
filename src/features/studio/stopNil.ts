/**
 * The value a failed step found with none, in a person's words, as the frame's M7 says it
 * ("state.speed has no value, so it cannot be multiplied."): what the script tried to do with
 * it, since when it has had none, and the answer to "Why has it no value?" from the line the
 * engine says last wrote it. Every word is from the engine's record of the failure (error data
 * `nil`): an engine that names no operator, or no writer, is said as before.
 */
import { create } from "zustand";
import type { useTx } from "@/platform/i18n";
import type { EngineNil } from "@/platform/ipc";
import type { StudioAction } from "./actions";
import { setStudioLayout } from "./layout";
import { PROJECT_CONTEXT } from "./model";
import { stopOf, type Stop } from "./stop";
import { useStudio } from "./store";
import { editorService } from "@/workbench/contributions";

type Tx = ReturnType<typeof useTx>;

/**
 * Every expression the value may be, the engine's first: with more than one written on the
 * line the engine does not know which had no value, and neither does the sentence.
 */
export function nilNames(nil: EngineNil): string[] {
  return [nil.name, ...(nil.also ?? [])];
}

/** "state.n", "state.n or state.best", "a, b or c". */
function either(names: readonly string[], tx: Tx): string {
  if (names.length < 2) return names[0] ?? "";
  const first = names.slice(0, -1).join(", ");
  const last = names.at(-1)!;
  return tx`${first} or ${last}`;
}

/** What arithmetic it was given to, by the engine's word for the operator. */
function arithmetic(name: string, op: string | null, tx: Tx): string {
  switch (op) {
    case "add":
      return tx`${name} has no value, so it cannot be added.`;
    case "sub":
      return tx`${name} has no value, so it cannot be subtracted.`;
    case "mul":
      return tx`${name} has no value, so it cannot be multiplied.`;
    case "div":
    case "idiv":
    case "mod":
      return tx`${name} has no value, so it cannot be divided.`;
    case "pow":
      return tx`${name} has no value, so it cannot be raised to a power.`;
    case "unm":
      return tx`${name} has no value, so it cannot be made negative.`;
    default:
      return tx`${name} has no value, so nothing can be worked out with it.`;
  }
}

/**
 * The sentence for the value that had none; null for a use this editor has no words for (a
 * later engine's), where the engine's own sentence stands.
 */
export function nilWords(nil: EngineNil, tx: Tx): string | null {
  const name = either(nilNames(nil), tx);
  const key = nil.key ?? null;
  switch (nil.how) {
    case "call":
      return tx`${name} has no value, so it cannot be called.`;
    case "index":
      return key !== null
        ? tx`${name} has no value, so it has no ${key} to read.`
        : tx`${name} has no value, so nothing can be read from it.`;
    case "arithmetic":
      return arithmetic(name, nil.op ?? null, tx);
    case "compare":
      return tx`${name} has no value, so it cannot be compared.`;
    case "concatenate":
      return tx`${name} has no value, so it cannot be joined to text.`;
    case "length":
      return tx`${name} has no value, so it has no length to read.`;
    default:
      return null;
  }
}

/** The line that last wrote the value, as a place a person reads: "lever.luau:9". */
export function writerPlace(nil: EngineNil): string | null {
  const wrote = nil.lastWritten ?? null;
  return wrote ? `${wrote.name.split("/").pop()}:${wrote.line + 1}` : null;
}

/**
 * The answer to "Why has it no value?", from what the engine says: the line that left it with
 * none and the step it did so at, or that it never had one. Null when the engine says neither
 * (one before it said the writer, a value it cannot follow): the question is then not offered.
 */
export function nilWhy(nil: EngineNil, tx: Tx): string | null {
  const wrote = nil.lastWritten ?? null;
  const { name } = nil;
  if (wrote) {
    const [file, line, step] = [wrote.name, wrote.line + 1, wrote.step];
    return tx`Line ${line} of ${file} left ${name} with no value at step ${step}, and it has had none since.`;
  }
  if (nil.since === 0) return tx`Nothing has given ${name} a value since the game started.`;
  return null;
}

/** Which stop "Why has it no value?" was asked of: the answer is that stop's alone. */
export function whyKey(stop: Stop, step: number): string {
  return `${stop.file}:${stop.line}:${step}:${stop.nil?.name ?? ""}`;
}

export const useStopWhy = create<{ asked: string | null }>(() => ({ asked: null }));

export function stopNilActions(): StudioAction[] {
  return [
    {
      id: "studio.stop.why",
      title: "Why has it no value?",
      sentence: "Say why the value the game stopped on has none",
      description:
        "Under a game held where a script failed on a value with none: says which line last left it with no value and at which step, as the engine answers it, or that nothing ever gave it one. Asked again, the answer is put away. Does nothing when the engine says neither.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => {
        const state = useStudio.getState();
        const stop = stopOf(state);
        if (!stop?.nil) return;
        const key = whyKey(stop, state.step);
        useStopWhy.setState(({ asked }) => ({ asked: asked === key ? null : key }));
      },
    },
    {
      id: "studio.stop.writer",
      title: "Open the line that last wrote the value",
      sentence: "Open the line that left the value with none",
      description:
        "Opens, in Code, the line the engine says last wrote the value a script failed on. Does nothing when the engine names no such line.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: async () => {
        const wrote = stopOf(useStudio.getState())?.nil?.lastWritten;
        if (!wrote) return;
        setStudioLayout("code");
        await editorService().openFile(wrote.file, { focus: true, selection: { line: wrote.line, col: 0 } });
      },
    },
  ];
}
