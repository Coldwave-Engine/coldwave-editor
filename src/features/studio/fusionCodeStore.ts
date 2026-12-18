/**
 * The code Fusion made of the open game's C#, kept for the dock's Fusion panel (FusionCode.tsx).
 * The engine is asked only while the panel shows, for it compiles the game's C# again, which takes
 * seconds: when the panel opens, and each time the check answers after a save (problems.ts) with
 * no line refused. Between a save and the engine's new answer the panel says it is compiling. A
 * pick is kept across answers by its script and the engine's name of the method.
 */
import { create } from "zustand";
import { call, commands, type EngineFusionCode, type EngineFusionFunction } from "@/platform/ipc";
import { currentEngineSettings } from "@/platform/engineSettings";
import { isRefusal } from "./fusion";
import { useFusion } from "./fusionStore";
import { useDock } from "./dock";
import { useStudio } from "./store";

export type CodeView = "wasm" | "machine";

export interface Picked {
  file: string | null;
  method: string;
}

export interface FusionCodeState {
  code: EngineFusionCode | null;
  /** The engine is being asked. */
  asking: boolean;
  /** Why the engine could not be asked. */
  failed: string | null;
  picked: Picked | null;
  view: CodeView;
}

export const useFusionCode = create<FusionCodeState>(() => ({
  code: null,
  asking: false,
  failed: null,
  picked: null,
  view: "wasm",
}));

let asked = 0;
/** A class asked for before the engine answered: its first method is picked when it does. */
let wanted: { file: string; prefix: string } | null = null;

/** Picks the first method Fusion compiled of class `name` in the script at `file`, now or once the engine answers. */
export function pickClass(file: string, name: string): void {
  wanted = { file, prefix: `${name.toLowerCase()}_` };
  const fn = classFirst(useFusionCode.getState().code);
  if (fn) useFusionCode.setState({ picked: { file: fn.file, method: fn.method } });
}

function classFirst(code: EngineFusionCode | null): EngineFusionFunction | null {
  if (!code || !wanted) return null;
  const { file, prefix } = wanted;
  return code.functions.find((f) => f.file === file && f.method.toLowerCase().startsWith(prefix)) ?? null;
}
/** The check the last answer follows. */
let answered: unknown = null;

/** Asks the engine for the code, unless the last answer already follows this check. */
export async function readFusionCode(force = false): Promise<void> {
  const { check, project } = useStudio.getState();
  if (!project || (!force && answered === check)) return;
  answered = check;
  const mine = ++asked;
  // A refused line leaves the engine no module to say: the refusal is the check's to show.
  if (check.some(isRefusal) || !useFusion.getState().game?.marked.length) {
    useFusionCode.setState({ asking: false, failed: null });
    return;
  }
  useFusionCode.setState({ asking: true, failed: null });
  try {
    const code = await call(commands.engineFusionCode(currentEngineSettings().frostPath || null));
    if (mine !== asked || useStudio.getState().project !== project) return;
    const ofClass = classFirst(code);
    wanted = null;
    useFusionCode.setState((s) => ({
      code,
      asking: false,
      picked: ofClass ? { file: ofClass.file, method: ofClass.method } : (s.picked ?? firstPick(code)),
    }));
  } catch (e) {
    if (mine !== asked) return;
    useFusionCode.setState({ asking: false, failed: e instanceof Error ? e.message : String(e) });
  }
}

function firstPick(code: EngineFusionCode): Picked | null {
  const fn = code.functions.find((f) => f.file) ?? code.functions[0];
  return fn ? { file: fn.file, method: fn.method } : null;
}

/** The picked method in the answer, by its script and name. */
export function pickedIn(code: EngineFusionCode | null, picked: Picked | null): EngineFusionFunction | null {
  if (!code || !picked) return null;
  return code.functions.find((f) => f.file === picked.file && f.method === picked.method) ?? null;
}

export function setCodeView(view: CodeView): void {
  useFusionCode.setState({ view });
}

export const isFusionOpen = () => useDock.getState().panel === "fusion";

/** Asks again as the check answers while the panel shows, and when it opens; forgets a closed game's. */
export function installFusionCode(): () => void {
  const offCheck = useStudio.subscribe((s, was) => {
    if (s.project !== was.project) {
      asked++;
      answered = null;
      useFusionCode.setState({ code: null, asking: false, failed: null, picked: null });
    }
  });
  // The game's C# is read again each time the check answers (fusionStore.ts): asked after it.
  const offFusion = useFusion.subscribe((s, was) => {
    if (s.game !== was.game && isFusionOpen()) void readFusionCode();
  });
  const offDock = useDock.subscribe((s, was) => {
    if (s.panel === "fusion" && was.panel !== "fusion") void readFusionCode();
  });
  return () => {
    offCheck();
    offFusion();
    offDock();
    asked++;
  };
}
