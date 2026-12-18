import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const reads = vi.hoisted(() => ({
  selection: [] as (() => void)[],
  entities: [] as (() => void)[],
  sounds: [] as (() => void)[],
}));

vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));
vi.mock("@/platform/ipc", () => ({ commands: {}, isTauri: () => true, call: () => Promise.resolve() }));
vi.mock("./store", async () => {
  const { create } = await import("zustand");
  const useStudio = create(() => ({ playing: false, selection: null as string | null, live: false }));
  const pending = (list: (() => void)[]) => () => new Promise<void>((done) => list.push(done));
  return {
    useStudio,
    refreshSelection: pending(reads.selection),
    refreshEntities: pending(reads.entities),
    refreshSounds: pending(reads.sounds),
  };
});

import { installLiveReads, SELECTION_READ_MS } from "./live";
import { setHearing } from "./sound";
import { useStudio } from "./store";

const answer = async (list: (() => void)[]) => {
  list.splice(0).forEach((done) => done());
  await Promise.resolve();
  await Promise.resolve();
};
let shows = true;
let remove: () => void;
let asked = { selection: 0, entities: 0 };
let heard = 0;
const count = () => {
  asked.selection += reads.selection.length;
  asked.entities += reads.entities.length;
  heard += reads.sounds.length;
};
/** Lets time pass with an engine that answers every read at once. */
async function run(ms: number) {
  for (let t = 0; t < ms; t += SELECTION_READ_MS) {
    vi.advanceTimersByTime(SELECTION_READ_MS);
    count();
    // oxlint-disable-next-line no-await-in-loop -- the test takes its steps in order, each after the one before has settled
    await answer(reads.selection);
    // oxlint-disable-next-line no-await-in-loop -- the test takes its steps in order, each after the one before has settled
    await answer(reads.entities);
    // oxlint-disable-next-line no-await-in-loop -- the test takes its steps in order, each after the one before has settled
    await answer(reads.sounds);
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  shows = true;
  asked = { selection: 0, entities: 0 };
  reads.selection.length = 0;
  reads.entities.length = 0;
  reads.sounds.length = 0;
  heard = 0;
  useStudio.setState({ playing: false, selection: null, live: false });
  remove = installLiveReads(() => shows);
});

afterEach(() => {
  remove();
  vi.useRealTimers();
});

describe("reads while the game plays", () => {
  it("reads nothing while the game is paused", async () => {
    useStudio.setState({ selection: "e1.0" });
    await run(2000);
    expect(asked).toEqual({ selection: 0, entities: 0 });
  });

  it("reads the selected entity ten times a second and the list twice", async () => {
    useStudio.setState({ selection: "e1.0", playing: true });
    await run(1000);
    expect(asked).toEqual({ selection: 10, entities: 2 });
  });

  it("asks for the sound requests twice a second while playing, selected or not, and never twice at once", async () => {
    setHearing(false);
    await run(1000);
    expect(heard).toBe(0);
    useStudio.setState({ playing: true });
    await run(1000);
    expect(heard).toBe(2);
    vi.advanceTimersByTime(3000);
    expect(reads.sounds).toHaveLength(1);
  });

  it("asks for them at every tick while the game is heard, so a sound comes soon after it is asked for", async () => {
    setHearing(true);
    useStudio.setState({ playing: true });
    await run(1000);
    expect(heard).toBe(1000 / SELECTION_READ_MS);
  });

  it("reads no entity when nothing is selected or the Inspector is hidden, and says the values are not live", async () => {
    useStudio.setState({ playing: true });
    await run(1000);
    expect(asked).toEqual({ selection: 0, entities: 2 });
    useStudio.setState({ selection: "e1.0", live: true });
    shows = false;
    await run(1000);
    expect(asked.selection).toBe(0);
    expect(useStudio.getState().live).toBe(false);
    shows = true;
    await run(300);
    expect(asked.selection).toBe(3);
  });

  it("never doubles a read the engine has not answered", async () => {
    useStudio.setState({ selection: "e1.0", playing: true });
    vi.advanceTimersByTime(2000);
    expect(reads.selection).toHaveLength(1);
    expect(reads.entities).toHaveLength(1);
    await answer(reads.selection);
    vi.advanceTimersByTime(SELECTION_READ_MS);
    expect(reads.selection).toHaveLength(1);
  });

  it("stops with the game and when removed", async () => {
    useStudio.setState({ selection: "e1.0", playing: true });
    await run(300);
    useStudio.setState({ playing: false });
    asked = { selection: 0, entities: 0 };
    await run(1000);
    expect(asked).toEqual({ selection: 0, entities: 0 });
    useStudio.setState({ playing: true });
    remove();
    await run(1000);
    expect(asked).toEqual({ selection: 0, entities: 0 });
  });
});
