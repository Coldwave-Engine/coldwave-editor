/**
 * The whole browser set, upstream's tests and ours, as `scripts/verify --whole` runs it at an
 * import; the gate's own browser stage (our specs) uses `playwright.config.ts`.
 *
 * Two projects, and every spec file is in exactly one. `chromium` is the editor as a person gets
 * it. `every-tool` is for the files named in `e2e/known-red.json`: upstream's tests of the tools
 * Coldwave does not start and of the chrome a plain folder does not draw. Their pages start with
 * the setting that brings every tool back, the one a person ticks in the engine's settings; a
 * folder that is not a game then has the whole chrome (`src/features/studio/layout.ts`), so those
 * tests keep testing code we carry.
 */
import { readFileSync } from "node:fs";
import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

const PORT = Number(process.env.OPENIDEA_E2E_PORT ?? 1450);
const everyTool = (JSON.parse(readFileSync("e2e/known-red.json", "utf8")) as { everyTool: string[] }).everyTool.map(
  (spec) => `**/${spec}`,
);
const [chromium] = base.projects!;
const switchedOn = [{ name: "coldwave.features.everyTool", value: "1" }];

export default defineConfig({
  ...base,
  projects: [
    { ...chromium, testIgnore: everyTool },
    {
      ...chromium,
      name: "every-tool",
      testMatch: everyTool,
      use: {
        ...chromium.use,
        storageState: { cookies: [], origins: [{ origin: `http://localhost:${PORT}`, localStorage: switchedOn }] },
      },
    },
  ],
});
