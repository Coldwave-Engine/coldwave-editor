import { beforeEach, describe, expect, it, vi } from "vitest";

const engine = vi.hoisted(() => {
  const state = {
    project: "/games/first/game.toml" as string | null,
    frostProblem: null as string | null,
    running: false,
    step: 0,
    world: {} as Record<string, Record<string, Record<string, number>>>,
    extraEntities: [] as { id: string; name: string | null }[],
    /** The id the thing named player has now: a thing made again keeps its name and gets a new one. */
    playerId: "e2.0",
    windsQuickly: true,
    reloads: [] as { number: number; script: string; step: number; ok: boolean; error: string | null }[],
    channel: null as { onmessage?: (e: unknown) => void } | null,
    files: {} as Record<string, string>,
    calls: [] as [string, ...unknown[]][],
    /** The engine's key map (its `keys`); null: an engine without `input.keys`. */
    keys: null as unknown[] | null,
    check: { errors: 0, warnings: 0, problems: [] as unknown[] },
    /** What the game asked to be heard; null: an engine without `audio.requests`. */
    sounds: [] as { step: number; request: string; name: string | null }[] | null,
  };
  const ok = <T>(data: T) => Promise.resolve({ status: "ok" as const, data });
  const refuse = (message: string) =>
    Promise.resolve({ status: "error" as const, error: { kind: "invalidInput", message } });
  const at = () => ({ step: state.step, checksum: "c" });
  const log =
    <A extends unknown[], R>(name: string, run: (...args: A) => R) =>
    (...args: A) => {
      state.calls.push([name, ...args]);
      return run(...args);
    };
  const commands = {
    engineStatus: log("status", (_frost: string | null) =>
      ok({
        project: state.project,
        frost: "/bin/frost",
        frostProblem: state.frostProblem,
        running: state.running,
        playing: false,
      }),
    ),
    engineStart: log("start", (_frost: string | null) => {
      state.running = true;
      return ok({ project: state.project!, ...at(), scripts: ["demo.luau"], actions: [], players: 1 });
    }),
    engineInfo: log("info", () =>
      ok({ project: state.project!, ...at(), scripts: ["demo.luau"], actions: [], players: 1 }),
    ),
    engineEntities: log("entities", () =>
      ok([{ id: "e1.0", name: "ground" }, { id: state.playerId, name: "player" }, ...state.extraEntities]),
    ),
    // The list in one page, as the host sends it (listPages.ts): what engineEntities answers.
    engineEntitiesPaged: async (channel: { onmessage?: (page: unknown) => void }) => {
      const r = (await commands.engineEntities()) as { status: string; data?: unknown[] };
      if (r.status !== "ok") return r;
      channel.onmessage?.(r.data);
      return { status: "ok" as const, data: r.data!.length };
    },
    engineComponents: log("components", () => ok([{ name: "Transform", fields: [] }])),
    engineEntity: log("entity", (entity: string) =>
      ok(
        Object.entries(state.world[entity] ?? {}).map(([component, fields]) => ({
          component,
          fields: Object.entries(fields).map(([name, value]) => ({ name, value: { kind: "int" as const, value } })),
        })),
      ),
    ),
    // What the engine draws at a pixel (x from the left, y from the top): the world's rectangles, the one in front first.
    enginePick: log("pick", (x: number, y: number, _width: number, height: number) =>
      ok(
        Object.entries(state.world)
          .filter(([, c]) => c.Rect && c.Transform)
          .filter(
            ([, c]) =>
              Math.abs(x - c.Transform!.x!) <= c.Rect!.w! / 2 &&
              Math.abs(height - y - c.Transform!.y!) <= c.Rect!.h! / 2,
          )
          .sort(([, a], [, b]) => b.Rect!.layer! - a.Rect!.layer!)
          .map(([entity, c]) => ({ entity, name: null, kind: "Rect", layer: c.Rect!.layer!, alpha: 255 })),
      ),
    ),
    // Where the engine draws things in a box of the frame (x from the left, y from the top): the world's rectangles.
    engineBoxes: log("boxes", (x: number, y: number, width: number, height: number) =>
      ok(
        Object.entries(state.world)
          .filter(([, c]) => c.Rect && c.Transform)
          .map(([entity, c]) => {
            const [w, h] = [c.Rect!.w!, c.Rect!.h!];
            return { entity, x: c.Transform!.x! - w / 2, y: 540 - c.Transform!.y! - h / 2, w, h, fills: false };
          })
          .filter((b) => b.x < x + width && b.x + b.w > x && b.y < y + height && b.y + b.h > y),
      ),
    ),
    engineProfile: log("profile", () => ok({ frame: state.step, totalMs: 0.2, spans: [], draws: null })),
    engineReloads: log("reloads", () => ok(state.reloads.map((r) => ({ ...r })))),
    engineStep: log("step", (steps: number) => {
      state.step += steps;
      return ok(at());
    }),
    // A drag's moment: the game is there, and what was played stays the tape's.
    engineScrub: log("scrub", (step: number) =>
      ok({ step: Math.min(state.step, step), width: 960, height: 540, png: "iVBORw0KGgo=", ms: 4 }),
    ),
    engineWindsQuickly: log("winds", () => ok(state.windsQuickly)),
    engineSeek: log("seek", (step: number) => {
      state.step = Math.min(state.step, step);
      return ok({ step: state.step, width: 960, height: 540, png: "iVBORw0KGgo=", ms: 4 });
    }),
    engineReset: log("reset", () => {
      state.step = 0;
      return ok(at());
    }),
    engineSet: log(
      "set",
      (entity: string, component: string, field: string, value: { kind: string; value: unknown }) => {
        if (value.kind === "number" && field === "layer") return refuse("E0416: Rect.layer takes a whole number");
        state.world[entity]![component]![field] = value.value as number;
        return ok(null);
      },
    ),
    engineReload: log("reload", (name: string, source: string) => {
      const error = source.includes("oops") ? `E0301 ${name} line 2: oops` : null;
      state.reloads.push({ number: state.reloads.length + 1, script: name, step: state.step, ok: !error, error });
      return error ? refuse(error) : ok(at());
    }),
    engineCapture: log("capture", () => ok({ step: state.step, width: 960, height: 540, png: "iVBORw0KGgo=", ms: 4 })),
    engineKeys: log("keys", () =>
      state.keys
        ? ok({
            keys: state.keys,
            names: [
              ...["W", "S", "Q"].map((name) => ({ name, code: `Key${name}` })),
              ...["Up", "Down"].map((name) => ({ name, code: `Arrow${name}` })),
              { name: "Space", code: "Space" },
            ],
          })
        : refuse('E0412: there is no command or method named "input.keys".'),
    ),
    engineAudio: log("audio", (since: number | null) =>
      state.sounds
        ? ok(state.sounds.filter((s) => since === null || s.step >= since).map((s) => ({ ...s })))
        : refuse('E0412: there is no command or method named "audio.requests".'),
    ),
    engineSetInput: log("input", (_player: number, _action: string, _value: number | null) => ok(null)),
    engineCheck: log("check", () => ok(state.check)),
    enginePictureTaken: () => ok(null),
    enginePlay: log("play", (_fps: number, _rate: number, channel: { onmessage?: (e: unknown) => void }) => {
      state.channel = channel;
      return ok(null);
    }),
    enginePause: log("pause", () => ok(null)),
    engineShow: log("show", (_shown: boolean) => ok(null)),
    fsReadText: log("read", (path: string) =>
      path in state.files ? ok(state.files[path]!) : refuse(`${path} does not exist`),
    ),
  };
  return { state, commands, tauri: true };
});

vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage?: (e: unknown) => void;
  },
}));

vi.mock("@/platform/ipc", () => ({
  commands: engine.commands,
  isTauri: () => engine.tauri,
  onIdeEvent: () => () => {},
  call: async <T>(result: Promise<{ status: "ok"; data: T } | { status: "error"; error: { message: string } }>) => {
    const r = await result;
    if (r.status === "ok") return r.data;
    throw new Error(r.error.message);
  },
}));

vi.mock("@/workbench/notificationStore", () => ({ notify: vi.fn() }));
vi.mock("@/editor/api", () => ({ onEditorEvent: () => () => {} }));

import { useProject } from "@/platform/project";
import { playedBytes } from "@/platform/enginePlayed";
import type { EngineEvent } from "@/platform/ipc";
import { notify } from "@/workbench/notificationStore";
import { fileRemoved, fileSaved, resetReloadOnSave } from "./reload";
import { lastShown } from "./frames";
import { endScrub, resetScrub, scrubTo, seekTo, stepBack, useWinding } from "./scrub";
import {
  detectProject,
  keyChanged,
  pause,
  picked,
  play,
  resetGame,
  setSpeed,
  refreshEntities,
  refreshGame,
  refreshSelection,
  refreshSounds,
  resetStudio,
  selectEntity,
  setField,
  setKeyboard,
  SOUNDS_KEPT,
  stepOnce,
  useStudio,
} from "./store";
import { pickAt, pickIn, resetPick } from "./pick";
import { playIfWished, playWhenOpened } from "./playOpened";
/** What the door sends for the engine's event. */
const sent = (event: object) => playedBytes(event as EngineEvent);

const called = (name: string) => engine.state.calls.filter((c) => c[0] === name);
const settle = () => new Promise((r) => setTimeout(r, 0));

function settings(engineSettings: Record<string, unknown>) {
  useProject.setState({ settings: { plugins: { "coldwave-engine": engineSettings } } as never });
}

beforeEach(() => {
  resetStudio();
  resetScrub();
  resetReloadOnSave();
  resetPick();
  vi.mocked(notify).mockClear();
  engine.tauri = true;
  engine.state.keys = null;
  engine.state.sounds = [];
  engine.state.check = { errors: 0, warnings: 0, problems: [] };
  Object.assign(engine.state, {
    project: "/games/first/game.toml",
    frostProblem: null,
    running: false,
    step: 0,
    world: {
      "e1.0": { Transform: { x: 480, y: 40 }, Rect: { w: 960, h: 80, layer: 0 } },
      "e2.0": { Transform: { x: 120, y: 118 }, Rect: { w: 36, h: 36, layer: 2 } },
    },
    reloads: [],
    extraEntities: [],
    playerId: "e2.0",
    windsQuickly: true,
    channel: null,
    files: { "/games/first/game.toml": 'scene = "demo.toml"\n', "/games/first/demo.luau": "local a = 1\n" },
    calls: [],
  });
  settings({});
});

