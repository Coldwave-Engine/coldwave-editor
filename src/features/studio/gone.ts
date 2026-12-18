/**
 * The picked thing left behind when the game moves to another scene: it is picked again by its
 * name there (the store's pickedIn), and when there is none of its name it is let go quietly and
 * the dock says so for its seconds, "hero is not in room2". Never a stop, nothing red. The engine
 * says how it went (`blame.gone`): the scene it went to names the sentence, and the engine's own
 * words ("hero went with room1.toml at step 3, when rooms.luau:4 loaded room2.toml") are its title.
 */
import { createElement } from "react";
import { tx } from "@/platform/i18n";
import { call, commands } from "@/platform/ipc";
import { happened } from "./saying";
import { sceneName } from "./stop";
import { useStudio } from "./store";
import { thingById, thingNamed } from "./thingIndex";

/** A let-go and the scene it was picked in left this close together are one: the scene took the thing away. */
const TOGETHER_MS = 2000;

/** The picked thing's name, as the game names it. */
function pickedName(s: ReturnType<typeof useStudio.getState>): string | null {
  return thingById(s.entities, s.selection)?.name ?? null;
}

export function installGone(): () => void {
  const at = useStudio.getState();
  // The thing picked last, and the scene it was picked in.
  let picked = pickedName(at);
  let pickedScene = at.scene;
  let droppedAt = -Infinity;
  return useStudio.subscribe((s, was) => {
    const now = Date.now();
    // Another game: the thing picked in the last one is not looked for in this one.
    if (s.project !== was.project) {
      picked = null;
      pickedScene = s.scene;
      droppedAt = -Infinity;
    }
    if (s.selection) {
      picked = pickedName(s) ?? picked;
      pickedScene = s.scene;
      droppedAt = -Infinity;
    } else if (was.selection) droppedAt = now;
    const name = picked;
    const scene = sceneName(s.scene);
    if (s.selection || !name || !scene || s.phase !== "ready" || s.scene === pickedScene) return;
    if (now - droppedAt > TOGETHER_MS || thingNamed(s.entities, name) !== undefined) return;
    picked = null;
    void say(name, scene, now);
  });
}

/** Says the thing gone: in the engine's words when it can say how it went, else from what the editor saw. */
async function say(name: string, seen: string, at: number): Promise<void> {
  const gone = await call(commands.engineGone(name)).catch(() => null);
  const went = gone && !gone.alive ? gone : null;
  const scene = sceneName(went?.to ?? null) ?? seen;
  const sentence = tx`${name} is not in ${scene}`;
  happened({
    key: `gone:${name}:${scene}:${at}`,
    what: went?.said ? createElement("span", { title: went.said }, sentence) : sentence,
  });
}
