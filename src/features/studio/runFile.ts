/** Saved runs use the engine door's input-history reader and the stage's existing player. */
import { useEffect, useState } from "react";
import { create } from "zustand";
import { call, commands, type EngineFrame, type EngineInputRun } from "@/platform/ipc";
import { useLibrary } from "./library";
import { setArrangement } from "./arrangement";
import { useDock } from "./dock";
import { useGameTest } from "./gameTest";
import { readInput } from "./input";
import { setStudioLayout } from "./layout";
import { useLoop } from "./loop";
import { errorText } from "./model";
import { useRecord } from "./record";
import { game, play, refreshGame, setKeyboard, useStudio } from "./store";
import { closeViewer } from "./viewer";

export interface RunFile {
  steps: number;
  rate: number;
  inputs: EngineInputRun[];
  projects: string[];
  frame?: EngineFrame;
}

/** The engine door reads the saved file (`engine_run_file`): the format is the engine's to read. */
export async function readRunFile(path: string, mode: "read" | "play" | "keep" = "read"): Promise<RunFile> {
  return JSON.parse(await call(commands.engineRunFile(path, mode))) as RunFile;
}

export function useRunFile(path: string | null) {
  const project = useStudio((s) => s.project);
  const reloads = useStudio((s) => s.reloads);
  const phase = useRecord((s) => s.phase);
  const changed = useLibrary((s) => s.files?.find((f) => f.path === path)?.changed);
  const [read, setRead] = useState<{ key: string; data: RunFile | null; failure: string | null } | null>(null);
  const key = `${project}:${path}`;
  useEffect(() => {
    if (!project || !path || phase !== "idle") return;
    let current = true;
    void readRunFile(path).then(
      (data) => current && setRead({ key, data, failure: null }),
      (e) => current && setRead({ key, data: null, failure: errorText(e) }),
    );
    return () => {
      current = false;
    };
  }, [project, path, key, reloads, phase, changed]);
  return read?.key === key ? read : null;
}

export const useRunPlayback = create<{
  project: string | null;
  path: string | null;
  steps: number;
  failure: string | null;
}>(() => ({ project: null, path: null, steps: 0, failure: null }));

// A different game or a restart leaves the saved run behind. Seeking along its tape keeps it.
useStudio.subscribe((now, before) => {
  const run = useRunPlayback.getState();
  if (run.path === null) return;
  // Played on past its end, the game is the person's again (the engine lets the run go there).
  const past = run.steps > 0 && now.step > run.steps;
  if (now.project !== before.project || now.phase !== "ready" || (!now.seeking && now.step < before.step) || past)
    useRunPlayback.setState({ project: null, path: null, steps: 0, failure: null });
});

useRecord.subscribe((now) => {
  if (now.phase === "recording") useRunPlayback.setState({ project: null, path: null, steps: 0, failure: null });
});

/** What the run holds, an action a line: how often it is pressed and for how many steps, as the Input lane draws it. */
export function inputSummary(inputs: readonly EngineInputRun[], steps: number) {
  const rows = new Map<string, { player: number; action: string; holds: number; steps: number; end: number }>();
  for (const run of [...inputs].sort((a, b) => a.from - b.from)) {
    const key = `${run.player}:${run.action}`;
    const row = rows.get(key) ?? { player: run.player, action: run.action, holds: 0, steps: 0, end: -1 };
    const end = Math.min(run.to ?? steps, steps);
    if (end <= run.from) continue;
    // A value that changes with no rest between (left to right) is one hold still.
    if (row.end !== run.from) row.holds++;
    row.steps += end - run.from;
    row.end = end;
    rows.set(key, row);
  }
  return [...rows.values()].map(({ end: _, ...row }) => row);
}

export async function playRunFile(path: string): Promise<void> {
  if (useRecord.getState().phase !== "idle" || useStudio.getState().phase !== "ready" || useStudio.getState().seeking)
    return;
  await game.inOrder(async () => {
    if (useRecord.getState().phase !== "idle") return;
    const project = useStudio.getState().project;
    const mine = game.generation();
    useRunPlayback.setState({ project, path, steps: 0, failure: null });
    game.set({ seeking: true });
    try {
      await setKeyboard(false);
      const run = await readRunFile(path, "play");
      if (mine !== game.generation()) return;
      if (!run.frame) throw new Error("The engine returned no picture of the run.");
      useLoop.setState({ on: false, engaged: false });
      game.set({ step: run.frame.step, ...game.notPlaying, ...game.fine });
      game.showFrame(run.frame);
      useRunPlayback.setState({ steps: run.steps });
      await game.readPause();
      await refreshGame();
      await readInput();
      closeViewer();
      setStudioLayout("studio");
      setArrangement("game");
      useDock.setState({ panel: null });
      await play();
    } catch (e) {
      if (mine === game.generation()) useRunPlayback.setState({ failure: errorText(e) });
    } finally {
      if (mine === game.generation()) game.set({ seeking: false });
    }
  });
}

export async function keepRunFile(path: string): Promise<void> {
  if (useRecord.getState().phase !== "idle") return;
  const project = useStudio.getState().project;
  try {
    const run = await readRunFile(path, "keep");
    if (useStudio.getState().project !== project) return;
    useRecord.setState({
      phase: "naming",
      name: path.replace(/^tests\/|\.run$/g, ""),
      source: path,
      steps: run.steps,
      shots: [],
      end: null,
      failure: null,
      done: null,
    });
    closeViewer();
    setStudioLayout("studio");
  } catch (e) {
    useRunPlayback.setState({ project, path, steps: 0, failure: errorText(e) });
  }
}

export async function showRunTests(path: string): Promise<void> {
  const run = await readRunFile(path).catch(() => null);
  useGameTest.setState({ picked: run?.projects[0] ?? null });
  // The Tests panel is under the game, which the file stands over: the file gives way.
  closeViewer();
  setStudioLayout("studio");
  useDock.setState({ panel: "tests" });
}
