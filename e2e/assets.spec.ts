/**
 * The assets opened large in the dock, built to the published frame (Make's "Assets, opened
 * large") at its size, 1442 by 862: folders and kinds, every file drawn as what it is, found by
 * what uses it, a file in the inspector with what uses it and where, files brought in and
 * taken out again, and a picture dragged into the game. With STUDIO_SHOTS set, pictures of it.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { stubGameFolder } from "./libraryFixture";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

const SHOTS = process.env.STUDIO_SHOTS;

test.use({ viewport: { width: 1442, height: 862 } });

async function theme(page: Page, theme: "dark" | "light") {
  await page.evaluate(async (theme) => {
    const path = "/src/workbench/theme.ts";
    (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
  }, theme);
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
}

async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const mode of ["dark", "light"] as const) {
    await theme(page, mode);
    await page.screenshot({ path: `${SHOTS}/${name}-${mode}.png`, animations: "disabled" });
  }
  await theme(page, "dark");
}

async function run(page: Page, id: string, arg?: unknown) {
  await page.evaluate(
    async ({ id, arg }) => {
      const path = "/src/platform/actions.ts";
      await (await import(/* @vite-ignore */ path)).executeAction(id, arg);
    },
    { id, arg },
  );
}

/** The game up with its folder, and Assets opened in the dock: the parts each test reads. */
async function openAssets(page: Page) {
  await stubDesktop(page);
  await stubStudioEngine(page, { scenes: true });
  await stubGameFolder(page);
  await detectStudioProject(page);
  const picture = page.getByRole("img", { name: "The game", exact: true });
  await expect.poll(() => picture.getAttribute("data-step")).toBe("0");
  const before = (await page.getByTestId("studio-surface").locator("[data-stage]").boundingBox())!;
  // Assets, in the dock line, opens the browser under the game.
  const foot = page.locator("footer").filter({ has: page.getByRole("toolbar", { name: "Game" }) });
  const tab = foot.getByRole("button", { name: "Assets", exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute("aria-expanded", "true");
  const dock = page.getByTestId("studio-assets");
  await expect(dock).toBeVisible();
  const left = page.getByRole("region", { name: "Things" });
  const places = dock.getByRole("tree", { name: "Folders and kinds" });
  const place = (name: string) => places.getByRole("treeitem").filter({ hasText: new RegExp(`^${name}\\d+$`) });
  const files = dock.getByRole("listbox", { name: "Files" });
  const tile = (path: string) => files.locator(`[data-asset="${path}"]`);
  const card = page.getByTestId("studio-asset-card");
  const find = dock.getByRole("searchbox", { name: "Find a file" });
  return { picture, before, tab, dock, left, place, files, tile, card, find };
}

test("Assets opens under the game, no export is a file of the game, and the folders and kinds say what they hold", async ({
  workbench: page,
}) => {
  const { before, dock, left, place } = await openAssets(page);
  // The picture is shorter for the browser under it.
  const after = (await page.getByTestId("studio-surface").locator("[data-stage]").boundingBox())!;
  expect(after.height).toBeLessThan(before.height - 100);
  await expect(dock.locator("[class*=head]").first()).toContainText(/\/\s*every file\s*11/);
  // The engine's exports are copies, never the game's files: no export folder, no copy anywhere.
  await expect(dock).not.toContainText("export");
  await left.getByRole("tab", { name: "Assets", exact: true }).click();
  await expect(left.getByText("hero.png").first()).toBeVisible();
  await expect(left).not.toContainText("export");
  await left.getByRole("tab", { name: "Things", exact: true }).click();

  // The folders with how many files each holds, the kinds, and what nothing uses.
  await expect(place("art")).toContainText("4");
  await expect(place("sounds")).toContainText("2");
  for (const [kind, count] of [
    ["Sheets", "2"],
    ["Pictures", "2"],
    ["Tilesets", "1"],
    ["Sounds", "2"],
    ["Fonts", "0"],
    ["Scenes", "2"],
    ["Scripts", "1"],
    ["Not used", "2"],
  ] as const)
    await expect(place(kind)).toHaveText(`${kind}${count}`);
});

test("every file of the game is drawn as what it is, the last changed first, and found by what uses it", async ({
  workbench: page,
}) => {
  const { files, tile, find } = await openAssets(page);
  // Every file drawn as what it is, the last changed first, with a word or two under it.
  await expect(files.getByRole("option").first()).toHaveAttribute("data-asset", "demo.luau");
  await expect(tile("demo.luau")).toContainText("3 lines");
  await expect(tile("demo.luau").locator("pre")).toContainText("local speed = 220");
  await expect(tile("art/tiles.png")).toContainText("24 of 16 × 16");
  await expect(tile("art/hero.png")).toContainText("6 of 12 × 17");
  await expect(tile("art/slime.png")).toContainText("4 of 14 × 8");
  await expect(tile("walker.png")).toContainText("960 × 540");
  await expect(tile("sounds/coin.wav")).toContainText(/^coin\.wav0\.24 s · \d KB$/);
  await expect(tile("sounds/coin.wav").locator("rect")).toHaveCount(34);
  await expect(tile("demo.toml")).toContainText(/\d+ things/);

  // Found by what uses it: the floor uses the tileset.
  await find.fill("floor");
  await expect(files.getByRole("option")).toHaveCount(1);
  await expect(files.getByRole("option")).toHaveAttribute("data-asset", "art/tiles.png");
});

test("a file picked is the inspector's: what it is, what uses it and where; a sheet with its frames", async ({
  workbench: page,
}) => {
  const { tile, card, find } = await openAssets(page);
  // Picked, the inspector is the file's: what it is, what uses it and where, its size and when.
  await tile("art/tiles.png").click();
  await expect(tile("art/tiles.png")).toHaveAttribute("aria-selected", "true");
  await expect(card.locator("header")).toContainText("tiles.png");
  await expect(card.locator("header")).toContainText("art · 96 × 64 · 1 KB");
  // Its head has the "⋯" of make frame 3: the file's own menu, as its tile's.
  const more = card.locator("header").getByRole("button", { name: "More" });
  expect(Math.round((await more.boundingBox())!.x + (await more.boundingBox())!.width)).toBe(1434);
  await more.click();
  await expect(page.getByRole("menuitem", { name: "Where it is named" })).toBeVisible();
  await page.keyboard.press("Escape");
  const uses = card.getByRole("region", { name: "Used by" });
  await expect(uses).toContainText("1 thing");
  await expect(uses).toContainText("floorbridge.toml:11");
  // What it adds to the download, as the engine counts the export.
  await expect(card.getByRole("region", { name: "File" })).toContainText(/Ships1 KB of \d+ KB/);
  await expect(card.getByRole("region", { name: "File" })).toContainText("Changed21 Nov 12:00");
  await find.fill("");

  // A sheet: its frames, as the scene cuts it, or found by the gaps between them.
  await tile("art/hero.png").click();
  const sheet = card.getByRole("region", { name: "Sheet" });
  await expect(sheet).toContainText("6 cells, as the scene cuts it");
  await expect(sheet).toContainText("CellW12H17");
  await expect(sheet).toContainText("Across6down1");
  await expect(card.getByRole("region", { name: "Used by" })).toContainText("herodemo.toml:12");
  await tile("art/slime.png").click();
  await expect(card.locator("header")).toContainText("art · 62 × 8 · 412 bytes");
  await expect(card.getByRole("region", { name: "File" })).toContainText(/Ships412 bytes of \d+ KB/);
  await expect(sheet).toContainText("4 frames, found by the gaps");
  await expect(sheet).toContainText("Across4down1");
  await expect(sheet.locator("canvas")).toHaveCount(4);
  await expect(card.getByRole("region", { name: "Used by" })).toContainText("1 clip");
  await expect(card.getByRole("region", { name: "Used by" })).toContainText("clip hopgame.toml:7");
  // Loop is on, as the frame draws it (make frame 3).
  await expect(page.getByTestId("studio-loop")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("studio-loop")).toBeEnabled();
  await shots(page, "assets");
});

test("what nothing uses, the order by name and the list", async ({ workbench: page }) => {
  const { dock, files, place } = await openAssets(page);
  // What nothing uses; the order by name; the list.
  await place("Not used").click();
  await expect(files.getByRole("option")).toHaveCount(2);
  // The order's menu: four rows, each drawn once (none said to share a key with another).
  const sameKey: string[] = [];
  page.on("console", (m) => /two children with the same key/i.test(m.text()) && sameKey.push(m.text()));
  await dock.getByRole("button", { name: "Last changed" }).click();
  await expect(page.getByRole("menu").getByRole("menuitemcheckbox")).toHaveText([
    "Last changed",
    "Name",
    "Kind",
    "Size",
  ]);
  expect(sameKey).toEqual([]);
  await page.getByRole("menu").getByRole("menuitemcheckbox", { name: "Name" }).click();
  await expect(files.getByRole("option").first()).toHaveAttribute("data-asset", "art/glow.png");
  await dock.getByRole("button", { name: "A list", exact: true }).click();
  await expect(dock.getByRole("listbox", { name: "Files" }).getByRole("option").first()).toContainText("art/glow.png");
  await dock.getByRole("button", { name: "Pictures", exact: true }).click();
  await place("acme-api").click();
});

test("a file brought in from outside is copied where its kind lives, said and picked, and Undo takes it out", async ({
  workbench: page,
}) => {
  const { dock, tile, card } = await openAssets(page);
  // A file brought in from outside is copied where its kind lives, said, picked; Undo takes it out.
  await run(page, "studio.assets.bringIn", { paths: ["/Users/someone/Desktop/slime_king.png"] });
  // Its frames are found by the gaps between them, and said.
  await expect(dock.getByRole("status")).toHaveText(
    "slime_king.png came in from the desktop: copied to art/, 4 frames of 14 × 8 found",
  );
  await expect(tile("art/slime_king.png")).toContainText("new · not used");
  await expect(card.locator("header")).toContainText("slime_king.png");
  await shots(page, "assets-came");
  await dock.getByRole("button", { name: "Undo" }).click();
  await expect(tile("art/slime_king.png")).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __studioCopied: string[] }).__studioCopied)).toEqual([
    "/Users/someone/Desktop/slime_king.png -> art/slime_king.png",
    "deleted art/slime_king.png",
  ]);
});

