/**
 * Fusion's word on the open game, kept beside the check it follows: the game's C# scripts and the
 * ones with a class marked `[FusionCompile]`, what the project asks (`[csharp] fusion`), how each
 * script runs here (`game.info`), and the module the engine's inspector says when no line is
 * refused (`frost fusion inspect`). Asked again each time the check answers, which is after every
 * save of a file of the game (problems.ts); between the save of a script and that answer the
 * script is being checked.
 */
import { create } from "zustand";
import { onEditorEvent } from "@/editor/api";
import { call, commands, type EngineFusion } from "@/platform/ipc";
import { currentEngineSettings } from "@/platform/engineSettings";
import {
  askedOf,
  fusionClasses,
  isDescription,
  isRefusal,
  scriptsOf,
  type FusionClass,
  type GameFusion,
} from "./fusion";
import { projectFolder } from "./model";
import { useStudio } from "./store";

export interface FusionState {
  /** The game's C# as the last check found it; null for a game with no C# script. */
  game: GameFusion | null;
  /** Each script's marked classes, by its absolute path. */
  classes: Record<string, FusionClass[]>;
  /** Fusion's module, when the engine has one to say. */
  module: EngineFusion | null;
  /** The scripts saved since the check last answered. */
  checking: string[];
}

export const useFusion = create<FusionState>(() => ({ game: null, classes: {}, module: null, checking: [] }));

/** A check that never answers lets go of "checking" after this long. */
const GIVE_UP_MS = 120_000;
let asked = 0;

const join = (folder: string, name: string) => (name.startsWith("/") ? name : `${folder}/${name}`);

/** Reads the game's C# and asks the inspector, as the check just answered. */
export async function readFusion(): Promise<void> {
  const { project, check, phase } = useStudio.getState();
  const mine = ++asked;
  const text = project ? await call(commands.fsReadText(project)).catch(() => null) : null;
  const named = text === null ? [] : scriptsOf(text);
  if (!project || !named.length) {
    if (mine === asked) useFusion.setState({ game: null, classes: {}, module: null, checking: [] });
    return;
  }
  const folder = projectFolder(project);
  const scripts = named.map((name) => join(folder, name));
  const sources = await Promise.all(scripts.map((script) => call(commands.fsReadText(script)).catch(() => "")));
  const classes: Record<string, FusionClass[]> = Object.fromEntries(
    scripts.map((script, i) => [script, fusionClasses(sources[i]!)]),
  );
  const described = scripts.filter((_, i) => isDescription(sources[i]!));
  const marked = scripts.filter((script) => classes[script]!.length > 0 || described.includes(script));
  const here: Record<string, string> = {};
  if (phase === "ready") {
    try {
      const info = JSON.parse(await call(commands.engineRead("game.info", "{}"))) as {
        csharp?: { scripts?: Record<string, unknown> } | null;
      };
      for (const [name, word] of Object.entries(info.csharp?.scripts ?? {}))
        if (typeof word === "string") here[join(folder, name)] = word;
    } catch {
      // An engine that does not say: .NET, as while you work.
    }
  }
  // The engine has a module and the routes to say only when no line is refused and the C# compiles.
  const clean = !check.some((p) => p.error && (isRefusal(p) || p.file?.endsWith(".cs")));
  const said = clean
    ? await call(commands.engineFusion(currentEngineSettings().frostPath || null)).catch(() => null)
    : null;
  const game: GameFusion = {
    scripts,
    marked,
    asked: askedOf(text ?? ""),
    here,
    routes: said?.routes ?? [],
    described,
  };
  const module: EngineFusion | null = marked.length ? (said?.module ?? null) : null;
  if (mine !== asked || useStudio.getState().project !== project) return;
  useFusion.setState({ game, classes, module, checking: [] });
}

export function installFusion(): () => void {
  let giveUp: ReturnType<typeof setTimeout> | null = null;
  const offSaved = onEditorEvent((e) => {
    if (e.type !== "docSaved" || !/\.cs$/.test(e.path) || !useFusion.getState().game) return;
    useFusion.setState((s) => ({ checking: s.checking.includes(e.path) ? s.checking : [...s.checking, e.path] }));
    if (giveUp !== null) clearTimeout(giveUp);
    giveUp = setTimeout(() => useFusion.setState({ checking: [] }), GIVE_UP_MS);
  });
  // And when the game comes to run: how each script runs here is the running game's to say.
  const offCheck = useStudio.subscribe((s, was) => {
    if (s.check !== was.check || s.project !== was.project || (s.phase === "ready") !== (was.phase === "ready"))
      void readFusion();
  });
  void readFusion();
  return () => {
    offSaved();
    offCheck();
    if (giveUp !== null) clearTimeout(giveUp);
    asked++;
  };
}
