import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useProject } from "@/platform/project";
import type { Settings } from "@/platform/ipc";
import {
  ACCENT_PRESETS,
  DEFAULT_ACCENT,
  rememberStartupTheme,
  STARTUP_THEME_KEY,
  useApplyTheme,
  windowBackgroundColor,
  windowBackgroundHex,
} from "./theme";

const mockFrame = (token: string, resolved = "") =>
  vi
    .spyOn(globalThis, "getComputedStyle")
    .mockReturnValue({ getPropertyValue: () => token, color: resolved } as unknown as CSSStyleDeclaration);

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

it("uses the orange default while preserving an explicitly selected blue accent", () => {
  const root = document.documentElement;
  const previousSettings = useProject.getState().settings;
  const previousStyle = root.getAttribute("style");
  const previousTheme = root.dataset.theme;
  const settings = (accent: string) => ({ appearance: { theme: "light", accent } }) as Settings;
  const blue = ACCENT_PRESETS.find((preset) => preset.label === "Blue")!;
  useProject.setState({ settings: settings(DEFAULT_ACCENT) });
  const { unmount } = renderHook(() => useApplyTheme());
  try {
    expect(root.style.getPropertyValue("--accent")).toBe("");
    act(() => useProject.setState({ settings: settings(blue.value) }));
    expect(root.style.getPropertyValue("--accent")).toBe(blue.value);
    act(() => useProject.setState({ settings: settings(DEFAULT_ACCENT) }));
    expect(root.style.getPropertyValue("--accent")).toBe("");
  } finally {
    unmount();
    useProject.setState({ settings: previousSettings });
    if (previousStyle === null) root.removeAttribute("style");
    else root.setAttribute("style", previousStyle);
    if (previousTheme === undefined) delete root.dataset.theme;
    else root.dataset.theme = previousTheme;
  }
});

describe("window background", () => {
  it("resolves the frame to Tauri's RGBA tuple instead of passing CSS hsl() or mixes", () => {
    mockFrame("#26282c");
    expect(windowBackgroundColor()).toEqual([38, 40, 44, 255]);
    mockFrame("hsl(230, 1%, 92%)", "rgb(234, 234, 235)");
    expect(windowBackgroundColor()).toEqual([234, 234, 235, 255]);
    expect(windowBackgroundHex()).toBe("#eaeaeb");
    mockFrame("color-mix(in srgb, #8040bf 80%, transparent)", "color(srgb 0.5 0.25 0.75 / 0.8)");
    expect(windowBackgroundColor()).toEqual([128, 64, 191, 204]);
    expect(windowBackgroundHex()).toBe("#8040bfcc");
    mockFrame("", "");
    expect(windowBackgroundColor()).toBeNull();
    expect(windowBackgroundHex()).toBeNull();
  });

  it("remembers the base and the resolved splash colours for the next window", () => {
    const root = document.documentElement;
    root.dataset.theme = "light";
    const values: Record<string, string> = { "--bg-frame": "#eee8d5", "--fg-muted": "#657b83", "--accent": "#268bd2" };
    vi.spyOn(globalThis, "getComputedStyle").mockReturnValue({
      getPropertyValue: (n: string) => values[n] ?? "",
    } as unknown as CSSStyleDeclaration);
    rememberStartupTheme(root);
    expect(JSON.parse(localStorage.getItem(STARTUP_THEME_KEY)!)).toEqual({
      theme: "light",
      frame: "#eee8d5",
      fg: "#657b83",
      accent: "#268bd2",
    });
  });
});
