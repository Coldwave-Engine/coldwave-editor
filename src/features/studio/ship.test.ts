import { beforeEach, describe, expect, it, vi } from "vitest";

/** Each run of the tool answers when the test says, and sends lines down its channel meanwhile. */
const tool = vi.hoisted(() => {
  type Channel = { onmessage?: (event: unknown) => void };
  interface Pending {
    name: string;
    args: unknown[];
    channel: Channel;
    answer: (data: unknown) => void;
    refuse: (message: string) => void;
  }
  const state = { pending: [] as Pending[], calls: [] as [string, ...unknown[]][] };
  const run =
    (name: string) =>
    (...args: unknown[]) => {
      state.calls.push([name, ...args]);
      return new Promise((done) => {
        state.pending.push({
          name,
          args,
          channel: args.at(-1) as Channel,
          answer: (data) => done({ status: "ok", data }),
          refuse: (message) => done({ status: "error", error: { kind: "unavailable", message } }),
        });
      });
    };
  const commands = {
    engineTest: run("test"),
    engineExport: run("export"),
    engineDev: run("dev"),
    enginePlayExported: run("exported"),
    engineCosts: () => Promise.resolve({ status: "ok", data: null }),
    engineWebPage: run("page"),
    engineSetWebPage: run("setPage"),
    engineTrialSteps: () => Promise.resolve({ status: "ok", data: [0, 0] }),
    engineRunStop: (kind: string) => {
      state.calls.push(["stop", kind]);
      return Promise.resolve({ status: "ok", data: true });
    },
  };
  /** The oldest run of `name` still waiting, taken out of the queue. */
  const take = (name: string) => {
    const at = state.pending.findIndex((p) => p.name === name);
    if (at < 0) throw new Error(`no ${name} is waiting`);
    return state.pending.splice(at, 1)[0]!;
  };
  return { state, commands, take };
});

vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    onmessage?: (e: unknown) => void;
  },
}));
vi.mock("@/platform/ipc", () => ({
  commands: tool.commands,
  isTauri: () => true,
  onIdeEvent: () => () => {},
  call: async <T>(result: Promise<{ status: "ok"; data: T } | { status: "error"; error: { message: string } }>) => {
    const r = await result;
    if (r.status === "ok") return r.data;
    throw new Error(r.error.message);
  },
}));
const opened = vi.hoisted(() => ({ urls: [] as string[], revealed: [] as string[], chosen: null as string | null }));
vi.mock("@/platform/openUrl", () => ({ openExternalUrl: async (url: string) => void opened.urls.push(url) }));
vi.mock("@/platform/fileManager", () => ({
  revealInFileManager: async (path: string) => {
    opened.revealed.push(path);
    return true;
  },
}));
vi.mock("@/platform/choosePath", () => ({ choosePath: async () => opened.chosen }));
const said = vi.hoisted(() => [] as { level: string; title: string; body?: unknown }[]);
vi.mock("@/workbench/contributions", () => ({ notifications: () => ({ notify: (n: never) => said.push(n) }) }));

/** The Test button's model, over the stubbed door: one test at a time, its answer kept. */
vi.mock("./gameTest", async () => {
  const { create } = await import("zustand");
  const useGameTest = create(() => ({ running: false, result: null as unknown, failure: null as string | null }));
  // As gameTest.ts: the game's files changing while a test is on its way make its answer old;
  // it is dropped, and what was shown goes.
  let asked = 0;
  return {
    useGameTest,
    madeOld: () => {
      asked++;
      useGameTest.setState({ running: false, result: null, failure: null });
    },
    testGame: async () => {
      if (useGameTest.getState().running) return;
      const mine = ++asked;
      useGameTest.setState({ running: true });
      const r = (await tool.commands.engineTest(null, false)) as {
        status: string;
        data?: unknown;
        error?: { message: string };
      };
      if (mine !== asked) return;
      useGameTest.setState(
        r.status === "ok"
          ? { running: false, result: r.data, failure: null }
          : { running: false, result: null, failure: r.error!.message },
      );
    },
  };
});

import { useStudio } from "./store";
import * as gameTest from "./gameTest";
import {
  exportAnyway,
  exportElsewhere,
  exportGame,
  placeOf,
  playAway,
  setChoice,
  refreshPage,
  setPage,
  playExported,
  playedThenClosed,
  showExportFolder,
  size,
  stopAway,
  useShip,
} from "./ship";

