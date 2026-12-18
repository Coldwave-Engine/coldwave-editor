import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { create } from "zustand";
import type { FileFrom } from "../notes";
vi.mock("@/platform/actions", () => ({ executeAction: vi.fn() }));
vi.mock("../library", () => ({ useLibrary: create(() => ({ picked: "walk.png" })) }));
vi.mock("./makeStore", () => ({ useMake: create(() => ({ asking: false, keeping: false, made: null, kept: null })) }));
import { executeAction } from "@/platform/actions";
import { useSources } from "../notes";
import { useMake } from "./makeStore";
import { ChainHead } from "./ChainHead";
afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  useMake.setState({ asking: false, keeping: false, made: null, kept: null });
  useSources.setState({ notes: { "walk.png": { note: { chain: "snail", step: 2 } } as FileFrom } });
});
it("counts saved steps and replays all through its stable action", () => {
  render(<ChainHead />);
  expect(screen.getByText("Chain snail · 1 step · replays from the notes")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Replay all · no cost" }));
  expect(executeAction).toHaveBeenCalledExactlyOnceWith("studio.make.replay.all");
});
it("does not replace undecided tries with a new replay", () => {
  useMake.setState({ made: [] });
  render(<ChainHead />);
  const button = screen.getByRole("button") as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  fireEvent.click(button);
  expect(executeAction).not.toHaveBeenCalled();
});
