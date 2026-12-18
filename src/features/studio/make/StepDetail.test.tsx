import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { create } from "zustand";
import type { FileFrom } from "../notes";
vi.mock("@/platform/actions", () => ({ executeAction: vi.fn() }));
vi.mock("../library", () => ({ useLibrary: create(() => ({ picked: "sheet.png" as string | null })) }));
import { executeAction } from "@/platform/actions";
import { useLibrary } from "../library";
import { useSources } from "../notes";
import { StepDetail } from "./StepDetail";

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  useLibrary.setState({ picked: "sheet.png" });
  useSources.setState({
    notes: {
      "sheet.png": {
        path: "sheet.png",
        note: {
          chain: "snail",
          step: 2,
          asked: "a slow walk",
          in: ["art/snail.png", "art/colours.png"],
          service: "stub",
          seed: 17,
          try: 2,
          cost: "0.00 · stub",
        },
      } as FileFrom,
    },
  });
});

it("reads Asked, In, Out and Replay from the picked file's own note, including old cost words", () => {
  const before = structuredClone(useSources.getState().notes);
  render(<StepDetail />);
  const detail = screen.getByRole("group", { name: "Step detail" });
  expect(detail.textContent).toContain("Askeda slow walk");
  expect(detail.textContent).toContain("Inart/snail.pngart/colours.png");
  expect(detail.textContent).toContain("Outsheet.png");
  expect(detail.textContent).toContain("Replayno cost");
  fireEvent.click(screen.getByRole("button", { name: "art/snail.png" }));
  expect(executeAction).toHaveBeenCalledWith("studio.assets.pick", { path: "art/snail.png" });
  expect(useSources.getState().notes).toEqual(before);
  expect(screen.queryByText("Where it came from")).toBeNull();
  expect(screen.getByText("Step 2 · sheet.png")).toBeTruthy();
  const lines = screen.getByRole("region", { name: "Saved note" });
  expect(lines.textContent).toContain('service = "stub"');
  expect(lines.textContent).toContain('cost = "0.00 · stub"');
  expect(lines.textContent).toContain('chain = "snail"');
});

it("does not borrow a later keep's ask or invent absent note fields", () => {
  useSources.setState({
    notes: {
      ...useSources.getState().notes,
      "later.png": {
        path: "later.png",
        note: { chain: "snail", step: 2, kept: "@99", asked: "a different walk" },
      } as FileFrom,
    },
  });
  render(<StepDetail />);
  expect(screen.queryByText("a different walk")).toBeNull();
  expect(screen.getByText("a slow walk")).toBeTruthy();
});

it("shows missing fields as unsaid and nothing for an unchained file", () => {
  useSources.setState({ notes: { "sheet.png": { path: "sheet.png", note: { chain: "snail", step: 1 } } as FileFrom } });
  const { rerender } = render(<StepDetail />);
  expect(screen.getAllByText("not said")).toHaveLength(2);
  useLibrary.setState({ picked: "plain.png" });
  rerender(<StepDetail />);
  expect(screen.queryByRole("group")).toBeNull();
});

it("labels inputs by their recorded step, without assuming the immediately previous step", () => {
  useSources.setState((s) => ({
    notes: {
      ...s.notes,
      "art/snail.png": { note: { chain: "snail", step: 7 } } as FileFrom,
      "art/colours.png": { note: { chain: "other", step: 8 } } as FileFrom,
    },
  }));
  render(<StepDetail />);
  expect(screen.getByText("· step 7")).toBeTruthy();
  expect(screen.queryByText("· step 8")).toBeNull();
});
