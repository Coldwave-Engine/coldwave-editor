import { beforeEach, describe, expect, it, vi } from "vitest";

const seeks = vi.hoisted(() => [] as (number | "left")[]);
vi.mock("./scrub", () => ({
  seekRecorded: async (step: number) => void seeks.push(step),
  comeBack: async () => void seeks.push("left"),
}));
vi.mock("./store", async () => {
  const { create } = await import("zustand");
  return { useStudio: create(() => ({ phase: "none", project: null as string | null })) };
});

import { installOpenAt, openAtRecordedStep, openWhereLeft, resetOpenAt } from "./openAt";
import { useStudio } from "./store";

let off = () => {};
beforeEach(() => {
  seeks.length = 0;
  off();
  resetOpenAt();
  useStudio.setState({ phase: "none", project: null });
  off = installOpenAt();
});

describe("a game opened at a step of its recorded run", () => {
  it("is put there once the game in that folder runs, and only once", () => {
    openAtRecordedStep("/games/pong/", 177);
    useStudio.setState({ phase: "starting", project: "/games/pong/game.toml" });
    expect(seeks).toEqual([]);
    useStudio.setState({ phase: "ready" });
    expect(seeks).toEqual([177]);
    useStudio.setState({ phase: "starting" });
    useStudio.setState({ phase: "ready" });
    expect(seeks).toEqual([177]);
  });

  it("is forgotten when another game opens, and step 0 is where a game starts anyway", () => {
    openAtRecordedStep("/games/pong", 177);
    useStudio.setState({ phase: "ready", project: "/games/breaker/game.toml" });
    useStudio.setState({ phase: "starting", project: "/games/pong/game.toml" });
    useStudio.setState({ phase: "ready" });
    openAtRecordedStep("/games/pong", 0);
    expect(seeks).toEqual([]);
  });

  it("comes back where the game was left, for Continue, only in that game", () => {
    openWhereLeft("/games/pong");
    useStudio.setState({ phase: "ready", project: "/games/breaker/game.toml" });
    openWhereLeft("/games/pong");
    useStudio.setState({ phase: "starting", project: "/games/pong/game.toml" });
    useStudio.setState({ phase: "ready" });
    expect(seeks).toEqual(["left"]);
  });
});
