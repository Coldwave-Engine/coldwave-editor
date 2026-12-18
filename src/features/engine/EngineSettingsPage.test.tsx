import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { EngineStatus } from "@/bindings";
import { useSettingsFormFor } from "@/features/settings/components/context";
import { closeSettings, openSettings, stagedValue, useSettingsDialog } from "@/features/settings/model/staging";
import { useProject } from "@/platform/project";
import { SettingsFormContext, useSettingsPages } from "@/workbench/contributions";
import { EngineSettingsPage } from "./EngineSettingsPage";
import { ENGINE_SETTINGS_PAGE, activate } from "./index";

const engineStatus = vi.hoisted(() => vi.fn());
const pick = vi.hoisted(() => vi.fn());
vi.mock("@/bindings", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/bindings")>();
  return { ...original, commands: { ...original.commands, engineStatus } };
});
vi.mock("@/platform/ipc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/platform/ipc")>()),
  call: (promise: Promise<unknown>) => promise,
}));
vi.mock("@/platform/dialog", () => ({ open: pick }));

const status = (over: Partial<EngineStatus>): EngineStatus => ({
  project: null,
  frost: null,
  frostProblem: null,
  running: false,
  playing: false,
  ...over,
});

beforeEach(() => {
  useProject.setState({ settings: null, project: null });
  openSettings();
  engineStatus
    .mockReset()
    .mockImplementation(async (frostPath: string | null) =>
      frostPath === "/missing/frost"
        ? status({ frostProblem: "The engine set in Settings is not there: /missing/frost" })
        : status({ frost: frostPath ?? "/usr/local/bin/frost" }),
    );
  pick.mockReset();
});
afterEach(() => closeSettings());

function Harness() {
  const form = useSettingsFormFor(ENGINE_SETTINGS_PAGE, "global");
  return (
    <SettingsFormContext.Provider value={form}>
      <EngineSettingsPage />
    </SettingsFormContext.Provider>
  );
}

const staged = () =>
  (stagedValue(useSettingsDialog.getState(), "global", "plugins") as Record<string, unknown>)["coldwave-engine"];

it("registers the Engine page, found by what it holds", () => {
  const dispose = activate();
  const page = useSettingsPages.getState().pages.get("engine")!;
  expect(page.title).toBe("Engine");
  expect(page.group).toBeUndefined();
  expect(page.keywords).toEqual(expect.arrayContaining(["frost", "frame rate", "mcp"]));
  dispose();
  expect(useSettingsPages.getState().pages.has("engine")).toBe(false);
});

it("shows the defaults and the tool found on PATH", async () => {
  render(<Harness />);
  expect(screen.getByRole("textbox", { name: "Path to the engine" })).toHaveValue("");
  expect(screen.getByRole("spinbutton", { name: "Pictures per second" })).toHaveValue(60);
  expect(screen.getByRole("switch", { name: "Start the game when a project opens" })).toBeChecked();
  await waitFor(() =>
    expect(screen.getByTestId("engine-frost-status")).toHaveTextContent("In use: /usr/local/bin/frost"),
  );
  expect(engineStatus).toHaveBeenCalledWith(null);
  expect(screen.getByText(/It runs its own copy of the game/)).toBeInTheDocument();
});

it("stages the path under the engine's id and says what the backend found for it", async () => {
  render(<Harness />);
  fireEvent.change(screen.getByRole("textbox", { name: "Path to the engine" }), {
    target: { value: "/missing/frost" },
  });
  expect(staged()).toEqual({ frostPath: "/missing/frost" });
  expect(useProject.getState().settings).toBeNull();
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("is not there: /missing/frost"));
  expect(engineStatus).toHaveBeenLastCalledWith("/missing/frost");
});

it("takes the path from the file chooser", async () => {
  pick.mockResolvedValue("/opt/coldwave/frost");
  render(<Harness />);
  await act(async () => fireEvent.click(screen.getAllByRole("button", { name: "Browse…" })[0]!));
  await waitFor(() =>
    expect(screen.getByRole("textbox", { name: "Path to the engine" })).toHaveValue("/opt/coldwave/frost"),
  );
  expect(pick).toHaveBeenCalledWith(expect.objectContaining({ directory: false, multiple: false }));
  await waitFor(() =>
    expect(screen.getByTestId("engine-frost-status")).toHaveTextContent("In use: /opt/coldwave/frost"),
  );
});

it("stages the games folder, typed or picked, and shows the default while it is empty", async () => {
  render(<Harness />);
  const folder = screen.getByRole("textbox", { name: "Games folder" });
  expect(folder).toHaveValue("");
  expect(folder).toHaveAttribute("placeholder", "~/Documents/Coldwave");
  fireEvent.change(folder, { target: { value: "~/games" } });
  expect(staged()).toEqual({ gamesFolder: "~/games" });
  pick.mockResolvedValue("/Volumes/work/games");
  await act(async () => fireEvent.click(screen.getAllByRole("button", { name: "Browse…" })[1]!));
  await waitFor(() => expect(folder).toHaveValue("/Volumes/work/games"));
  expect(pick).toHaveBeenCalledWith(expect.objectContaining({ directory: true, multiple: false }));
});

it("stages a picture rate from 1 to 60 and nothing outside it", () => {
  render(<Harness />);
  const rate = screen.getByRole("spinbutton", { name: "Pictures per second" });
  fireEvent.change(rate, { target: { value: "24" } });
  expect(staged()).toEqual({ frameRate: 24 });
  for (const refused of ["0", "61", "12.5", ""]) {
    fireEvent.change(rate, { target: { value: refused } });
    expect(staged()).toEqual({ frameRate: 24 });
  }
  fireEvent.blur(rate);
  expect(rate).toHaveValue(24);
});

it("stages whether the game starts with the project", () => {
  render(<Harness />);
  fireEvent.click(screen.getByRole("switch", { name: "Start the game when a project opens" }));
  expect(staged()).toEqual({ startOnOpen: false });
  expect(screen.getByRole("switch", { name: "Start the game when a project opens" })).not.toBeChecked();
});
