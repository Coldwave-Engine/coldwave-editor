/**
 * What the game's scripts and its physics sent as events, step by step (`events.since`):
 * the Events lane of the timeline. Each event is read once, by its number in the engine's
 * log; a log the engine started again (the game reset, or loaded again to go back) is read
 * again from its start. The editor keeps the newest of them and drops none it did not get.
 */
import { create } from "zustand";
import { tx } from "@/platform/i18n";
import { call, commands } from "@/platform/ipc";
import { errorText } from "./model";
import { kept as keptData } from "./settled";
import { useStudio } from "./store";

/** One event as the engine sent it. */
export interface GameEvent {
  /** Its number in the engine's log, from 1. */
  n: number;
  step: number;
  name: string;
  entity: string | null;
  /** The second thing of a contact or a sensor event. */
  other: string | null;
  value: unknown;
}

interface EventsState {
  engine: "unknown" | "answers" | "older";
  /** In the order sent, the newest `EVENTS_KEPT`. */
  events: GameEvent[];
  /** The number of the newest event read. */
  made: number;
}

const empty = (): EventsState => ({ engine: "unknown", events: [], made: 0 });

export const useGameEvents = create<EventsState>(empty);

export const EVENTS_KEPT = 4000;
export const EVENTS_READ_MS = 500;

let generation = 0;
let running: Promise<void> | null = null;
let again = false;

/**
 * Reads what is new, and once more when the game moved while a read was on its way; what
 * it returns is settled when what is held is of where the game stands.
 */
export function refreshEvents(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  const mine = generation;
  const going: Promise<void> = (async () => {
    do {
      again = false;
      // oxlint-disable-next-line no-await-in-loop -- reads again while a newer ask came in during the read, one read at a time
      await readEvents();
    } while (again && mine === generation);
  })().finally(() => {
    if (running === going) running = null;
  });
  running = going;
  return going;
}

/** The events sent since the last read, or all the log keeps when it was started again. */
async function readEvents(): Promise<void> {
  const game = useStudio.getState();
  const before = useGameEvents.getState();
  if (game.phase !== "ready" || before.engine === "older") return;
  const mine = generation;
  try {
    // A game that went back has its log started again: what is held past where it stands is of a run it left.
    const back = before.events.some((e) => e.step > game.step);
    let after = back ? 0 : before.made;
    let said = await readSince(after);
    if (mine !== generation) return;
    if (said.made < after) {
      after = 0;
      said = await readSince(0);
      if (mine !== generation) return;
    }
    // A log started again goes back only to where it was started (a snapshot's step): what
    // is held of the steps before that is still true of this run.
    const kept = after !== 0 ? before.events : before.events.filter((e) => e.step <= said.from && e.step <= game.step);
    const events = [...kept, ...said.events].slice(-EVENTS_KEPT);
    if (after !== 0 && said.events.length === 0 && before.engine === "answers") return;
    useGameEvents.setState({ engine: "answers", events: keptData(before.events, events), made: said.made });
  } catch (e) {
    if (mine === generation && /^E0412/.test(errorText(e))) useGameEvents.setState({ ...empty(), engine: "older" });
  }
}

async function readSince(after: number): Promise<{ from: number; made: number; events: GameEvent[] }> {
  return JSON.parse(await call(commands.engineRead("events.since", JSON.stringify(after ? { after } : {}))));
}

/** The events of one step, grouped for one mark: each name once, with how many and of which things. */
export interface EventMark {
  step: number;
  /** In the order first sent in the step. */
  names: { name: string; count: number; things: string[] }[];
}

/** One mark a step that sent events, in step order. */
export function eventMarks(events: readonly GameEvent[]): EventMark[] {
  const byStep = new Map<number, EventMark>();
  for (const e of events) {
    let mark = byStep.get(e.step);
    if (!mark) byStep.set(e.step, (mark = { step: e.step, names: [] }));
    let named = mark.names.find((n) => n.name === e.name);
    if (!named) mark.names.push((named = { name: e.name, count: 0, things: [] }));
    named.count++;
    for (const thing of [e.entity, e.other]) {
      if (thing && !named.things.includes(thing)) named.things.push(thing);
    }
  }
  return [...byStep.values()].sort((a, b) => a.step - b.step);
}

/** The engine's own events of bodies touching: a tick each, where a game's own events are rings. */
export const TOUCHES = new Set(["contact", "contact_enter", "contact_end", "sensor_enter", "sensor_exit"]);

/**
 * An event in words: the engine's own said as a person would ("3 contacts", never
 * `contact_enter`), a game's own by its name and how many ("coin_taken ×5"), as its maker named it.
 */
export function eventWords(name: string, count: number): string {
  const one = count === 1;
  if (name === "contact" || name === "contact_enter") return one ? tx("1 contact") : tx`${count} contacts`;
  if (name === "contact_end") return one ? tx("1 contact ends") : tx`${count} contacts end`;
  if (name === "sensor_enter") return one ? tx("1 into a sensor") : tx`${count} into a sensor`;
  if (name === "sensor_exit") return one ? tx("1 out of a sensor") : tx`${count} out of a sensor`;
  return count > 1 ? `${name} ×${count}` : name;
}

/** What a mark says when pointed at: one line a name, "coin_taken ×3: hero, coin_2". */
export function markText(mark: EventMark): string {
  return mark.names
    .map((n) => {
      const things = n.things.slice(0, 4).join(", ") + (n.things.length > 4 ? ", …" : "");
      return `${eventWords(n.name, n.count)}${things ? `: ${things}` : ""}`;
    })
    .join("\n");
}

/** Keeps the events read as the game goes, and forgets them when the game starts again. */
export function installGameEvents(): () => void {
  let timer: ReturnType<typeof setInterval> | null = null;
  const forget = () => {
    generation++;
    running = null;
    again = false;
    useGameEvents.setState(empty(), true);
  };
  const off = useStudio.subscribe((s, prev) => {
    if (s.project !== prev.project || (s.phase !== prev.phase && s.phase !== "ready")) {
      forget();
      return;
    }
    if (s.playing !== prev.playing) {
      if (timer !== null) clearInterval(timer);
      timer = s.playing ? setInterval(() => void refreshEvents(), EVENTS_READ_MS) : null;
    }
    if (!s.playing && s.phase === "ready" && (s.step !== prev.step || s.phase !== prev.phase || prev.playing)) {
      void refreshEvents();
    }
  });
  if (useStudio.getState().phase === "ready") void refreshEvents();
  return () => {
    off();
    if (timer !== null) clearInterval(timer);
    forget();
  };
}
