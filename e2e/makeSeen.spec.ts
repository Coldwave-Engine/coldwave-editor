/**
 * Gen frame 8 at 1442 by 862: the tries seen in the game. The picked thing names a picture no
 * one has made (an agent added it); Make asks the stub, and each try is drawn by its own copy of
 * the game with that try in place (the host's make_tries_seen, its pictures as the pinned engine
 * drew them), side by side over the game's picture. Pressing a picture picks its try, and Keep
 * puts it where the thing names it. The Like row shows its picture. Make's steps are actions an
 * agent runs too; a release build, with no stub, offers the ways to make it by hand (makeByHand.spec).
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { stubConnections, stubMake } from "./connectionsFixture";
import { expectMakeGeometry } from "./makeGeometry";
import { stubGameFolder } from "./libraryFixture";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

const SHOTS = process.env.GEN_SHOTS;

test.use({ viewport: { width: 1442, height: 862 } });

async function shots(page: Page, name: string) {
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await expectMakeGeometry(page);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png`, animations: "disabled" });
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

/** The game with the walker naming art/spitter.png, a picture not made yet; the walker picked. */
async function openGame(page: Page, { stub = true } = {}) {
  await stubDesktop(page);
  await stubStudioEngine(page, { scenes: true });
  await stubGameFolder(page);
  await stubConnections(page, { stub });
  await stubMake(page);
  await page.evaluate(() => {
    const h = window.__ipc.handlers;
    const entity = h.engine_entity!;
    h.engine_entity = (args) => {
      const parts = entity(args) as { component: string; fields: { name: string; value: unknown }[] }[];
      if (args.entity !== "e8.0") return parts;
      return parts.map((part) =>
        part.component === "Sprite"
          ? {
              ...part,
              fields: part.fields.map((f) =>
                f.name === "image" ? { ...f, value: { kind: "text", value: "art/spitter.png" } } : f,
              ),
            }
          : part,
      );
    };
  });
  await detectStudioProject(page);
  await expect.poll(() => page.getByRole("img", { name: "The game", exact: true }).getAttribute("data-step")).toBe("0");
  await run(page, "studio.selectEntity", "e8.0");
  await run(page, "studio.make.open", { kind: "sheets" });
  return page.getByTestId("studio-make");
}

test("each try is seen in its own copy of the game, side by side over the picture, and pressing one picks it", async ({
  workbench: page,
}) => {
  const make = await openGame(page);
  const ask = make.getByRole("group", { name: "The ask" });
  await expect(ask).toContainText("walker, picked in the game");
  await ask.getByLabel("What to make, in your words").fill("a spiky snail that spits");
  await ask.getByLabel("Like").selectOption("art/slime.png");
  // The Like row shows the picture it names.
  await expect(ask.getByTestId("make-like-thumb")).toBeVisible();
  await make.getByRole("button", { name: "Make 3 tries" }).click();

  const seen = page.getByRole("listbox", { name: "The tries, in the game" });
  await expect(seen.getByRole("option")).toHaveCount(3);
  await expect(seen.getByRole("option").nth(0)).toContainText("A · stub · try 1");
  await expect(seen.getByRole("img", { name: "B: the game with try 2" })).toBeVisible();
  const made = await page.evaluate(() => (window as unknown as { __made: Record<string, unknown>[] }).__made);
  expect(made.find((m) => m.cmd === "make_tries_seen")).toEqual({
    cmd: "make_tries_seen",
    path: "art/spitter.png",
    files: [
      "/fixtures/make/sheets/spitter-1.png",
      "/fixtures/make/sheets/spitter-2.png",
      "/fixtures/make/sheets/spitter-3.png",
    ],
  });
  // Side by side over the picture area, below the tools and beside the side ruler.
  const stage = await page.locator("[data-stage]").first().boundingBox();
  const boxes = await seen.getByRole("option").evaluateAll((all) => all.map((b) => b.getBoundingClientRect().toJSON()));
  expect(boxes[0].left).toBeLessThan(boxes[1].left);
  expect(boxes[1].left).toBeLessThan(boxes[2].left);
  const area = (await seen.boundingBox())!;
  expect(Math.abs(boxes[0].height - area.height)).toBeLessThan(2);
  expect(Math.abs(boxes[2].right - boxes[0].left - area.width)).toBeLessThan(2);
  expect(area.y).toBeGreaterThan(stage!.y);
  expect(Math.abs(area.y + area.height - stage!.y - stage!.height)).toBeLessThan(2);
  expect(Math.abs(area.x + area.width - stage!.x - stage!.width)).toBeLessThan(2);
  await expect(make).toContainText("each seen in the game");

  // Pressing B's picture picks B: its card and its picture are marked.
  await seen.getByRole("option").nth(1).click();
  await expect(seen.getByRole("option").nth(1)).toHaveAttribute("aria-selected", "true");
  const cards = make.getByRole("listbox", { name: "Tries, side by side" }).getByRole("option");
  await expect(cards.nth(1)).toHaveAttribute("aria-selected", "true");
  await shots(page, "g8-seen");
  await make.getByRole("button", { name: "Keep B" }).click();
  // It goes where the walker names its picture, as it was seen.
  await expect(make.getByRole("status")).toHaveText("B kept as art/spitter.png, on trial");
  await expect(seen).toHaveCount(0);
  expect(await ipcCalls(page, "engine_files_step")).toEqual([
    { paths: ["art/spitter.png", "art/spitter.png.from.toml"] },
  ]);
});

