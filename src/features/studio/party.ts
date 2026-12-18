/**
 * Party: who is in the game, read only. The engine says who has a hand in the game the person
 * sees (`session.hands`: the person, the agents that joined it, what each last wrote and
 * changed); the editor knows its own conversations (their state, what was asked, since when).
 * A row is a hand, or a conversation of the editor's with no hand yet. Nothing is shown that
 * the engine or the editor did not measure. Card requests use the existing conversation sender.
 */
import { create } from "zustand";
import type { AgentStatus, AgentTask } from "@/bindings";
import { tx } from "@/platform/i18n";
import { call, commands } from "@/platform/ipc";
import { resendMessage, useAgents } from "@/features/agents/store";
import { kept } from "./settled";

/** One hand in the game, as the engine says it. */
export interface Hand {
  hand: number;
  who: string;
  kind: "person" | "agent";
  model?: string | null;
  connected?: boolean;
  since?: number | null;
  writes?: number;
  tag?: string | null;
  last_write?: { entity: string; component: string; field: string; step: number } | null;
  last_change?: { what: string; name: string; line?: number | null; step: number; n: number } | null;
  last_run?: { to_step: number; checksum?: string; matches_replay: boolean | null; n: number } | null;
  /** What the hand may do, as the engine holds it ("plan" is refused every write); an engine
   * from before has none. */
  mode?: string;
}

export type PartyState = "needsYou" | "working" | "done" | "failed" | "stopped" | "idle" | "here";

/** The six states in the order Party lists them: what waits for the person first. */
export const STATE_ORDER: readonly PartyState[] = ["needsYou", "working", "done", "failed", "stopped", "idle"];

export interface PartyRow {
  key: string;
  who: string;
  /** What runs under an agent of the editor's: its harness and model ("Claude Code · Opus 5.5"),
   * always said beside its name (agentWho.ts); null for a person or an agent that joined itself. */
  runs?: string | null;
  /** The same for the narrow column: the harness alone when no model was said, since a cut
   * "model not said" says nothing; the whole of `runs` is the row's title and the card's. */
  runsShort?: string | null;
  kind: "person" | "agent";
  /** The person is "here": the engine says they are in the game, not what they are doing. */
  state: PartyState;
  /** What it was asked (its turn's first line), or where the person is; null: no conversation here. */
  asked: string | null;
  /** What it last wrote or changed, at which step, in the engine's words. */
  last: string | null;
  /** How long it has worked on what it was asked, when the editor measured it. */
  minutes: number | null;
  /** The same in seconds, for the row's own clock. */
  seconds: number | null;
  proof: Proof | null;
  task: string | null;
  /** The engine's number for this hand; null: a conversation with no hand in the game. */
  hand: number | null;
  /** Tokens in its conversation's context, as the agent last said; null: not said. */
  tokens?: number | null;
}

/** The engine's proof that what a hand changed was played since: only its own run counts. */
export type Proof = { kind: "seen"; matches: boolean | null; toStep: number } | { kind: "notRun" };

export function proofOf(hand: Pick<Hand, "last_run" | "last_change">): Proof | null {
  const change = hand.last_change;
  if (!change) return null;
  const run = hand.last_run;
  // An engine that does not count runs yet says nothing either way: no guess.
  if (run === undefined) return null;
  if (!run || run.n <= change.n) return { kind: "notRun" };
  return { kind: "seen", matches: run.matches_replay, toStep: run.to_step };
}

export const stateOfTask = (status: AgentStatus): PartyState =>
  status === "needsInput"
    ? "needsYou"
    : status === "running" || status === "starting"
      ? "working"
      : status === "ready"
        ? "done"
        : status === "failed"
          ? "failed"
          : status === "limited"
            ? "stopped"
            : "idle";

/** What a hand last did, as one line: the field it wrote, else the file it changed, and when. */
export function lastOf(hand: Hand): string | null {
  const write = hand.last_write;
  const change = hand.last_change;
  if (write && (!change || write.step >= change.step))
    return `${write.entity}.${write.component}.${write.field} at step ${write.step}`;
  if (change) return `${change.name}${change.line ? `:${change.line}` : ""} at step ${change.step}`;
  return null;
}

