/**
 * Says in the dock, once and calmly when a game opens, that its folder cannot be written, and
 * each write the host refuses for that (unwritable.ts) as it happens.
 */
import { tx } from "@/platform/i18n";
import { call, commands } from "@/platform/ipc";
import { happened } from "./saying";
import { useStudio } from "./store";
import { sayRefusalsWith, useUnwritable } from "./unwritable";

/** Asks, each time a game is open and ready, whether its folder can be written, and says it once when not. */
export function installUnwritable(): () => void {
  let asked: string | null = null;
  const ask = (s: { phase: string; project: string | null }) => {
    if (s.phase !== "ready" || !s.project || s.project === asked) return;
    const project = (asked = s.project);
    void Promise.resolve(call(commands.engineFolderWrites()))
      .catch(() => true)
      .then((writes) => {
        if (useStudio.getState().project !== project) return;
        useUnwritable.setState({ locked: !writes });
        if (writes) return;
        happened({
          key: `unwritable:${project}`,
          what: tx("This folder cannot be written: the game plays, and changes are not kept"),
        });
      });
  };
  sayRefusalsWith(happened);
  const off = useStudio.subscribe(ask);
  ask(useStudio.getState());
  return () => {
    off();
    sayRefusalsWith(null);
    useUnwritable.setState({ locked: false });
  };
}
