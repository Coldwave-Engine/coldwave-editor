/**
 * The engine's complete CLI catalog, shared by the composer Skills popup. Content paging
 * belongs to skills.get; --list --json returns both families as separate complete arrays.
 * Add also updates; Remove and its inverse leave edits alone, as the engine decides.
 */
import { create } from "zustand";
import type { EngineSkill, EngineSkillFiles } from "@/bindings";
import { call, commands } from "@/platform/ipc";
import { useProject } from "@/platform/project";
import { refreshSkillsCatalog } from "./skillsModel";

export type CatalogSkill = EngineSkill;

/** The folder a skill's files go in: their common start, as Add says it. */
export function folderOf(files: readonly string[]): string | null {
  if (!files.length) return null;
  const parts = files.map((f) => f.split("/").slice(0, -1));
  const common: string[] = [];
  for (let i = 0; parts.every((p) => i < p.length && p[i] === parts[0]![i]); i++) common.push(parts[0]![i]!);
  return common.length ? `${common.join("/")}/` : null;
}

type Said = { ok: boolean; line: string; added: boolean; removed?: boolean };
export const useEngineSkills = create<{
  catalog: CatalogSkill[] | null;
  loaded: boolean;
  error: string | null;
  busy: string | null;
  said: Record<string, Said>;
}>(() => ({ catalog: null, loaded: false, error: null, busy: null, said: {} }));

const why = (e: unknown) => (e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e));
let generation = 0;
let reading = 0;
// A reply or Undo from the previous game must never become an action in the next one.
useProject.subscribe((state, previous) => {
  if (state.project?.root === previous.project?.root) return;
  generation++;
  reading++;
  useEngineSkills.setState({ catalog: null, loaded: false, error: null, busy: null, said: {} });
});

export async function readEngineSkills(): Promise<void> {
  const request = ++reading;
  try {
    const catalog = await call(commands.engineSkillsList());
    if (request === reading) useEngineSkills.setState({ catalog, loaded: true, error: null });
  } catch (e) {
    if (request !== reading) return;
    const message = why(e);
    // r336 refuses the discovery flags with E0501. Other failures remain visible.
    useEngineSkills.setState({ catalog: null, loaded: true, error: message.includes("E0501") ? null : message });
  }
}

/** Hold the row busy until both lists reflect the completed write. */
async function changed(name: string, operation: () => Promise<Said | null>): Promise<void> {
  if (useEngineSkills.getState().busy) return;
  const game = generation;
  reading++;
  useEngineSkills.setState({ busy: name });
  const result = await operation();
  if (game !== generation) return;
  useEngineSkills.setState((s) => {
    const { [name]: _, ...said } = s.said;
    return { said: result ? { ...said, [name]: result } : said };
  });
  await Promise.all([readEngineSkills(), refreshSkillsCatalog()]);
  if (game === generation) useEngineSkills.setState({ busy: null });
}

type InstallWords = {
  done: (files: EngineSkillFiles, folder: string, added: boolean) => string;
  refused: (why: string) => string;
};

/** Adds one catalog skill, or updates it. Undo of Remove restores the engine's files. */
export async function installSkill(name: string, words: InstallWords, restoring = false): Promise<void> {
  const skill = useEngineSkills.getState().catalog?.find((s) => s.name === name);
  if (!skill) return;
  const added = skill.status === "new" && !restoring;
  await changed(name, async () => {
    try {
      const files = await call(commands.engineSkillsInstall([name]));
      return {
        ok: true,
        line: words.done(files, folderOf(skill.files) ?? "", added),
        added: added && files.written.length > 0,
      };
    } catch (e) {
      return { ok: false, line: words.refused(why(e)), added: false, removed: restoring };
    }
  });
}

type RemoveWords = { kept: (files: number) => string; refused: (why: string) => string };

/** Removes only the files still equal to the engine's recorded bytes. */
export async function removeSkill(
  name: string,
  words: RemoveWords & { done: (files: number) => string },
): Promise<void> {
  await changed(name, async () => {
    try {
      const { written, kept } = await call(commands.engineSkillsRemove(name));
      return {
        ok: true,
        line: [words.done(written.length), kept.length ? words.kept(kept.length) : null].filter(Boolean).join(" · "),
        added: false,
        removed: written.length > 0,
      };
    } catch (e) {
      return { ok: false, line: words.refused(why(e)), added: false };
    }
  });
}

/** Takes out what Add wrote: an edited file is kept and named. */
export async function undoAdd(name: string, words: RemoveWords): Promise<void> {
  await changed(name, async () => {
    try {
      const { kept } = await call(commands.engineSkillsRemove(name));
      return kept.length ? { ok: false, line: words.kept(kept.length), added: false } : null;
    } catch (e) {
      return { ok: false, line: words.refused(why(e)), added: true };
    }
  });
}
