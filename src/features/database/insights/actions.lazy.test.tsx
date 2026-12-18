import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useContributions } from "@/workbench/contributions";
import { useInsightUi } from "./uiState";
import { registerInsightActions } from "./actions";

const loading = vi.hoisted(() => {
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { started: vi.fn(), ready, release };
});
vi.mock("./LibraryOverlay", async (original) => {
  loading.started();
  await loading.ready;
  return original();
});

let stop: (() => void) | undefined;
afterEach(() => {
  cleanup();
  stop?.();
  useInsightUi.setState({ libraryOpen: false, saveTarget: null });
});

it("loads the registered insight overlay on demand and respects a close while its chunk is pending", async () => {
  stop = registerInsightActions();
  const Overlay = useContributions.getState().overlays.get("database.insights.library")!.component;
  render(<Overlay />);
  expect(loading.started).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

  act(() => useInsightUi.setState({ libraryOpen: true }));
  await waitFor(() => expect(loading.started).toHaveBeenCalledOnce());
  act(() => useInsightUi.setState({ libraryOpen: false }));
  await act(async () => loading.release());
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

  act(() => useInsightUi.setState({ saveTarget: "pending-result" }));
  expect(await screen.findByRole("dialog", { name: "Save insight" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Save insight" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(useInsightUi.getState()).toEqual({ libraryOpen: false, saveTarget: null });

  act(() => useInsightUi.setState({ libraryOpen: true }));
  expect(await screen.findByRole("dialog", { name: "Saved insights" })).toBeInTheDocument();
  expect(screen.getByText("Save a chart to return to its analysis later.")).toBeInTheDocument();
  expect(loading.started).toHaveBeenCalledOnce();
});
