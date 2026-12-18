/**
 * What a game needs, as Make lists it (Gen frames 7 and 13): sheets, pictures, tile sets, textures,
 * skies, models, rigs and clips, sounds, music, voices, poses and styles, fonts, each with how many
 * the game has. A texture or a sky is a picture and is drawn as one; music and a voice are sounds
 * and are recorded as one; poses and styles say why there is nothing to make them into yet.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { stubConnections, stubMake } from "./connectionsFixture";
import { stubGameFolder } from "./libraryFixture";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

const SHOTS = process.env.GEN_SHOTS;

test.use({ viewport: { width: 1442, height: 862 } });

async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png`, animations: "disabled" });
  }
}

const run = (page: Page, id: string, arg?: unknown) =>
  page.evaluate(
    async ({ id, arg }) => {
      const path = "/src/platform/actions.ts";
      await (await import(/* @vite-ignore */ path)).executeAction(id, arg);
    },
    { id, arg },
  );

const SNAIL = "/Users/someone/Desktop/snail.png";

/** The game, with Make open on `kind`; `stub: false` is a release build: no connection at all. */
async function openMake(page: Page, kind: string, { stub = false } = {}) {
  await stubDesktop(page);
  await stubStudioEngine(page, { scenes: true });
  await stubGameFolder(page);
  await stubConnections(page, { stub });
  await stubMake(page);
  await page.evaluate((snail) => {
    // A sheet drawn by hand: six 6×8 frames, 2 px apart, in red and one blue.
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [46, 8];
    const pen = canvas.getContext("2d")!;
    for (let i = 0; i < 6; i++) {
      pen.fillStyle = "#ff0000";
      pen.fillRect(i * 8, 0, 6, 8);
      pen.fillStyle = "#0000ff";
      pen.fillRect(i * 8 + 2, 2, 2, 2);
    }
    const url = canvas.toDataURL("image/png");
    const h = window.__ipc.handlers;
    const readImage = h.fs_read_image!;
    h.fs_read_image = (args) => (args.path === snail ? url : readImage(args));
    h.fs_read_range = () => ({ offset: 0, data: url.slice(url.indexOf(",") + 1), total: 1 });
    h.fs_create_file_bytes = () => null;
  }, SNAIL);
  await detectStudioProject(page);
  await expect.poll(() => page.getByRole("img", { name: "The game", exact: true }).getAttribute("data-step")).toBe("0");
  await run(page, "studio.make.open", { kind });
  return page.getByTestId("studio-make");
}

test("Make lists every kind a game needs with its count, and each kind's ways in by hand", async ({
  workbench: page,
}) => {
  const make = await openMake(page, "sheets");
  const kinds = make.getByRole("listbox", { name: "What a game needs" }).getByRole("option");
  await expect(kinds).toHaveCount(12);
  await expect(kinds.locator("span:nth-child(2)")).toHaveText([
    "Sheets",
    "Pictures",
    "Tile sets",
    "Textures",
    "Skies",
    "Models",
    "Rigs, clips",
    "Sounds",
    "Music",
    "Voices",
    "Poses and styles",
    "Fonts",
  ]);
  await expect(kinds.filter({ hasText: "Sounds" })).toContainText(/\d+/);
  await expect(kinds.filter({ hasText: "Textures" })).toContainText("none yet");
  // Poses and styles have no count: this engine has no such files, which its title says.
  await expect(kinds.filter({ hasText: "Poses and styles" }).locator("[title]")).toHaveAttribute(
    "title",
    "This engine has no pose or style files yet.",
  );
  await shots(page, "kinds");
  const ways = make.getByTestId("make-by-hand").getByRole("group", { name: "By hand" });
  // A texture is a picture: drawn here, kept in textures/.
  await kinds.filter({ hasText: "Textures" }).click();
  await expect(ways).toContainText("Textures · bring one in, draw one, or slice what you have");
  await ways.getByRole("button", { name: "Draw it here" }).click();
  await make.getByRole("group", { name: "Draw it here" }).getByRole("button", { name: "Done" }).click();
  await expect(page.getByText("drawing.png was made here: written to textures/")).toBeVisible();
  // Music is a sound: recorded from the microphone.
  await kinds.filter({ hasText: "Music" }).click();
  await expect(ways).toContainText("Music · bring one in, or record one");
  await expect(ways.getByRole("button", { name: "Record from the microphone" })).toBeEnabled();
  // A rig is a model: brought in.
  await kinds.filter({ hasText: "Rigs, clips" }).click();
  await expect(ways).toContainText("Rigs, clips · bring one in");
  // Poses and styles: no file of this engine to make them into, said in one line.
  await kinds.filter({ hasText: "Poses and styles" }).click();
  await expect(make.getByTestId("make-needs-engine")).toHaveText(
    "Poses and styles · this engine has no pose or style files yet, so there is nothing to make them into.",
  );
  await expect(make.getByTestId("make-by-hand").getByRole("button")).toHaveCount(0);
  await shots(page, "kinds-poses");
});
