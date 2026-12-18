/**
 * Hands seen at work: what the engine saw each hand change (`session.writes`: every change
 * of a hand, with its step) beside who is in the game (`session.hands`, party.ts). From the
 * two: a lane a hand on the timeline with a mark a change and the hand's own playhead, and
 * in the picture the name of an agent on the thing it holds. Read only, and nothing here is
 * worked out by the editor: a step, a name and a line are the engine's.
 */
import { create } from "zustand";
import type { AgentStatus } from "@/bindings";
import { call, commands } from "@/platform/ipc";
import { useAgents } from "@/features/agents/store";
import { useStudio } from "./store";
import { readHands, useParty, type Clock, type Hand } from "./party";

/** One change of a hand, as the engine lists it. */
export interface HandWrite {
  hand: number;
  /** The command that made it: `world.set`, `world.spawn`, `script.reload`… */
  what: string;
  /** The thing written, or the file loaded again. */
  name: string;
  line: number | null;
  step: number;
  /** Its number on the session's one counter. */
  n: number;
}

/** The first agent's colour, the second's, the third's; a fourth takes the first again. */
export type Tone = "blu" | "ag2" | "ag3";
const TONES: readonly Tone[] = ["blu", "ag2", "ag3"];

export interface HandMark {
  n: number;
  step: number;
  /** The thing or `file:line` the change names. */
  label: string;
  what: string;
}

export interface HandLane {
  hand: number;
  who: string;
  kind: "person" | "agent";
  /** An agent's colour; a person's lane is in ink. */
  tone: Tone | null;
  marks: HandMark[];
  /** Where the hand's own playhead stands: the step of the last thing the engine saw it do. */
  head: number | null;
  /** Its conversation here, if it has one. */
  task: string | null;
  working: boolean;
}

export interface HeldThing {
  /** The thing, by the name the engine wrote it under. */
  name: string;
  hand: number;
  who: string;
  tone: Tone;
  /** `now`: the hand is on it, at work. `changed`: what it last changed. `earlier`: touched before that. */
  mark: "now" | "changed" | "earlier";
}

const working = (status: AgentStatus | undefined) => status === "running" || status === "starting";

/** An agent's colour: by the order the engine numbered the agents' hands. */
export function tones(hands: readonly Hand[]): Map<number, Tone> {
  const agents = hands.filter((h) => h.kind === "agent").sort((a, b) => a.hand - b.hand);
  return new Map(agents.map((h, i) => [h.hand, TONES[i % TONES.length]!]));
}

/**
 * The agent whose hand loaded `file` again last, as the engine lists the hands' changes: who a
 * file's change on trial is by. Null when no agent's hand did (the person's own save, or a file
 * the engine loads for nobody: a scene's things are written one by one, not as a file).
 */
export function whoWrote(
  file: string,
  hands: readonly Hand[] | null,
  writes: readonly HandWrite[] | null,
): { who: string; tone: Tone } | null {
  if (!hands || !writes) return null;
  const last = writes.filter((w) => w.what === "script.reload" && w.name === file).sort((a, b) => b.n - a.n)[0];
  const hand = last && hands.find((h) => h.hand === last.hand);
  return hand && hand.kind === "agent" ? { who: hand.who, tone: tones(hands).get(hand.hand) ?? "blu" } : null;
}

/** A change's words on its lane: the thing, or the file with its line. */
export const markLabel = (w: Pick<HandWrite, "name" | "line">) => (w.line ? `${w.name}:${w.line}` : w.name);

/** A change to a thing of the world, not to a file: its name is a thing's. */
const onThing = (what: string) => what.startsWith("world.");

/**
 * A lane for each hand that is in the game: none until an agent is, since a game with only
 * the person in it is the timeline as it was. People first, then agents by their number.
 */
export function handLanes(
  hands: readonly Hand[],
  writes: readonly HandWrite[],
  clock: Clock | null,
  statusOf: (task: string) => AgentStatus | undefined,
): HandLane[] {
  const agents = hands.filter((h) => h.kind === "agent" && (h.connected !== false || (h.writes ?? 0) > 0));
  if (agents.length === 0) return [];
  const tone = tones(hands);
  const shown = hands.filter((h) => (h.kind === "person" ? h.connected !== false : agents.includes(h)));
  return shown
    .map((h) => {
      const marks = writes
        .filter((w) => w.hand === h.hand)
        .map((w) => ({ n: w.n, step: w.step, label: markLabel(w), what: w.what }));
      const last = marks.at(-1);
      const moved = clock && clock.hand === h.hand ? clock : null;
      // The newest of the two on the session's one counter: its last change, its last move of the run.
      const head = moved && (!last || moved.n > last.n) ? moved.step : (last?.step ?? null);
      const status = h.tag ? statusOf(h.tag) : undefined;
      return {
        hand: h.hand,
        who: h.who,
        kind: h.kind,
        tone: tone.get(h.hand) ?? null,
        marks,
        // Its playhead stands while it is at work; a hand with no conversation here is shown
        // as the engine last saw it, since the editor does not know its state.
        head: h.kind === "agent" && h.connected !== false && (status === undefined || working(status)) ? head : null,
        task: h.tag && status !== undefined ? h.tag : null,
        working: working(status),
      };
    })
    .sort((a, b) => Number(a.kind === "agent") - Number(b.kind === "agent") || a.hand - b.hand);
}

