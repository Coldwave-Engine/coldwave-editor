import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

const load = vi.hoisted(() => {
  let release!: () => void;
  return { count: 0, ready: new Promise<void>((resolve) => (release = resolve)), release: () => release() };
});
vi.mock("./ConfigChooser", async (original) => {
  load.count++;
  await load.ready;
  return original();
});
vi.mock("@/platform/ipc", async (original) => ({
  ...(await original<typeof import("@/platform/ipc")>()),
  isTauri: () => false,
}));

import { chooserJustClosed, closeChooser, ConfigChooserOverlay } from "./chooserState";
import { resetRuns, useRun } from "./store";

it("does not reopen a chooser closed during loading and preserves first-open selection and close suppression", async () => {
  resetRuns();
  useRun.setState({
    loaded: true,
    configs: [
      {
        id: "synthetic",
        name: "Synthetic config",
        kind: "shell",
        command: "echo",
        args: [],
        cwd: null,
        env: {},
        detected: false,
        isTest: false,
        debugAdapter: null,
      },
    ],
    chooserOpen: false,
    chooserMode: "select",
  });
  render(<ConfigChooserOverlay />);
  expect(load.count).toBe(0);
  act(() => useRun.setState({ chooserOpen: true }));
  act(() => closeChooser());
  await act(async () => load.release());
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  expect(useRun.getState().chooserOpen).toBe(false);

  act(() => useRun.setState({ chooserOpen: true }));
  const row = await screen.findByRole("option", { name: /^Synthetic config/ });
  fireEvent.click(row);
  expect(useRun.getState().selectedId).toBe("synthetic");
  expect(useRun.getState().chooserOpen).toBe(false);
  expect(chooserJustClosed()).toBe(true);
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now + 251);
  expect(chooserJustClosed()).toBe(false);
  clock.mockRestore();
  expect(load.count).toBe(1);
});
