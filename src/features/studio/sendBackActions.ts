/**
 * Send back as actions (agents frame 9): open it on a copy's card or on the change on trial, and
 * send it. A change on trial comes off it first (Not this one), a copy's change does not land,
 * and the reasons and chips go to the hand's composer, where the person's words are written.
 */
import {
  addComposerReference,
  composerDraft,
  openTask,
  sendMessage,
  updateComposer,
  useAgents,
} from "@/features/agents/store";
import { useProject } from "@/platform/project";
import { providerName } from "@/features/agents/session/shared";
import { tx } from "@/platform/i18n";
import { composerInHand, type StudioAction } from "./actions";
import { aboutNow, GAME_CONTEXT, resolveGameContext } from "./context";
import { useCopies } from "./copies";
import { errorText, PROJECT_CONTEXT } from "./model";
import { handConversation } from "./party";
import { closeSendBack, openSendBack, sendBackText, useSendBack } from "./sendBackModel";
import { discardChange, useTrial } from "./trial";

const record = (arg: unknown): Record<string, unknown> | null =>
  typeof arg === "object" && arg !== null ? (arg as Record<string, unknown>) : null;

/** Opens Send back for the copy named, or (no copy) for the change on trial in the game. */
function open(arg: unknown): void {
  const name = record(arg)?.copy;
  if (typeof name === "string") {
    const copy = useCopies.getState().copies?.find((c) => c.copy === name);
    if (!copy) return;
    const task = handConversation(copy.hand, copy.who);
    const first = copy.files?.[0];
    const file = first ? (first.line == null ? first.path : `${first.path}:${first.line}`) : null;
    // Named as its card names it: its conversation's agent, else the engine's name for it.
    const who = task ? providerName(task.provider) : (copy.who ?? name);
    openSendBack({ key: `copy:${name}`, who, task: task?.id ?? null, file });
    return;
  }
  const changes = useTrial.getState().changes;
  if (!changes.length) return;
  const { docked, tasks } = useAgents.getState();
  const task = docked ? tasks.get(docked) : undefined;
  const who = task ? providerName(task.provider) : tx("the agent");
  openSendBack({ key: "trial", who, task: task?.id ?? null, file: changes[0]!.path });
}

/**
 * Sends it back: the change on trial comes off it (a copy's change does not land), and the
 * hand's conversation opens with the reasons and chips in its composer, the one place words to
 * an agent are written: the person adds their own and sends it there.
 */
export async function sendBack(): Promise<void> {
  const { open: target, reasons, chips, off, busy } = useSendBack.getState();
  if (!target || busy) return;
  const said = (sent: boolean, line: string) =>
    useSendBack.setState((s) => ({ busy: false, said: { ...s.said, [target.key]: { sent, line } } }));
  const task = target.task ? useAgents.getState().tasks.get(target.task) : undefined;
  if (!task || task.status === "archived") {
    said(false, tx("Not sent: this hand has no conversation in the editor to send it to."));
    return;
  }
  useSendBack.setState({ busy: true });
  try {
    if (target.key === "trial") {
      await discardChange();
      const problem = useTrial.getState().problem;
      if (useTrial.getState().changes.length) {
        said(false, problem ?? tx("Not sent: the change is still on trial."));
        return;
      }
    }
    const shown = chips.filter((c) => !off.includes(c.kind));
    const text = sendBackText(reasons, shown, target.key === "trial" ? "trial" : "copy");
    openTask(task.id);
    updateComposer(task.id, { text: `${text}\n\n` });
    composerInHand();
    const who = target.who;
    said(
      true,
      target.key === "trial"
        ? tx`The change came off trial. In ${who}'s composer: add your words and send it back.`
        : tx`Nothing landed. In ${who}'s composer: add your words and send it back.`,
    );
    closeSendBack();
  } catch (e) {
    said(false, errorText(e));
  }
}

/** Whether the docked conversation's composer holds words of the person's: Send back carries them. */
export const composerHasWords = (s: ReturnType<typeof useAgents.getState>) =>
  s.docked !== null && (s.composers.get(s.docked)?.text.trim() ?? "") !== "";

/**
 * Sends the change on trial back with the person's own words (agents frame 9): what they wrote
 * in the hand's composer goes as its next turn, with chips of the thing picked and the moment
 * the game is at (any already there are kept, not doubled), and the change comes off trial
 * first, so nothing of it lands. After it, one line: sent back with how many chips, and Back on
 * trial, which is Undo of that step.
 */
export async function sendBackWords(): Promise<void> {
  const { docked, tasks } = useAgents.getState();
  const task = docked ? tasks.get(docked) : undefined;
  if (!task || !useTrial.getState().changes.length || useSendBack.getState().busy) return;
  if (!composerHasWords(useAgents.getState())) return;
  const said = (sent: boolean, line: string, chips = 0) =>
    useSendBack.setState((s) => ({ busy: false, said: { ...s.said, trial: { sent, line, chips } } }));
  useSendBack.setState({ busy: true, open: null });
  try {
    // The chips go in its own composer, each named in the words by its token as a chip picked there is.
    const root = task.projectRoot ?? useProject.getState().project?.root ?? task.cwd;
    for (const { id } of aboutNow()) {
      const draft = composerDraft(task.id);
      if (draft.references?.some((r) => r.providerId === GAME_CONTEXT && r.id === id)) continue;
      // oxlint-disable-next-line no-await-in-loop -- chips are added to the draft one at a time, in the order of the list
      const { artifacts: _, ...chip } = (await resolveGameContext(id)) as Awaited<
        ReturnType<typeof resolveGameContext>
      > & {
        artifacts?: unknown;
      };
      addComposerReference(
        task.id,
        { ...chip, providerId: GAME_CONTEXT, root },
        `${draft.text.trimEnd()} ${chip.token}`,
      );
    }
    await discardChange();
    if (useTrial.getState().changes.length) {
      said(false, useTrial.getState().problem ?? tx("Not sent: the change is still on trial."));
      return;
    }
    const count = (composerDraft(task.id).references ?? []).filter((r) => r.providerId === GAME_CONTEXT).length;
    await sendMessage(task.id, true);
    said(true, count === 1 ? tx("Sent back, with 1 chip") : tx`Sent back, with ${count} chips`, count);
  } catch (e) {
    said(false, errorText(e));
  }
}

export function sendBackActions(): StudioAction[] {
  return [
    {
      id: "studio.sendBack.open",
      title: "Send a change back",
      sentence: "Send a change back with your words",
      description:
        "Opens Send back: your words with chips of the common reasons, and of the thing, the moment and the place you are looking at. Argument: { copy }, a copy's name; with none, the change on trial in the game.",
      category: "Game",
      when: PROJECT_CONTEXT,
      keywords: ["send back", "refuse", "reject", "feedback", "agent"],
      run: ({ arg }) => open(arg),
    },
    {
      id: "studio.sendBack.send",
      title: "Send it back",
      description:
        "Sends it back: a change on trial comes off it first, a copy's change does not land, and the hand's conversation opens with the reasons and chips in its composer for your words.",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: () => sendBack(),
    },
    {
      id: "studio.sendBack.words",
      title: "Send the change back with your words",
      description:
        "Sends the change on trial back to the agent that made it: what you wrote in its composer goes as its next turn, with chips of the thing picked and the moment, and the change comes off trial, so nothing of it lands. Back on trial takes that back.",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: () => sendBackWords(),
    },
    {
      id: "studio.sendBack.close",
      title: "Do not send it back",
      description: "Closes Send back; nothing is sent and nothing changes.",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: () => closeSendBack(),
    },
  ];
}