describe("the game session", () => {
  it("starts a Coldwave project, loads its scene and draws one picture", async () => {
    settings({ frostPath: " /opt/frost " });
    expect(await detectProject("/games/first")).toBe(true);
    await settle();
    const s = useStudio.getState();
    expect(s.phase).toBe("ready");
    expect(s.project).toBe("/games/first/game.toml");
    expect(s.scene).toBe("demo.toml");
    expect(s.entities.map((e) => e.name)).toEqual(["ground", "player"]);
    expect(s.picture).toEqual({ width: 960, height: 540 });
    expect(lastShown()).toMatchObject({ step: 0, width: 960, height: 540 });
    expect(called("status")).toEqual([["status", "/opt/frost"]]);
    expect(called("start")).toEqual([["start", "/opt/frost"]]);
    expect(called("capture")).toHaveLength(1);
    // The picture is asked before any list: the engine answers one command at a time.
    const asked = engine.state.calls.map((c) => c[0]);
    expect(asked.indexOf("capture")).toBeLessThan(asked.indexOf("entities"));
  });

  it("leaves any other folder, and a window without a backend, alone", async () => {
    engine.state.project = null;
    expect(await detectProject("/code/api")).toBe(false);
    expect(useStudio.getState().phase).toBe("none");
    expect(called("start")).toHaveLength(0);
    engine.tauri = false;
    engine.state.calls.length = 0;
    expect(await detectProject("/games/first")).toBe(false);
    expect(engine.state.calls).toEqual([]);
    expect(await detectProject(null)).toBe(false);
  });

  it("does not start when the setting says so or the tool is missing, and says why", async () => {
    settings({ startOnOpen: false });
    await detectProject("/games/first");
    expect(useStudio.getState()).toMatchObject({ phase: "stopped", problem: null });
    expect(called("start")).toHaveLength(0);
    engine.state.frostProblem = "The engine set in Settings is not there: /opt/frost";
    settings({});
    await detectProject("/games/first");
    expect(useStudio.getState()).toMatchObject({ phase: "stopped", problem: engine.state.frostProblem });
    expect(called("start")).toHaveLength(0);
  });

  it("joins a game that is already running", async () => {
    engine.state.running = true;
    engine.state.step = 42;
    await detectProject("/games/first");
    expect(useStudio.getState()).toMatchObject({ phase: "ready", step: 42 });
    expect(called("start")).toHaveLength(0);
  });

  it("drops the session when the project closes", async () => {
    await detectProject("/games/first");
    await detectProject(null);
    expect(useStudio.getState()).toMatchObject({ phase: "none", project: null, entities: [], picture: null });
  });

  it("steps then draws, and resets then loads everything again", async () => {
    await detectProject("/games/first");
    engine.state.calls.length = 0;
    await stepOnce();
    expect(engine.state.calls.map((c) => c[0]).slice(0, 2)).toEqual(["step", "capture"]);
    expect(called("step")).toEqual([["step", 1]]);
    expect(useStudio.getState()).toMatchObject({ step: 1 });
    expect(lastShown()?.step).toBe(1);
    engine.state.calls.length = 0;
    await resetGame();
    expect(engine.state.calls[0]).toEqual(["reset"]);
    expect(called("entities")).toHaveLength(1);
    expect(useStudio.getState()).toMatchObject({ step: 0 });
    expect(lastShown()?.step).toBe(0);
  });

  it("plays a game it was told to play once opened, and only that game, once", async () => {
    // As the feature opens a game: detected, then played when it is the one wished for.
    const open = async (root: string) => {
      resetStudio();
      await detectProject(root);
      await playIfWished();
      await settle();
    };
    // "Make it and play" on the start screen: said before the game opens.
    playWhenOpened("/games/first/");
    await open("/games/first");
    expect(useStudio.getState().phase).toBe("ready");
    expect(useStudio.getState().playing).toBe(true);
    expect(called("play")).toHaveLength(1);
    // Opened again later, it stands at its start as any game does.
    await pause();
    await open("/games/first");
    expect(useStudio.getState().playing).toBe(false);
    // Another game opened instead is not played, and the wish is forgotten.
    playWhenOpened("/games/second");
    await open("/games/first");
    expect(useStudio.getState().playing).toBe(false);
    await open("/games/second");
    expect(useStudio.getState().playing).toBe(false);
    // Where games are set not to start on opening, the one made to be played starts all the same.
    settings({ startOnOpen: false });
    playWhenOpened("/games/first");
    await open("/games/first");
    expect(useStudio.getState().playing).toBe(true);
  });

  it("plays a game made to be played when it is ready only after the open was looked at", async () => {
    // The real order: the wish, the folder opened and looked at, and the engine ready LATER.
    const start = engine.commands.engineStart;
    let up: () => void = () => {};
    engine.commands.engineStart = (frost: string | null) =>
      new Promise((done) => {
        up = () => void start(frost).then(done);
      }) as ReturnType<typeof start>;
    try {
      playWhenOpened("/games/first");
      const opening = detectProject("/games/first");
      await settle();
      expect(useStudio.getState().phase).toBe("starting");
      // Looked at before the engine has answered: nothing to play yet, and the wish is kept.
      await playIfWished();
      expect(called("play")).toHaveLength(0);
      up();
      await opening;
      await settle();
      expect(useStudio.getState()).toMatchObject({ phase: "ready", playing: true });
      expect(called("play")).toHaveLength(1);
      // Played once: a later start of the same game stands at its start.
      await pause();
      await resetGame();
      await settle();
      expect(useStudio.getState().playing).toBe(false);
      expect(called("play")).toHaveLength(1);
    } finally {
      engine.commands.engineStart = start;
    }
  });

  it("plays at the configured rate, draws what arrives and pauses", async () => {
    settings({ frameRate: 24 });
    await detectProject("/games/first");
    await play();
    expect(called("play")[0]![1]).toBe(24);
    expect(useStudio.getState().playing).toBe(true);
    await stepOnce();
    expect(called("step")).toHaveLength(0);
    // A playing game's picture goes to the Display and the store is not told: no
    // component renders because a picture arrived, but for the play's first, which moves the step.
    let told = 0;
    const off = useStudio.subscribe(() => told++);
    engine.state.channel!.onmessage!(sent({ kind: "frame", step: 7, width: 960, height: 540, png: "AQI=", ms: 3.5 }));
    engine.state.channel!.onmessage!(sent({ kind: "frame", step: 8, width: 960, height: 540, png: "AQI=", ms: 3.5 }));
    off();
    expect(told).toBe(1);
    expect(useStudio.getState().step).toBe(7);
    expect(lastShown()).toMatchObject({ step: 8, ms: 3.5 });
    expect(called("show")).toEqual([["show", true]]);
    engine.state.step = 9;
    await pause();
    expect(called("pause")).toHaveLength(1);
    expect(useStudio.getState()).toMatchObject({ playing: false, step: 9 });
    expect(lastShown()?.step).toBe(9);
  });

  it("shows the moments of a drag one at a time, the latest only, and puts the game where it ends", async () => {
    await detectProject("/games/first");
    // oxlint-disable-next-line no-await-in-loop -- the test takes its steps in order, each after the one before has settled
    for (let i = 0; i < 5; i += 1) await stepOnce();
    // A burst of moves: the first is asked for at once, and of the rest only the last.
    scrubTo(4);
    scrubTo(3);
    scrubTo(2);
    scrubTo(1);
    await settle();
    expect(called("scrub")).toEqual([["scrub", 4]]);
    // Waited for by what happens, not by the clock: a busy machine is late, not wrong.
    await vi.waitFor(() =>
      expect(called("scrub")).toEqual([
        ["scrub", 4],
        ["scrub", 1],
      ]),
    );
    // The picture followed; the game's step, which the rail is measured by, did not.
    await vi.waitFor(() => expect(lastShown()?.step).toBe(1));
    expect(useStudio.getState().step).toBe(5);
    // Letting go where the drag began still goes there: the game was moved along its tape.
    // The moment the pointer passed just before is not asked for: the game was asked for one
    // an instant ago (the clock is held there, so this does not hang on how fast the test ran).
    const now = vi.spyOn(performance, "now").mockReturnValue(0);
    scrubTo(2);
    await endScrub(5);
    now.mockRestore();
    expect(called("scrub")).toHaveLength(2);
    expect(called("seek")).toEqual([["seek", 5]]);
    // A press with no drag on the moment the game stands at asks for nothing.
    await endScrub(5);
    expect(called("seek")).toHaveLength(1);
  });

  it("refreshes the things at a drag's pace, and says once that a game cannot be wound back quickly", async () => {
    await detectProject("/games/first");
    // oxlint-disable-next-line no-await-in-loop -- the test takes its steps in order, each after the one before has settled
    for (let i = 0; i < 5; i += 1) await stepOnce();
    engine.state.extraEntities = [{ id: "e9.0", name: "spark" }];
    scrubTo(3);
    await new Promise((r) => setTimeout(r, 20));
    expect(useStudio.getState().entities.map((e) => e.name)).toContain("spark");
    engine.state.windsQuickly = false;
    await endScrub(3);
    expect(useWinding.getState().slow).toBe(true);
    // The next drag takes the sentence away, and it is not said of this game again.
    await stepOnce();
    scrubTo(2);
    expect(useWinding.getState().slow).toBe(false);
    await endScrub(2);
    expect(useWinding.getState().slow).toBe(false);
  });

  it("goes back to an earlier moment, pausing a playing game, and never forward of what was played", async () => {
    await detectProject("/games/first");
    await stepOnce();
    await stepOnce();
    await stepOnce();
    await stepBack();
    expect(called("seek")).toEqual([["seek", 2]]);
    expect(useStudio.getState()).toMatchObject({ step: 2, seeking: false });
    expect(lastShown()?.step).toBe(2);
    // The moment the game is at, or a later one: there is nothing to replay.
    await seekTo(2);
    await seekTo(40);
    expect(called("seek")).toHaveLength(1);
    await play();
    await seekTo(1);
    expect(called("pause")).toHaveLength(1);
    expect(useStudio.getState()).toMatchObject({ step: 1, playing: false });
    await seekTo(-5);
    expect(called("seek").at(-1)).toEqual(["seek", 0]);
  });

  it("takes keys pressed faster than the game answers in the order they were pressed", async () => {
    await detectProject("/games/first");
    // Two steps and a step back, none waited for: the back is one from where the steps end.
    const all = [stepOnce(), stepOnce(), stepBack(), stepBack()];
    await Promise.all(all);
    expect(called("seek")).toEqual([
      ["seek", 1],
      ["seek", 0],
    ]);
    expect(useStudio.getState().step).toBe(0);
    expect(lastShown()?.step).toBe(0);
  });

  it("plays at the chosen speed, and a playing game goes on at a new one", async () => {
    await detectProject("/games/first");
    await setSpeed(2);
    expect(called("play")).toHaveLength(0);
    await play();
    expect(called("play")[0]![2]).toBe(2);
    await setSpeed(0.5);
    expect(called("pause")).toHaveLength(1);
    expect(called("play")[1]![2]).toBe(0.5);
    expect(useStudio.getState()).toMatchObject({ playing: true, speed: 0.5 });
    // Not a speed: nothing changes.
    await setSpeed(0);
    await setSpeed(Number.NaN);
    expect(useStudio.getState().speed).toBe(0.5);
    expect(called("play")).toHaveLength(2);
  });

  it("shows why a game stopped by itself and is paused again", async () => {
    await detectProject("/games/first");
    await play();
    engine.state.channel!.onmessage!(
      sent({ kind: "stopped", message: "E0302 demo.luau line 9: attempt to index nil" }),
    );
    expect(useStudio.getState()).toMatchObject({
      playing: false,
      problem: "E0302 demo.luau line 9: attempt to index nil",
    });
  });

  it("ignores pictures of a project that has closed", async () => {
    await detectProject("/games/first");
    await play();
    const channel = engine.state.channel!;
    await detectProject(null);
    channel.onmessage!(sent({ kind: "frame", step: 7, width: 960, height: 540, png: "AQ==", ms: 1 }));
    expect(useStudio.getState().picture).toBeNull();
    expect(lastShown()).toBeNull();
  });
});

