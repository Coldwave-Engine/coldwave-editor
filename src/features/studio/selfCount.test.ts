// @vitest-environment jsdom
/**
 * The editor's one count of its own speed (src-tauri/src/measure_probe.js, put in every page of
 * the app before React) and what the panel and the report make of it. Counted, not looked at.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import probe from "../../../src-tauri/src/measure_probe.js?raw";
import {
  agesOf,
  ratesOf,
  reportOf,
  sampleOf,
  startupOf,
  theCount,
  type Count,
  type Counted,
  type Seen,
} from "./selfCount";

type Hook = { onCommitFiberRoot(id: number, root: { current: Fiber }): void };
interface Fiber {
  flags: number;
  subtreeFlags: number;
  child: Fiber | null;
  sibling: Fiber | null;
  stateNode: unknown;
}
const w = window as unknown as {
  __coldwaveCount?: Count;
  __REACT_DEVTOOLS_GLOBAL_HOOK__?: Hook;
  fetch: typeof fetch;
};

/** The count as the app puts it in the page, fresh, over a fetch that answers `got`. */
function install(got = "{}") {
  delete w.__coldwaveCount;
  w.fetch = vi.fn(async () => new Response(got)) as unknown as typeof fetch;
  new Function(probe)();
  return { count: theCount()!, hook: w.__REACT_DEVTOOLS_GLOBAL_HOOK__! };
}

const fiber = (more: Partial<Fiber> = {}): Fiber => ({
  flags: 0,
  subtreeFlags: 0,
  child: null,
  sibling: null,
  stateNode: null,
  ...more,
});

/** A commit that rendered `parts` components under an element with test id `at`. */
function commit(at: string, parts: number): { current: Fiber } {
  const el = document.createElement("div");
  el.dataset.testid = at;
  document.body.append(el);
  let below: Fiber | null = fiber({ stateNode: el });
  for (let i = 0; i < parts; i++)
    below = fiber({ flags: 1, subtreeFlags: below.flags | below.subtreeFlags, child: below });
  return { current: fiber({ subtreeFlags: 1, child: below }) };
}

beforeEach(() => {
  document.body.innerHTML = "";
});
afterEach(() => {
  delete w.__coldwaveCount;
});

