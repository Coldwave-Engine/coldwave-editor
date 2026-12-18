/**
 * The splash is drawn before settings can be read, so the app keeps whether the editor follows
 * the system's mode (themeFollows.ts) and public/coldwave-boot.js, after upstream's boot.js,
 * paints the splash in the system's mode while it does: on the first start too.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "@/features/settings/model/schema";
import { useProject } from "@/platform/project";
import { FOLLOWS_KEY, rememberThemeFollowsOs } from "./themeFollows";

const BOOT = readFileSync(resolve(__dirname, "../../../public/coldwave-boot.js"), "utf8");
const root = document.documentElement;

/** What boot.js left: the page's light, or the last window's theme and its colours. */
function restored(theme: string, extra: { colorTheme?: string; colors?: boolean } = {}) {
  root.dataset.theme = theme;
  if (extra.colorTheme) root.dataset.colorTheme = extra.colorTheme;
  if (extra.colors) {
    const style = document.head.appendChild(document.createElement("style"));
    style.id = "openidea-boot-colors";
    style.textContent = ":root { --boot-frame: #e9e5de; }";
  }
}

function boot(system: "dark" | "light") {
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: q === `(prefers-color-scheme: ${system})` }));
  new Function(BOOT)();
}

beforeEach(() => {
  localStorage.clear();
  root.removeAttribute("data-theme");
  delete root.dataset.colorTheme;
  delete root.dataset.contrast;
  document.getElementById("openidea-boot-colors")?.remove();
});
afterEach(() => vi.unstubAllGlobals());

describe("the splash", () => {
  it("is dark on a dark system at the first start", () => {
    restored("light");
    boot("dark");
    expect(root.dataset.theme).toBe("dark");
  });

  it("follows a system that changed since the last window, without its colours", () => {
    localStorage.setItem(FOLLOWS_KEY, "true");
    restored("light", { colorTheme: "solarized-light", colors: true });
    boot("dark");
    expect(root.dataset.theme).toBe("dark");
    expect(root.dataset.colorTheme).toBeUndefined();
    expect(document.getElementById("openidea-boot-colors")).toBeNull();
  });

  it("keeps the last window's theme and colours when they are the system's mode", () => {
    localStorage.setItem(FOLLOWS_KEY, "true");
    restored("dark-hc", { colors: true });
    boot("dark");
    expect(root.dataset.theme).toBe("dark-hc");
    expect(document.getElementById("openidea-boot-colors")).not.toBeNull();
  });

  it("keeps the last window's theme for a profile from before the app said whether it follows", () => {
    localStorage.setItem("openidea.theme", JSON.stringify({ theme: "light" }));
    restored("light", { colors: true });
    boot("dark");
    expect(root.dataset.theme).toBe("light");
    expect(document.getElementById("openidea-boot-colors")).not.toBeNull();
  });

  it("keeps a theme picked by hand whatever the system is", () => {
    localStorage.setItem(FOLLOWS_KEY, "false");
    restored("light", { colors: true });
    boot("dark");
    expect(root.dataset.theme).toBe("light");
    expect(document.getElementById("openidea-boot-colors")).not.toBeNull();
  });
});

describe("what the app keeps for it", () => {
  it("is whether the settings follow the system, kept as they change", () => {
    const settingsWith = (syncWithOs: boolean, theme = "light") => {
      const s = structuredClone(DEFAULT_SETTINGS);
      s.appearance.syncWithOs = syncWithOs;
      s.appearance.theme = theme as typeof s.appearance.theme;
      return s;
    };
    useProject.setState({ settings: settingsWith(true) });
    const stop = rememberThemeFollowsOs();
    expect(localStorage.getItem(FOLLOWS_KEY)).toBe("true");
    useProject.setState({ settings: settingsWith(false) });
    expect(localStorage.getItem(FOLLOWS_KEY)).toBe("false");
    // Upstream's older way of saying it.
    useProject.setState({ settings: settingsWith(false, "system") });
    expect(localStorage.getItem(FOLLOWS_KEY)).toBe("true");
    stop();
  });

  it("is nothing until settings are read", () => {
    useProject.setState({ settings: null });
    const stop = rememberThemeFollowsOs();
    expect(localStorage.getItem(FOLLOWS_KEY)).toBeNull();
    stop();
  });
});
