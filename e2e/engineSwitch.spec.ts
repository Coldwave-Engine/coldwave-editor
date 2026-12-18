/**
 * Choosing another engine in Settings moves the running game to it at once. The engine door's
 * switch is stubbed with the answer `crates/ide-engine/tests/real_switch.rs` holds the real
 * door to: the other engine followed the recorded input, and its world differed by step 80.
 */
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { detectStudioProject, PINNED_ENGINE, stubStudioEngine } from "./studioFixture";

const SHOTS = process.env.STUDIO_SHOTS;

test("Another engine named in Settings takes the running game, and says when it starts it again", async ({
  workbench: page,
}) => {
  if (SHOTS) await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate((pinned) => {
    const h = window.__ipc.handlers;
    // Each engine names its build: the pinned one, and an older one Settings names next.
    const status = h.engine_status!;
    h.engine_status = (args) => ({
      ...(status(args) as object),
      frostVersion: args.frostPath === "/engines/r80/frost" ? "0.0.1 r80 (commit 7eb6725)" : pinned,
    });
    h.engine_switch = () => {
      const info = h.engine_info!({}) as Record<string, unknown>;
      return {
        info: { ...info, step: 0 },
        step: 80,
        same: false,
        before: "1f0c2a9b3d4e5f60",
        after: "77aa01c2d3e4f5a6",
      };
    };
  }, PINNED_ENGINE);
  await detectStudioProject(page);
  await expect(
    page.getByRole("toolbar", { name: "Game" }).getByRole("button", { name: "Play", exact: true }),
  ).toBeVisible();

  // Settings names another engine for this game: the game moves to it.
  await page.evaluate(async () => {
    const path = "/src/platform/project.ts";
    const { useProject } = await import(/* @vite-ignore */ path);
    const s = useProject.getState();
    const plugins = s.settings?.plugins ?? {};
    useProject.setState({
      settings: {
        ...s.settings,
        plugins: { ...plugins, "coldwave-engine": { ...plugins["coldwave-engine"], frostPath: "/engines/r80/frost" } },
      },
    });
  });
  await expect.poll(() => ipcCalls(page, "engine_switch")).toEqual([{ frostPath: "/engines/r80/frost" }]);
  // The dock line says it where it says what just happened, the engine's name first; no toast.
  await expect(
    page
      .getByTestId("studio-surface")
      .getByText(
        "engine r80 · the other engine came to another game by step 80, so the game starts from the beginning on it",
      ),
  ).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  if (!SHOTS) return;
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      const { applyThemeAttributes } = await import(/* @vite-ignore */ path);
      applyThemeAttributes(theme);
    }, theme);
    await page.screenshot({ path: `${SHOTS}/engine-switch-${theme}.png`, animations: "disabled" });
  }
});