/**
 * What each agent's hand is on, by thing: the thing of its newest change to the world (filled
 * while its conversation works, outlined otherwise) and the things it changed before that.
 * A hand that left the game holds nothing. Where two hands are on one thing, the one at work
 * and then the newer change is the thing's.
 */
export function heldThings(
  hands: readonly Hand[],
  writes: readonly HandWrite[],
  statusOf: (task: string) => AgentStatus | undefined,
): HeldThing[] {
  const tone = tones(hands);
  const held = new Map<string, HeldThing & { n: number }>();
  const rank = { now: 2, changed: 1, earlier: 0 } as const;
  for (const h of hands) {
    if (h.kind !== "agent" || h.connected === false) continue;
    // Each thing's newest change by this hand; a thing it took out of the game is not there to name.
    const last = new Map<string, HandWrite>();
    for (const w of writes) if (w.hand === h.hand && onThing(w.what)) last.set(w.name, w);
    const newestFirst = [...last.values()].filter((w) => w.what !== "world.despawn").sort((a, b) => b.n - a.n);
    newestFirst.forEach((w, i) => {
      const mark = i > 0 ? "earlier" : working(h.tag ? statusOf(h.tag) : undefined) ? "now" : "changed";
      const was = held.get(w.name);
      if (was && (rank[was.mark] > rank[mark] || (rank[was.mark] === rank[mark] && was.n > w.n))) return;
      held.set(w.name, { name: w.name, hand: h.hand, who: h.who, tone: tone.get(h.hand) ?? "blu", mark, n: w.n });
    });
  }
  return [...held.values()].sort((a, b) => a.n - b.n).map(({ n: _n, ...thing }) => thing);
}

interface WritesState {
  /** Null: not read, or an engine that does not list them. */
  writes: HandWrite[] | null;
  /** The number to read from next. */
  next: number;
  /** The hand whose lane the picture follows, if one is followed. */
  follow: number | null;
}

export const useHandWrites = create<WritesState>(() => ({ writes: null, next: 0, follow: null }));

/** The newest changes kept: a long session's first ones go. */
export const WRITES_KEPT = 4096;

let reading: Promise<void> | null = null;

/** Reads the changes made since the last read; an engine from before lists none. */
export function readWrites(): Promise<void> {
  reading ??= (async () => {
    const { next, writes } = useHandWrites.getState();
    try {
      const said = JSON.parse(
        await call(commands.engineRead("session.writes", JSON.stringify(next > 0 ? { since: next } : {}))),
      ) as { writes?: HandWrite[]; next?: number };
      const fresh = (said.writes ?? []).filter((w) => w.n >= next);
      const all = [...(writes ?? []), ...fresh].slice(-WRITES_KEPT);
      useHandWrites.setState({ writes: all, next: said.next ?? next });
    } catch {
      useHandWrites.setState({ writes: null, next: 0 });
    }
  })().finally(() => {
    reading = null;
  });
  return reading;
}

/** How often the engine is asked who is at work while a conversation of the editor's works. */
export const AT_WORK_MS = 1000;

/**
 * While a game is open: each time the engine names its hands, the changes made since are
 * read when a hand's count moved; and while one of the editor's conversations works, the
 * hands are asked once a second, so its marks and its playhead follow it. Returns the stop.
 */
export function watchHandWrites(): () => void {
  let counted = "";
  const offHands = useParty.subscribe((s, prev) => {
    if (s.hands === prev.hands) return;
    if (s.hands === null) {
      counted = "";
      useHandWrites.setState({ writes: null, next: 0 });
      return;
    }
    const now = s.hands.map((h) => `${h.hand}:${h.last_change?.n ?? 0}`).join(",");
    if (now === counted && useHandWrites.getState().writes !== null) return;
    counted = now;
    void readWrites();
  });
  // A game that has just come up is asked once: an agent may be in it by its own tool.
  const offGame = useStudio.subscribe((s, prev) => {
    if (s.phase === "ready" && prev.phase !== "ready") void readHands();
  });
  const timer = setInterval(() => {
    const atWork = [...useAgents.getState().tasks.values()].some((t) => working(t.status));
    if (atWork) void readHands();
  }, AT_WORK_MS);
  // A hand is followed while it works: its turn over, the picture is the person's again.
  const offTasks = useAgents.subscribe((s) => {
    const { follow } = useHandWrites.getState();
    if (follow === null) return;
    const tag = useParty.getState().hands?.find((h) => h.hand === follow)?.tag;
    if (!tag || !working(s.tasks.get(tag)?.status)) useHandWrites.setState({ follow: null });
  });
  return () => {
    offHands();
    offGame();
    offTasks();
    clearInterval(timer);
    useHandWrites.setState({ writes: null, next: 0, follow: null });
  };
}

/** The picture follows this hand, or (the same hand again, or null) no hand. */
export function followHand(hand: number | null) {
  useHandWrites.setState((s) => ({ follow: hand === null || s.follow === hand ? null : hand }));
}
