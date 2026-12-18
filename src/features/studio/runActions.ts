/** The run played: recorded and named as a test, and Loop, which plays the run kept again and again. */
import type { StudioAction } from "./actions";
import { breakingNow } from "./breakpoints";
import { toggleLoop } from "./loop";
import { addShot, dropRun, saveTest, toggleRecording } from "./record";
import { bringForward, seekRecorded } from "./scrub";
import { keepRunFile, playRunFile, showRunTests } from "./runFile";
import { play } from "./store";

/** `running`: the game runs here; `project`: a game is open (actions.ts's contexts). */
export function runActions(running: string, project: string): StudioAction[] {
  return [
    ...(
      [
        ["playFile", "Play this run", playRunFile],
        ["showTests", "Show this run in tests", showRunTests],
        ["keepFile", "Save the recorded run as a test", keepRunFile],
      ] as const
    ).map(([id, title, run]): StudioAction => ({
      id: `studio.run.${id}`,
      title,
      sentence: title,
      category: "Game",
      when: project,
      run: ({ arg }) => {
        const path = (arg as { path?: unknown } | undefined)?.path;
        if (typeof path === "string" && /^tests\/[^/]+\.run$/.test(path)) return run(path);
      },
    })),
    {
      id: "studio.run.record",
      title: "Record this run",
      sentence: "Record this run",
      description:
        "Starts the game again from step 0 and keeps your keys; pressed again, stops and asks for the test's name.",
      category: "Game",
      when: running,
      run: () => toggleRecording(),
    },
    {
      id: "studio.run.saveTest",
      title: "Save the recorded run as a test",
      sentence: "Save the recorded run as a test",
      category: "Game",
      when: running,
      run: () => saveTest(),
    },
    {
      id: "studio.run.drop",
      title: "Throw away the recorded run",
      sentence: "Throw away the recorded run",
      category: "Game",
      when: running,
      run: () => dropRun(),
    },
    {
      id: "studio.run.addShot",
      title: "Keep a picture of this moment in the test",
      sentence: "Keep a picture of this moment in the test",
      category: "Game",
      when: running,
      run: () => addShot(),
    },
    {
      id: "studio.game.loop",
      title: "Loop",
      sentence: "Again from the start when the run ends",
      description:
        "Again from the start when the run ends: plays the run kept over and over, the same each time. A key pressed while it plays makes a new run from there and ends Loop; not while a breakpoint is set.",
      category: "Game",
      when: project,
      run: () => toggleLoop(breakingNow()),
    },
    {
      id: "studio.run.bringForward",
      title: "Bring your edits forward into this moment",
      sentence: "Bring your edits forward into this moment",
      description:
        "The moment on screen was gone back to and played before some of your edits by hand: they are made again in it, in order, and the run goes on from here with them. Undo takes it back.",
      category: "Game",
      when: running,
      run: () => bringForward(true),
    },
    {
      id: "studio.run.leaveBehind",
      title: "The moment as it was played, without the edits brought forward",
      sentence: "The moment as it was played",
      category: "Game",
      when: running,
      run: () => bringForward(false),
    },
    {
      id: "studio.run.playFrom",
      title: "Play from a moment of the recorded run",
      sentence: "Play from a moment of the recorded run",
      description:
        "Puts the running game at the step `step` of the run the game records (an agent's turn's card: where its change first shows) and plays on from there. What was played before is gone.",
      category: "Game",
      when: running,
      run: async ({ arg }) => {
        const step = (arg as { step?: unknown } | undefined)?.step;
        if (typeof step !== "number") return;
        await seekRecorded(step);
        await play();
      },
    },
  ];
}
