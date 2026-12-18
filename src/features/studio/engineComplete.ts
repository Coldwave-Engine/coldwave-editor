/**
 * The names a script can have inside a string, as the engine knows them of the game itself
 * (`script.complete`): its parts and fields, the things of its scene, the events its scripts
 * send, its actions, tuning keys, sounds and scenes. Asked of the buffer as it is, saved or
 * not, at the place, in the engine's lines and UTF-16 columns from 1. Same answers an agent
 * gets through the engine's tools.
 */
import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import { call, commands } from "@/platform/ipc";
import { useStudio } from "./store";

/** Whether the engine says what names go at a place (`script.complete`): unknown until it is asked. */
let engineCompletes: "unknown" | "answers" | "older" = "unknown";

/** The kinds of name the engine knows, as the list marks them. */
const ENGINE_KINDS: Record<string, string> = {
  part: "class",
  field: "property",
  thing: "variable",
  event: "enum",
  action: "keyword",
  tuning: "constant",
  sound: "text",
  scene: "text",
  library: "namespace",
};

interface EngineItem {
  label: string;
  kind: string;
  detail: string;
  about: string;
}

/**
 * Inside a string, or after `tuning.`: where the engine knows the names that go, from the
 * game itself (its parts and fields, the things of its scene, the events its scripts send,
 * its actions, tuning keys, sounds and scenes).
 */
export function engineSpot(before: string): boolean {
  const odd = (quote: string) => (before.split(quote).length - 1) % 2 === 1;
  return odd('"') || odd("'") || /\btuning\.\w*$/.test(before);
}

function engineOption(item: EngineItem, index: number): Completion {
  return {
    // The engine's names of the game first, in its order.
    boost: 99 - Math.min(index, 9),
    label: item.label,
    type: ENGINE_KINDS[item.kind] ?? "text",
    detail: item.detail || undefined,
    info: item.about
      ? () => {
          const dom = document.createElement("div");
          dom.className = "cm-lsp-completion-doc";
          dom.textContent = item.about;
          return dom;
        }
      : undefined,
  } as Completion;
}

/** It is asked again whether the engine answers: another engine, or another game. */
export function forgetEngineCompletes(): void {
  engineCompletes = "unknown";
}

/**
 * The list at a place: inside a string or after `tuning.`, the names the engine answers for
 * this game first, with `local` (the editor's own reading of the reference: the API's
 * functions, a library's members) after them; elsewhere, and from an engine that does not
 * answer, `local` as it is.
 */
export async function withEngine(
  path: string,
  ctx: CompletionContext,
  local: CompletionResult | null,
): Promise<CompletionResult | null> {
  const line = ctx.state.doc.lineAt(ctx.pos);
  if (engineCompletes === "older" || useStudio.getState().phase !== "ready") return local;
  if (!engineSpot(ctx.state.sliceDoc(line.from, ctx.pos))) return local;
  let said: { from: number; items: EngineItem[] };
  try {
    const asked = { file: path, source: ctx.state.doc.toString(), line: line.number, column: ctx.pos - line.from + 1 };
    said = JSON.parse(await call(commands.engineRead("script.complete", JSON.stringify(asked))));
    engineCompletes = "answers";
  } catch (e) {
    if (/E0412/.test(e instanceof Error ? e.message : String(e))) engineCompletes = "older";
    return local;
  }
  if (ctx.aborted) return null;
  const items = said.items ?? [];
  // Nothing from the engine here: the editor's own list stands.
  if (!items.length) return local;
  const from = line.from + said.from - 1;
  const known = new Set(items.map((item) => item.label));
  const same = local && local.from === from ? local.options : [];
  const rest = same.filter((o) => !known.has(o.label));
  // The engine's name, with what the reference page says of it where the editor's reading has more
  // than the engine's one line ("A part, by its name.").
  const infoOf = new Map(same.map((o) => [o.label, o.info]));
  const options = items.map((item, i) => {
    const option = engineOption(item, i);
    return infoOf.get(item.label) ? { ...option, info: infoOf.get(item.label) } : option;
  });
  return { from, options: [...options, ...rest], validFor: /^[\w./ -]*$/ };
}
