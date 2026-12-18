/**
 * The step's picture on the graphics card, for the Profiler's Step view (the depth frame's
 * sixth: "its frame, on the graphics card 1.67 ms" under the step, each pass under it). The
 * passes' times are `render.passes`' `gpu_ms` of the last picture whose times came back.
 *
 * They are drawn only from an engine whose passes' times add up: one that says whether the
 * passes overlapped (`profile.summary`'s `gpu_overlapped`, from the profiler's first pass on).
 * Before it, on Apple's GPUs, a pass queued behind a heavy one read the heavy one's time too,
 * and the passes added up to more than the frame: no whole could be drawn of them.
 */
import { useEffect, useState } from "react";
import { call, commands } from "@/platform/ipc";
import type { Card } from "./StepIcicle";
import type { PassesSaid } from "./PassTable";
import { useStudio } from "./store";

/** Whether a `profile.summary` answer comes from an engine whose passes' times add up. */
export function addsUp(summaryAnswer: string): boolean {
  try {
    const said = JSON.parse(summaryAnswer) as Record<string, unknown> | null;
    return said !== null && typeof said === "object" && "gpu_overlapped" in said;
  } catch {
    return false;
  }
}

/** The card's part of the picture, from passes whose times add up; null when no pass was timed. */
export function cardOf(said: PassesSaid | null, adds: boolean): Card | null {
  if (!adds || !said) return null;
  const timed = said.passes.filter((p) => p.gpuMs !== null);
  if (timed.length === 0) return null;
  const passes = timed.map((p) => ({ name: p.name, ms: p.gpuMs! }));
  return { ms: passes.reduce((sum, p) => sum + p.ms, 0), passes };
}

/** Whether this game's engine's passes add up: asked once a game, and not said of another. */
export function useAddsUp(): boolean {
  const project = useStudio((s) => s.project);
  const [known, setKnown] = useState<{ project: typeof project; adds: boolean } | null>(null);
  useEffect(() => {
    let gone = false;
    void call(commands.engineRead("profile.summary", "{}"))
      .then(addsUp)
      .catch(() => false)
      .then((adds) => {
        if (!gone) setKnown({ project, adds });
      });
    return () => {
      gone = true;
    };
  }, [project]);
  return known?.project === project && known.adds;
}
