import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const engine = vi.hoisted(() => ({
  /** What each read answers, by command; a string is a refusal. */
  answer: {} as Record<string, ((params: Record<string, unknown>) => unknown) | string>,
  asked: [] as { method: string; params: Record<string, unknown> }[],
}));

vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));
vi.mock("@/platform/ipc", () => ({
  commands: {
    engineRead: (method: string, params: string) => {
      const parsed = JSON.parse(params) as Record<string, unknown>;
      engine.asked.push({ method, params: parsed });
      const answer = engine.answer[method];
      if (typeof answer === "string") return Promise.reject(new Error(answer));
      return Promise.resolve(JSON.stringify(answer!(parsed)));
    },
  },
  isTauri: () => true,
  call: <T>(result: Promise<T>) => result,
}));

import {
  costColumns,
  installStepCost,
  refreshCosts,
  setCostShape,
  setProfilerOpen,
  keepWorst,
  useStepCost,
  worstSteps,
} from "./stepCost";
import { eventMarks, installGameEvents, markText, refreshEvents, useGameEvents, type GameEvent } from "./gameEvents";
import { resetStudio, useStudio } from "./store";

const NO_COMMAND = 'E0412: there is no command or method named "profile.steps".';
let remove: (() => void)[] = [];
/** What was asked of one command, in order. */
const asked = (method: string) => engine.asked.filter((a) => a.method === method).map((a) => a.params);

beforeEach(() => {
  resetStudio();
  engine.answer = {};
  engine.asked = [];
  useStudio.setState({ phase: "ready", project: "/games/hero/game.toml", step: 0 });
  remove = [installStepCost(), installGameEvents()];
});

afterEach(() => {
  for (const off of remove) off();
  setCostShape(0, 600);
  setProfilerOpen(false);
});

/** An engine that took `ms(step)` for each step up to where the game stands; `cuts`: it cuts a range into stretches. */
function costs(ms: (step: number) => number, cuts = false, sums = false) {
  const slowest = (to: number, count: number) =>
    Array.from({ length: to }, (_, i) => i + 1)
      .sort((a, b) => ms(b) - ms(a) || a - b)
      .slice(0, count)
      .map((step) => ({ step, ms: ms(step), stopped: false, replayed: false, spans: [], counters: {} }));
  engine.answer["profile.steps"] = (params) => {
    if (params.totals && !sums) throw new Error('E0413: profile.steps: it has no parameter "totals".');
    if (params.buckets !== undefined) {
      if (!cuts) throw new Error('E0413: profile.steps: it has no parameter "buckets".');
      const to = useStudio.getState().step;
      const count = Math.min(Number(params.buckets), to);
      const buckets = Array.from({ length: count }, (_, k) => {
        const [first, last] = [Math.floor((k * to) / count) + 1, Math.floor(((k + 1) * to) / count)];
        let slowest = first;
        for (let step = first; step <= last; step++) if (ms(step) > ms(slowest)) slowest = step;
        return { from: first, to: last, step: slowest, ms: ms(slowest) };
      });
      const totals = params.totals
        ? {
            from: 1,
            to,
            steps: to,
            spans: [
              { name: "scripts", ms: 10, count: to, parent: null, at: null },
              { name: "script hero.luau", ms: 6, count: to, parent: 0, at: null },
              { name: "script coin.luau", ms: 4, count: to, parent: 0, at: null },
            ],
          }
        : null;
      return { step: to, from: 1, to, steps: null, buckets, worst: slowest(to, Number(params.worst ?? 5)), totals };
    }
    const to = Math.min(Number(params.to ?? Infinity), useStudio.getState().step);
    const from = Number(params.from ?? 1);
    const steps = [];
    for (let step = Math.max(1, from); step <= to; step++) {
      steps.push(
        params.spans
          ? {
              step,
              ms: ms(step),
              stopped: false,
              replayed: false,
              spans: [{ name: "step", ms: ms(step), count: 1 }],
              counters: {},
            }
          : { step, ms: ms(step) },
      );
    }
    return {
      step: useStudio.getState().step,
      kept: 3600,
      from,
      to,
      steps,
      worst: slowest(to, Number(params.worst ?? 5)),
    };
  };
}

