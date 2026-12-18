import { beforeEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({
  asked: [] as string[],
  kept: new Map<string, string>(),
  frost: "/bin/frost" as string | null,
}));

vi.mock("@/platform/ipc", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/platform/ipc")>();
  return {
    ...real,
    isTauri: () => true,
    commands: {
      ...real.commands,
      engineFirstPicture: async (_frost: string | null, path: string) => {
        world.asked.push(path);
        return { status: "ok", data: path === "/games/untrusted" ? null : `data:image/png;base64,${path}` };
      },
    },
  };
});
vi.mock("@/platform/gamePictures", () => ({
  gamePicture: (root: string) => world.kept.get(root) ?? null,
  keepGamePictureFrom: async (root: string, url: string) => void world.kept.set(root, url),
}));

import { takeFirstPictures, useStart } from "./model";
import { useFound } from "./scan";

const game = (path: string) => ({ path, name: path, openedAtMs: 0 }) as never;

beforeEach(() => {
  world.asked = [];
  useStart.setState({
    recents: ["/games/seen", "/games/new", "/games/untrusted", "/games/b", "/games/fifth", "/games/sixth"].map(game),
    engine: { project: null, frost: world.frost, frostProblem: null, running: false, playing: false },
    pictures: 0,
  });
});

describe("first pictures of games nobody opened here", () => {
  it("asks once for each shelved game with no picture, and never without an engine", async () => {
    world.kept.set("/games/seen", "data:image/png;base64,seen");
    useStart.setState({
      engine: { project: null, frost: null, frostProblem: "not found", running: false, playing: false },
    });
    await takeFirstPictures();
    expect(world.asked).toEqual([]);

    useStart.setState({
      engine: { project: null, frost: "/bin/frost", frostProblem: null, running: false, playing: false },
    });
    await takeFirstPictures();
    // The one with a picture and the sixth, off the shelf, are left alone.
    expect(world.asked).toEqual(["/games/new", "/games/untrusted", "/games/b", "/games/fifth"]);
    expect(world.kept.get("/games/new")).toContain("/games/new");
    expect(useStart.getState().pictures).toBe(3);

    await takeFirstPictures();
    expect(world.asked).toHaveLength(4);
  });

  it("asks for the games found on this computer too, after those opened here, five of them", async () => {
    useStart.setState({ recents: [game("/games/seen")] });
    world.kept.set("/games/seen", "data:image/png;base64,seen");
    const found = ["/found/a", "/games/seen", "/found/b", "/found/c", "/found/d", "/found/e", "/found/f"];
    // A walk that found games starts their pictures by itself.
    useFound.setState({ games: found.map((path) => ({ path, name: path })) as never });
    // The one opened here is not asked twice; past five found, the rest wait for Show all.
    await vi.waitFor(() => expect(world.asked.filter((path) => path.startsWith("/found/"))).toHaveLength(5));
    expect(world.asked.filter((path) => path.startsWith("/found/"))).toEqual([
      "/found/a",
      "/found/b",
      "/found/c",
      "/found/d",
      "/found/e",
    ]);
    useFound.setState({ games: [] });
  });
});
