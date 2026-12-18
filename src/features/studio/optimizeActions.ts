/**
 * What the Profiler's detected issues are solved with, by hand or by the agent, as actions: ask
 * the agent about one (a spike, a slow step, a node of the flame graph, a lever), make a copy to
 * change by hand, and hold a copy's change to the game for the engine's verdict.
 */
import type { StudioAction } from "./actions";
import { askTheAgent, type Ask } from "./profilerAsk";
import { call, commands } from "@/platform/ipc";
import { readCopies } from "./copies";
import { PROJECT_CONTEXT } from "./model";
import { noteVerdict, tryCopy } from "./optimize";

const isAsk = (arg: unknown): arg is Ask =>
  typeof arg === "object" &&
  arg !== null &&
  typeof (arg as Ask).about === "string" &&
  Array.isArray((arg as Ask).answers);

export function optimizeActions(): StudioAction[] {
  return [
    {
      id: "studio.profiler.askAgent",
      title: "Ask the agent about what the profiler found",
      description:
        "Opens the conversation with a question about what the Profiler found (a spike, a slow step, a node of the flame graph, a lever), the step it is about and the engine's answers attached; the agent makes its change in a copy and holds it with the engine's verdict. Argument: {about, step, answers}.",
      category: "Game",
      hidden: true,
      when: PROJECT_CONTEXT,
      run: async ({ arg }) => {
        if (isAsk(arg)) await askTheAgent(arg);
      },
    },
    {
      id: "studio.profiler.makeCopy",
      title: "Make a copy to try a change in",
      description: "Makes a copy of the game to change by hand and hold to it. Argument: what the change is about.",
      category: "Game",
      hidden: true,
      when: PROJECT_CONTEXT,
      run: async ({ arg }) => {
        await call(commands.engineCopyMake(null, typeof arg === "string" ? arg : null, null));
        await readCopies();
      },
    },
    {
      id: "studio.profiler.noteVerdict",
      title: "Show an optimize verdict on the profiler's card",
      description:
        "Shows a verdict of the engine's optimize.try on the Profiler's card of its copy, whoever asked for it: the conversation hands the agent's here. Argument: { copy, answer }, the answer as the engine gave it.",
      category: "Game",
      hidden: true,
      when: PROJECT_CONTEXT,
      run: ({ arg }) => {
        const said = typeof arg === "object" && arg !== null ? (arg as { copy?: unknown; answer?: unknown }) : {};
        if (typeof said.copy !== "string" || !said.copy || said.answer == null) return;
        noteVerdict(said.copy, typeof said.answer === "string" ? said.answer : JSON.stringify(said.answer));
      },
    },
    {
      id: "studio.profiler.tryCopy",
      title: "Hold a copy's change to the game",
      description:
        "Asks the engine whether a copy's change plays the same game, every shot as it was, and is faster beyond the noise (optimize.try): its verdict is shown on the copy. Argument: the copy's name.",
      category: "Game",
      hidden: true,
      when: PROJECT_CONTEXT,
      run: async ({ arg }) => {
        if (typeof arg === "string" && arg) await tryCopy(arg);
      },
    },
  ];
}