describe("the editor's one count", () => {
  it("counts redraws, calls with their bytes and pictures always, and keeps no list unless watched", async () => {
    const { count, hook } = install('{"answer":1}');
    hook.onCommitFiberRoot(1, commit("studio-surface", 3));
    await (await w.fetch("ipc://localhost/engine_read", { method: "POST", body: "{}" })).text();
    count.picture(7, 3_686_400, Date.now(), 12, 1280, 720, false);
    count.drew(7, 1280 * 720);
    const read = count.read();
    expect(read).toMatchObject({ commits: 1, rendered: 0, tops: {}, came: 1, cameBytes: 3_686_400, drawnCount: 1 });
    expect(read.calls["engine_read"]).toMatchObject({ calls: 1, answered: 1, sent: 2, got: 12 });
    expect([read.pictures.length, read.drawn.length, read.beats.length]).toEqual([0, 0, 0]);
    expect(read.usable.canvas).not.toBeNull();
  });

  it("while watched, counts the parts each redraw drew and where, and leaves out the panel's own", () => {
    const { count, hook } = install();
    count.watch(true);
    hook.onCommitFiberRoot(1, commit("studio-surface", 4));
    hook.onCommitFiberRoot(1, commit("studio-surface", 2));
    hook.onCommitFiberRoot(1, commit("studio-self-panel", 9));
    const read = count.read();
    expect(read).toMatchObject({
      commits: 2,
      rendered: 6,
      ownCommits: 1,
      tops: { "studio-surface": 2 },
      topParts: { "studio-surface": 6 },
    });
    expect(read.watchedSince).not.toBeNull();
    count.watch(false);
    expect(count.read()).toMatchObject({ rendered: 0, tops: {}, watchedSince: null });
  });

  it("keeps a watched list bounded however long the game plays", () => {
    const { count } = install();
    count.watch(true);
    for (let step = 0; step < 20_000; step++) {
      count.picture(step, 100, 0, 0, 10, 10, false);
      count.drew(step, 100);
    }
    const read = count.read();
    expect(read.came).toBe(20_000);
    expect(read.pictures.length).toBeLessThanOrEqual(4096);
    expect(read.drawn.length).toBeLessThanOrEqual(4096);
    expect(count.read(10).pictures.map((p) => p.step)).toEqual(Array.from({ length: 10 }, (_, i) => 19_990 + i));
  });

  it("never keeps what a call sent or got: only its name and sizes", async () => {
    const secret = "/Users/someone/Games/My Secret Game/game.toml";
    const { count, hook } = install(JSON.stringify({ path: secret }));
    const el = document.createElement("button");
    el.setAttribute("aria-label", secret);
    document.body.append(el);
    hook.onCommitFiberRoot(1, { current: fiber({ subtreeFlags: 1, child: fiber({ flags: 1, stateNode: el }) }) });
    count.watch(true);
    hook.onCommitFiberRoot(1, { current: fiber({ subtreeFlags: 1, child: fiber({ flags: 1, stateNode: el }) }) });
    await (
      await w.fetch("ipc://localhost/project_open", { method: "POST", body: JSON.stringify({ path: secret }) })
    ).json();
    const text = JSON.stringify(count.read());
    expect(text).not.toContain("someone");
    expect(text).not.toContain("Secret");
    expect(text).toContain("project_open");
  });

  it("costs a few increments an event while the panel is closed: 100,000 of each, its walks counted", () => {
    const { count, hook } = install();
    const tree = commit("studio-surface", 40);
    // How often a redraw's parts are walked, read where the walk begins: counted, not timed,
    // so a busy machine cannot change the answer.
    let walks = 0;
    const root = {
      get current() {
        walks++;
        return tree.current;
      },
    };
    const began = performance.now();
    for (let i = 0; i < 100_000; i++) {
      hook.onCommitFiberRoot(1, root);
      count.picture(i, 1000, 0, 0, 10, 10, false);
      count.drew(i, 100);
    }
    const closed = performance.now() - began;
    const walksClosed = walks;
    count.watch(true);
    const watchedBegan = performance.now();
    for (let i = 0; i < 100_000; i++) hook.onCommitFiberRoot(1, root);
    const watched = performance.now() - watchedBegan;
    // Printed for the record: 300,000 events closed, and 100,000 redraws of 40 parts each watched.
    console.info(
      `closed: ${closed.toFixed(1)} ms for 300,000 events; watched: ${watched.toFixed(1)} ms for 100,000 redraws of 40 parts`,
    );
    expect(count.read(false)).toMatchObject({ commits: 200_000, came: 100_000, drawnCount: 100_000 });
    // The closed level does no walk of the parts; the watched one walks each redraw once.
    expect(walksClosed).toBe(0);
    expect(walks).toBe(100_000);
  }, 60_000);
});

const counted = (more: Partial<Counted>): Counted => ({
  since: 0,
  now: 0,
  timeOrigin: 0,
  watching: false,
  watchedSince: null,
  commits: 0,
  ownCommits: 0,
  rendered: 0,
  lastCommit: 0,
  commitsAfter: {},
  tops: {},
  calls: {},
  came: 0,
  cameBytes: 0,
  drawnCount: 0,
  pictures: [],
  drawn: [],
  beats: [],
  usable: { firstCommit: null, landing: null, canvas: null },
  ...more,
});

