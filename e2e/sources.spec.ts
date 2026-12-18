/**
 * Where every asset came from (Gen frame 5), at 1442 by 862: the Assets dock's Sources, every
 * file by origin with the engine's own flag for the files with no licence, a picked file's note
 * in its card with whether it changed since it came, and Bring in writing the note the engine
 * reads. The answers are r289's, recorded by record_assets.py using real_assets.rs's recipe (`sources-r556.json`): its
 * brought file's record stands for art/slime.png, its service-made file's for art/hero.png.
 */
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { stubMake } from "./connectionsFixture";
import { stubGameFolder } from "./libraryFixture";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

const SHOTS = process.env.GEN_SHOTS;
const here = dirname(fileURLToPath(import.meta.url));
const recorded = JSON.parse(readFileSync(join(here, "fixtures", "studio", "sources-r556.json"), "utf8"));

test.use({ viewport: { width: 1442, height: 862 } });

/** The stub game's files, as the engine lists what a game loads, each with r289's record of its origin. */
const LOADS: [string, "hand" | "brought" | "service"][] = [
  ["game.toml", "hand"],
  ["demo.toml", "hand"],
  ["demo.luau", "hand"],
  ["sounds/jump.wav", "hand"],
  ["walker.png", "hand"],
  ["art/hero.png", "service"],
  ["art/slime.png", "brought"],
  ["art/tiles.png", "hand"],
];

async function stubSources(page: Page, changed = false) {
  const files = recorded.sources.files as { by: string }[];
  const record = {
    hand: files.find((f) => f.by === "hand"),
    brought: files.find((f) => f.by === "brought"),
    service: files.find((f) => f.by === "service"),
  };
  const from = {
    hand: recorded.from["drive.luau"],
    brought: recorded.from["wheel.glb"],
    service: recorded.from["box.glb"],
  };
  await page.evaluate(
    ({ loads, record, from, changed }) => {
      const h = window.__ipc.handlers;
      const read = h.engine_read!;
      h.engine_read = (args) => {
        if (args.method === "assets.sources")
          return JSON.stringify({
            files: loads.map(([path, by]) => ({ ...record[by], path })),
            unlicensed: loads.filter(([, by]) => by !== "hand").map(([path]) => path),
          });
        if (args.method === "assets.from") {
          const { path } = JSON.parse(args.params as string) as { path: string };
          const by = loads.find(([p]) => p === path)?.[1];
          if (!by) throw { kind: "invalid", message: `E0413: assets.from: the game loads no file "${path}".` };
          const one = from[by];
          const note = by === "brought" ? { ...one.note, kept: "2026-11-24T14:02:00" } : one.note;
          const came = by === "brought" ? one.hash : one.came;
          return JSON.stringify({
            ...one,
            path,
            note,
            came,
            note_file: one.note_file ? `${path}.from.toml` : null,
            changed: by === "brought" && changed,
          });
        }
        return read(args);
      };
      h.engine_bring_note = ({ path, from: whereFrom, kept }) => ({
        noteFile: `${path}.from.toml`,
        came: `sha256:${"0".repeat(64)}`,
        hashedBy: "editor",
        asked: { whereFrom, kept },
      });
    },
    { loads: LOADS, record, from, changed },
  );
}

async function open(page: Page, changed = false) {
  await stubDesktop(page);
  await stubStudioEngine(page, { scenes: true });
  await stubGameFolder(page);
  await stubSources(page, changed);
  await detectStudioProject(page);
  await expect.poll(() => page.getByRole("img", { name: "The game", exact: true }).getAttribute("data-step")).toBe("0");
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.assets.show");
  });
  const dock = page.getByTestId("studio-assets");
  await dock.getByRole("group", { name: "What Assets shows" }).getByRole("button", { name: "Sources" }).click();
  return dock;
}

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

test("Sources lists every file by where it came from, flags the ones with no licence, and a picked file's card says its note", async ({
  workbench: page,
}) => {
  const dock = await open(page);
  const sources = dock.getByTestId("studio-sources");
  const which = sources.getByRole("group", { name: "Which files" });
  await expect(which.getByRole("button")).toHaveText(["Every file 8", "By hand 6", "By a service 1", "Brought in 1"]);
  const rows = sources.getByRole("listbox", { name: "Every asset and where it came from" }).getByRole("option");
  await expect(rows).toHaveCount(8);
  const slime = rows.filter({ hasText: "art/slime.png" });
  await expect(slime.locator("span").nth(1)).toHaveText("brought in");
  await expect(slime.locator("span").nth(2)).toHaveText("from a model pack from a friend");
  await expect(slime.locator("span").nth(3)).toHaveText("24 Nov 14:02");
  await expect(slime.locator("span").nth(4)).toHaveText("none given");
  const hero = rows.filter({ hasText: "art/hero.png" });
  await expect(hero.locator("span").nth(1)).toHaveText("stub");
  await expect(hero.locator("span").nth(2)).toHaveText("“a box”");
  await expect(rows.filter({ hasText: "demo.luau" }).locator("span").nth(4)).toHaveText("yours");

  // The engine's own flag (W1410): two have no licence; pressed, Sources shows those two.
  const flag = sources.getByRole("button", { name: "2 have no licence" });
  await flag.click();
  await expect(rows).toHaveCount(2);
  await flag.click();
  await which.getByRole("button", { name: "By hand 6" }).click();
  await expect(rows).toHaveCount(6);
  await which.getByRole("button", { name: "Every file 8" }).click();

  // Picked: the card says where it came from, by the engine's note.
  await hero.click();
  const card = page.locator('section[aria-label="Where it came from"]');
  await expect(card).toContainText("art/hero.png.from.toml");
  await expect(card).toContainText("Servicestub");
  await expect(card).toContainText("Modelbox-maker");
  await expect(card).toContainText("Asked“a box”");
  await expect(card).toContainText("Termsnone saved");
  await slime.click();
  await expect(card).toContainText("Madebrought in from a model pack from a friend");
  await expect(card).toContainText("Licencenone given");
  await expect(card).toContainText("Since thenas it came");
  await shots(page, "g5-sources");
});