export interface ConversationFacts {
  task: AgentTask;
  /** The agent's name as the editor knows it: the name it goes by in a game, numbered when two
   * are at work (agentWho.ts conversationNames). */
  name: string;
  /** What runs under that name: its harness and model, never left out (agentWho.ts runsOn). */
  runs?: string;
  /** `runs` for the narrow column: the harness alone when no model was said. */
  runsShort?: string;
  /** The harness by the editor's name for it ("Codex"): what an engine from before tags no hand
   * with names that hand by. */
  harness?: string;
  /** The first line of what it was last asked. */
  asked: string | null;
  /** When that was sent, and when the turn ended (null: still at work). */
  sentMs: number | null;
  doneMs: number | null;
  /** Tokens in its context, as the agent last reported them; null: it has not said. */
  tokens?: number | null;
}

/** A name that is an id (a session's, a connection's): long, with no space, mostly digits and hex. */
const AN_ID = /^(?:[\w-]*[-_:])?[0-9a-f]{8,}(?:-[0-9a-f]{4,})*$|^[0-9a-f-]{16,}$/i;

/** An agent as Party says it: its name, or "An agent" where the name it came with is an id. */
export function agentName(name: string | null | undefined): string {
  const said = name?.trim() ?? "";
  return !said || AN_ID.test(said) ? tx("An agent") : said;
}

/**
 * The rows of Party: the hands the engine names and the editor's conversations, a
 * conversation on the row of the hand it is (by its tag, else by a name only one hand has).
 * People first; then by state, what waits for the person first.
 */
export function partyRows(
  hands: readonly Hand[],
  conversations: readonly ConversationFacts[],
  where: string | null,
  now: number,
): PartyRow[] {
  const rows: PartyRow[] = [];
  const used = new Set<string>();
  const byName = (who: string) => {
    const said = who.toLowerCase();
    const same = conversations.filter((c) => c.name.toLowerCase() === said || c.harness?.toLowerCase() === said);
    const others = hands.filter((h) => h.kind === "agent" && h.who.toLowerCase() === who.toLowerCase());
    return same.length === 1 && others.length === 1 ? same[0] : undefined;
  };
  const secondsOf = (c: ConversationFacts) =>
    c.sentMs === null ? null : Math.max(0, Math.round(((c.doneMs ?? now) - c.sentMs) / 1000));
  const minutesOf = (c: ConversationFacts) =>
    c.sentMs === null ? null : Math.max(0, Math.round(((c.doneMs ?? now) - c.sentMs) / 60_000));
  for (const hand of hands) {
    if (hand.connected === false && hand.kind === "person") continue;
    if (hand.kind === "person") {
      rows.push({
        key: `hand:${hand.hand}`,
        who: hand.who,
        kind: "person",
        state: "here",
        asked: where,
        last: lastOf(hand),
        minutes: null,
        seconds: null,
        proof: null,
        task: null,
        hand: hand.hand,
      });
      continue;
    }
    const mine = (hand.tag && conversations.find((c) => c.task.id === hand.tag)) || byName(hand.who);
    if (mine) used.add(mine.task.id);
    rows.push({
      key: `hand:${hand.hand}`,
      // A hand by the name it joined with, which for a conversation of the editor's is the name the
      // editor told it (`--who`), so the row, its lane and its copy say the same. Where it joined
      // by an id, or by its harness's own name (an engine that took no name), its conversation's.
      who:
        mine && (agentName(hand.who) !== hand.who.trim() || hand.who.toLowerCase() === mine.harness?.toLowerCase())
          ? agentName(mine.name)
          : agentName(hand.who),
      runs: mine?.runs ?? null,
      runsShort: mine?.runsShort ?? mine?.runs ?? null,
      kind: "agent",
      state: mine ? stateOfTask(mine.task.status) : hand.connected === false ? "stopped" : "idle",
      asked: mine?.asked ?? null,
      last: lastOf(hand),
      minutes: mine ? minutesOf(mine) : null,
      seconds: mine ? secondsOf(mine) : null,
      proof: proofOf(hand),
      task: mine?.task.id ?? null,
      hand: hand.hand,
      tokens: mine?.tokens ?? null,
    });
  }
  for (const c of conversations) {
    if (used.has(c.task.id) || c.task.status === "archived") continue;
    rows.push({
      key: `task:${c.task.id}`,
      who: agentName(c.name),
      runs: c.runs ?? null,
      runsShort: c.runsShort ?? c.runs ?? null,
      kind: "agent",
      state: stateOfTask(c.task.status),
      asked: c.asked,
      last: null,
      minutes: minutesOf(c),
      seconds: secondsOf(c),
      proof: null,
      task: c.task.id,
      hand: null,
      tokens: c.tokens ?? null,
    });
  }
  const rank = (r: PartyRow) => (r.kind === "person" ? -1 : STATE_ORDER.indexOf(r.state));
  return rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => rank(a.r) - rank(b.r) || a.i - b.i)
    .map(({ r }) => r);
}