test("one action brings a file in from the dock and from the left column, and Undo takes each out", async ({
  workbench: page,
}) => {
  const { dock, left, tile } = await openAssets(page);
  // One action brings a file in, from the dock's button and from the left column's + on Assets,
  // and each time Undo takes it out. A name the game already has is left as it is, and said.
  await page.evaluate(() => {
    const path = "/src/platform/actions.ts";
    void import(/* @vite-ignore */ path).then(({ onActionExecuted }) => {
      const seen: string[] = [];
      (window as unknown as { __ran: string[] }).__ran = seen;
      onActionExecuted((id: string) => seen.push(id));
    });
    window.__ipc.handlers["plugin:dialog|open"] = () => [
      "/Users/someone/Desktop/bat.png",
      "/Users/someone/art/hero.png",
    ];
  });
  const ran = () => page.evaluate(() => (window as unknown as { __ran: string[] }).__ran ?? []);
  await dock.getByRole("button", { name: "Bring a file in" }).click();
  await expect(dock.getByRole("status")).toHaveText(
    "bat.png came in from the desktop: copied to art/, 4 frames of 14 × 8 found. Already in the game, left as it is: art/hero.png",
  );
  await dock.getByRole("button", { name: "Undo" }).click();
  await expect(tile("art/bat.png")).toHaveCount(0);
  await left.getByRole("tab", { name: "Assets", exact: true }).click();
  await left.getByTestId("studio-add").click();
  await expect(dock.getByRole("status")).toContainText("bat.png came in from the desktop");
  await dock.getByRole("button", { name: "Undo" }).click();
  await expect(tile("art/bat.png")).toHaveCount(0);
  expect((await ran()).filter((id) => id.startsWith("studio.assets."))).toEqual([
    "studio.assets.bringIn",
    "studio.assets.undoBringIn",
    "studio.assets.bringIn",
    "studio.assets.undoBringIn",
  ]);
  await left.getByRole("tab", { name: "Things", exact: true }).click();
});

