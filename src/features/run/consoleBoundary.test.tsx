import { act, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

const imports = vi.hoisted(() => ({ session: 0, console: 0 }));
vi.mock("./RunView", async (original) => {
  imports.session++;
  return original();
});
vi.mock("./ConsoleView", async (original) => {
  imports.console++;
  return original();
});
vi.mock("@/platform/ipc", async (original) => ({
  ...(await original<typeof import("@/platform/ipc")>()),
  isTauri: () => false,
}));

import { runServiceProvider } from "./services";
import { resetRuns, startSampleOutput, useRun } from "./store";
import { addStackTrace, closeStackTrace, StackTracePanel, useStackTraces, type TraceTab } from "./stackTrace";

it("registers Run service and trace state without loading console implementations", () => {
  expect(runServiceProvider.id).toBe("runConfigurations");
  expect(typeof runServiceProvider.actions).toBe("function");
  expect(imports).toEqual({ session: 0, console: 0 });
});

it("retains process output received before the Services console first renders", async () => {
  resetRuns();
  await act(async () => startSampleOutput(3, 3));
  const session = useRun.getState().sessions.at(-1)!;
  const Detail = runServiceProvider.detail!;
  render(
    <Detail item={{ key: "run:config:" + session.config.id, label: session.config.name, icon: "toolwindow-run" }} />,
  );
  const output = await screen.findByRole("log", { name: "Sample output output" });
  expect(output).toHaveTextContent("processed order #0");
  expect(output).toHaveTextContent("processed order #2");
  expect(screen.getByRole("button", { name: "Clear All" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Stop" })).not.toBeInTheDocument();
  expect(imports.session).toBe(1);
});

it("retains a pasted trace model when its console is first rendered", async () => {
  const id = addStackTrace("SyntheticError: retained\nat sample.Main.main(Main.java:7)")!;
  const tab = useStackTraces
    .getState()
    .tabs.find((entry): entry is TraceTab => entry.id === id && entry.kind === "trace")!;
  render(<StackTracePanel tab={tab} />);
  expect(await screen.findByRole("log", { name: "Stack trace SyntheticError" })).toHaveTextContent(
    "sample.Main.main(Main.java:7)",
  );
  expect(imports.console).toBe(1);
  closeStackTrace(id);
});