test("each column moves: its pictures shown in turn at the game's rate, and the picked one live until Not these, leaving Make or Keep", async ({
  workbench: page,
}) => {
  const make = await openGame(page);
  await make.getByRole("group", { name: "The ask" }).getByLabel("What to make, in your words").fill("a spiky snail");
  await make.getByRole("button", { name: "Make 3 tries" }).click();
  const seen = page.getByRole("listbox", { name: "The tries, in the game" });
  const a = seen.getByRole("option").nth(0);
  // Six pictures a try, each shown for four of the game's steps (1/15 s): the column moves.
  const turns = new Set<string>();
  const sources = new Set<string>();
  await expect
    .poll(
      async () => {
        turns.add((await a.getAttribute("data-turn")) ?? "");
        sources.add((await a.locator("img").getAttribute("src")) ?? "");
        return turns.size;
      },
      { intervals: [30] },
    )
    .toBeGreaterThanOrEqual(3);
  expect(sources.size).toBeGreaterThanOrEqual(2);
  const served = () => page.evaluate(() => (window as unknown as { __live: { served: number | null } }).__live.served);
  const calls = async (cmd: string) =>
    (await page.evaluate(() => (window as unknown as { __made: Record<string, unknown>[] }).__made)).filter(
      (m) => m.cmd === cmd,
    );

  // Pressed, B is live: its own copy follows the game as it plays.
  const b = seen.getByRole("option").nth(1);
  await b.click();
  await expect(b).toContainText("live");
  await expect(b).toHaveAttribute("data-live", "");
  expect(await calls("make_seen_live")).toEqual([
    { cmd: "make_seen_live", file: "/fixtures/make/sheets/spitter-2.png" },
  ]);
  expect(await served()).toBe(1);
  const before = await b.locator("img").getAttribute("src");
  for (let i = 0; i < 4; i++) await run(page, "studio.game.step");
  await expect.poll(() => b.locator("img").getAttribute("src")).not.toBe(before);
  await shots(page, "g8-live");

  // Not these: the live copy ends.
  await make.getByRole("button", { name: "Not these" }).click();
  expect(await calls("make_seen_stop")).toHaveLength(1);
  expect(await served()).toBeNull();

  // Leaving Make: the live copy ends.
  await make.getByRole("button", { name: "Make 3 tries" }).click();
  await seen.getByRole("option").nth(2).click();
  await expect.poll(served).toBe(2);
  await page
    .getByTestId("studio-assets")
    .getByRole("group", { name: "What Assets shows" })
    .getByRole("button", { name: "Files" })
    .click();
  await expect(seen).toHaveCount(0);
  await expect.poll(async () => (await calls("make_seen_stop")).length).toBe(2);
  expect(await served()).toBeNull();

  // Back in Make the tries are still there; Keep: the try is the game's own, its live copy ends.
  await run(page, "studio.make.open", { kind: "sheets" });
  await seen.getByRole("option").nth(0).click();
  await expect.poll(served).toBe(0);
  await make.getByRole("button", { name: "Keep A" }).click();
  await expect(make.getByRole("status")).toHaveText("A kept as art/spitter.png, on trial");
  expect(await served()).toBeNull();
});