describe("what the panel makes of the count", () => {
  it("gives a second's rates between two reads, the places drawn again and the top callers", () => {
    const call = (calls: number, got: number) => ({ calls, answered: calls, sent: 0, got, first: 0, last: 0 });
    const before = counted({
      now: 1000,
      watching: true,
      watchedSince: 500,
      commits: 10,
      rendered: 100,
      tops: { a: 1 },
    });
    const after = counted({
      now: 3000,
      watching: true,
      watchedSince: 500,
      commits: 30,
      rendered: 300,
      tops: { a: 5, b: 1 },
      commitsAfter: { engine_read: 20 },
      calls: { engine_read: call(40, 40 * 1024), "plugin:__TAURI_CHANNEL__|fetch": call(54, 54 * 3_686_400) },
      came: 54,
      cameBytes: 54 * 3_686_400,
      drawnCount: 50,
    });
    const r = ratesOf(before, after);
    expect(r).toMatchObject({ seconds: 2, commits: 10, rendered: 100, calls: 47, came: 27, drawn: 25 });
    expect(r.places).toEqual([
      { name: "a", rate: 2 },
      { name: "b", rate: 0.5 },
    ]);
    expect(r.topCalls[0]!.command).toBe("plugin:__TAURI_CHANNEL__|fetch");
    expect(r.eachMb).toBeCloseTo(3.52, 2);
    // Parts are not counted across a time the panel was closed.
    expect(ratesOf({ ...before, watching: false }, after).rendered).toBeNull();
  });

  it("ages a picture from its step's start to its step drawn on the largest canvas", () => {
    const age = agesOf({
      pictures: [{ step: 3, bytes: 1, width: 1, height: 1, same: false, sentAt: 1000, ms: 10, came: 1005 }],
      drawn: [
        { step: 3, at: 1020, area: 100 },
        { step: 3, at: 1100, area: 4 },
      ],
    });
    expect(age).toEqual({ median: 30, p95: 30 });
  });

  it("sums the processes into the app, its page and the engine", () => {
    const row = (category: "app" | "process" | "languageServer", label: string, mb: number) => ({
      category,
      label,
      detail: "/Users/someone/Games/x",
      pid: 1,
      processes: 1,
      bytes: mb * 1048576,
      cpuPercent: null,
    });
    const sample = sampleOf(
      {
        memory: [
          row("app", "Backend", 200),
          row("app", "Web content", 500),
          row("app", "GPU", 50),
          row("process", "frost", 400),
          row("languageServer", "lua", 30),
        ],
      },
      5,
    );
    expect(sample).toEqual({ at: 5, app: 200, page: 550, engine: 400, other: 30 });
  });

  it("puts the startup's steps on the process's clock", () => {
    const phases = startupOf(
      { uptimeMs: 10_000, startup: { processToMainMs: 40, processToSetupMs: 300, setupMs: 50, firstIpcMs: 900 } },
      9_200,
      counted({
        usable: { firstCommit: 400, landing: 1500, canvas: null },
        calls: { engine_status: { calls: 1, answered: 1, sent: 0, got: 0, first: 300, firstAnswer: 1200, last: 1200 } },
      }),
    );
    expect(Object.fromEntries(phases.map((p) => [p.name, p.at]))).toEqual({
      "process to main": 40,
      "backend set up": 350,
      "page began": 800,
      "first call": 900,
      "engine found and checked": 2000,
      "first commit": 1200,
      "start screen": 2300,
    });
  });

  it("writes a report with counts, names of commands, sizes and times, and nothing of the person's", () => {
    const seen: Seen = {
      rates: ratesOf(null, counted({ now: 2000, commits: 20, commitsAfter: { engine_read: 20 } })),
      age: { median: 14, p95: 90 },
      memory: [
        { at: 0, app: 200, page: 430, engine: 300, other: null },
        { at: 600_000, app: 210, page: 730, engine: 640, other: null },
      ],
      startup: [{ name: "start screen", at: 2300 }],
      longTasks: { count: 2, worst: 120 },
      hidden: true,
      focused: false,
      watchedFor: null,
    };
    const text = reportOf(seen, "0.5.0");
    expect(text).toContain("Window hidden");
    expect(text).toContain("commits 10.0");
    expect(text).toContain("page 730 MB (+300 over 10.0 min, 30.0 MB a minute)");
    expect(text).toContain("start screen 2300 ms");
    expect(text).not.toMatch(/\/Users|someone/);
  });
});
