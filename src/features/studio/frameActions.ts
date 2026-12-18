/**
 * The Profiler's views as actions: the step on the rail, the frames the engine kept
 * (FrameProfiler.tsx), or the flame graph of the steps (FlameGraph.tsx). Each opens the Profiler in the dock on that view.
 */
import type { StudioAction } from "./actions";
import { showProfiler } from "./dock";
import { useFlame } from "./flame";
import { showProfilerMode } from "./frameProfile";
import { PROJECT_CONTEXT } from "./model";
import { optimizeActions } from "./optimizeActions";
import { setProfilerOpen } from "./stepCost";

export function frameActions(): StudioAction[] {
  return [
    ...optimizeActions(),
    {
      id: "studio.profiler.frames",
      title: "Show the frames in the profiler",
      sentence: "Show the frames the engine kept",
      description:
        "Opens the Profiler on the frames the engine kept: each frame's time against the display's budget, the spikes it caught and why, the processor against the graphics card, each pass on the card, and the last picture's work.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => {
        showProfilerMode("frames");
        showProfiler();
        setProfilerOpen(true);
      },
    },
    {
      id: "studio.profiler.flame",
      title: "Show the flame graph in the profiler",
      sentence: "Show where the steps' work and time went",
      description:
        "Opens the Profiler on the flame graph of the last 300 steps up to the one on the rail: the scripts' work by function and line, the same in every run, or the step's time by span. A node in a script opens its line.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => {
        showProfilerMode("flame");
        showProfiler();
        setProfilerOpen(true);
      },
    },
    {
      id: "studio.profiler.flameCompare",
      title: "Compare the flame graph with the steps before",
      sentence: "Compare the steps' work with the steps before",
      description:
        "Has the flame graph compare its steps with as many steps before them: what grew, what shrank and what is new, node by node.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => useFlame.setState((s) => ({ comparing: !s.comparing })),
    },
    {
      id: "studio.profiler.steps",
      title: "Show the step in the profiler",
      sentence: "Show where the step's time went",
      description:
        "Opens the Profiler on the step on the rail: where its time went, stage by stage and script by script.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => {
        showProfilerMode("step");
        showProfiler();
        setProfilerOpen(true);
      },
    },
  ];
}