/** The context pane's two: what is picked, and who is in the game. */
export type ContextTab = "inspector" | "party";

/** The last move of the run, as the engine says it: who moved it, to which step. */
export interface Clock {
  hand: number;
  step: number;
  n: number;
  what: string;
}

export const useParty = create<{
  /** "party": the left column shows Party (the one Party door, agents frame 6). */
  tab: ContextTab;
  /** The row picked in Party, by its key: its card is the right pane's while Party shows. */
  picked: string | null;
  hands: Hand[] | null;
  clock: Clock | null;
  error: string | null;
}>(() => ({
  tab: "inspector",
  picked: null,
  hands: null,
  clock: null,
  error: null,
}));

/** Asks the engine who is in the game; an engine from before says it cannot. */
export async function readHands(): Promise<void> {
  try {
    const said = JSON.parse(await call(commands.engineRead("session.hands", "{}"))) as {
      hands?: Hand[];
      clock?: Clock | null;
    };
    useParty.setState((s) => ({
      hands: kept(s.hands, said.hands ?? []),
      clock: kept(s.clock, said.clock ?? null),
      error: null,
    }));
  } catch (e) {
    const message = e && typeof e === "object" && "message" in e ? String(e.message) : String(e);
    useParty.setState({ hands: null, clock: null, error: message });
  }
}

/** Shows Party in the left column. */
export function showParty() {
  useParty.setState({ tab: "party" });
  void readHands();
}

/**
 * While a game is open, who is in it is asked again when one of the editor's conversations
 * starts, ends or waits (an agent may have joined or left), and no oftener than once a second;
 * Party itself asks once a second while it shows. Returns the stop.
 */
export function watchHands(): () => void {
  let last = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const ask = () => {
    timer = null;
    last = Date.now();
    void readHands();
  };
  const off = useAgents.subscribe((s, prev) => {
    const changed = [...s.tasks.values()].some((t) => prev.tasks.get(t.id)?.status !== t.status);
    if (!changed || timer) return;
    timer = setTimeout(ask, Math.max(0, 1000 - (Date.now() - last)));
  });
  return () => {
    off();
    if (timer) clearTimeout(timer);
    useParty.setState({ hands: null, clock: null, error: null, tab: "inspector", picked: null });
  };
}

/** Party's existing conversation identity, shared by card actions and their live disabled state. */
export function handConversation(hand: number | null | undefined, who: string | null | undefined) {
  const tag = useParty.getState().hands?.find((h) => h.hand === hand)?.tag;
  return useAgents.getState().tasks.get(tag ?? who ?? "");
}

export function useHandConversation(hand: number | null | undefined, who: string | null | undefined) {
  const tag = useParty((s) => s.hands?.find((h) => h.hand === hand)?.tag);
  return useAgents((s) => s.tasks.get(tag ?? who ?? ""));
}

export function partyConversation(task: string) {
  return useAgents.getState().tasks.get(task);
}

/** Sends through the agent feature's existing sender; no composer draft is replaced. */
export function sendHandMessage(task: string, text: string): Promise<unknown> {
  return resendMessage(task, text);
}