test('a note written before the stub said "stub · no cost" is shown as it was written', async ({ workbench: page }) => {
  const dock = await open(page);
  // art/hero.png was kept by an editor that wrote the stub's cost as "0.00 · stub".
  await page.evaluate(() => {
    const read = window.__ipc.handlers.engine_read!;
    window.__ipc.handlers.engine_read = (args) => {
      const said = read(args);
      if (args.method !== "assets.from" || !String(args.params).includes("art/hero.png")) return said;
      const one = JSON.parse(said as string) as { note: Record<string, unknown> };
      return JSON.stringify({ ...one, note: { ...one.note, cost: "0.00 · stub" } });
    };
  });
  await dock.getByTestId("studio-sources").getByRole("option").filter({ hasText: "art/hero.png" }).click();
  await expect(page.locator('section[aria-label="Where it came from"]')).toContainText("Cost0.00 · stub");
});

test("a brought file changed since it came is said so, by the engine's hash", async ({ workbench: page }) => {
  const dock = await open(page, true);
  await dock.getByTestId("studio-sources").getByRole("option").filter({ hasText: "art/slime.png" }).click();
  await expect(page.locator('section[aria-label="Where it came from"]')).toContainText(
    "Since thenchanged since it came",
  );
});

test("Bring in writes the file's source note: brought, from where it was, when it came", async ({
  workbench: page,
}) => {
  await open(page);
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (
      await import(/* @vite-ignore */ path)
    ).executeAction("studio.assets.bringIn", {
      paths: ["/Users/someone/Desktop/slime_king.png"],
    });
  });
  await expect.poll(() => ipcCalls(page, "engine_bring_note")).toHaveLength(1);
  const [asked] = await ipcCalls(page, "engine_bring_note");
  expect(asked).toMatchObject({ path: "art/slime_king.png", from: "~/Desktop" });
  expect(String(asked!.kept)).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/);
});

test("Credits for export shows every file's source and licence before it is written, and Write puts it in the export", async ({
  workbench: page,
}) => {
  const dock = await open(page);
  await stubMake(page);
  const sources = dock.getByTestId("studio-sources");
  await sources.getByRole("button", { name: "Credits for export" }).click();
  const credits = page.getByRole("region", { name: "Credits for export" });
  await expect(credits.locator("pre")).toContainText("game.toml — made by hand for this game");
  await expect(credits.locator("pre")).toContainText(
    "art/slime.png — brought in from a model pack from a friend · no licence given",
  );
  expect(await page.evaluate(() => (window as unknown as { __made: unknown[] }).__made)).toEqual([]);
  await credits.getByRole("button", { name: "Write" }).click();
  await expect(credits.getByRole("status")).toHaveText(/^Written to .*\/export\/credits\.txt$/);
  const made = await page.evaluate(() => (window as unknown as { __made: Record<string, unknown>[] }).__made);
  expect(made).toEqual([{ cmd: "engine_credits_write", text: expect.stringContaining("game.toml — made by hand") }]);
  await shots(page, "g5-credits");
  // Closed, the table is the dock's width again (a picked file's note is the inspector's).
  await credits.getByRole("button", { name: "Close" }).click();
  await expect(credits).toHaveCount(0);
  await sources.locator('[data-path="demo.luau"]').click();
  await expect(page.getByRole("region", { name: "The note as it is written" })).toHaveCount(0);
});

test("Sources' table spans the dock, every column whole; a picked file's note is the inspector's, its text one press away", async ({
  workbench: page,
}) => {
  const dock = await open(page);
  const sources = dock.getByTestId("studio-sources");
  const list = sources.getByRole("listbox", { name: "Every asset and where it came from" });
  const rows = list.getByRole("option");
  const slime = rows.filter({ hasText: "art/slime.png" });
  await slime.click();
  // gen frame 4's table: the dock's whole width, every cell whole (no ellipsis), with a file picked.
  expect(Math.round((await list.boundingBox())!.width)).toBe(Math.round((await sources.boundingBox())!.width));
  for (const row of [slime, rows.filter({ hasText: "art/hero.png" })]) {
    const cut = await row.evaluate((el) =>
      [...el.querySelectorAll(":scope > span")]
        .filter((s) => s.scrollWidth > s.clientWidth + 1)
        .map((s) => s.textContent),
    );
    expect(cut).toEqual([]);
  }
  // The note lives in the inspector's "Where it came from"; its file opens with a press.
  const card = page.locator('section[aria-label="Where it came from"]');
  await expect(card.getByRole("button", { name: "art/slime.png.from.toml" })).toBeVisible();
  await card.getByRole("button", { name: "art/slime.png.from.toml" }).click();
  await expect(page.getByRole("tab", { name: "Code", exact: true })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: "Game", exact: true }).click();
  // Credits for export still stand beside the table, before they are written.
  await sources.getByRole("button", { name: "Credits for export" }).click();
  expect(Math.round((await list.boundingBox())!.width)).toBeLessThan(
    Math.round((await sources.boundingBox())!.width) - 300,
  );
});
