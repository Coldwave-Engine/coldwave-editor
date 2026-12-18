/**
 * Code's first column in a game: the frame's list of the game's files by what they are
 * (code.html), not a tree of folders. game.toml first and alone, then Scenes, Scripts,
 * Libraries, Art, Sounds and Tests with their counts; nothing of the engine's own (.frost),
 * the exports or the editor's scratches.
 */
import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

test.setTimeout(60_000);

async function openCode(page: Page) {
  await stubDesktop(page);
  await stubStudioEngine(page);
  // The game's folder as the file system gives it: its project file, scenes, scripts, a
  // library, pictures, a sound, a saved test, and the engine's own hidden folder.
  await page.evaluate(() => {
    const h = window.__ipc.handlers;
    const root = "/dev/acme-api";
    const folders: Record<string, string[]> = {
      "": [
        "game.toml",
        "demo.toml",
        "common.toml",
        "demo.luau",
        "walk_hop.toml",
        "lib",
        "art",
        "sounds",
        "tests",
        ".frost",
      ],
      lib: ["kit.luau"],
      art: ["hero.png", "tiles.png"],
      sounds: ["jump.wav"],
      tests: ["walk_hop.run"],
      ".frost": ["accepted"],
    };
    const texts: Record<string, string> = {
      "game.toml":
        'scene = "demo.toml"\nscripts = ["demo.luau"]\nlibraries = ["lib/kit.luau"]\nreplay = { steps = 120 }\n',
      "walk_hop.toml": 'scene = "demo.toml"\nreplay = { steps = 90 }\n',
      "common.toml": "[floor]\n",
    };
    const readDir = h.fs_read_dir!;
    const readText = h.fs_read_text!;
    h.fs_read_dir = (args) => {
      const path = args.path as string;
      const under = path === root ? "" : path.slice(root.length + 1);
      const names = folders[under];
      if (!names) return readDir(args);
      return names.map((name) => ({
        name,
        path: `${path}/${name}`,
        kind: folders[under ? `${under}/${name}` : name] ? "dir" : "file",
        size: 1,
        mtimeMs: null,
        ignored: false,
        excluded: false,
        hidden: name.startsWith("."),
      }));
    };
    h.fs_read_text = (args) => texts[(args.path as string).slice(root.length + 1)] ?? readText(args);
  });
  await detectStudioProject(page);
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.layout.code");
  });
}

test("in a game, Code's first column lists the game's files by kind, and nothing that is not the person's", async ({
  workbench: page,
}) => {
  await openCode(page);
  const files = page.getByRole("listbox", { name: "The game's files" });
  await expect(files).toBeVisible();
  await expect(files.getByRole("option", { name: "game.toml", exact: true })).toBeVisible();
  for (const [kind, count] of [
    // demo.toml, which the project names, and common.toml, which a script may load by name.
    ["Scenes", 2],
    ["Scripts", 1],
    ["Libraries", 1],
    ["Art", 2],
    ["Sounds", 1],
    // What fits no kind (the saved test's recording) is not hidden: the last group.
    ["Other", 1],
  ] as const) {
    await expect(files.getByRole("option", { name: `${kind} ${count}` })).toBeVisible();
  }
  // Not a tree of folders, and nothing of the engine's, the exports or the scratches.
  await expect(page.getByText(".frost", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Scratches", { exact: true })).toHaveCount(0);
  // Upstream's Project tree is not shown in a game's Code (it stays for a folder that is not a game).
  await expect(page.locator('section[aria-label="Project"]')).toBeHidden();

  // A script opens in the editor.
  // Scenes and Scripts are open from the start.
  await files.getByRole("option", { name: "demo.luau", exact: true }).dblclick();
  await expect(page.getByRole("tab", { name: "demo.luau", exact: true })).toHaveAttribute("aria-selected", "true");

  // The tests: how many pass of all, from the game's test. The count is drawn as every other
  // count is, grey in the code face; what says the state is a mark after it, a green check
  // when all pass, a red cross when one fails.
  const tests = files.locator('[data-kind="tests"]');
  await expect(tests).toHaveAccessibleName(/^Tests \d+\/\d+ /);
  const look = (el: Element) => {
    const s = getComputedStyle(el);
    return [s.color, s.fontFamily, s.fontSize].join(" | ");
  };
  const count = tests.locator("span", { hasText: /^\d+\/\d+$/ });
  const other = files.locator('[data-kind="scripts"] span', { hasText: /^\d+$/ });
  expect(await count.evaluate(look)).toBe(await other.evaluate(look));
  const mark = tests.locator("[data-verdict]");
  await expect(mark).toHaveCount(1);
  const [passing, runs] = (await count.innerText()).split("/").map(Number);
  const all = passing === runs;
  await expect(mark).toHaveAttribute("data-verdict", all ? "ok" : "bad");
  await expect(mark.locator("svg")).toHaveAttribute("data-icon", all ? "check" : "x");
  const ink = await mark.evaluate((el) => {
    const probe = document.createElement("i");
    el.append(probe);
    const tone = (name: string) => ((probe.style.color = `var(${name})`), getComputedStyle(probe).color);
    const tones = { grn: tone("--grn"), red: tone("--red") };
    probe.remove();
    return { is: getComputedStyle(el).color, ...tones };
  });
  expect(ink.is).toBe(all ? ink.grn : ink.red);
  expect(await count.evaluate((el) => getComputedStyle(el).color)).not.toBe(ink.is);
  expect((await mark.boundingBox())!.x).toBeGreaterThanOrEqual(
    (await count.boundingBox())!.x + (await count.boundingBox())!.width,
  );

  // The head is the Things column's: Files and Changed, the count, and the + menu.
  const region = page.getByRole("region", { name: "Files" });
  await expect(region.getByRole("tab", { name: "Files" })).toHaveAttribute("aria-selected", "true");
  await expect(region.getByRole("tab", { name: /^Changed/ })).toBeVisible();
  await expect(region.getByTestId("studio-add")).toBeVisible();
  // Find narrows every kind to what answers.
  await region.getByRole("searchbox", { name: "Find a file" }).fill("hero");
  await expect(files.getByRole("option", { name: "art/hero.png", exact: true })).toBeVisible();
  await expect(files.getByRole("option", { name: "art/tiles.png", exact: true })).toHaveCount(0);
});
