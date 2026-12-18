import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { create } from "zustand";
vi.mock("@/platform/actions", () => ({ executeAction: vi.fn() }));
vi.mock("./makeStore", () => ({ useMake: create(() => ({ asking: false, keeping: false, problem: null })) }));
import { executeAction } from "@/platform/actions";
import { ReplayControls } from "./ReplayControls";
afterEach(cleanup);
it("routes the two plain head buttons through their stable actions", () => {
  render(<ReplayControls />);
  for (const [title, suffix] of [
    ["This step", "this"],
    ["From here · no cost", "from"],
  ]) {
    fireEvent.click(screen.getByRole("button", { name: title }));
    expect(executeAction).toHaveBeenCalledWith(`studio.make.replay.${suffix}`);
  }
  expect(executeAction).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole("button", { name: /Replay all/ })).toBeNull();
  expect(screen.queryByRole("button", { name: "Open in Blender" })).toBeNull();
});