test("a picture dragged into the game becomes a thing where it is let go, is picked and takes the inspector back from a file", async ({
  workbench: page,
}) => {
  const { picture, tab, dock, tile, card } = await openAssets(page);
  // The engine makes the thing as the host's add answers it: listed, with its picture.
  await page.evaluate(() => {
    const h = window.__ipc.handlers;
    const made: { id: string; name: string }[] = [];
    const listed = h.engine_entities!;
    h.engine_entities = (args) => [...(listed(args) as { id: string; name: string | null }[]), ...made];
    h.engine_add_thing = ({ stem }) => {
      made.push({ id: `e${70 + made.length}.0`, name: stem as string });
      return { step: 5 + made.length, name: stem as string, live: true };
    };
  });
  // A file picked first: its card is the inspector's until a thing is picked.
  await tile("art/tiles.png").click();
  await expect(card).toBeVisible();
  // A picture dragged into the game becomes a thing where it is let go.
  const box = (await picture.boundingBox())!;
  // Over the game it is drawn where it would go, named, with what it is over and where.
  await tile("art/hero.png").hover();
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 8 });
  await page.mouse.move(box.x + box.width / 2 + 4, box.y + box.height / 2, { steps: 2 });
  await expect(page.getByTestId("studio-drop-says")).toHaveText(/^a new thing · (on \w+ · )?x \d+ y \d+$/);
  // A sheet's sprite shows one cell: the ghost is the first frame, 12 by 17, at its size in the game.
  const ghost = (await page.locator("[class*=_ghost_]").first().boundingBox())!;
  expect(Math.abs(ghost.width / ghost.height - 12 / 17)).toBeLessThan(0.03);
  await shots(page, "assets-drag");
  await page.mouse.up();
  await expect
    .poll(async () => (await ipcCalls(page, "engine_add_thing")).at(-1))
    .toMatchObject({ scene: "demo.toml", stem: "hero", image: "art/hero.png" });

  // The new thing is picked and takes the inspector back from the file's card (the last pick
  // wins); Assets again shuts the browser.
  await expect(card).toHaveCount(0);
  await expect(page.locator('[data-toolwindow="studio.inspector"] header')).toContainText("hero");
  await tab.click();
  await expect(dock).toHaveCount(0);
});
