/**
 * The Things tree, from what the engine says of each thing: a thing under another (its
 * `Parent`) sits under that one's row, and a row goes to where its thing is written (a file of
 * the game and a line). The stubbed engine lists its things as the pinned engine does: each
 * with `parent` (a name), `file` and `line`, none of the last two for a thing a script made.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine, testLineSettled } from "./studioFixture";

test.setTimeout(60_000);
test.use({ viewport: { width: 1442, height: 862 } });

/** Set to a folder to save pictures there, dark and light. */
const SHOTS = process.env.STUDIO_SHOTS;

async function openGame(page: Page) {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate(() => {
    const h = window.__ipc.handlers;
    const listed = h.engine_entities!;
    // A car with a wheel and a lamp on the wheel, written in the scene; a spark a script made on the car.
    h.engine_entities = (args) => [
      ...(listed(args) as { id: string; name: string | null }[]).map((thing, i) => ({
        ...thing,
        parent: null,
        file: thing.name ? "demo.toml" : null,
        line: thing.name ? 3 + i * 3 : null,
      })),
      { id: "e40.0", name: "car", parent: null, file: "demo.toml", line: 40 },
      { id: "e41.0", name: "wheel", parent: "car", file: "demo.toml", line: 46 },
      { id: "e42.0", name: "lamp", parent: "wheel", file: "demo.toml", line: 52 },
    ];
  });
  await detectStudioProject(page);
}

const tree = (page: Page) => page.getByRole("listbox", { name: "Things" });
const row = (page: Page, id: string) => tree(page).locator(`[data-thing="${id}"]`);
const pad = (page: Page, id: string) => row(page, id).evaluate((el) => getComputedStyle(el).paddingLeft);

test("a thing under another sits under its row, a level in", async ({ workbench: page }) => {
  await openGame(page);
  await expect(row(page, "e40.0")).toHaveText("car");
  // The wheel right under the car, the lamp right under the wheel: 14 further in each.
  const order = await tree(page)
    .locator("[data-thing]")
    .evaluateAll((rows) => rows.map((el) => (el as HTMLElement).dataset.thing));
  const at = order.indexOf("e40.0");
  expect(order.slice(at, at + 3)).toEqual(["e40.0", "e41.0", "e42.0"]);
  expect([await pad(page, "e40.0"), await pad(page, "e41.0"), await pad(page, "e42.0")]).toEqual([
    "22px",
    "36px",
    "50px",
  ]);
  await expect(row(page, "e41.0")).toHaveAttribute("data-under", "e40.0");
  expect(await row(page, "e42.0").evaluate((el) => (el as HTMLElement).offsetHeight)).toBe(22);
  // A thing under another is picked as any other.
  await row(page, "e42.0").click();
  await expect(row(page, "e42.0")).toHaveAttribute("aria-selected", "true");
  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    await testLineSettled(page);
    for (const look of ["dark", "light"] as const) {
      await page.evaluate(async (theme) => {
        const path = "/src/workbench/theme.ts";
        (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
      }, look);
      await expect(page.locator("html")).toHaveAttribute("data-theme", look);
      await page.screenshot({ path: `${SHOTS}/things-under-${look}.png`, animations: "disabled" });
    }
  }
});

test("a thing's row goes to where the thing is written, and a thing a script made says nothing", async ({
  workbench: page,
}) => {
  await openGame(page);
  await expect(row(page, "e41.0")).toHaveAttribute("title", "Written at demo.toml:46");
  // A thing with no name is one a script made: it is written nowhere.
  const made = row(page, "e6.0");
  await expect(made).toHaveCount(1);
  await expect(made).not.toHaveAttribute("title");
  // The row's menu names the place and opens it in Code.
  await row(page, "e40.0").click({ button: "right" });
  const item = page.getByRole("menuitem", { name: "Show demo.toml:40 in Code" });
  await expect(item).toBeVisible();
  await item.click();
  const code = page.getByRole("tablist", { name: "Views of the game" }).getByRole("tab", { name: "Code" });
  await expect(code).toHaveAttribute("aria-selected", "true");
  // And so does a double press.
  await page.getByRole("tablist", { name: "Views of the game" }).getByRole("tab", { name: "Game" }).click();
  await row(page, "e41.0").dblclick();
  await expect(code).toHaveAttribute("aria-selected", "true");
});

test("the stubbed game's own things are written in its scene, as the pinned engine lists them: a Things row's menu opens with its rows", async ({
  workbench: page,
}) => {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  // Each named thing at its table's line in demo.toml, as `world.entities` answers (r185);
  // the nameless one a script made is written nowhere.
  const listed = await page.evaluate(
    () =>
      window.__ipc.handlers.engine_entities!({}) as { name: string | null; file: string | null; line: number | null }[],
  );
  expect(listed.map(({ name, file, line }) => [name, file, line])).toEqual([
    ["ground", "demo.toml", 2],
    ["platform", "demo.toml", 8],
    ["player", "demo.toml", 5],
    ["note_1", "demo.toml", 13],
    ["note_2", "demo.toml", 18],
    [null, null, null],
    ["score", "demo.toml", 23],
    ["walker", "demo.toml", 27],
  ]);
  const text = await page.evaluate(() => {
    const files = (window as unknown as { __studioFiles: Record<string, string> }).__studioFiles;
    return Object.entries(files).find(([path]) => path.endsWith("/demo.toml"))![1];
  });
  expect(text.split("\n")[26]).toBe("[walker]");
  await row(page, "e3.0").click({ button: "right" });
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem")).toHaveText(["Show demo.toml:5 in Code"]);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  // A thing a script made has no menu.
  await row(page, "e6.0").click({ button: "right" });
  await expect(page.getByRole("menu")).toHaveCount(0);
});
