import { afterEach, describe, expect, it } from "vitest";
import { renderHook } from "@testing-library/react";
import type { Settings } from "@/bindings";
import { isClientSetting } from "./clientSettings";
import {
  DEFAULT_ENGINE_SETTINGS,
  ENGINE_SETTINGS_ID,
  ENGINE_SETTINGS_KEY,
  currentEngineSettings,
  engineSettings,
  gamesFolder,
  useEngineSettings,
} from "./engineSettings";
import { useProject } from "./project";

const initial = useProject.getState();
afterEach(() => useProject.setState(initial, true));

function store(own: Record<string, unknown> | undefined) {
  const plugins = own ? { [ENGINE_SETTINGS_ID]: own } : {};
  useProject.setState({ settings: { plugins } as unknown as Settings });
}

describe("engine settings", () => {
  it("fall back to the defaults when nothing is stored", () => {
    expect(engineSettings(undefined)).toEqual(DEFAULT_ENGINE_SETTINGS);
    expect(engineSettings(null)).toEqual(DEFAULT_ENGINE_SETTINGS);
    expect(engineSettings({})).toEqual({
      frostPath: "",
      frameRate: 60,
      startOnOpen: true,
      gamesFolder: "",
      startComposer: "landing",
      agentName: "Frost",
    });
    useProject.setState({ settings: null });
    expect(currentEngineSettings()).toEqual(DEFAULT_ENGINE_SETTINGS);
  });

  it("read what is stored, kept in range", () => {
    expect(
      engineSettings({ frostPath: "  /opt/frost ", frameRate: 24, startOnOpen: false, gamesFolder: " ~/games " }),
    ).toEqual({
      frostPath: "/opt/frost",
      frameRate: 24,
      startOnOpen: false,
      gamesFolder: "~/games",
      startComposer: "landing",
      agentName: "Frost",
    });
    expect(engineSettings({ startComposer: "panel" }).startComposer).toBe("panel");
    expect(engineSettings({ startComposer: "top" }).startComposer).toBe("landing");
    expect(engineSettings({ frameRate: 0 }).frameRate).toBe(1);
    expect(engineSettings({ frameRate: 500 }).frameRate).toBe(60);
    expect(engineSettings({ frameRate: 29.6 }).frameRate).toBe(30);
    expect(engineSettings({ frostPath: 7, frameRate: "fast", startOnOpen: "no", gamesFolder: 3 })).toEqual(
      DEFAULT_ENGINE_SETTINGS,
    );
  });

  it("come from the settings' plugin map, under the engine's own id", () => {
    store({ frostPath: "/opt/frost", frameRate: 12 });
    expect(currentEngineSettings()).toEqual({
      frostPath: "/opt/frost",
      frameRate: 12,
      startOnOpen: true,
      gamesFolder: "",
      startComposer: "landing",
      agentName: "Frost",
    });
    const { result, rerender } = renderHook(() => useEngineSettings());
    expect(result.current.frameRate).toBe(12);
    store({ frameRate: 48, startOnOpen: false });
    rerender();
    expect(result.current).toEqual({
      frostPath: "",
      frameRate: 48,
      startOnOpen: false,
      gamesFolder: "",
      startComposer: "landing",
      agentName: "Frost",
    });
  });

  it("put new games in ~/Documents/Coldwave unless another folder is set, with ~ as the home folder", () => {
    expect(gamesFolder({ gamesFolder: "" }, "/Users/me")).toBe("/Users/me/Documents/Coldwave");
    expect(gamesFolder({ gamesFolder: "" }, "/Users/me/")).toBe("/Users/me/Documents/Coldwave");
    expect(gamesFolder({ gamesFolder: "~/games/" }, "/Users/me")).toBe("/Users/me/games");
    expect(gamesFolder({ gamesFolder: "~" }, "/Users/me")).toBe("/Users/me");
    expect(gamesFolder({ gamesFolder: "/Volumes/work/games" }, "/Users/me")).toBe("/Volumes/work/games");
    expect(gamesFolder({ gamesFolder: "C:\\Games\\" }, "C:\\Users\\me")).toBe("C:\\Games");
    expect(gamesFolder({ gamesFolder: "/" }, "/Users/me")).toBe("/");
    // A name that only starts with a tilde is a folder of that name, and no home leaves ~ as it is.
    expect(gamesFolder({ gamesFolder: "~games" }, "/Users/me")).toBe("~games");
    expect(gamesFolder({ gamesFolder: "" }, null)).toBe("~/Documents/Coldwave");
  });

  it("belong to the host, which reads the tool's path for the MCP server it offers", () => {
    expect(ENGINE_SETTINGS_KEY).toBe("plugins.coldwave-engine");
    expect(isClientSetting(`${ENGINE_SETTINGS_KEY}.frostPath`)).toBe(false);
    expect(isClientSetting(ENGINE_SETTINGS_KEY)).toBe(false);
  });
});
