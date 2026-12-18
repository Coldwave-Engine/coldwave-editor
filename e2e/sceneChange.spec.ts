/** The picked thing when the game's own script loads another scene: let go, or picked again by its name there; never a stop. */
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

test.use({ viewport: { width: 1442, height: 862 } });

test("a thing picked when the game loads another scene is let go, and the game plays on with no stop", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubStudioEngine(page, { scenes: true });
  // The engine's own answer for a thing that is no longer in the game.
  await page.evaluate(() => {
    const h = window.__ipc.handlers;
    const real = h.engine_entity!;
    h.engine_entity = (args) => {
      const parts = real(args) as unknown[];
      if (parts.length === 0) {
        throw { kind: "other", message: `E0414: no living entity has the id or scene name "${String(args.entity)}"` };
      }
      return parts;
    };
  });
  await detectStudioProject(page);
  const select = (id: string) =>
    page.evaluate(async (id) => {
      const path = "/src/platform/actions.ts";
      await (await import(/* @vite-ignore */ path)).executeAction("studio.selectEntity", id);
    }, id);
  const selection = () =>
    page.evaluate(async () => {
      const path = "/src/features/studio/store.ts";
      return (await import(/* @vite-ignore */ path)).useStudio.getState().selection as string | null;
    });
  await select("e3.0");
  await expect.poll(selection).toBe("e3.0");
  const game = page.getByRole("toolbar", { name: "Game" });
  await game.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  // The game's script loads the bridge: the player is not in it.
  await page.evaluate(() => void window.__ipc.handlers.engine_scene!({ name: "bridge.toml" }));
  // What each picture of a playing game does: read the picked thing's values again.
  await page.evaluate(async () => {
    const path = "/src/features/studio/store.ts";
    await (await import(/* @vite-ignore */ path)).refreshSelection();
  });
  // Let go (no thing of its name there), and no stop: nothing says a script stopped.
  await expect.poll(selection).toBe(null);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByText(/no living entity/)).toHaveCount(0);
  await expect(page.getByTestId("studio-scene")).toHaveText("bridge");
});

/** The player picked and playing in the first scene, the engine saying E0414 for a thing gone, then the bridge loaded. */
async function crossToTheBridge(page: Page, { playerThere, said }: { playerThere: boolean; said?: string }) {
  await stubDesktop(page);
  await stubStudioEngine(page, { scenes: true });
  // How the engine says the player went (blame.gone), when it is asked to say it.
  if (said) {
    await page.evaluate((said) => {
      window.__ipc.handlers.engine_gone = () => ({ alive: false, step: 3, from: "demo.toml", to: "bridge.toml", said });
    }, said);
  }
  await page.evaluate((playerThere) => {
    const h = window.__ipc.handlers;
    const studio = (window as unknown as { __studio: { scene: string } }).__studio;
    const files = (window as unknown as { __studioFiles: Record<string, string> }).__studioFiles;
    const realEntity = h.engine_entity!;
    const realEntities = h.engine_entities!;
    // On the bridge a player of the same name, made afresh under another id, written at the file's end.
    if (playerThere) {
      const bridge = Object.keys(files).find((f) => f.endsWith("/bridge.toml"))!;
      files[bridge] += "\n[player]\nPlayer = { grounded = true }\n";
    }
    h.engine_entities = (args) => {
      const listed = realEntities(args) as { id: string; name: string | null }[];
      return playerThere && studio.scene === "bridge.toml" ? [...listed, { id: "e9.0", name: "player" }] : listed;
    };
    h.engine_entity = (args) => {
      if (args.entity === "e9.0") return [];
      const parts = realEntity(args) as unknown[];
      if (parts.length === 0) {
        throw { kind: "other", message: `E0414: no living entity has the id or scene name "${String(args.entity)}"` };
      }
      return parts;
    };
  }, playerThere);
  await detectStudioProject(page);
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.selectEntity", "e3.0");
  });
  await expect(page.getByTestId("studio-thing-source")).toHaveText("demo.toml:5");
  await expect(page.getByTestId("studio-stats")).toBeVisible();
  // The run's own test has passed, as it does a moment after the game is up.
  await expect(page.getByText("The run is the test, and it passes")).toBeVisible();
  await page.getByRole("toolbar", { name: "Game" }).getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => ipcCalls(page, "engine_play")).toHaveLength(1);
  await page.evaluate(() => void window.__ipc.handlers.engine_scene!({ name: "bridge.toml" }));
  await page.evaluate(async () => {
    const path = "/src/features/studio/store.ts";
    await (await import(/* @vite-ignore */ path)).refreshSelection();
  });
}

test("a thing picked again by its name in the new scene says where it is written there", async ({
  workbench: page,
}) => {
  await crossToTheBridge(page, { playerThere: true });
  await expect(page.getByTestId("studio-scene")).toHaveText("bridge");
  // The head names the bridge's file and the player's line in it, as a fresh pick there does.
  const line = await page.evaluate(() => {
    const files = (window as unknown as { __studioFiles: Record<string, string> }).__studioFiles;
    const text = files[Object.keys(files).find((f) => f.endsWith("/bridge.toml"))!]!;
    return text.split("\n").findIndex((l) => l.trim() === "[player]") + 1;
  });
  await expect(page.getByTestId("studio-thing-source")).toHaveText(`bridge.toml:${line}`);
  await expect(page.getByText("player is not in bridge")).toHaveCount(0);
});

test("a thing the new scene does not have is let go, and the dock says so whole for its seconds", async ({
  workbench: page,
}) => {
  const how = "player went with demo.toml at step 3, when demo.luau:9 loaded bridge.toml";
  await crossToTheBridge(page, { playerThere: false, said: how });
  const said = page.getByText("player is not in bridge", { exact: true });
  await expect(said).toBeVisible();
  // Pointed at, the engine's own words for how it went.
  await expect(said).toHaveAttribute("title", how);
  // While it stands, the counts at its right give way so it is never cut.
  await expect(page.getByTestId("studio-stats")).toHaveCount(0);
  // Only those: the run on screen is the same, so its test line and the Tests count stay.
  await expect(page.getByText("The run is the test, and it passes")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Tests\s*1\/1$/ })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  // Then the engine's line and the counts again.
  await expect(said).toHaveCount(0, { timeout: 8000 });
  await expect(page.getByTestId("studio-stats")).toBeVisible();
});
