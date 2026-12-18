/**
 * Carrying a conversation on with another agent. A session belongs to the agent that
 * started it and cannot change hands, so "Continue with …" starts a new session with the
 * other agent whose first message says what was asked so far, the last answer, and what
 * the layout knows of the work (for a game: its changes on trial and kept). The new
 * session's first message is drawn as one line naming where it came from.
 */
import type { AgentEntry, AgentTask } from "@/bindings";
import { tx } from "@/platform/i18n";
import { call, commands } from "@/platform/ipc";
import { useChromeFilter } from "@/workbench/chromeFilter";
import { create } from "zustand";
import { userMessageText } from "./conversation";
import { isCrewCoordinatorProvider } from "./providerPolicy";
import { openTask, updateDraft, useAgents } from "./store";

/** What the carried-over message starts with; a message that starts so is drawn as the mark. */
const OPENING = "Continued from ";
/** How much of the last answer is carried; the requests are carried whole. */
const ANSWER_CHARS = 4000;

const LINKS_KEY = "coldwave.conversation.continued";
const CHOICE_KEY = "coldwave.conversation.agent";

function read<T>(key: string): Record<string, T> {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, T>;
  } catch {
    return {};
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Not remembered; nothing else depends on it.
  }
}

const clamp = (text: string, chars: number) => (text.length > chars ? text.slice(0, chars).trimEnd() + "…" : text);

/** What came of a request, as the layout tells it (for a game: kept or put back, and the files). */
type Outcome = (sentMs: number | null, untilMs: number | null) => { text: string; files?: string[] } | undefined;

export interface Carried {
  /** The first message of the new session: plain words another agent can read. */
  text: string;
  /** How many requests it carries, and whether it carries an answer. */
  requests: number;
  answer: boolean;
}

/**
 * What a session that carries `task` on is told first: every request in full with what
 * came of it, the last answer, and the layout's context. What tools printed is not carried.
 */
export function carriedPrompt(
  task: Pick<AgentTask, "title">,
  agentName: string,
  entries: readonly AgentEntry[],
  context: string | undefined,
  outcome?: Outcome,
): Carried {
  const users = entries.flatMap((e) => (e.type === "user" ? [e] : []));
  const asked = users
    .map((e, i) => ({
      text: userMessageText(e.text).trim(),
      outcome: outcome?.(e.sentMs ?? null, users[i + 1]?.sentMs ?? null),
    }))
    // A conversation carried twice does not carry its own carrying.
    .filter((r) => r.text && !r.text.startsWith(OPENING));
  const answer = [...entries].reverse().find((e) => e.type === "agent" && e.text.trim());
  const lines = [`${OPENING}"${task.title}" (${agentName}).`, ""];
  if (asked.length) {
    lines.push("What was asked so far, oldest first:");
    asked.forEach((r, i) => {
      lines.push(`${i + 1}. ${r.text}`);
      if (r.outcome) {
        const files = r.outcome.files?.length ? ` (${r.outcome.files.join(", ")})` : "";
        lines.push(`   Outcome: ${r.outcome.text}${files}`);
      }
    });
    lines.push("");
  }
  if (answer?.type === "agent") lines.push("The last answer:", clamp(answer.text.trim(), ANSWER_CHARS), "");
  if (context?.trim()) lines.push(context.trim(), "");
  lines.push("Read the project as it is now and wait for the next request; change nothing yet.");
  return { text: lines.join("\n"), requests: asked.length, answer: !!answer };
}

/** What continuing `task` with another agent would carry, as things stand. */
export function carried(task: AgentTask): Carried {
  const state = useAgents.getState();
  const name = state.providers.find((p) => p.id === task.provider)?.name ?? task.provider;
  const conversation = useChromeFilter.getState().filter?.conversation;
  return carriedPrompt(
    task,
    name,
    state.entries.get(task.id) ?? [],
    conversation?.context?.(),
    conversation?.requestNote,
  );
}

/** Where a carried-over message came from, when `text` is one: what its one line says. */
export function carriedFrom(text: string): string | null {
  if (!text.startsWith(OPENING)) return null;
  const line = text.split("\n", 1)[0]!;
  return line.slice(OPENING.length).replace(/\.$/, "");
}

/** The session `task` was continued from, when this app started it. */
export const continuedFrom = (task: string): string | undefined => read<string>(LINKS_KEY)[task];

/** The session that carries `task` on (the latest, if it was carried on more than once). */
export function continuedIn(task: string): string | undefined {
  return Object.entries(read<string>(LINKS_KEY)).findLast(([, from]) => from === task)?.[0];
}

/**
 * The agent the person picked to carry each conversation on with, until they send or
 * cancel: what will be carried is shown in the conversation's column first.
 */
export const useCarry = create<{ offered: Record<string, { id: string; name: string } | undefined> }>(() => ({
  offered: {},
}));

export function offerCarry(task: string, agent: { id: string; name: string } | undefined) {
  useCarry.setState((s) => ({ offered: { ...s.offered, [task]: agent } }));
}

/** The other agents, each with whether it is installed: only an installed one can be continued with. */
export function otherAgents(task: Pick<AgentTask, "provider">): { id: string; name: string; installed: boolean }[] {
  return useAgents
    .getState()
    .providers.filter((p) => p.id !== task.provider && !isCrewCoordinatorProvider(p.id))
    .map((p) => ({ id: p.id, name: p.name, installed: p.installed }));
}

/** The agent last chosen for the project at `root`, if it is still there. */
export function rememberedAgent(root: string | null | undefined): string | undefined {
  const id = root ? read<string>(CHOICE_KEY)[root] : undefined;
  return id && useAgents.getState().providers.some((p) => p.id === id && p.installed) ? id : undefined;
}

/** Starts a session with `provider` whose first message is `text` (what `carried` gave, as the person saw it), and opens it. */
export async function continueWith(task: AgentTask, provider: string, text: string): Promise<void> {
  const next = await call(
    commands.agentCreate({
      projectRoot: task.projectRoot ?? null,
      prompt: { text, files: [], images: [] },
      provider,
      config: [],
      isolation: "local",
      base: null,
      mcpOverrides: task.mcpOverrides ?? {},
    }),
  );
  // It is the same conversation to the person: it keeps its name, not the carried text's first line.
  const named = await call(commands.agentRename(next.id, task.title))
    .then(() => ({ ...next, title: task.title }))
    .catch(() => next);
  useAgents.setState((s) => ({
    tasks: new Map(s.tasks).set(next.id, { ...(s.tasks.get(next.id) ?? named), title: named.title }),
    entries: new Map(s.entries).set(next.id, s.entries.get(next.id) ?? []),
  }));
  write(LINKS_KEY, { ...read<string>(LINKS_KEY), [next.id]: task.id });
  const root = task.projectRoot;
  if (root) write(CHOICE_KEY, { ...read<string>(CHOICE_KEY), [root]: provider });
  // A new conversation in this project starts with the agent just chosen.
  updateDraft({ provider });
  openTask(next.id);
}

/** The words of the menu entry that carries a conversation on with the agent called `name`. */
export const continueLabel = (name: string) => tx("Continue with {name}").replace("{name}", name);
