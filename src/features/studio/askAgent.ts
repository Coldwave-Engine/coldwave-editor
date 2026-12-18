/**
 * Ask the agent about this: the one way every detection of the editor (a check's problem, a
 * test that differs, a profiler's spike or slow line, an optimize lever, a refused reload, an
 * engine's proof) hands itself to an agent, beside the manual tools that solve it by hand.
 *
 * The person's words for it go in the conversation's composer with what it is about as tags
 * that carry their data: the thing, the moment, the lines, and what the engine said. Nothing
 * is sent by itself (the one composer is where words to an agent are written and sent); the
 * agent's change then comes back on trial, with its proof card, for the person to land.
 */
import { addComposerReference, composerDraft, openTask, updateComposer, useAgents } from "@/features/agents/store";
import { useProject } from "@/platform/project";
import { composerInHand, newConversationWith, type StudioAction } from "./actions";
import { PROJECT_CONTEXT } from "./model";
import { GAME_CONTEXT, noteSaid, resolveGameContext } from "./context";
import { useStudio } from "./store";

/** What a detection is about, each part a tag in the composer. */
export interface AskAbout {
  /** The person's ask, in words: "Find who wrote walker.Transform.y at step 212". */
  words: string;
  /** A thing: its id in the running game, or its name. */
  thing?: string;
  /** A step of the run. */
  step?: number;
  /** Lines of a file of the game: "demo.luau:12" or "demo.luau:12-14". */
  at?: string;
  /** What the engine or the editor said about it, carried whole: a label and its text. */
  said?: { label: string; text: string };
}

/** The tags of `about`, as the game's context names them. */
export function aboutTags(about: Omit<AskAbout, "words">): string[] {
  const ids: string[] = [];
  if (about.thing) {
    const { entities } = useStudio.getState();
    const found = entities.find((e) => e.id === about.thing) ?? entities.find((e) => e.name === about.thing);
    if (found) ids.push(`thing:${found.id}`);
  }
  if (about.step !== undefined && Number.isInteger(about.step) && about.step >= 0) ids.push(`moment:${about.step}`);
  if (about.at && /:\d+(-\d+)?$/.test(about.at)) ids.push(`line:${about.at}`);
  if (about.said) ids.push(noteSaid(about.said.label, about.said.text));
  return ids;
}

/**
 * Puts the ask in the open conversation's composer with its tags (a new conversation's when
 * none is open), and the caret there. Resolves to whether it was put.
 */
export async function askAgent(about: AskAbout): Promise<boolean> {
  const ids = aboutTags(about);
  const { docked, tasks } = useAgents.getState();
  const task = docked ? tasks.get(docked) : undefined;
  if (!task) {
    const references = ids.map((id) => ({ providerId: GAME_CONTEXT, id }));
    const placed = await newConversationWith(about.words, references);
    if (placed) composerInHand();
    return placed;
  }
  const root = task.projectRoot ?? useProject.getState().project?.root ?? task.cwd;
  const before = composerDraft(task.id).text.trimEnd();
  let text = before ? `${before}\n\n${about.words}` : about.words;
  const tags: { id: string; chip: Awaited<ReturnType<typeof resolveGameContext>> }[] = [];
  for (const id of ids) {
    // oxlint-disable-next-line no-await-in-loop -- chips are resolved one at a time, in the order they are added to the draft
    const chip = await resolveGameContext(id).catch(() => null);
    if (chip) tags.push({ id, chip });
  }
  if (!tags.length) {
    // Words alone, in the composer as the person would have written them.
    addWords(task.id, text);
  } else
    for (const { chip } of tags) {
      const { artifacts: _, ...ref } = chip as typeof chip & { artifacts?: unknown };
      if (composerDraft(task.id).references?.some((r) => r.providerId === GAME_CONTEXT && r.id === ref.id)) continue;
      text = `${text} ${ref.token}`;
      addComposerReference(task.id, { ...ref, providerId: GAME_CONTEXT, root }, text);
    }
  openTask(task.id);
  composerInHand();
  return true;
}

function addWords(task: string, text: string) {
  updateComposer(task, { text });
}

const record = (arg: unknown): Record<string, unknown> | null =>
  typeof arg === "object" && arg !== null ? (arg as Record<string, unknown>) : null;

/** The ask an action's argument names, when it names one. */
export function askOf(arg: unknown): AskAbout | null {
  const a = record(arg);
  if (!a || typeof a.words !== "string" || !a.words.trim()) return null;
  const said = record(a.said);
  return {
    words: a.words,
    thing: typeof a.thing === "string" ? a.thing : undefined,
    step: typeof a.step === "number" ? a.step : undefined,
    at: typeof a.at === "string" ? a.at : undefined,
    said:
      said && typeof said.label === "string" && typeof said.text === "string"
        ? { label: said.label, text: said.text }
        : undefined,
  };
}

export function askAgentActions(): StudioAction[] {
  return [
    {
      id: "studio.agent.ask",
      title: "Ask the agent about this",
      description:
        "Puts an ask in the conversation's composer with what it is about as tags: the thing, the moment, the lines, and what the engine said. Nothing is sent until you send it. Argument: { words, thing?, step?, at?, said?: { label, text } }.",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: async ({ arg }) => {
        const ask = askOf(arg);
        if (ask) await askAgent(ask);
      },
    },
  ];
}
