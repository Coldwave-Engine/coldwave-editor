import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({
  said: [] as { key: string; what: unknown }[],
  gone: null as null | { alive: boolean; to: string | null; said: string | null },
}));

vi.mock("@/platform/ipc", () => ({
  call: async (run: Promise<unknown>) => run,
  commands: { engineGone: async () => world.gone },
}));

vi.mock("./saying", () => ({ happened: (said: { key: string; what: unknown }) => world.said.push(said) }));
vi.mock("./store", async () => {
  const { create } = await import("zustand");
  return {
    useStudio: create(() => ({
      phase: "ready",
      scene: "scenes/room1.toml" as string | null,
      selection: "e3.0" as string | null,
      entities: [
        { id: "e3.0", name: "hero" as string | null },
        { id: "e4.0", name: "door" as string | null },
      ],
    })),
  };
});

import { installGone } from "./gone";
import { useStudio } from "./store";

/** What the dock was told, once the engine has answered. */
const told = async () => {
  await new Promise((done) => setTimeout(done, 0));
  return world.said.map((s) => s.what);
};

let stop: () => void;
beforeEach(() => {
  world.said = [];
  world.gone = null;
  useStudio.setState({
    phase: "ready",
    scene: "scenes/room1.toml",
    selection: "e3.0",
    entities: [
      { id: "e3.0", name: "hero" },
      { id: "e4.0", name: "door" },
    ],
  });
  stop = installGone();
});
afterEach(() => stop());

const room2 = [{ id: "e7.0", name: "crate" }];

describe("the picked thing a scene took away", () => {
  it("is said gone with the scene's name when the game loads a scene without it", async () => {
    useStudio.setState({ entities: room2, selection: null, scene: "scenes/room2.toml" });
    expect(await told()).toEqual(["hero is not in room2"]);
  });

  it("is said with the engine's own words for how it went, and the scene the engine says it went to", async () => {
    const said = "hero went with room1.toml at step 3, when rooms.luau:4 loaded room2.toml";
    world.gone = { alive: false, to: "room2.toml", said };
    useStudio.setState({ entities: room2, selection: null, scene: "scenes/room2.toml" });
    const [what] = (await told()) as { props: { title: string; children: string } }[];
    expect(what!.props).toMatchObject({ title: said, children: "hero is not in room2" });
  });

  it("is said gone when the let-go and the scene come one after the other", async () => {
    useStudio.setState({ entities: room2, selection: null });
    expect(world.said).toEqual([]);
    useStudio.setState({ scene: "scenes/room2.toml" });
    expect(await told()).toEqual(["hero is not in room2"]);
  });

  it("says nothing of a thing picked in another game: the next game opened is not missing it", async () => {
    // The game is replaced: the store is emptied, then the next game's scene and things come.
    useStudio.setState({ project: "/games/ballast/game.toml" });
    useStudio.setState({ project: null, phase: "none", entities: [], selection: null, scene: null });
    useStudio.setState({ project: "/games/car/game.toml", phase: "ready", entities: room2, scene: "scenes/road.toml" });
    await new Promise((r) => setTimeout(r, 0));
    expect(world.said).toEqual([]);
  });

  it("says nothing when the thing is picked again by its name there", () => {
    useStudio.setState({ entities: [{ id: "e9.0", name: "hero" }], selection: "e9.0", scene: "scenes/room2.toml" });
    expect(world.said).toEqual([]);
  });

  it("says nothing when a person lets go in the same scene", () => {
    useStudio.setState({ selection: null });
    expect(world.said).toEqual([]);
  });

  it("says nothing when the let-go is in the scene the thing was picked in, however lately it loaded", () => {
    useStudio.setState({ selection: null });
    useStudio.setState({ entities: room2 });
    expect(world.said).toEqual([]);
  });

  it("says nothing for a let-go long before the scene changed", () => {
    vi.useFakeTimers();
    useStudio.setState({ selection: null, entities: room2 });
    vi.advanceTimersByTime(5000);
    useStudio.setState({ scene: "scenes/room2.toml" });
    vi.useRealTimers();
    expect(world.said).toEqual([]);
  });

  it("says it once", async () => {
    useStudio.setState({ entities: room2, selection: null, scene: "scenes/room2.toml" });
    useStudio.setState({ scene: "scenes/room3.toml" });
    expect(await told()).toHaveLength(1);
  });
});
