import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({
  said: [] as { key: string; what: unknown }[],
  writes: true as boolean | Error,
  asked: 0,
}));

vi.mock("@/platform/ipc", () => ({
  call: async (run: Promise<unknown>) => run,
  commands: {
    engineFolderWrites: async () => {
      world.asked++;
      if (world.writes instanceof Error) throw world.writes;
      return world.writes;
    },
  },
}));
vi.mock("./saying", () => ({ happened: (said: { key: string; what: unknown }) => world.said.push(said) }));
vi.mock("./store", async () => {
  const { create } = await import("zustand");
  return { useStudio: create(() => ({ phase: "starting", project: null as string | null })) };
});

import { useStudio } from "./store";
import { notWritten, sayNotWritten, useUnwritable } from "./unwritable";
import { installUnwritable } from "./unwritableDock";

const settled = () => new Promise((done) => setTimeout(done, 0));
const AT_OPEN = "This folder cannot be written: the game plays, and changes are not kept";

let stop: () => void;
beforeEach(() => {
  world.said = [];
  world.writes = true;
  world.asked = 0;
  useStudio.setState({ phase: "starting", project: null });
  stop = installUnwritable();
});
afterEach(() => stop());

describe("a game in a folder that cannot be written", () => {
  it("is said so once when it opens, and not again while it stays open", async () => {
    world.writes = false;
    useStudio.setState({ phase: "ready", project: "/games/locked" });
    await settled();
    expect(world.said.map((s) => s.what)).toEqual([AT_OPEN]);
    expect(useUnwritable.getState().locked).toBe(true);
    // Played, paused, loaded again: the same game, asked once and said once.
    useStudio.setState({ phase: "starting" });
    useStudio.setState({ phase: "ready" });
    await settled();
    expect(world.asked).toBe(1);
    expect(world.said).toHaveLength(1);
  });

  it("says nothing for a folder that can be written, or when the host cannot say", async () => {
    useStudio.setState({ phase: "ready", project: "/games/mine" });
    await settled();
    world.writes = new Error("no such command");
    useStudio.setState({ project: "/games/other" });
    await settled();
    expect(world.asked).toBe(2);
    expect(world.said).toEqual([]);
    expect(useUnwritable.getState().locked).toBe(false);
  });

  it("says a write the host refused, each time, with the host's words behind it", () => {
    const refusal = { kind: "permissionDenied", message: "Not written: the folder cannot be written." };
    expect(notWritten(refusal)).toBe(refusal.message);
    expect(sayNotWritten(refusal)).toBe(true);
    expect(sayNotWritten(new Error(refusal.message))).toBe(true);
    expect(world.said).toHaveLength(2);
    expect(world.said[0]!.key).not.toBe(world.said[1]!.key);
    const what = world.said[0]!.what as { props: { role: string; title: string; children: string } };
    expect(what.props).toEqual({
      role: "status",
      title: refusal.message,
      children: "Not written: the folder cannot be written",
    });
    expect(useUnwritable.getState().locked).toBe(true);
  });

  it("leaves any other refusal to whoever asked", () => {
    expect(notWritten(new Error("E0470: the file has changed since"))).toBeNull();
    expect(sayNotWritten({ message: "no table for banner" })).toBe(false);
    expect(world.said).toEqual([]);
  });
});