const settle = () => new Promise((r) => setTimeout(r, 0));
const PROJECT = "/games/pong/game.toml";
const end = (code: number | null, more: object = {}) => ({ code, stopped: false, refusal: null, ...more });
/** What the Test button's door answers (`frost test` on the game's folder). */
const tested = (passed: boolean, said: string) => ({
  passed,
  runs: 1,
  failed: passed ? 0 : 1,
  run: "game.toml",
  own: true,
  line: said.replace(/^(ok|FAILED): /, ""),
  said,
  step: null,
  problem: null,
});
const line = (text: string) => ({ kind: "line", text });

/** As r59 exports pong for this computer. */
const DESKTOP = {
  target: "desktop",
  folder: "/games/pong/export/desktop",
  end: end(0),
  exported: true,
  groups: [
    {
      said: "the folder is 3,535,863 bytes",
      who: "the folder",
      bytes: 3535863,
      gzip: null,
      files: [
        { path: "pong", bytes: 3515616, gzip: null },
        { path: "game/game.toml", bytes: 3023, gzip: null },
      ],
    },
  ],
  warnings: [],
  player: "/games/pong/export/desktop/pong",
};

beforeEach(() => {
  tool.state.pending.length = 0;
  tool.state.calls.length = 0;
  said.length = 0;
  opened.urls.length = 0;
  opened.revealed.length = 0;
  useStudio.setState({ project: null, check: [] });
  useStudio.setState({ project: PROJECT });
  useShip.setState({ target: "desktop" });
});

