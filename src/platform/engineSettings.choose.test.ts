/** "Choose the engine…": the picked file is the setting at once; a cancelled picker changes nothing. */
import { beforeEach, expect, it, vi } from "vitest";

const open = vi.fn();
const settingsSet = vi.fn();
vi.mock("./dialog", () => ({ open: (...args: unknown[]) => open(...args) }));
vi.mock("@/bindings", () => ({ commands: { settingsSet: (...args: unknown[]) => settingsSet(...args) } }));
vi.mock("./ipc", () => ({ call: (answer: unknown) => answer }));

import { chooseEngine, engineFrom, engineRevision } from "./engineSettings";
import { useProject } from "./project";

beforeEach(() => {
  open.mockReset();
  settingsSet.mockReset();
  useProject.setState({ settings: null });
});

it("writes the picked file as the engine's path and says a file was chosen", async () => {
  const settings = { plugins: { "coldwave-engine": { frostPath: "/opt/engine/frost" } } };
  open.mockResolvedValue("/opt/engine/frost");
  settingsSet.mockResolvedValue(settings);
  expect(await chooseEngine()).toBe(true);
  expect(settingsSet).toHaveBeenCalledWith("global", "plugins.coldwave-engine.frostPath", '"/opt/engine/frost"');
  expect(useProject.getState().settings).toBe(settings);
});

it("leaves the setting alone when the picker is cancelled", async () => {
  open.mockResolvedValue(null);
  expect(await chooseEngine()).toBe(false);
  expect(settingsSet).not.toHaveBeenCalled();
});

it("says the version shortly and where the engine was found in plain words", () => {
  expect(engineRevision("0.0.1 r59 (commit 68773646f884, source 00978d87d35cbc72)")).toBe("0.0.1 r59");
  expect(engineRevision(null)).toBeNull();
  expect(["app", "settings", "dev", "path", null].map(engineFrom)).toEqual([
    "came with the app",
    "set in Settings",
    "named by this checkout",
    "found on PATH",
    null,
  ]);
});