describe("the picture rate", () => {
  it("is not shown until a second of pictures has been counted", async () => {
    await detectProject("/games/first");
    await play();
    const now = vi.spyOn(performance, "now");
    const frame = (at: number) => {
      now.mockReturnValue(at);
      engine.state.channel!.onmessage!(sent({ kind: "frame", step: 1, width: 960, height: 540, png: "AQ==", ms: 1 }));
    };
    // The first pictures arrive in a burst: read as a rate, that would be hundreds a second.
    frame(5000);
    frame(5004);
    frame(5010);
    expect(useStudio.getState().fps).toBeNull();
    for (let at = 5020; at < 6000; at += 20) frame(at);
    expect(useStudio.getState().fps).toBeNull();
    frame(6000);
    expect(useStudio.getState().fps).toBeCloseTo(52, 0);
    await pause();
    expect(useStudio.getState().fps).toBeNull();
    now.mockRestore();
  });

  it("does not hold the step back: the first picture of a play moves it, then it follows once a second", async () => {
    await detectProject("/games/first");
    expect(useStudio.getState().step).toBe(0);
    await play();
    const now = vi.spyOn(performance, "now");
    const frame = (at: number, step: number) => {
      now.mockReturnValue(at);
      engine.state.channel!.onmessage!(sent({ kind: "frame", step, width: 960, height: 540, png: "AQ==", ms: 1 }));
    };
    // Play pressed at 5000 ms, the first picture 50 ms later: the step moves with it (it
    // waited for a whole second of pictures, 1.05 s after the press, before).
    frame(5050, 3);
    expect(useStudio.getState().step).toBe(3);
    // The pictures after it do not each render the store.
    let told = 0;
    const off = useStudio.subscribe(() => told++);
    for (let at = 5067, step = 4; at < 6050; at += 17, step++) frame(at, step);
    expect(told).toBe(0);
    expect(useStudio.getState().step).toBe(3);
    frame(6050, 63);
    off();
    expect(told).toBe(1);
    expect(useStudio.getState()).toMatchObject({ step: 63 });
    await pause();
    now.mockRestore();
  });
});