describe("export", () => {
  it("tests the game again when its test was made old on the way, and is not held for an answer it never had", async () => {
    const going = exportGame("desktop");
    const first = tool.take("test");
    // The game's files change while the export's test runs: that answer is dropped.
    (gameTest as unknown as { madeOld: () => void }).madeOld();
    first.answer(tested(true, "ok: 2124 steps to run checksum ac03, 2 shots the same"));
    await settle();
    expect(useShip.getState().exports.desktop?.phase).toBe("testing");
    // The game as it is now is tested, and its answer is the export's.
    tool.take("test").answer(tested(true, "ok: 2124 steps to run checksum ac04, 2 shots the same"));
    await settle();
    expect(useShip.getState().exports.desktop?.phase).toBe("exporting");
    tool.take("export").answer(DESKTOP);
    await going;
    expect(useShip.getState().exports.desktop?.tested?.line).toBe("2124 steps to run checksum ac04, 2 shots the same");
  });

  it("tests the game first, then has the engine write it into the game's export folder", async () => {
    const going = exportGame("desktop");
    expect(useShip.getState().open).toBe(true);
    expect(useShip.getState().exports.desktop?.phase).toBe("testing");
    const test = tool.take("test");
    // The test the Test button runs, never one that writes.
    expect(test.args).toEqual([null, false]);
    test.answer(tested(true, "ok: 2124 steps to run checksum ac03, 2 shots the same"));
    await settle();
    expect(useShip.getState().exports.desktop?.phase).toBe("exporting");
    const exporting = tool.take("export");
    // Nobody chose a folder: the engine's own place in the game, and no other engine's players.
    expect(exporting.args.slice(0, 4)).toEqual([null, "desktop", null, false]);
    exporting.channel.onmessage?.({ kind: "folder", folder: DESKTOP.folder, held: true });
    exporting.channel.onmessage?.(line("exported pong/game.toml to /games/pong/export/desktop"));
    exporting.answer(DESKTOP);
    await going;
    const run = useShip.getState().exports.desktop!;
    expect(run.phase).toBe("exported");
    expect(run.held).toBe(true);
    expect(run.tested?.line).toBe("2124 steps to run checksum ac03, 2 shots the same");
    expect(run.lines).toEqual(["exported pong/game.toml to /games/pong/export/desktop"]);
    expect(run.took).not.toBeNull();
    await showExportFolder();
    expect(opened.revealed).toEqual(["/games/pong/export/desktop"]);
    expect(placeOf(run.folder!)).toBe("export/desktop");
    expect(placeOf("/elsewhere/pong-web")).toBe("/elsewhere/pong-web");
    // The export, shown, says where it went itself.
    expect(said).toEqual([]);
  });

  it("asks the engine for the options chosen for the target, and keeps them with the run", async () => {
    setChoice("web", "slim", true);
    setChoice("web", "recording", true);
    const going = exportGame("web");
    tool.take("test").answer(tested(true, "ok: 1 shot the same"));
    await settle();
    // frostPath, target, folder, another engine's players, only what the game uses, the recording.
    expect(tool.take("export").args.slice(0, 6)).toEqual([null, "web", null, false, true, true]);
    expect(useShip.getState().exports.web?.choices).toEqual({ slim: true, recording: true });
    // The other target's choices are its own.
    expect(useShip.getState().choices.desktop).toEqual({ slim: false, recording: false });
    setChoice("web", "slim", false);
    setChoice("web", "recording", false);
    void going;
  });

  it("holds a game whose test fails until it is told to export all the same", async () => {
    const going = exportGame("web");
    tool.take("test").answer(tested(false, "FAILED: step 2124 has world checksum 0a1b, and `replay` says 5361"));
    await going;
    expect(useShip.getState().exports.web?.phase).toBe("held");
    expect(tool.state.calls.filter((c) => c[0] === "export")).toEqual([]);

    useShip.setState({ target: "web" });
    const again = exportAnyway();
    tool.take("test").answer(tested(false, "FAILED: the same"));
    await settle();
    // Past the test, as asked; the engine is still held to its own players.
    expect(tool.take("export").args.slice(0, 4)).toEqual([null, "web", null, false]);
    void again;
  });

  it("holds a game the engine's check finds problems in", async () => {
    useStudio.setState({
      check: [{ file: "pong.luau", line: 3, message: "expected an expression", code: "E0301", error: true }],
    } as never);
    const going = exportGame("desktop");
    tool.take("test").answer(tested(true, "ok: nothing to replay"));
    await going;
    const run = useShip.getState().exports.desktop!;
    expect([run.phase, run.problems]).toEqual(["held", 1]);
  });

  it("exports with another engine's players only when told to, after the engine refused them", async () => {
    const refusal = { code: "E0517", message: "this `frost` was built from the engine at commit 0502bda95149" };
    const going = exportGame("desktop");
    tool.take("test").answer(tested(true, "ok: 1 shot the same"));
    await settle();
    // Back to the game while it exports: the editor says how it ended.
    useShip.setState({ open: false });
    tool.take("export").answer({ ...DESKTOP, end: end(2, { refusal }), exported: false, groups: [], player: null });
    await going;
    expect(useShip.getState().exports.desktop?.phase).toBe("refused");
    // Why, in the engine's words, calmly where the export is: no red balloon.
    expect(useShip.getState().refused).toMatchObject({
      web: false,
      title: "The game was not exported",
      said: expect.stringContaining("0502bda"),
    });
    expect(said.filter((n) => n.level === "error")).toEqual([]);

    void exportAnyway();
    tool.take("test").answer(tested(true, "ok: 1 shot the same"));
    await settle();
    expect(tool.take("export").args.slice(0, 4)).toEqual([null, "desktop", null, true]);
  });

  it("goes again where the person chose, and a newer press replaces the one before", async () => {
    opened.chosen = "/Users/me/Desktop";
    const first = exportElsewhere("desktop");
    await settle();
    const firstTest = tool.take("test");
    // Pressed again before the first answered: the first one's answer is not this export's.
    void exportGame("desktop");
    firstTest.answer(tested(false, "FAILED: old"));
    await first;
    expect(useShip.getState().exports.desktop?.phase).toBe("testing");
    tool.take("test").answer(tested(true, "ok: new"));
    await settle();
    expect(tool.take("export").args[2]).toBe("/Users/me/Desktop");
  });

  it("drops what a run of another game answers", async () => {
    const going = exportGame("desktop");
    useStudio.setState({ project: "/games/other/game.toml" });
    tool.take("test").answer(tested(true, "ok"));
    await going;
    expect(useShip.getState().exports).toEqual({});
    expect(useShip.getState().open).toBe(false);
  });
});

