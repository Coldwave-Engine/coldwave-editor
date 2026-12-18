import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { create } from "zustand";
import type { FileFrom } from "../notes";

const io = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock("@/platform/ipc", () => ({
  call: io.call,
  // Read when the platform store is made: the tests run as no desktop.
  isTauri: () => false,
  commands: new Proxy(
    {},
    {
      get:
        (_, name) =>
        (...args: unknown[]) => ({ name, args }),
    },
  ),
}));
vi.mock("@/platform/actions", () => ({ executeAction: vi.fn() }));
vi.mock("../dock", () => ({ useDock: create(() => ({ panel: null })) }));
vi.mock("../InspectorField", () => ({ ImagePreview: () => null }));
vi.mock("../frames", () => ({ onShown: () => vi.fn() }));
vi.mock("../library", () => ({
  useLibrary: create(() => ({ picked: null as string | null, files: [], kinds: {} })),
  loadLibrary: vi.fn(),
  pickFile: vi.fn(),
}));
vi.mock("../notes", async (original) => ({
  ...(await original<typeof import("../notes")>()),
  readSources: vi.fn(),
  readFrom: vi.fn(),
}));
vi.mock("../store", () => ({
  useStudio: create(() => ({
    project: "/game/game.toml",
    phase: "ready",
    values: [{ component: "Sprite", fields: [{ name: "image", value: { kind: "text", value: "hero.png" } }] }],
  })),
}));
vi.mock("../trial", () => ({ beforeWriting: vi.fn() }));
import { showAssets, useAssetsMode } from "../assetsMode";
import { pickFile, useLibrary } from "../library";
import { useSources } from "../notes";
import { makeActions } from "./makeActions";
import { askTries, dropTries, keepTry, pickTry, useMake } from "./makeStore";
import { KeptSteps, TriesSeen } from "./TriesSeen";

const tries = () => screen.queryByRole("listbox", { name: "The tries, in the game" });
const steps = () => screen.queryByRole("listbox", { name: "Chain steps" });
const calls = (name: string) => io.call.mock.calls.filter(([c]) => c.name === name);
const open = (kind?: string) =>
  makeActions()
    .find((a) => a.id === "studio.make.open")!
    .run({ arg: { kind } } as never);

beforeEach(() => {
  vi.clearAllMocks();
  useMake.setState(useMake.getInitialState());
  useAssetsMode.setState({ mode: "make" });
  useLibrary.setState({ picked: "hero.png" });
  vi.mocked(pickFile).mockImplementation((picked) => useLibrary.setState({ picked }));
  useSources.setState({
    notes: {
      "hero.png": { path: "hero.png", note: { chain: "hero", step: 1 } } as FileFrom,
    },
  });
  io.call.mockImplementation(async ({ name, args }: { name: string; args: unknown[] }) => {
    if (name === "connectionsList") return { connections: [], stub: true };
    if (name === "makeTries")
      return (args[1] as number[]).map((seed) => ({
        seed,
        name: "hero.png",
        file: `/stub/${seed}.png`,
        kind: "sheets",
        cost: "stub · no cost",
      }));
    if (name === "makeTriesSeen")
      return (args[2] as string[]).map((_, i) => ({ every: 4, frames: [{ png: `picture-${i}` }] }));
    if (name === "makeSeenLive") return { png: "live-picture" };
    if (name === "makeKeep") return { path: args[1] };
    return true;
  });
});
afterEach(cleanup);

function stage() {
  return render(
    <>
      <KeptSteps />
      <TriesSeen />
    </>,
  );
}

it.each(["sheets", "sheet", undefined])(
  "returns to the same tries and picked preview when Make opens with %s",
  async (kind) => {
    stage();
    await act(async () => {
      await askTries();
      await pickTry(3);
    });
    const { made, seen, picked } = useMake.getState();
    expect(within(tries()!).getAllByRole("option")).toHaveLength(3);
    expect(steps()).toBeNull();
    act(() => showAssets("files"));
    expect(tries()).toBeNull();
    expect(steps()).not.toBeNull();
    expect(useMake.getState().live).toBeNull();
    expect(calls("makeSeenStop")).toHaveLength(1);

    await act(async () => {
      await open(kind);
    });
    expect(useMake.getState().made).toBe(made);
    expect(useMake.getState().seen).toBe(seen);
    expect(useMake.getState().picked).toBe(picked);
    expect(useLibrary.getState().picked).toBe("hero.png");
    const options = within(tries()!).getAllByRole("option");
    expect(options).toHaveLength(3);
    expect(options.map((o) => o.getAttribute("aria-selected"))).toEqual(["false", "false", "true"]);
    expect(within(options[2]!).getByRole("img").getAttribute("src")).toBe("data:image/png;base64,picture-2");
    expect(steps()).toBeNull();
    expect(calls("makeTries")).toHaveLength(1);
    expect(calls("makeTriesSeen")).toHaveLength(1);
    expect(calls("makeSeenLive")).toHaveLength(1);
    await act(async () => {
      await pickTry(3);
    });
    expect(useMake.getState().live?.n).toBe(3);
    expect(calls("makeSeenLive")).toHaveLength(2);
  },
);

it.each(["keep", "dismiss"])("gives open tries precedence over chain steps until %s", async (decision) => {
  stage();
  expect(steps()).not.toBeNull();
  await act(async () => {
    await askTries();
    await pickTry(2);
  });
  expect(tries()).not.toBeNull();
  expect(steps()).toBeNull();
  await act(async () => {
    if (decision === "keep") await keepTry("hero");
    else dropTries();
  });
  expect(tries()).toBeNull();
  expect(steps()).not.toBeNull();
  expect(calls("makeKeep")).toHaveLength(decision === "keep" ? 1 : 0);
});

it("reserves the strip for undecided tries even before their stage previews arrive", async () => {
  let answer!: (value: unknown) => void;
  const original = io.call.getMockImplementation()!;
  io.call.mockImplementation((c) =>
    c.name === "makeTriesSeen"
      ? new Promise((resolve) => {
          answer = resolve;
        })
      : original(c),
  );
  stage();
  let pending!: Promise<void>;
  await act(async () => {
    pending = askTries();
  });
  expect(useMake.getState().made).toHaveLength(3);
  expect(useMake.getState().seeing).toBe(true);
  expect(steps()).toBeNull();
  await act(async () => {
    answer([]);
    await pending;
  });
  act(() => dropTries());
  expect(steps()).not.toBeNull();
});

it("still starts a new ask when a different kind is explicitly opened", async () => {
  await askTries();
  await pickTry(2);
  await open("sounds");
  expect(useMake.getState()).toMatchObject({ kind: "sound", made: null, picked: null, seen: null, live: null });
  expect(useLibrary.getState().picked).toBeNull();
});