describe("the Step cost lane", () => {
  it("asks the engine for one stretch a column, the slowest step of each, and the step the game stands at", async () => {
    costs((step) => (step === 150 ? 6.2 : 0.4), true);
    useStudio.setState({ step: 300 });
    // 100 columns over a rail of 600 steps: the 300 played fill 50 of them.
    setCostShape(100, 600);
    await refreshCosts();
    expect(asked("profile.steps")).toContainEqual({ buckets: 50, worst: 1 });
    expect(asked("profile.steps")).toContainEqual({ from: 300, to: 300, worst: 0 });
    const { steps, here } = useStepCost.getState();
    expect(steps).toHaveLength(50);
    expect(steps).toContainEqual({ step: 150, ms: 6.2 });
    expect(here).toEqual({ step: 300, ms: 0.4 });
  });

  it("asks for the window of a long run one stretch a column, and the whole run for the act strip", async () => {
    // The run's slowest step lies outside the window: the worst steps are still the whole run's.
    costs((step) => (step === 100 ? 9.5 : 0.4), true);
    useStudio.setState({ step: 9000 });
    // 100 columns over a window of 1,800 steps from 6,000: up to 7,800, all of them.
    setCostShape(100, 7800, 6000);
    await refreshCosts();
    expect(asked("profile.steps")).toContainEqual({ from: 6000, to: 7800, buckets: 100, worst: 1 });
    expect(asked("profile.steps")).toContainEqual({ buckets: 740, worst: 1 });
    expect(useStepCost.getState().act.length).toBeGreaterThan(0);
    expect(useStepCost.getState().worst[0]?.step).toBe(100);
    // The window over the moment on screen: only what was played of it.
    setCostShape(100, 9900, 8100);
    await refreshCosts();
    expect(asked("profile.steps")).toContainEqual({ from: 8100, to: 9000, buckets: 50, worst: 1 });
  });

  it("lists the steps from an engine that does not cut them into stretches", async () => {
    costs(() => 0.5);
    useStudio.setState({ step: 30 });
    setCostShape(100, 600);
    await refreshCosts();
    expect(useStepCost.getState()).toMatchObject({ engine: "answers", here: { step: 30, ms: 0.5 } });
    expect(useStepCost.getState().steps).toHaveLength(30);
    // Asked once to cut, then no more.
    useStudio.setState({ step: 40 });
    await refreshCosts();
    expect(asked("profile.steps").filter((p) => p.buckets !== undefined)).toHaveLength(1);
  });

  it("holds what each step took as the engine says, and reads only the new steps as the game goes on", async () => {
    costs((step) => (step === 7 ? 4.8 : 0.4));
    useStudio.setState({ step: 10 });
    await refreshCosts();
    expect(useStepCost.getState().steps).toHaveLength(10);
    expect(useStepCost.getState().steps[6]).toEqual({ step: 7, ms: 4.8 });

    const before = asked("profile.steps").length;
    useStudio.setState({ step: 20 });
    await refreshCosts();
    expect(asked("profile.steps").slice(before)[0]).toEqual({ from: 10, worst: 0 });
    expect(useStepCost.getState().steps.map((s) => s.step)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });

  it("reads the steps whole again when the game went back", async () => {
    costs(() => 0.5);
    useStudio.setState({ step: 30 });
    await refreshCosts();
    const before = asked("profile.steps").length;
    useStudio.setState({ step: 12 });
    await refreshCosts();
    expect(asked("profile.steps").slice(before)[0]).toEqual({ worst: 0 });
    expect(useStepCost.getState().steps.at(-1)).toEqual({ step: 12, ms: 0.5 });
  });

  it("says an engine without profile.steps is older, and asks it no more", async () => {
    engine.answer["profile.steps"] = NO_COMMAND;
    useStudio.setState({ step: 5 });
    await refreshCosts();
    expect(useStepCost.getState().engine).toBe("older");
    const times = asked("profile.steps").length;
    useStudio.setState({ step: 6 });
    await refreshCosts();
    expect(asked("profile.steps")).toHaveLength(times);
    // A game started again may be of another engine.
    useStudio.setState({ phase: "starting" });
    expect(useStepCost.getState().engine).toBe("unknown");
  });

  it("shows the Profiler the step on the rail with where its time went, and the run's worst steps", async () => {
    costs((step) => (step === 150 ? 6.2 : step === 151 ? 5 : step === 90 ? 4.5 : 0.4), true);
    useStudio.setState({ step: 200 });
    setCostShape(100, 600);
    setProfilerOpen(true);
    await refreshCosts();
    expect(asked("profile.steps")).toContainEqual({ from: 200, to: 200, worst: 0, spans: true });
    expect(useStepCost.getState().shown).toMatchObject({ step: 200, ms: 0.4, spans: [{ name: "step", ms: 0.4 }] });
    // A spike of two steps is one of the worst.
    expect(useStepCost.getState().worst.map((w) => w.step)).toEqual([150, 90, 1, 5]);

    // Shut, nothing of a step's spans is asked for.
    setProfilerOpen(false);
    const before = asked("profile.steps").length;
    useStudio.setState({ step: 199 });
    await refreshCosts();
    expect(
      asked("profile.steps")
        .slice(before)
        .some((p) => p.spans),
    ).toBe(false);
    expect(useStepCost.getState().shown).toBeNull();
  });

  it("gives the Profiler each script's share of the run when the engine sums the spans, and asks without when it does not", async () => {
    costs(() => 0.4, true, true);
    useStudio.setState({ step: 200 });
    setCostShape(100, 600);
    setProfilerOpen(true);
    await refreshCosts();
    expect(useStepCost.getState().shares).toEqual([
      { script: "hero.luau", share: 0.6 },
      { script: "coin.luau", share: 0.4 },
    ]);

    // An engine without sums: asked once with them, then without, and the share is not drawn.
    setProfilerOpen(false);
    costs(() => 0.4, true, false);
    useStudio.setState({ phase: "starting" });
    useStudio.setState({ phase: "ready", step: 201 });
    setProfilerOpen(true);
    await refreshCosts();
    expect(useStepCost.getState()).toMatchObject({ engine: "answers", shares: null });
    expect(useStepCost.getState().shown?.step).toBe(201);
  });

  it("gives each script one share, wherever in the tree it ran", async () => {
    costs(() => 0.4, true, true);
    engine.answer["profile.steps"] = (params) =>
      params.totals
        ? {
            step: 200,
            from: 1,
            to: 200,
            steps: null,
            buckets: [],
            worst: [],
            totals: {
              from: 1,
              to: 200,
              steps: 200,
              spans: [
                { name: "scripts", ms: 8, count: 200, parent: null, at: null },
                { name: "script main.luau", ms: 6, count: 200, parent: 0, at: null },
                { name: "events", ms: 2, count: 200, parent: null, at: null },
                { name: "script main.luau", ms: 1, count: 3, parent: 2, at: null },
                { name: "script kit.luau", ms: 1, count: 200, parent: 0, at: null },
              ],
            },
          }
        : { step: 200, from: 200, to: 200, steps: [{ step: 200, ms: 0.4 }], worst: [] };
    useStudio.setState({ step: 200 });
    setCostShape(100, 600);
    setProfilerOpen(true);
    await refreshCosts();
    expect(useStepCost.getState().shares).toEqual([
      { script: "main.luau", share: 7 / 8 },
      { script: "kit.luau", share: 1 / 8 },
    ]);
  });

  it("lists the worst steps apart, each with the script that took the most of it", () => {
    const record = (step: number, ms: number, script?: string) => ({
      step,
      ms,
      stopped: false,
      replayed: false,
      spans: script ? [{ name: `script ${script}`, ms: ms / 2, count: 1 }] : null,
      counters: null,
    });
    expect(
      worstSteps([record(150, 6, "ball.luau"), record(151, 5), record(90, 4, "coin.luau"), record(300, 3)]),
    ).toEqual([
      { step: 150, ms: 6, script: "ball.luau", replayed: false },
      { step: 90, ms: 4, script: "coin.luau", replayed: false },
      { step: 300, ms: 3, script: null, replayed: false },
    ]);
  });

  it("keeps a worst step as it ran when pressing it plays it again, and while the run reaches it", () => {
    const ran = (step: number, ms: number, replayed = false) => ({
      step,
      ms,
      stopped: false,
      replayed,
      spans: null,
      counters: null,
    });
    // A hiccup of 126 ms as it ran; pressed, the engine plays it again in 0.14 ms.
    const held = keepWorst([], [ran(900, 126), ran(400, 2)], 1000);
    expect(held.map((w) => [w.step, w.ms])).toEqual([
      [900, 126],
      [400, 2],
    ]);
    const after = keepWorst(held, [ran(400, 2), ran(900, 0.14, true)], 1000);
    expect(after.map((w) => [w.step, w.ms, w.replayed])).toEqual([
      [900, 126, false],
      [400, 2, false],
    ]);
    // The game went another way from step 500: what came after is not of this run.
    expect(keepWorst(after, [ran(400, 2)], 500).map((w) => w.step)).toEqual([400]);
  });

  it("draws the slowest step of each column, so a spike is never averaged away", () => {
    const steps = [1, 2, 3, 4, 5, 6].map((step) => ({ step, ms: step === 4 ? 9 : 1 }));
    // Six steps over three columns: two a column.
    expect(costColumns(steps, 3, (step) => ((step - 1) / 6) * 3)).toEqual([
      { step: 1, ms: 1 },
      { step: 4, ms: 9 },
      { step: 5, ms: 1 },
    ]);
    // A long rail: all six in the first column; none drawn past the last.
    expect(costColumns(steps, 2, (step) => (step / 600) * 2)).toEqual([{ step: 4, ms: 9 }, null]);
    expect(costColumns(steps, 2, (step) => step)).toEqual([null, { step: 1, ms: 1 }]);
  });
});

/** An engine log of `events`, from 1; `restart` empties it, as a reset does. */
function log(events: Omit<GameEvent, "n">[], from = 0) {
  const all = events.map((e, i) => ({ n: i + 1, ...e }));
  engine.answer["events.since"] = (params) => {
    const after = Number(params.after ?? 0);
    return { step: useStudio.getState().step, from, made: all.length, events: all.filter((e) => e.n > after) };
  };
}
const ev = (step: number, name: string, entity: string | null = null, other: string | null = null) => ({
  step,
  name,
  entity,
  other,
  value: null,
});

describe("the Events lane", () => {
  it("reads each event once, and the whole log again when the engine started it again", async () => {
    log([ev(3, "coin_taken", "hero", "coin_1"), ev(3, "coin_taken", "hero", "coin_2"), ev(9, "door_open")]);
    useStudio.setState({ step: 10 });
    await refreshEvents();
    expect(useGameEvents.getState()).toMatchObject({ engine: "answers", made: 3 });
    log([
      ev(3, "coin_taken", "hero", "coin_1"),
      ev(3, "coin_taken", "hero", "coin_2"),
      ev(9, "door_open"),
      ev(12, "hurt", "hero"),
    ]);
    const before = asked("events.since").length;
    useStudio.setState({ step: 12 });
    await refreshEvents();
    expect(asked("events.since").slice(before)[0]).toEqual({ after: 3 });
    expect(useGameEvents.getState().events.map((e) => e.n)).toEqual([1, 2, 3, 4]);

    // Reset: the log is shorter than what was held.
    log([ev(2, "start")]);
    useStudio.setState({ step: 2 });
    await refreshEvents();
    expect(useGameEvents.getState().events.map((e) => e.name)).toEqual(["start"]);
  });

  it("keeps what was read of the steps before a log put back to a snapshot starts", async () => {
    log([ev(3, "a"), ev(20, "b"), ev(40, "c")]);
    useStudio.setState({ step: 40 });
    await refreshEvents();
    // Back to the snapshot at step 15, played on to 25: the log starts after step 15.
    log([ev(20, "b")], 15);
    useStudio.setState({ step: 25 });
    await refreshEvents();
    expect(useGameEvents.getState().events.map((e) => `${e.step}:${e.name}`)).toEqual(["3:a", "20:b"]);
  });

  it("says an engine without events.since is older", async () => {
    engine.answer["events.since"] = 'E0412: there is no command or method named "events.since".';
    useStudio.setState({ step: 1 });
    await refreshEvents();
    expect(useGameEvents.getState().engine).toBe("older");
  });

  it("makes one mark a step, each name once with how many and of which things", () => {
    const events = [
      ev(3, "coin_taken", "hero", "coin_1"),
      ev(3, "coin_taken", "hero", "coin_2"),
      ev(3, "door_open"),
      ev(9, "hurt", "hero"),
    ].map((e, i) => ({ n: i + 1, ...e }));
    const marks = eventMarks(events);
    expect(marks.map((m) => m.step)).toEqual([3, 9]);
    expect(markText(marks[0]!)).toBe("coin_taken ×2: hero, coin_1, coin_2\ndoor_open");
    expect(markText(marks[1]!)).toBe("hurt: hero");
  });
});