describe("the playing game is read again", () => {
  it("refreshes the selected entity and marks its values live only while playing", async () => {
    await detectProject("/games/first");
    selectEntity("e2.0");
    await settle();
    expect(useStudio.getState().live).toBe(false);
    await play();
    engine.state.world["e2.0"]!.Transform!.x = 300;
    await refreshSelection();
    expect(useStudio.getState().live).toBe(true);
    expect(useStudio.getState().values[0]!.fields[0]!.value).toEqual({ kind: "int", value: 300 });
    await pause();
    expect(useStudio.getState().live).toBe(false);
  });

  it("takes entities a script spawned and drops a selection whose entity is gone", async () => {
    await detectProject("/games/first");
    selectEntity("e2.0");
    await settle();
    await play();
    const before = useStudio.getState().entities;
    await refreshEntities();
    expect(useStudio.getState().entities).toBe(before);
    engine.state.extraEntities = [{ id: "e9.0", name: "spark" }];
    await refreshEntities();
    expect(useStudio.getState().entities.map((e) => e.name)).toEqual(["ground", "player", "spark"]);
    expect(useStudio.getState().selection).toBe("e2.0");
    await pause();
    engine.state.calls.length = 0;
    await refreshEntities();
    expect(useStudio.getState().entities).toHaveLength(3);
  });

  it("keeps the pick on a thing made again under its name, and lets go of one that is gone", async () => {
    await detectProject("/games/first");
    selectEntity("e2.0");
    await settle();
    // Made again with a part more: the same name, a new id, and its values are the new thing's.
    engine.state.playerId = "e2.1";
    engine.state.world["e2.1"] = { Transform: { x: 120, y: 118 }, Opacity: { alpha: 1 } };
    await refreshGame();
    expect(useStudio.getState().selection).toBe("e2.1");
    expect(useStudio.getState().values.map((c) => c.component)).toEqual(["Transform", "Opacity"]);
    // The same while the game plays, when its things are read again.
    await play();
    engine.state.playerId = "e2.2";
    engine.state.world["e2.2"] = { Transform: { x: 1, y: 2 } };
    await refreshEntities();
    await settle();
    expect(useStudio.getState().selection).toBe("e2.2");
    expect(useStudio.getState().values.map((c) => c.component)).toEqual(["Transform"]);
    await pause();
    // A thing with no name has nothing to be found by: the pick lets go.
    engine.state.extraEntities = [{ id: "e9.0", name: null }];
    await refreshGame();
    selectEntity("e9.0");
    await settle();
    engine.state.extraEntities = [{ id: "e9.1", name: null }];
    await refreshGame();
    expect(useStudio.getState().selection).toBeNull();
  });

  it("keeps the pick on its thing by name when the game is loaded again and its id goes to another thing", async () => {
    await detectProject("/games/first");
    engine.state.extraEntities = [
      { id: "e8.0", name: "hero" },
      { id: "e9.0", name: "plate" },
    ];
    await refreshGame();
    selectEntity("e8.0");
    await settle();
    // Loaded again from its files (a file was renamed): the engine's ids are dealt out anew.
    engine.state.extraEntities = [
      { id: "e8.0", name: "plate" },
      { id: "e9.0", name: "hero" },
    ];
    await refreshGame();
    expect(useStudio.getState().selection).toBe("e9.0");
    // And gone from the game as loaded: nothing is picked, never the thing that took its id.
    engine.state.extraEntities = [{ id: "e9.0", name: "plate" }];
    await refreshGame();
    expect(useStudio.getState().selection).toBeNull();
  });
});

