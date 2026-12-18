/**
 * The actions of the game's own card and of what its scripts keep: "Why?" of a tuning number,
 * a table of the card opened or folded, and the State panel of the dock. Each reads the game
 * through the engine; none changes it.
 */
import type { StudioAction } from "./actions";
import { RUNNING_CONTEXT } from "./actions";
import { showState, useDock } from "./dock";
import { closeWhyTuning, showSection, useGame, whyTuning } from "./gameSaid";
import { PROJECT_CONTEXT } from "./model";
import { openKept, readScriptState } from "./scriptState";
import { twoHandsActions } from "./twoHandsActions";
import { sendBackActions } from "./sendBackActions";
import { landActions } from "./landActions";
import { noteActions } from "./noteActions";
import { askAgentActions } from "./askAgent";
import { tuningActions } from "./tuningActions";
import { codeKeyActions } from "./codeKeys";
import { luauActions } from "./luauActions";
import { uiActions } from "./uiActions";
import { atlasActions } from "./atlasFrame";
import { lookAtHeld, takePictures } from "./acceptStep";
import { frameActions } from "./frameActions";
import { selfActions } from "./selfActions";
import { composerInHand, tellAgent } from "./actions";
import { setStudioLayout } from "./layout";
import { REST, useBehind } from "./behindSteps";
import { stopNilActions } from "./stopNil";
import { fusionCodeActions } from "./fusionCodeActions";

const record = (arg: unknown): Record<string, unknown> | null =>
  typeof arg === "object" && arg !== null ? (arg as Record<string, unknown>) : null;

export function restActions(): StudioAction[] {
  return [
    ...stopNilActions(),
    ...fusionCodeActions(),
    ...twoHandsActions(),
    ...sendBackActions(),
    ...landActions(),
    ...noteActions(),
    ...askAgentActions(),
    ...tuningActions(),
    ...codeKeyActions(),
    ...luauActions(),
    ...uiActions(),
    ...atlasActions(),
    ...selfActions(),
    ...frameActions(),
    {
      id: "studio.test.lookAtPictures",
      title: "Look at the kept pictures that changed",
      sentence: "Look at the kept pictures that changed",
      description:
        "After an Accept that left a run's kept pictures as they were: opens each in the viewer, the frame now, then the kept picture, then what changed.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => lookAtHeld(),
    },
    {
      id: "studio.test.takePictures",
      title: "Take the kept pictures that changed",
      sentence: "Take the kept pictures that changed",
      description:
        "After an Accept that left a run's kept pictures as they were: writes over them with the frames the game comes to now.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => takePictures(),
    },
    {
      id: "studio.behind.show",
      title: "Show why the game is behind",
      sentence: "Show why the game is behind",
      description:
        "Opens over the timeline why the game makes fewer steps a second than it owes: the median step against the 16.7 ms a step has, where its time goes by script, physics and the rest, the worst steps and each script's share, in the engine's own step times.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => {
        setStudioLayout("studio");
        useDock.setState({ panel: "behind" });
      },
    },
    {
      id: "studio.behind.ask",
      title: "Ask about what makes the game behind",
      sentence: "Ask about what makes the game behind",
      description:
        "Puts what the engine measured of a game that is behind in the message to the agent, as a question: the median step, and the part that takes the most of it.",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: async () => {
        const behind = useBehind.getState().behind;
        const top = behind?.parts.reduce<(typeof behind.parts)[number] | null>(
          (m, p) => (!m || p.ms > m.ms ? p : m),
          null,
        );
        if (!behind || !top) return;
        const name = top.kind === "rest" ? REST : top.name;
        const words = `The game is behind: the median step takes ${behind.median.toFixed(1)} ms of the 16.7 a step has, and ${name} takes ${top.ms.toFixed(1)} ms of it. Why?`;
        if (await tellAgent(words)) composerInHand();
      },
    },
    {
      id: "studio.tuning.why",
      title: "Why a tuning number is what it is",
      description:
        "Says, in the Inspector with nothing picked, why a number of the game's [tuning] table is what it is: the line of the project file that writes it, whether it was set while the game ran, and every line of a script that reads it, as the engine finds them. Asked again of the same number, the answer shuts. Argument: the number's name, or { name }.",
      category: "Game",
      when: RUNNING_CONTEXT,
      hidden: true,
      run: async ({ arg }) => {
        const name = typeof arg === "string" ? arg : record(arg)?.name;
        if (typeof name !== "string") return;
        if (useGame.getState().why?.name === name) closeWhyTuning();
        else await whyTuning(name);
      },
    },
    {
      id: "studio.tuning.whyClose",
      title: "Close why a tuning number is so",
      sentence: false,
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => closeWhyTuning(),
    },
    {
      id: "studio.game.table",
      title: "Open or fold a table of the game",
      description:
        "Opens one of the game's tables in the Inspector with nothing picked, or folds it: tuning, window, input, physics, clips or ui. Argument: { name, open }; without open, the other of what it is.",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: ({ arg }) => {
        const got = record(arg);
        const name = typeof arg === "string" ? arg : got?.name;
        if (typeof name !== "string") return;
        const open = typeof got?.open === "boolean" ? got.open : !(useGame.getState().open[name] ?? false);
        showSection(name, open);
      },
    },
    {
      id: "studio.state.show",
      title: "Show what the scripts keep",
      sentence: "Show what the scripts keep between steps",
      description:
        "Opens State in the dock: every script's state table as the engine stored it at the end of the step the game is at, a card a script, read again as the game steps. Read only: the scripts write it.",
      category: "Game",
      when: RUNNING_CONTEXT,
      keywords: ["state", "script.state", "variables"],
      run: async () => {
        showState();
        await readScriptState();
      },
    },
    {
      id: "studio.state.close",
      title: "Close the state",
      sentence: "Close what the scripts keep",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => {
        if (useDock.getState().panel === "state") useDock.setState({ panel: null });
      },
    },
    {
      id: "studio.state.table",
      title: "Open or shut a table a script keeps",
      description:
        "Opens a table of a script's state in place in the dock's State panel, or shuts it. Argument: { path, open }, the path being the script's file name and then the keys down to the table; without open, the other of what it is.",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: ({ arg }) => {
        const got = record(arg);
        const path = got?.path;
        if (!Array.isArray(path) || !path.every((key) => typeof key === "string")) return;
        openKept(path as string[], typeof got?.open === "boolean" ? got.open : undefined);
      },
    },
  ];
}
