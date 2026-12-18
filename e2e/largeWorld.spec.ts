/**
 * A game of ninety thousand things in the editor: it opens with its picture, its things are
 * listed by kind with their counts and only the rows in view are in the page, and it plays at
 * the rate its pictures are sent. The stubbed engine answers as the pinned one does:
 * `world.query` with a `total` and at most `limit` rows, each thing's parts with the list
 * (`world.entities` with `parts`), and the world's revision in a line (`world.revision`).
 *
 * The city this stands for opened to an empty Game view on 3 Dec 2026: the editor asked the
 * engine about every nameless thing, one request each (69,794), and the picture and Play
 * waited behind them. Held here: the picture within three seconds of opening; what the things
 * are made of read from the list itself, with no request for one thing; the tree's rows in the
 * page under two hundred; where a thing stands asked for the rows in view; nine in ten of the
 * pictures sent shown while the game plays (`recordedPlay.ts`, as `previewPace`); and, while it
 * plays with nothing made or named, the whole list never read again: the revision is asked.
 */
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { fault, playRecording, type Run } from "./recordedPlay";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

test.setTimeout(120_000);
test.use({ viewport: { width: 1442, height: 862 } });

/** Set to a folder to save pictures there. */
const SHOTS = process.env.STUDIO_SHOTS;
const MADE = 90_000;
const CARS = 1_000;
/** Of the nameless things every third is a note, the rest are solids. */
const NOTES = Math.floor((MADE - 1) / 3) - Math.floor((CARS - 1) / 3);
const SOLIDS = MADE - CARS - NOTES;
/** The picture, from the moment the game is opened. */
const PICTURE_WITHIN_MS = 3000;

/** The stubbed game with ninety thousand things more, as a script would have made them. */
async function openLargeGame(page: Page) {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate(
    ({ made, cars }) => {
      const h = window.__ipc.handlers;
      const [listed, entity, read] = [h.engine_entities!, h.engine_entity!, h.engine_read!];
      type Values = { component: string; fields: { name: string; value: { kind: string; value: unknown } }[] }[];
      const partsOf = (i: number) => ["Transform", "Rect", i < cars ? "Player" : i % 3 === 0 ? "Note" : "Solid"];
      const things = Array.from({ length: made }, (_, i) => ({
        id: `e${1000 + i}.0`,
        name: i < cars ? `car_${i + 1}` : null,
        parent: null,
        file: null,
        line: null,
        placed: null,
        parts: partsOf(i),
      }));
      const at = new Map(things.map((thing, i) => [thing.id, i]));
      // The game's own few things, by their parts, as the stubbed engine has them.
      const own = (listed({}) as { id: string; name: string | null }[]).map((thing) => ({
        ...thing,
        parts: (entity({ entity: thing.id }) as Values).map((c) => c.component),
      }));
      h.engine_entities = () => [...own, ...things];
      h.engine_entity = (args) => {
        const i = at.get(args.entity as string);
        if (i === undefined) return entity(args);
        const number = (name: string, value: number) => ({ name, value: { kind: "number", value } });
        return partsOf(i).map((component) => ({
          component,
          fields: component === "Transform" ? [number("x", i % 960), number("y", 7)] : [],
        }));
      };
      h.engine_read = (args) => {
        // Nothing is made, removed or named while it plays: the revision stays.
        if (args.method === "world.revision")
          return JSON.stringify({ step: window.__studio.step, revision: "00000000000000a1", count: own.length + made });
        if (args.method !== "world.query") return read(args);
        const asked = JSON.parse((args.params as string) || "{}") as {
          with?: string[];
          without?: string[];
          limit?: number;
        };
        const fits = (parts: string[]) =>
          (asked.with ?? []).every((part) => parts.includes(part)) &&
          !(asked.without ?? []).some((part) => parts.includes(part));
        const found = own.filter((thing) => fits(thing.parts)).map(({ id, name }) => ({ id, name, components: {} }));
        for (const [i, thing] of things.entries())
          if (fits(partsOf(i))) found.push({ id: thing.id, name: thing.name, components: {} });
        return JSON.stringify({
          step: window.__studio.step,
          total: found.length,
          entities: found.slice(0, asked.limit ?? 100),
        });
      };
    },
    { made: MADE, cars: CARS },
  );
  const began = Date.now();
  await detectStudioProject(page);
  return began;
}

