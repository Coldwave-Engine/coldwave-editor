import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";

const SHOTS = process.env.ENGINE_SETTINGS_SHOTS;
const FROST = "/Users/dev/coldwave/target/release/frost";

/** Settings › Engine over a stubbed desktop: `frost` is on PATH, one path does not exist, writes land in the store. */
async function enginePage(page: Page) {
  await stubDesktop(page);
  await page.evaluate(async () => {
    const storeModule = "/src/platform/project.ts";
    const { useProject } = await import(/* @vite-ignore */ storeModule);
    const h = window.__ipc.handlers;
    h.engine_status = (args) => {
      const { frostPath } = args as { frostPath: string | null };
      const missing = frostPath === "/no/such/frost";
      return {
        project: null,
        frost: missing ? null : (frostPath ?? "/usr/local/bin/frost"),
        frostProblem: missing ? "The engine set in Settings is not there: /no/such/frost" : null,
        running: false,
        playing: false,
      };
    };
    h.settings_get = () => useProject.getState().settings;
    h.settings_get_global = () => useProject.getState().settings;
    h.settings_set = (args) => {
      const { key, value } = args as { key: string; value: string };
      const next = structuredClone(useProject.getState().settings ?? {}) as Record<string, unknown>;
      const path = key.split(".");
      let node = next;
      for (const seg of path.slice(0, -1)) {
        node[seg] ??= {};
        node = node[seg] as Record<string, unknown>;
      }
      const last = path[path.length - 1]!;
      const parsed: unknown = JSON.parse(value);
      if (parsed === null) delete node[last];
      else node[last] = parsed;
      useProject.setState({ settings: next as never });
      return next;
    };
    const actions = "/src/platform/actions.ts";
    void (await import(/* @vite-ignore */ actions)).executeAction("file.settings", "engine");
  });
  const dialog = page.getByRole("dialog", { name: "Settings", exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}

test("the Engine page shows what was found and writes the path, games folder, rate and start choice", async ({
  workbench: page,
}) => {
  const dialog = await enginePage(page);
  await expect(dialog.getByRole("treeitem", { name: "Engine", exact: true })).toBeVisible();
  const path = dialog.getByRole("textbox", { name: "Path to the engine" });
  await expect(path).toHaveValue("");
  await expect(dialog.getByRole("spinbutton", { name: "Pictures per second" })).toHaveValue("60");
  await expect(dialog.getByRole("switch", { name: "Start the game when a project opens" })).toBeChecked();
  const found = dialog.getByTestId("engine-frost-status");
  await expect(found).toHaveText("In use: /usr/local/bin/frost");
  await expect(dialog.getByText("It runs its own copy of the game, apart from the one you see here.")).toBeVisible();

  await path.fill("/no/such/frost");
  await expect(dialog.getByRole("alert")).toHaveText("The engine set in Settings is not there: /no/such/frost");
  await path.fill(FROST);
  await expect(found).toHaveText(`In use: ${FROST}`);
  const games = dialog.getByRole("textbox", { name: "Games folder" });
  await expect(games).toHaveValue("");
  await expect(games).toHaveAttribute("placeholder", "~/Documents/Coldwave");
  await games.fill("~/games");
  await dialog.getByRole("spinbutton", { name: "Pictures per second" }).fill("24");
  await dialog.getByRole("switch", { name: "Start the game when a project opens" }).click();
  expect(await ipcCalls(page, "settings_set")).toEqual([]);

  await dialog.getByRole("button", { name: "Apply", exact: true }).click();
  // The dialog writes the plugin map it edited as one value.
  await expect
    .poll(() => ipcCalls(page, "settings_set"))
    .toEqual([
      {
        scope: "global",
        key: "plugins",
        value: JSON.stringify({
          "coldwave-engine": { frostPath: FROST, gamesFolder: "~/games", frameRate: 24, startOnOpen: false },
        }),
      },
    ]);
  const stored = await page.evaluate(async () => {
    const path = "/src/platform/engineSettings.ts";
    return (await import(/* @vite-ignore */ path)).currentEngineSettings();
  });
  expect(stored).toEqual({
    frostPath: FROST,
    frameRate: 24,
    startOnOpen: false,
    gamesFolder: "~/games",
    startComposer: "landing",
    agentName: "Frost",
  });
});

test("the Engine page in both themes", async ({ workbench: page }) => {
  const dialog = await enginePage(page);
  await dialog.getByRole("textbox", { name: "Path to the engine" }).fill(FROST);
  await expect(dialog.getByTestId("engine-frost-status")).toHaveText(`In use: ${FROST}`);
  for (const [theme, name] of [
    ["dark", "dusk"],
    ["light", "dawn"],
  ] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await expect(dialog.getByRole("textbox", { name: "Path to the engine" })).toBeVisible();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/settings-engine-${name}.png`, animations: "disabled" });
  }
});
