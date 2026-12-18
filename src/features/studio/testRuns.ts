/**
 * Both runs of a failing test on one timeline (T3): the value that differs, read over the
 * recorded run as the game is now and as the game was when its test was last accepted
 * (`world.series` and `world.series {against: "accepted"}`), or as its recording kept it when
 * the test was told against the recording (`against: "recording"`), one stretch a column of the
 * lane. Read when the editor's own run fails at a step on a value the engine named, and
 * again when the lane's width or the rail's length changes. An engine that keeps no
 * accepted game, or does not take `against`, answers nothing and the lanes are not shown.
 */
import { create } from "zustand";
import { call, commands } from "@/platform/ipc";
import { errorText } from "./model";
import { shownTest, testFinding, useGameTest, type TestFinding } from "./gameTest";
import type { GameEvent } from "./gameEvents";
import type { Stretch } from "./watch";

interface RunsState {
  /** The value that differs, and the first step it differs at; null while no run differs. */
  /**
   * `until`: the last step the run still differs at; null when it differs to the end, and
   * undefined from an engine that does not say (no end is claimed then).
   */
  differs: (TestFinding & { step: number; more: number; until: number | null | undefined }) | null;
  /** The run as the game is now, and as the game was accepted. */
  now: Stretch[];
  accepted: Stretch[];
  /** What the accepted game sent as events over the stretch the rail shows, from an engine that says. */
  events: GameEvent[];
  /** Why the runs could not be read; "older" when the engine keeps no accepted game. */
  problem: string | null;
}

const empty = { now: [], accepted: [], events: [], problem: null };

export const useTestRuns = create<RunsState>(() => ({ differs: null, ...empty }));

let shape = { columns: 0, end: 0, from: 0 };
let asked = 0;

/** The lane's width in columns and the stretch the rail shows: the runs are read again when they change. */
export function setRunsShape(columns: number, end: number, from = 0): void {
  if (columns === shape.columns && end === shape.end && from === shape.from) return;
  shape = { columns, end, from };
  void readRuns();
}

/**
 * The value the failing test on screen names, when it has a step: the run the editor plays, or
 * another pressed in the Tests panel (read beside the game served, `run`: engine ask 47).
 */
export function differing(): RunsState["differs"] {
  const told = useGameTest.getState().result;
  const result = shownTest();
  if (!result || result.passed || (!result.own && result === told) || result.step === null) return null;
  const found = testFinding(result.line);
  if (!found) return null;
  const more = Number(/\((\d+) more values? differ/.exec(result.said)?.[1] ?? 0);
  // An engine that wrote its test as JSON says what it was told against, and where the difference ends.
  const until = result.against ? (result.until ?? null) : undefined;
  return { ...found, step: result.step, more, until };
}

interface Series {
  buckets: Stretch[] | null;
}

/** The run the lanes read when it is not the game's own: another test pressed in the Tests panel. */
function other(): { run?: string } {
  const result = shownTest();
  return result && !result.own ? { run: result.run } : {};
}

async function series(found: TestFinding, against: string | null): Promise<Stretch[]> {
  const params = {
    ...other(),
    entity: found.thing,
    component: found.component,
    field: found.field,
    // The stretch the rail shows: past the recording's end the engine reads what it has.
    from: shape.from,
    to: shape.end,
    buckets: shape.columns,
    ...(against ? { against } : {}),
  };
  const said: Series = JSON.parse(await call(commands.engineRead("world.series", JSON.stringify(params))));
  return said.buckets ?? [];
}

/**
 * The accepted game's events over the stretch the rail shows (`events.since {against:
 * "accepted"}`, played aside); none from an engine that does not keep them, which leaves the
 * Recorded row empty and the rest of the runs as they are.
 */
async function acceptedEvents(): Promise<GameEvent[]> {
  const params = {
    ...other(),
    against: "accepted",
    to: shape.end,
    ...(shape.from > 0 ? { step: shape.from - 1 } : {}),
  };
  try {
    const said = JSON.parse(await call(commands.engineRead("events.since", JSON.stringify(params))));
    return said.against === "accepted" && Array.isArray(said.events) ? said.events : [];
  } catch {
    return [];
  }
}

export async function readRuns(): Promise<void> {
  const mine = ++asked;
  const differs = differing();
  if (!differs) {
    useTestRuns.setState({ differs: null, ...empty });
    return;
  }
  useTestRuns.setState({ differs });
  if (shape.columns < 1) return;
  try {
    // Told against the recording (testDiff.ts): its values are the evidence kept beside it; it
    // keeps no events, so the Recorded row has none.
    const recording = shownTest()?.against === "recording";
    const [now, accepted, events] = await Promise.all([
      series(differs, null),
      series(differs, recording ? "recording" : "accepted"),
      recording ? Promise.resolve([]) : acceptedEvents(),
    ]);
    if (mine !== asked) return;
    useTestRuns.setState({ now, accepted, events, problem: null });
  } catch (e) {
    if (mine !== asked) return;
    const said = errorText(e);
    // An engine that does not take `against` (E0413), or keeps no accepted game for this run.
    useTestRuns.setState({ ...empty, problem: /E0413|accepted/.test(said) ? "older" : said });
  }
}

export function installTestRuns(): () => void {
  const off = useGameTest.subscribe((s, prev) => {
    if (s.result !== prev.result || s.picked !== prev.picked) void readRuns();
  });
  return () => {
    off();
    asked++;
    shape = { columns: 0, end: 0, from: 0 };
    useTestRuns.setState({ differs: null, ...empty });
  };
}