const tree = (page: Page) => page.getByRole("listbox", { name: "Things" });
const act = (page: Page, id: string, arg?: unknown) =>
  page.evaluate(
    async ([id, arg]) => {
      const path = "/src/platform/actions.ts";
      await (await import(/* @vite-ignore */ path)).executeAction(id, arg);
    },
    [id, arg] as const,
  );

test("a game of ninety thousand things opens with its picture, lists them by kind in a few rows, and plays at its rate", async ({
  workbench: page,
}) => {
  const began = await openLargeGame(page);
  // The picture, within three seconds of opening.
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const path = "/src/features/studio/frames.ts";
          return ((await import(/* @vite-ignore */ path)) as typeof import("../src/features/studio/frames")).feedStats()
            .drawn;
        }),
      { timeout: PICTURE_WITHIN_MS },
    )
    .toBeGreaterThan(0);
  const pictureAfter = Date.now() - began;
  expect(pictureAfter).toBeLessThan(PICTURE_WITHIN_MS);

  // Every thing is listed, in groups with their counts.
  await expect(tree(page).locator('[data-group="part:Solid"]')).toHaveCount(0);
  await expect(tree(page).locator("[data-kind]").first()).toBeVisible();
  const kinds = await tree(page)
    .locator("[data-kind]")
    .evaluateAll((els) => els.map((el) => el.getAttribute("data-kind")));
  for (const kind of kinds) await act(page, "studio.things.expand", `kind:${kind}`);
  await expect(tree(page).locator('[data-group="part:Solid"]')).toContainText(String(SOLIDS));
  await expect(tree(page).locator('[data-group="part:Note"]')).toContainText(String(NOTES));
  await expect(tree(page).locator('[data-group="name:car"]')).toContainText(String(CARS));

  // What the things are made of came with the list: no request by the part nor for one thing, the list once.
  const queries = (await ipcCalls(page, "engine_read")).filter((c) => c.method === "world.query");
  expect(queries.length).toBeLessThan(5);
  expect(await ipcCalls(page, "engine_entity")).toHaveLength(0);
  expect(await ipcCalls(page, "engine_entities_paged")).toHaveLength(1);

  // An open group of sixty thousand has the rows in view in the page, and the tree under two hundred.
  await act(page, "studio.things.expand", "part:Solid");
  const members = tree(page).locator('[data-members="part:Solid"]');
  await expect(members.locator("[data-thing]").first()).toBeVisible();
  expect(await members.locator("[data-thing]").count()).toBeLessThanOrEqual(12);
  expect(await tree(page).locator("button").count()).toBeLessThan(200);
  // Where its things stand is asked for those rows, and said on them.
  await expect(members.locator("[data-thing]").first()).toHaveText(/^1 · \d+, 7$/);
  const placed = (await ipcCalls(page, "engine_entity")).length;
  expect(placed).toBeGreaterThan(0);
  expect(placed).toBeLessThanOrEqual(12);
  // Scrolled to its end, the last of them is a row, and still only a few are.
  await members.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
  await expect(members.locator("[data-thing]").last()).toHaveText(new RegExp(`^${SOLIDS} · \\d+, 7$`));
  expect(await members.locator("[data-thing]").count()).toBeLessThanOrEqual(12);
  expect((await ipcCalls(page, "engine_entity")).length).toBeLessThanOrEqual(placed + 24);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/large-world.png`, animations: "disabled" });

  // It plays: nine in ten of the pictures sent are shown, with the world beside them.
  await page.getByRole("toolbar", { name: "Game" }).getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__studio.playing)).toBe(true);
  const faults: string[] = [];
  let held: Run | null = null;
  for (let run = 0; run < 3 && !held; run++) {
    const measured = await playRecording(page, 3);
    const why = fault(measured);
    if (why) faults.push(why);
    else held = measured;
  }
  expect(held, faults.join("; ")).not.toBeNull();
  // Played, the world's revision was asked and it held: the whole list was never read again,
  // the things never counted nor asked about one by one.
  const reads = await ipcCalls(page, "engine_read");
  expect(reads.filter((c) => c.method === "world.revision").length).toBeGreaterThan(1);
  expect(reads.filter((c) => c.params === '{"limit":0}')).toHaveLength(0);
  expect(await ipcCalls(page, "engine_entities_paged")).toHaveLength(1);
  expect((await ipcCalls(page, "engine_entity")).length).toBeLessThanOrEqual(placed + 24);
  console.log(`large world: picture ${pictureAfter} ms after opening; ${held!.drawn} of ${held!.sent} pictures shown`);
});

test("while the engine makes a game's first picture the Game view says so, and the game is not called empty before its things have come", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  // The first picture takes the engine seconds (seventeen, for the city on a busy machine): here
  // until the test has read the line, not three seconds by a clock the line's own could miss.
  await page.evaluate(() => {
    const h = window.__ipc.handlers;
    const capture = h.engine_capture!;
    let made: Promise<void> | null = null;
    // Whoever asks meanwhile waits for it too: the engine answers one command at a time.
    h.engine_capture = async (args) => {
      await (made ??= new Promise((done) => Object.assign(window, { __firstPicture: done })));
      return capture(args);
    };
  });
  // Not waited for: opening the game ends when its picture has come.
  const opening = detectStudioProject(page);
  const line = page.getByTestId("studio-first-picture");
  await expect(line).toContainText("Drawing the first picture");
  await expect(line).toContainText(/shaders and models · [2-9] s/);
  // Its things were asked for and have not come: neither the tree nor the scene says there are none.
  await expect(tree(page)).toContainText("Reading the game's things");
  await expect(page.getByTestId("studio-empty")).toHaveCount(0);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/first-picture.png`, animations: "disabled" });
  // The picture comes: the line goes, and the things are listed.
  await page.evaluate(() => (window as unknown as { __firstPicture: () => void }).__firstPicture());
  await opening;
  await expect(line).toHaveCount(0);
  await expect(tree(page).locator("[data-thing]").first()).toBeVisible();
  await expect(tree(page)).not.toContainText("Reading the game's things");
});