describe("sound requests", () => {
  const asked = (step: number, name: string) => ({ step, request: "play", name });

  it("asks from the last step seen and keeps each request once", async () => {
    await detectProject("/games/first");
    await settle();
    expect(called("audio")).toEqual([["audio", null]]);
    expect(useStudio.getState().sounds).toEqual([]);
    engine.state.sounds = [asked(12, "hit.wav"), asked(40, "wall.wav")];
    await refreshSounds();
    expect(useStudio.getState().sounds.map((s) => s.step)).toEqual([12, 40]);
    // The step last seen is asked again: a second request of that step is not lost, nor the first doubled.
    engine.state.sounds.push(asked(40, "point.wav"), asked(71, "hit.wav"));
    useStudio.setState({ step: 80 });
    await refreshSounds();
    expect(called("audio").at(-1)).toEqual(["audio", 40]);
    expect(useStudio.getState().sounds.map((s) => `${s.step} ${s.name}`)).toEqual([
      "12 hit.wav",
      "40 wall.wav",
      "40 point.wav",
      "71 hit.wav",
    ]);
    const kept = useStudio.getState().sounds;
    await refreshSounds();
    expect(useStudio.getState().sounds).toBe(kept);
  });

  it("starts again when the game goes back to an earlier step", async () => {
    await detectProject("/games/first");
    await settle();
    engine.state.sounds = [asked(12, "hit.wav"), asked(40, "wall.wav")];
    useStudio.setState({ step: 50 });
    await refreshSounds();
    expect(useStudio.getState().sounds).toHaveLength(2);
    engine.state.sounds = [];
    await resetGame();
    await settle();
    expect(called("audio").at(-1)).toEqual(["audio", null]);
    expect(useStudio.getState().sounds).toEqual([]);
  });

  it("keeps only the newest requests", async () => {
    await detectProject("/games/first");
    await settle();
    engine.state.sounds = Array.from({ length: SOUNDS_KEPT + 30 }, (_, i) => asked(i + 1, "hit.wav"));
    useStudio.setState({ step: 1000 });
    await refreshSounds();
    const sounds = useStudio.getState().sounds;
    expect([sounds.length, sounds[0]!.step, sounds.at(-1)!.step]).toEqual([SOUNDS_KEPT, 31, SOUNDS_KEPT + 30]);
  });

  it("asks an engine without the read once, and goes on without sound marks", async () => {
    engine.state.sounds = null;
    await detectProject("/games/first");
    await settle();
    await refreshSounds();
    await refreshSounds();
    expect(called("audio")).toHaveLength(1);
    expect(useStudio.getState().problem).toBeNull();
    expect(useStudio.getState().sounds).toEqual([]);
  });
});

