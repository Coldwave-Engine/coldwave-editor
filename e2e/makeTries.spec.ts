/**
 * Make really makes, with the editor's own stub (Gen frames 7 and 8) at 1442 by 862: the ask with
 * what the person shows (a picture of the game's own, the cell, the frames, the game's colours),
 * the press, the stub's tries by seed side by side, one picked and kept: into the game on trial,
 * one step that holds the file and its note, the note recording the ask; Sources shows it with
 * its note as written. Nothing reaches a service: the stub answers from its own files.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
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

async function openMake(page: Page) {
  await stubDesktop(page);
  await stubStudioEngine(page, { scenes: true });
  await stubGameFolder(page);
  await stubConnections(page);
  await stubMake(page);
  await detectStudioProject(page);
  await expect.poll(() => page.getByRole("img", { name: "The game", exact: true }).getAttribute("data-step")).toBe("0");
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.assets.show");
  });
  const dock = page.getByTestId("studio-assets");
  await dock.getByRole("group", { name: "What Assets shows" }).getByRole("button", { name: "Make" }).click();
  return { dock, make: dock.getByTestId("studio-make") };
}

test("the ask carries what the person shows, three tries come back side by side, and the one kept goes into the game on trial with its note", async ({
  workbench: page,
}) => {
  const { dock, make } = await openMake(page);
  const ask = make.getByRole("group", { name: "The ask" });
  await ask.getByLabel("What to make, in your words").fill("a spiky snail that spits");
  await ask.getByLabel("Like").selectOption("art/slime.png");
  await ask.getByLabel("Cell height").fill("12");
  await ask.getByLabel("Frames").fill("walk 4, spit 2");
  // The game's own colours, read from its pictures.
  await expect(ask.getByTestId("make-colours")).toContainText(/the game's \d+/);
  const swatches = await ask.getByTestId("make-colours").locator("i").count();
  expect(swatches).toBeGreaterThan(0);
  await shots(page, "g7-ask");
  await make.getByRole("button", { name: "Make 3 tries" }).click();

  const cards = make.getByRole("listbox", { name: "Tries, side by side" }).getByRole("option");
  await expect(cards).toHaveCount(3);
  await expect(cards.nth(0)).toContainText("Astub · try 1");
  await expect(cards.nth(1)).toContainText("seed 1");
  await expect(cards.nth(1)).toContainText("sliced: 4 frames of 16 × 12");
  await expect(cards.nth(1)).toContainText(/colours: \d+ of its \d+ are the game's/);
  await expect(cards.nth(1).locator("canvas")).toHaveCount(4);
  await expect(make.getByRole("button", { name: "Keep", exact: true })).toBeDisabled();
  await cards.nth(1).click();
  await expect(cards.nth(1)).toHaveAttribute("aria-selected", "true");
  await shots(page, "g8-tries");
  await make.getByRole("button", { name: "Keep B" }).click();
  await expect(make.getByRole("status")).toHaveText("B kept as art/a_spiky_snail.png, on trial");

  const made = await page.evaluate(() => (window as unknown as { __made: Record<string, unknown>[] }).__made);
  expect(made[0]).toEqual({ cmd: "make_tries", kind: "sheets", seeds: [0, 1, 2] });
  expect(made[1]).toMatchObject({
    cmd: "make_keep",
    from: "/fixtures/make/sheets/spitter-2.png",
    path: "art/a_spiky_snail.png",
    note: {
      service: "stub",
      asked: "a spiky snail that spits",
      seed: 1,
      try: 2,
      cost: "stub · no cost",
      like: ["art/slime.png"],
      cell: [16, 12],
      frames: ["walk 4", "spit 2"],
      // art/slime.png is a step of no chain, so this file starts one of its own.
      chain: "a_spiky_snail",
      step: 1,
      in: [],
    },
  });
  // The game's colours go with the ask, all of them (the row shows the first 16).
  expect(((made[1]!.note as { colours: string[] }).colours ?? []).length).toBeGreaterThanOrEqual(swatches);
  // One step, noted before anything was written, holds the file and its note, worded "made".
  expect(await ipcCalls(page, "engine_files_step")).toEqual([
    { paths: ["art/a_spiky_snail.png", "art/a_spiky_snail.png.from.toml"] },
  ]);
  expect((await ipcCalls(page, "engine_step_what")).map((a) => a.what)).toEqual(["made"]);
  // In Sources the kept file is picked, and the inspector says where it came from as the engine
  // answers (this stub's engine reads no note for a file it did not list: the note's writing is
  // the step's above). A noted file's note and its file a press away: sources.spec.
  await dock.getByRole("group", { name: "What Assets shows" }).getByRole("button", { name: "Sources" }).click();
  await expect(page.locator('section[aria-label="Where it came from"]')).toBeVisible();
});

test("a try made like a kept step of a chain is kept as that chain's next step, made from it (G9)", async ({
  workbench: page,
}) => {
  const { make } = await openMake(page);
  // art/slime.png was kept as step 1 of the spitter's chain: its note says so, as the engine answers it.
  await page.evaluate(() => {
    const read = window.__ipc.handlers.engine_read!;
    window.__ipc.handlers.engine_read = (args) => {
      const asked = JSON.parse((args.params as string) || "{}") as { path?: string };
      if (args.method === "assets.from" && asked.path === "art/slime.png")
        return JSON.stringify({
          path: "art/slime.png",
          by: "stub",
          note: { by: "stub", asked: "a spiky snail", chain: "spitter", step: 1 },
          note_file: "art/slime.png.from.toml",
          hash: "sha256:00",
          came: "sha256:00",
          changed: false,
          problem: null,
        });
      return read(args);
    };
  });
  const ask = make.getByRole("group", { name: "The ask" });
  await ask.getByLabel("What to make, in your words").fill("the spitter as a sheet");
  await ask.getByLabel("Like").selectOption("art/slime.png");
  await make.getByRole("button", { name: "Make 3 tries" }).click();
  await make.getByRole("listbox", { name: "Tries, side by side" }).getByRole("option").nth(0).click();
  await make.getByRole("button", { name: "Keep A" }).click();
  await expect(make.getByRole("status")).toContainText("A kept as");
  const made = await page.evaluate(() => (window as unknown as { __made: Record<string, unknown>[] }).__made);
  expect(made.find((m) => m.cmd === "make_keep")).toMatchObject({
    note: { like: ["art/slime.png"], chain: "spitter", step: 2, in: ["art/slime.png"] },
  });
});