test("the Game view says how many of the game's pipelines are built while the first picture waits for them", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  // The engine builds forty pipelines at each start, one more each time it is asked (every tenth of a second).
  await page.evaluate(() => {
    const h = window.__ipc.handlers;
    const [read, start] = [h.engine_read!, h.engine_start!];
    let ready = 0;
    h.engine_start = (args) => {
      ready = 0;
      return start(args);
    };
    h.engine_read = (args) => {
      if (args.method !== "game.warm") return read(args);
      ready = Math.min(40, ready + 1);
      return JSON.stringify({ ready, of: 40 });
    };
  });
  const opening = detectStudioProject(page);
  const line = page.getByTestId("studio-first-picture");
  await expect(line).toContainText("Drawing the first picture");
  await expect(line).toContainText(/Building this game's pipelines: \d+ of 40/);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/first-picture-pipelines.png`, animations: "disabled" });
  // Every one built, the picture is asked and comes: the line goes.
  await opening;
  await expect(line).toHaveCount(0);
  const warm = (await ipcCalls(page, "engine_read")).filter((c) => c.method === "game.warm");
  expect(warm.length).toBeGreaterThanOrEqual(40);
  const captures = await ipcCalls(page, "engine_capture");
  expect(captures.length).toBeGreaterThan(0);
});

test("ten thousand things of one kind, each with a name of its own: the open kind puts the rows in view in the page, and scrolls to its last", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate((made) => {
    const h = window.__ipc.handlers;
    const [listed, entity] = [h.engine_entities!, h.engine_entity!];
    type Values = { component: string }[];
    // Names that end in letters: no numbered series folds them into one row.
    const letters = (i: number) => i.toString(26).replace(/\d/g, (d) => "qrstuvwxyz"[Number(d)]!);
    const own = (listed({}) as { id: string; name: string | null }[]).map((thing) => ({
      ...thing,
      parts: (entity({ entity: thing.id }) as Values).map((c) => c.component),
    }));
    const things = Array.from({ length: made }, (_, i) => ({
      id: `e${1000 + i}.0`,
      name: `block_${letters(i)}`,
      parent: null,
      file: null,
      line: null,
      placed: null,
      parts: ["Transform", "Rect"],
    }));
    h.engine_entities = () => [...own, ...things];
  }, 10_000);
  await detectStudioProject(page);
  await expect(tree(page).locator('[data-kind="Rect"]')).toBeVisible();
  await act(page, "studio.things.expand", "kind:Rect");
  await expect(tree(page).locator('[data-thing="e1000.0"]')).toBeVisible();
  // Of ten thousand rows, those in view and a few more: 10,000 before the tree was windowed.
  expect(await tree(page).locator("[data-thing]").count()).toBeLessThan(100);
  await tree(page).evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
  await expect(tree(page).locator('[data-thing="e10999.0"]')).toBeVisible();
  expect(await tree(page).locator("[data-thing]").count()).toBeLessThan(100);
});