describe("play away from the picture", () => {
  it("opens the browser where the engine serves the game, and says nothing when it is stopped", async () => {
    const going = playAway(true);
    const dev = tool.take("dev");
    expect(dev.args.slice(0, 2)).toEqual([null, true]);
    dev.channel.onmessage?.({ kind: "serving", url: "http://127.0.0.1:65316/" });
    expect(useShip.getState().browser).toMatchObject({ ready: true, url: "http://127.0.0.1:65316/" });
    await settle();
    expect(opened.urls).toEqual(["http://127.0.0.1:65316/"]);
    await stopAway(true);
    expect(tool.state.calls.at(-1)).toEqual(["stop", "browser"]);
    dev.answer({ code: null, stopped: true, refusal: null });
    await going;
    expect(useShip.getState().browser).toBeNull();
    expect(said).toEqual([]);
  });

  it("says the engine's refusal in its words when the game does not open", async () => {
    const going = playAway(true);
    const refusal = { code: "E0517", message: "this `frost` was built from the engine at commit 0502bda95149" };
    tool.take("dev").answer({ code: 2, stopped: false, refusal });
    await going;
    expect(useShip.getState().refused).toEqual({
      web: true,
      title: "The game did not open in the browser",
      said: "E0517: This `frost` was built from the engine at commit 0502bda95149",
    });
    expect(said).toEqual([]);
  });

  it("says a player built without 3D physics in the product's words, not as a red balloon", async () => {
    const going = playAway(true);
    const message =
      "The gpu player in /opt/coldwave/players cannot be used for this game: it was built without physics3d";
    tool.take("dev").answer({ code: 2, stopped: false, refusal: { code: "E0518", message } });
    await going;
    expect(useShip.getState().refused?.said).toBe(
      "This engine's player for the browser has no 3D physics, so this game cannot play there yet.",
    );
    expect(said).toEqual([]);
  });

  it("is ready in a window when the engine says so, and a second press starts it over", async () => {
    const first = playAway(false);
    const dev = tool.take("dev");
    expect(dev.args.slice(0, 2)).toEqual([null, false]);
    dev.channel.onmessage?.(line("listening on 127.0.0.1:51683 token 62a9"));
    expect(useShip.getState().window?.ready).toBe(false);
    dev.channel.onmessage?.(line("ready in 274 ms"));
    expect(useShip.getState().window?.ready).toBe(true);
    const second = playAway(false);
    // The engine ends the first window when the second starts: that end is not the second's.
    dev.answer({ code: null, stopped: true, refusal: null });
    await first;
    expect(useShip.getState().window).toMatchObject({ ready: false });
    tool.take("dev").answer({ code: 0, stopped: false, refusal: null });
    await second;
    expect(useShip.getState().window).toBeNull();
    // A window the person closed is no news.
    expect(said).toEqual([]);
  });

  it("plays the web export as it was written, in the browser", async () => {
    const going = playAway(true, true);
    const played = tool.take("exported");
    expect(played.args.slice(0, 2)).toEqual([null, "web"]);
    played.channel.onmessage?.({ kind: "serving", url: "http://127.0.0.1:5555/" });
    expect(useShip.getState().browser).toMatchObject({ ready: true, url: "http://127.0.0.1:5555/" });
    played.answer({ code: null, stopped: true, refusal: null });
    await going;
    expect(opened.urls).toEqual(["http://127.0.0.1:5555/"]);
    expect(useShip.getState().browser).toBeNull();
  });

  it("starts the exported player and says when it would not", async () => {
    const going = playExported();
    expect(useShip.getState().player).toBe(true);
    const played = tool.take("exported");
    expect(played.args.slice(0, 2)).toEqual([null, "desktop"]);
    played.refuse("Export the game for this computer first: there is no player to start");
    await going;
    expect(useShip.getState().player).toBe(false);
    expect(useShip.getState().refused).toMatchObject({ title: "The exported game did not start" });
    expect(said).toEqual([]);
  });

  it("says nothing when the person closes the program's window after it played", async () => {
    const going = playExported();
    const played = tool.take("exported");
    played.channel.onmessage?.(line("frost_player: playing game/game.toml"));
    // However the system reports the window's end, the game had played.
    played.answer(end(1));
    await going;
    expect(said).toEqual([]);
  });
});

describe("the page", () => {
  it("writes one setting of the page into the project file and reads it again", async () => {
    const PAGE = { title: null, loader: null, background: null, accent: null, windowBackground: 0x15171c, line: null };
    const reading = refreshPage();
    tool.take("page").answer(PAGE);
    await reading;
    await settle();
    expect(useShip.getState().page).toEqual(PAGE);

    const setting = setPage("title", "Ballast");
    await settle();
    // The setting, as the engine's table names it; null would take it out.
    expect(tool.take("setPage").args).toEqual(["title", "Ballast"]);
    void setting;
  });
});

it("says nothing when the person closes the exported program's window, and speaks when it never played", () => {
  expect(playedThenClosed(["frost_player: saves are kept in ~/x", "frost_player: playing game/game.toml"])).toBe(true);
  expect(playedThenClosed(["frost_player: playing game/game.toml", "thread 'main' panicked at src/x.rs"])).toBe(false);
  expect(playedThenClosed(["frost_player: E0301: expected an expression"])).toBe(false);
  expect(playedThenClosed([])).toBe(false);
});

it("says sizes the way the system shows a folder's", () => {
  expect([size(705), size(19060), size(1897756)]).toEqual(["705 B", "19.1 KB", "1.90 MB"]);
});
