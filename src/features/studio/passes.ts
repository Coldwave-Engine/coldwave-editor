/**
 * How many passes the game's frame is drawn in, as the engine compiled them (`render.passes`:
 * the frame graph as it runs, the passes it dropped left out). Read once a game, and again when
 * its files are loaded anew; null from an engine that does not say.
 */
import { create } from "zustand";
import { call, commands } from "@/platform/ipc";
import type { Pass } from "./drawsIn";
import { useStudio } from "./store";

/** How many passes, and each as the engine answers it (what it draws, between which layers); null from an engine that does not say. */
export const usePasses = create<{ count: number | null; list: Pass[] | null }>(() => ({ count: null, list: null }));

export async function readPasses(): Promise<void> {
  const project = useStudio.getState().project;
  const said = await call(commands.engineRead("render.passes", "{}"))
    .then((text) => JSON.parse(text) as { passes?: Pass[] })
    .catch(() => null);
  if (useStudio.getState().project !== project) return;
  const list = Array.isArray(said?.passes) ? said.passes : null;
  usePasses.setState({ count: list ? list.length : null, list });
}

/** Follows the game: read when one stands ready, forgotten with it. */
export function installPasses(): () => void {
  return useStudio.subscribe((s, was) => {
    if (s.project === was.project && s.phase === was.phase) return;
    usePasses.setState({ count: null, list: null });
    if (s.phase === "ready") void readPasses();
  });
}
