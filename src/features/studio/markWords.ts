/**
 * What the rail says of a decision of one change of a file ("You put back one change in
 * main.luau", not the whole file), and of a script the engine loaded: one the person just
 * made is made, not changed.
 */
import type { useTx } from "@/platform/i18n";

type Tx = ReturnType<typeof useTx>;

/** A Keep or a Not this one of one change of a file (`did` "change"); null for anything else. */
export function oneChangeWords(d: { kind: string; files: readonly string[]; did?: string }, tx: Tx): string | null {
  const file = d.files[0];
  if (d.did !== "change" || !file) return null;
  if (d.kind === "putBack") return tx`You put back one change in ${file}`;
  if (d.kind === "kept") return tx`You kept one change in ${file}`;
  return null;
}

/**
 * A script loaded by the engine (`r`, among `reloads`): "You made wind.luau" the first time a
 * script the person added to the game (a `fileAdded` decision) is loaded; "main.luau renamed to
 * rules.luau" the first time one is loaded under the name a rename gave it (`renamedFrom`, its
 * name before); else as before.
 * `you`: the person saved it.
 */
export function reloadWords(
  r: { number: number; script: string; ok: boolean },
  reloads: readonly { number: number; script: string }[],
  decisions: readonly { kind: string; files: readonly string[] }[],
  you: boolean,
  tx: Tx,
  renamedFrom: (script: string) => string | null = () => null,
): { label: string; you: boolean } {
  const script = r.script;
  if (!r.ok) return { label: tx`${script} did not load`, you };
  const added = decisions.some((d) => d.kind === "fileAdded" && d.files[0] === script);
  const first = !reloads.some((o) => o.script === script && o.number < r.number);
  if (added && first) return { label: tx`You made ${script}`, you: true };
  // Loaded under a name it was just given: renamed, not changed.
  const was = first ? renamedFrom(script) : null;
  if (was) return { label: tx`${was} renamed to ${script}`, you: true };
  return { label: you ? tx`You changed ${script}` : tx`${script} changed`, you };
}
