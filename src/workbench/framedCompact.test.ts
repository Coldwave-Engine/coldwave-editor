// @vitest-environment jsdom
/**
 * A layout that draws only its frame has one size for each thing: Settings › Appearance ›
 * Compact mode is not applied while it shows, and is back in a plain window.
 */
import { afterEach, expect, it } from "vitest";
import { applyAppearanceOptions } from "@/features/settings/appearanceRuntime";
import { DEFAULT_SETTINGS } from "@/features/settings/model/schema";
import { useCompactMode } from "@/ui/density";
import { setChromeFilter, useChromeFilter } from "./chromeFilter";

const compact = (on: boolean) => ({
  ...DEFAULT_SETTINGS,
  appearance: { ...DEFAULT_SETTINGS.appearance, compactMode: on },
});
const applied = () => [document.documentElement.hasAttribute("data-compact"), useCompactMode.getState()];

afterEach(() => {
  useChromeFilter.setState({ filter: null });
  applyAppearanceOptions(compact(false));
});

it("applies compact mode in a plain window", () => {
  applyAppearanceOptions(compact(true));
  expect(applied()).toEqual([true, true]);
  applyAppearanceOptions(compact(false));
  expect(applied()).toEqual([false, false]);
});

it("does not apply it while a framed layout shows, whichever comes first, and gives it back after", () => {
  // The setting first, then the layout.
  applyAppearanceOptions(compact(true));
  const off = setChromeFilter({ framed: true });
  expect(applied()).toEqual([false, false]);
  off();
  expect(applied()).toEqual([true, true]);
  // The layout first, then the setting.
  const again = setChromeFilter({ framed: true });
  applyAppearanceOptions(compact(false));
  applyAppearanceOptions(compact(true));
  expect(applied()).toEqual([false, false]);
  // A layout that is not framed takes the setting.
  setChromeFilter({ gear: false });
  expect(applied()).toEqual([true, true]);
  again();
});