describe("keyboard play", () => {
  const pong = [
    { action: "move", player: 0, key: null, negative: "S", positive: "W" },
    { action: "move", player: 1, key: null, negative: "Down", positive: "Up" },
    { action: "serve", player: 0, key: "Space", negative: null, positive: null },
  ];

  it("says why when the engine has no key map, and never takes the keyboard", async () => {
    await detectProject("/games/first");
    await settle();
    expect(useStudio.getState().keys).toBeNull();
    expect(useStudio.getState().keysProblem).toMatch(/^E0412/);
    setKeyboard(true);
    expect(useStudio.getState().keyboard).toBe(false);
    keyChanged("KeyW", true);
    expect(called("input")).toHaveLength(0);
  });

  it("sends an input only when its value changes", async () => {
    engine.state.keys = pong;
    await detectProject("/games/first");
    await settle();
    expect(useStudio.getState().keys).toEqual([
      { action: "move", player: 0, negative: "KeyS", positive: "KeyW" },
      { action: "move", player: 1, negative: "ArrowDown", positive: "ArrowUp" },
      { action: "serve", player: 0, key: "Space" },
    ]);
    // The name a project writes is not what the keyboard sends.
    setKeyboard(true);
    keyChanged("W", true);
    setKeyboard(false);
    keyChanged("KeyW", true);
    expect(called("input")).toHaveLength(0);
    setKeyboard(true);
    keyChanged("KeyW", true);
    keyChanged("KeyW", true);
    expect(called("input")).toEqual([["input", 0, "move", 1]]);
    keyChanged("KeyS", true);
    expect(called("input").at(-1)).toEqual(["input", 0, "move", 0]);
    keyChanged("KeyQ", true);
    expect(called("input")).toHaveLength(2);
    keyChanged("KeyW", false);
    expect(called("input").at(-1)).toEqual(["input", 0, "move", -1]);
  });

  it("plays two players on one keyboard, each with their own keys held", async () => {
    engine.state.keys = pong;
    await detectProject("/games/first");
    await settle();
    setKeyboard(true);
    keyChanged("KeyW", true);
    keyChanged("ArrowDown", true);
    expect(called("input")).toEqual([
      ["input", 0, "move", 1],
      ["input", 1, "move", -1],
    ]);
    // One player letting go leaves the other's key held.
    keyChanged("KeyW", false);
    expect(called("input").at(-1)).toEqual(["input", 0, "move", 0]);
    keyChanged("ArrowUp", true);
    expect(called("input").at(-1)).toEqual(["input", 1, "move", 0]);
    keyChanged("ArrowDown", false);
    expect(called("input").at(-1)).toEqual(["input", 1, "move", 1]);
    keyChanged("KeyS", true);
    engine.state.calls.length = 0;
    // The picture loses the focus with a key of each player down: both are let go.
    setKeyboard(false);
    expect(called("input")).toEqual([
      ["input", 0, "move", 0],
      ["input", 1, "move", 0],
    ]);
  });

  it("lets go of every held key when the keyboard is taken back", async () => {
    engine.state.keys = pong;
    await detectProject("/games/first");
    await settle();
    setKeyboard(true);
    keyChanged("ArrowUp", true);
    keyChanged("Space", true);
    engine.state.calls.length = 0;
    setKeyboard(false);
    expect(called("input")).toEqual([
      ["input", 1, "move", 0],
      ["input", 0, "serve", 0],
    ]);
    expect(useStudio.getState().keyboard).toBe(false);
    setKeyboard(false);
    keyChanged("ArrowUp", false);
    expect(called("input")).toHaveLength(2);
  });
});

describe("selection and fields", () => {
  it("loads the selected entity, writes a field and draws the paused game again", async () => {
    await detectProject("/games/first");
    selectEntity("e2.0");
    await settle();
    expect(useStudio.getState().values.map((c) => c.component)).toEqual(["Transform", "Rect"]);
    engine.state.calls.length = 0;
    expect(await setField("Transform", "x", { kind: "number", value: 260.5 })).toBe(true);
    expect(called("set")).toEqual([["set", "e2.0", "Transform", "x", { kind: "number", value: 260.5 }]]);
    // The picture is asked right after the write, before where it is drawn now (its alone) and its values.
    expect(engine.state.calls.map((c) => c[0])).toEqual(["set", "capture", "boxes", "entity", "profile"]);
    expect(useStudio.getState().values[0]!.fields[0]!.value).toEqual({ kind: "int", value: 260.5 });
    expect(useStudio.getState().boxes).toEqual([{ id: "e2.0", x: 260.5, y: 118, w: 36, h: 36, fills: false }]);
  });

  it("keeps the engine's refusal by field until a write to it succeeds", async () => {
    await detectProject("/games/first");
    selectEntity("e2.0");
    await settle();
    expect(await setField("Rect", "layer", { kind: "number", value: 1.5 })).toBe(false);
    expect(useStudio.getState().refused).toEqual({
      field: "Rect.layer",
      message: "E0416: Rect.layer takes a whole number",
    });
    expect(await setField("Rect", "w", { kind: "int", value: 40 })).toBe(true);
    expect(useStudio.getState().refused?.field).toBe("Rect.layer");
    expect(await setField("Rect", "layer", { kind: "int", value: 3 })).toBe(true);
    expect(useStudio.getState().refused).toBeNull();
  });

  it("picks the entity drawn on top from the game as it stands", async () => {
    await detectProject("/games/first");
    await pickAt(120, 110);
    expect(useStudio.getState().selection).toBe("e2.0");
    await pickAt(400, 20);
    expect(useStudio.getState().selection).toBe("e1.0");
    await pickAt(400, 400);
    expect(useStudio.getState().selection).toBeNull();
  });

  it("adds to the picked things with a second pick, takes one out again, and picks what a rectangle touches", async () => {
    await detectProject("/games/first");
    await pickAt(120, 110);
    await pickAt(400, 20, true);
    expect(picked()).toEqual(["e2.0", "e1.0"]);
    await settle();
    // Each picked thing is outlined where the engine draws it (its middle, y up).
    expect(useStudio.getState().boxes.toSorted((a, b) => a.id.localeCompare(b.id))).toEqual([
      { id: "e1.0", x: 480, y: 40, w: 960, h: 80, fills: false },
      { id: "e2.0", x: 120, y: 118, w: 36, h: 36, fills: false },
    ]);
    // Adding where nothing is changes nothing.
    await pickAt(400, 400, true);
    expect(picked()).toEqual(["e2.0", "e1.0"]);
    // The first taken out: the next one is the thing whose values are shown.
    await pickAt(120, 110, true);
    expect(picked()).toEqual(["e1.0"]);
    // A plain pick is one thing again.
    await pickAt(400, 20, true);
    await pickAt(120, 110);
    expect(picked()).toEqual(["e2.0"]);
    await pickIn(0, 0, 960, 540);
    expect(picked().toSorted()).toEqual(["e1.0", "e2.0"]);
    await pickIn(900, 500, 950, 530);
    expect(picked()).toEqual([]);
  });

  it("forgets a selection whose entity is gone after a reset", async () => {
    await detectProject("/games/first");
    useStudio.setState({ selection: "e9.0" });
    await resetGame();
    expect(useStudio.getState().selection).toBeNull();
  });
});

