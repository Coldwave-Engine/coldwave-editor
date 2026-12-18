import { afterEach, describe, expect, it } from "vitest";
import { setChromeFilter } from "@/workbench/chromeFilter";
import { registerWorkbenchBanner, useContributions } from "@/workbench/contributions";
import { installTrustBanner } from "./trustBanner";

const shown = () => useContributions.getState().workbenchBanners.has("project.restrictedMode");

describe("the workbench's banner of a game opened only to read", () => {
  let off: Array<() => void> = [];
  afterEach(() => {
    for (const stop of off.reverse()) stop();
    off = [];
  });

  it("is on screen in upstream's layouts, and comes back after uninstalling", () => {
    off.push(registerWorkbenchBanner({ id: "project.restrictedMode", component: () => null }));
    const stop = installTrustBanner();
    expect(shown()).toBe(true);
    stop();
    expect(shown()).toBe(true);
  });

  it("is kept off a chrome that is not ours only by nothing: a plain filter leaves it", () => {
    off.push(registerWorkbenchBanner({ id: "project.restrictedMode", component: () => null }));
    off.push(installTrustBanner());
    off.push(setChromeFilter({ gear: false }));
    expect(shown()).toBe(true);
  });
});
