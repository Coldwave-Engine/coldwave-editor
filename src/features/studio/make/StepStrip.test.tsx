import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { create } from "zustand";
import type { FileFrom, SourceNote } from "../notes";

vi.mock("@/platform/actions", () => ({ executeAction: vi.fn() }));
vi.mock("../library", () => ({ useLibrary: create(() => ({ picked: "second.png" as string | null })) }));
vi.mock("./makeStore", () => ({
  useMake: create(() => ({ seen: null, made: null })),
  followLive: vi.fn(),
  pickTry: vi.fn(),
  stopLive: vi.fn(),
}));
vi.mock("../InspectorField", () => ({ ImagePreview: ({ name }: { name: string }) => <img alt={name} /> }));
vi.mock("../frames", () => ({ onShown: () => vi.fn() }));
import { executeAction } from "@/platform/actions";
import { useLibrary } from "../library";
import { useSources } from "../notes";
import { useAssetsMode } from "../assetsMode";
import { useMake } from "./makeStore";
import { KeptSteps, TriesSeen } from "./TriesSeen";

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  useMake.setState({ seen: null, made: null });
  useAssetsMode.setState({ mode: "files" });
  useLibrary.setState({ picked: "second.png" });
  const notes: Record<string, SourceNote> = {
    "last.png": { chain: "snail", step: 3 },
    "second.png": { chain: "snail", step: 2, kept: "@2" },
    "early.png": { chain: "snail", step: 2, kept: "@1" },
    "first.png": { chain: "snail", step: 1 },
    "plain.png": {},
  };
  useSources.setState({
    notes: Object.fromEntries(Object.entries(notes).map(([path, note]) => [path, { path, note } as FileFrom])),
  });
});

it("shows a picture card in the stage for each step, in order, and picks through the file action", () => {
  render(<KeptSteps />);
  const cells = screen.getAllByRole("option");
  expect(cells.map((cell) => cell.textContent)).toEqual([
    "1 · first.pngnot said · —kept, —",
    `2 · second.pngnot said · —kept, ${new Date(2000).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false })}`,
    "3 · last.pngnot said · —kept, —",
  ]);
  expect(cells.map((cell) => cell.getAttribute("aria-selected"))).toEqual(["false", "true", "false"]);
  expect(screen.getAllByRole("img")).toHaveLength(3);
  expect(screen.getByText("3 steps, each a kept file with its note")).toBeTruthy();
  fireEvent.click(cells[2]!);
  expect(executeAction).toHaveBeenCalledWith("studio.assets.pick", { path: "last.png" });
});

it("marks the step of an earlier keep, and picks the standing file", () => {
  useLibrary.setState({ picked: "early.png" });
  render(<KeptSteps />);
  const cell = screen.getAllByRole("option")[1]!;
  expect(cell.getAttribute("aria-selected")).toBe("true");
  fireEvent.click(cell);
  expect(executeAction).toHaveBeenCalledWith("studio.assets.pick", { path: "second.png" });
});

it.each(["plain.png", "unread.png", null])("shows nothing for %s", (picked) => {
  useLibrary.setState({ picked });
  render(<KeptSteps />);
  expect(screen.queryByRole("listbox")).toBeNull();
});

it("shows the tries instead of kept steps only while Make has previews to show", () => {
  useMake.setState({ seen: { at: "hero", tries: [] }, made: [] });
  useAssetsMode.setState({ mode: "make" });
  const view = (
    <>
      <KeptSteps />
      <TriesSeen />
    </>
  );
  const { rerender } = render(view);
  expect(screen.queryByRole("listbox", { name: "Chain steps" })).toBeNull();
  expect(screen.getByRole("listbox", { name: "The tries, in the game" })).toBeTruthy();
  useAssetsMode.setState({ mode: "files" });
  rerender(
    <>
      <KeptSteps />
      <TriesSeen />
    </>,
  );
  expect(screen.getByRole("listbox", { name: "Chain steps" })).toBeTruthy();
  expect(screen.queryByRole("listbox", { name: "The tries, in the game" })).toBeNull();
});