describe("reload on save", () => {
  it("sends a saved script once and records the answer for the thread", async () => {
    await detectProject("/games/first");
    await settle();
    engine.state.files["/games/first/demo.luau"] = "local a = 2\n";
    await fileSaved("/games/first/demo.luau");
    // The watcher reports the same save again.
    await fileSaved("/games/first/demo.luau");
    expect(called("reload")).toEqual([["reload", "demo.luau", "local a = 2\n"]]);
    expect(useStudio.getState().reloads).toEqual([{ number: 1, script: "demo.luau", step: 0, ok: true, error: null }]);
    // The thread says it on its rail: no message is raised over the corner, in any layout.
    expect(vi.mocked(notify)).not.toHaveBeenCalled();
  });

  it("does not call a file with a newer date and the same text a change", async () => {
    await detectProject("/games/first");
    await settle();
    // The watcher reports the script (a copied folder, a touch): its text is what the game loaded.
    await fileSaved("/games/first/demo.luau");
    expect(called("reload")).toEqual([]);
    expect(useStudio.getState().reloads).toEqual([]);
    // A real change after that is sent, and the same text back again is a change too.
    const was = engine.state.files["/games/first/demo.luau"]!;
    engine.state.files["/games/first/demo.luau"] = "local a = 2\n";
    await fileSaved("/games/first/demo.luau");
    engine.state.files["/games/first/demo.luau"] = was;
    await fileSaved("/games/first/demo.luau");
    expect(called("reload").map((c) => c[2])).toEqual(["local a = 2\n", was]);
  });

  it("shows a refused reload with the engine's line", async () => {
    await detectProject("/games/first");
    await settle();
    engine.state.files["/games/first/demo.luau"] = "local a = \noops\n";
    await fileSaved("/games/first/demo.luau");
    expect(useStudio.getState().reloads.at(-1)).toMatchObject({ ok: false, error: "E0301 demo.luau line 2: oops" });
    expect(vi.mocked(notify)).not.toHaveBeenCalled();
  });

  it("resets the game when the project file or the scene changes, once per burst", async () => {
    await detectProject("/games/first");
    await settle();
    engine.state.step = 30;
    await Promise.all([fileSaved("/games/first/demo.toml"), fileSaved("/games/first/demo.toml")]);
    expect(called("reset")).toHaveLength(1);
    engine.state.files["/games/first/game.toml"] += "title = 'One'\n";
    await fileSaved("/games/first/game.toml");
    expect(called("reset")).toHaveLength(2);
    expect(called("reload")).toHaveLength(0);
  });

  it("plays on when the watcher reports a folder just made, its files as the game loaded them (Make it and play)", async () => {
    engine.state.files["/games/first/demo.toml"] = "[player]\n";
    await detectProject("/games/first");
    await settle();
    await play();
    // The made files are reported created a moment after Play, with the text the game started with.
    await Promise.all(["game.toml", "demo.toml", "demo.luau"].map((f) => fileSaved(`/games/first/${f}`)));
    expect([called("reset"), called("pause"), called("reload")]).toEqual([[], [], []]);
    expect(useStudio.getState().playing).toBe(true);
  });

  it("loads the game again when a script it has is gone, and not for a save that replaced the file", async () => {
    await detectProject("/games/first");
    await settle();
    engine.state.step = 30;
    // Reported removed, and there again by the time it is looked at (a save that replaces the file): no reset.
    await fileRemoved("/games/first/demo.luau");
    expect(called("reset")).toHaveLength(0);
    // Truly gone (an added script put back): the game is loaded again from its files, once.
    delete engine.state.files["/games/first/demo.luau"];
    await Promise.all([fileRemoved("/games/first/demo.luau"), fileRemoved("/games/first/demo.luau")]);
    expect(called("reset")).toHaveLength(1);
    expect(called("reload")).toHaveLength(0);
    // A file the game does not have, gone: nothing.
    await fileRemoved("/games/first/notes.md");
    expect(called("reset")).toHaveLength(1);
  });

  it("ignores other files and does nothing without a running game", async () => {
    await detectProject("/games/first");
    await settle();
    await fileSaved("/games/first/notes.md");
    await fileSaved("/elsewhere/demo.luau");
    expect(called("reload")).toHaveLength(0);
    expect(called("reset")).toHaveLength(0);
    await detectProject(null);
    await fileSaved("/games/first/demo.luau");
    expect(called("reload")).toHaveLength(0);
  });
});