test("Make's steps are actions: asked, picked, kept and the credits shown, as an agent runs them", async ({
  workbench: page,
}) => {
  const make = await openGame(page);
  await run(page, "studio.make.ask", { kind: "sheets", words: "a spiky snail that spits", tries: 2 });
  const cards = make.getByRole("listbox", { name: "Tries, side by side" }).getByRole("option");
  await expect(cards).toHaveCount(2);
  await run(page, "studio.make.keep", { letter: "B" });
  await expect(make.getByRole("status")).toHaveText("B kept as art/spitter.png, on trial");
  const made = await page.evaluate(() => (window as unknown as { __made: Record<string, unknown>[] }).__made);
  expect(made.find((m) => m.cmd === "make_tries")).toEqual({ cmd: "make_tries", kind: "sheets", seeds: [0, 1] });
  expect(made.find((m) => m.cmd === "make_keep")).toMatchObject({
    from: "/fixtures/make/sheets/spitter-2.png",
    path: "art/spitter.png",
    note: { service: "stub", asked: "a spiky snail that spits", try: 2, seed: 1 },
  });
  expect((await ipcCalls(page, "engine_step_what")).map((a) => a.what)).toEqual(["made"]);
  await run(page, "studio.make.credits");
  await expect(page.getByRole("region", { name: "Credits for export" })).toContainText("art/slime.png — brought in");
});

test("returning to Make preserves the tries and their picked column without making them again", async ({
  workbench: page,
}) => {
  const make = await openGame(page);
  await make.getByLabel("What to make, in your words").fill("a spiky snail");
  await make.getByRole("button", { name: "Make 3 tries" }).click();
  const seen = page.getByRole("listbox", { name: "The tries, in the game" });
  const columns = seen.getByRole("option");
  const cards = make.getByRole("listbox", { name: "Tries, side by side" }).getByRole("option");
  await expect(columns).toHaveCount(3);
  const labels = ["Astub · try 1seed 0", "Bstub · try 2seed 1", "Cstub · try 3seed 2"];
  await expect(cards).toContainText(labels);
  await columns.nth(2).click();
  await expect(columns.nth(2)).toHaveAttribute("data-live", "");
  await page.getByTestId("studio-assets").getByRole("button", { name: "Files", exact: true }).click();
  await expect(seen).toHaveCount(0);
  await expect.poll(async () => (await ipcCalls(page, "make_seen_stop")).length).toBe(1);
  await run(page, "studio.make.open", { kind: "sheets" });
  await expect(columns).toHaveCount(3);
  await expect(cards).toContainText(labels);
  await expect(cards.nth(2)).toHaveAttribute("aria-selected", "true");
  await expect(columns.nth(2)).toHaveAttribute("aria-selected", "true");
  await expect(columns.nth(2)).not.toHaveAttribute("data-live", "");
  await expect(make.getByRole("button", { name: "Keep C" })).toBeEnabled();
  expect(await ipcCalls(page, "make_tries")).toHaveLength(1);
  expect(await ipcCalls(page, "make_tries_seen")).toHaveLength(1);
  await shots(page, "g11-tries-returned");
  await columns.nth(2).click();
  await expect(columns.nth(2)).toHaveAttribute("data-live", "");
  await make.getByRole("button", { name: "Not these" }).click();
  await expect(seen).toHaveCount(0);
  expect(await ipcCalls(page, "make_keep")).toEqual([]);
});

test("a release build has no stub: Make offers the ways to make it by hand, and no service", async ({
  workbench: page,
}) => {
  const make = await openGame(page, { stub: false });
  // The real services make sheets, but they are off: none is offered, and nothing can be asked.
  await expect(make.getByRole("radio")).toHaveCount(0);
  await expect(make.getByRole("button", { name: /Make \d tries/ })).toHaveCount(0);
  const ways = make.getByTestId("make-by-hand").getByRole("group", { name: "By hand" });
  await expect(ways.getByRole("button", { name: "Choose a file" })).toBeEnabled();
  await expect(ways.getByRole("button", { name: "Draw it here" })).toBeEnabled();
  expect(await ipcCalls(page, "make_tries")).toEqual([]);
});
