/**
 * The stubbed game's other pieces, beside studioFixture.ts: the other scene as its file has
 * it, and the pictures of a scene with nothing in it.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import type { StudioGame } from "./studioFixtureFiles";

const here = dirname(fileURLToPath(import.meta.url));

/** The colour behind and nothing else, at each step a picture is kept for. */
export const blankFrames = (steps: readonly number[]) =>
  steps.map((step) => ({ step, png: readFileSync(join(here, "fixtures", "studio", "blank.png")).toString("base64") }));

/** The other scene, bridge.toml, as its file has it: the floor's top row is on line 15. */
export async function serveStudioScenes(page: Page) {
  await page.evaluate(
    async (bridge) => {
      const root = (window as unknown as { __studioGame: StudioGame }).__studioGame.root;
      const files = (window as unknown as { __studioFiles: Record<string, string> }).__studioFiles;
      files[`${root}/bridge.toml`] = bridge;
    },
    readFileSync(join(here, "fixtures", "studio", "bridge.toml"), "utf8"),
  );
}

/**
 * The first scene, demo.toml, as its file has it: a table for each named thing of the stubbed
 * game, and for the lamp, shade and spot (`stack`) and the camera (`camera`) when the game has
 * them. The pinned engine lists each thing at its table's line (`world.entities`, r185: ground 2,
 * player 5, platform 8, note_1 13, note_2 18, score 23, walker 27).
 */
export function demoScene({ stack, camera }: { stack?: boolean; camera?: boolean }) {
  const things = readFileSync(join(here, "fixtures", "studio", "demo.toml"), "utf8");
  const stacked =
    "\n[lamp]\nTransform = { x = 120, y = 118 }\nRect = { w = 60, h = 60, color = 0x5d606b, layer = 1 }\n" +
    'Opens = { target = "player" }\n\n[shade]\nTransform = { x = 480, y = 270 }\nRect = { w = 960, h = 540, layer = 9 }\n' +
    "\n[spot]\nTransform = { x = 120, y = 118 }\n";
  const view = "\n[view]\nTransform = { x = 480, y = 270 }\nCamera = { zoom = 1.0 }\n";
  return things + (stack ? stacked : "") + (camera ? view : "");
}
