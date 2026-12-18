import { beforeEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({ appended: [] as unknown[], scene: "[hero]\nHero = {}\n" }));

vi.mock("@/platform/ipc", () => ({
  call: async (run: Promise<unknown>) => run,
  commands: {
    engineEntity: async (id: string) =>
      id === "e9.0"
        ? null
        : [{ component: "Transform", fields: [{ name: "x", value: { kind: "number", value: 56 } }] }],
    fsReadText: async () => world.scene,
  },
}));
vi.mock("@/workbench/contributions", () => ({
  registerAgentContextProvider: () => () => {},
  appendAgentContextToDraft: async (request: unknown) => void world.appended.push(request),
}));
vi.mock("./frames", () => ({ shownCanvas: () => null }));

import { gameCandidates, GAME_CONTEXT, resolveGameContext, tagPicked } from "./context";
import { useStudio } from "./store";

beforeEach(() => {
  world.appended = [];
  useStudio.setState({
    phase: "ready",
    project: "/game/game.toml",
    scene: "level.toml",
    step: 1854,
    playing: false,
    selection: "e1.0",
    entities: [
      { id: "e1.0", name: "hero" },
      { id: "e2.0", name: null },
      { id: "e3.0", name: null },
    ],
    hints: { "e2.0": ["Sprite", "Crawler"], "e3.0": ["Sprite", "Crawler"] },
    images: {},
    places: { "e2.0": "621, 40" },
  } as never);
});

describe("what of the game rides along with a message", () => {
  it("offers the moment, the frame and every thing by the name the list gives it", () => {
    expect(gameCandidates("").map((c) => c.label)).toEqual([
      "at 0:30.9",
      "This frame",
      "hero",
      "Crawlers · 1 · 621, 40",
      "Crawlers · 2",
    ]);
    expect(gameCandidates("craw").map((c) => c.id)).toEqual(["thing:e2.0", "thing:e3.0"]);
  });

  it("carries a thing's real data: its id, where it is written and its values", async () => {
    const hero = await resolveGameContext("thing:e1.0");
    expect(hero).toMatchObject({ label: "hero", token: "@hero", kind: "context" });
    expect(JSON.parse(hero.text)).toMatchObject({
      entity: "e1.0",
      name: "hero",
      writtenAt: { file: "level.toml", line: 1 },
      atStep: 1854,
      components: { Transform: { x: 56 } },
    });
    const crawler = await resolveGameContext("thing:e2.0");
    expect(crawler.token).toBe("@Crawlers-1-621-40");
    expect(JSON.parse(crawler.text).writtenAt).toContain("made by a script");
    expect(JSON.parse((await resolveGameContext("moment:1854")).text)).toMatchObject({ step: 1854, time: "0:30.9" });
  });

  it("refuses what is no longer there instead of sending a name with nothing behind it", async () => {
    await expect(resolveGameContext("thing:e77.0")).rejects.toThrow();
    await expect(resolveGameContext("stop")).rejects.toThrow();
    await expect(resolveGameContext("frame:1854")).rejects.toThrow();
  });

  it("tags the picked thing and the moment of a paused game; a playing game has no moment to hold", async () => {
    await tagPicked();
    useStudio.setState({ playing: true } as never);
    await tagPicked();
    expect(world.appended).toEqual([
      {
        text: "",
        references: [
          { providerId: GAME_CONTEXT, id: "thing:e1.0" },
          { providerId: GAME_CONTEXT, id: "moment:1854" },
        ],
      },
      { text: "", references: [{ providerId: GAME_CONTEXT, id: "thing:e1.0" }] },
    ]);
  });
});
