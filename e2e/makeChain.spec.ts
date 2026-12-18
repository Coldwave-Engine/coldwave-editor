/** The Inspector reads kept chains from local stub notes. No generation service is called. */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import type { SourceNote } from "../src/features/studio/notes";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { stubConnections, stubMake } from "./connectionsFixture";
import { expectMakeGeometry } from "./makeGeometry";
import { stubGameFolder } from "./libraryFixture";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

const SHOTS = process.env.GEN_SHOTS;
test.use({ viewport: { width: 1442, height: 862 } });

async function open(page: Page, earlier = false, sources = true, replay = false) {
  await stubDesktop(page);
  await stubStudioEngine(page, { scenes: true });
  await stubGameFolder(page);
  await stubConnections(page);
  // The engine lists these out of step order. Both current and old cost words are note data.
  const notes: Record<string, SourceNote | null> = {
    "art/tiles.png": {
      by: "stub",
      chain: "snail",
      step: 3,
      asked: "the final walk",
      in: ["art/slime.png"],
      seed: 30,
      kept: "@1795780800",
      cost: "stub · no cost",
    },
    "art/hero.png": {
      by: "stub",
      chain: "snail",
      step: 1,
      asked: "a snail",
      in: [],
      seed: 10,
      kept: "@1795773600",
      cost: "stub · no cost",
    },
    "art/slime.png": {
      by: "stub",
      chain: "snail",
      step: 2,
      asked: "a slow walk",
      in: ["art/hero.png"],
      seed: 17,
      try: 2,
      kept: "2026-11-27T11:00:00Z",
      cost: "0.00 · stub",
    },
    "demo.luau": { by: "hand" },
  };
  if (earlier)
    notes["walker.png"] = { by: "stub", chain: "snail", step: 2, kept: "@1795770000", cost: "stub · no cost" };
  if (replay) {
    notes["walker.png"] = notes["art/tiles.png"]!;
    delete notes["art/tiles.png"];
    await stubMake(page);
  }
  await page.evaluate((notes) => {
    const original = structuredClone(notes);
    Object.assign(window, { __chainOriginal: original, __chainNotes: notes });
    const keep = window.__ipc.handlers.make_keep;
    if (keep)
      window.__ipc.handlers.make_keep = (args) => {
        const path = args.path as string;
        if (notes[path] || notes[`${path}.from.toml`] || args.replace)
          throw new Error("A replay must keep a new file and note");
        const answer = keep(args);
        notes[path] = args.note as SourceNote;
        return answer;
      };
    const read = window.__ipc.handlers.engine_read!;
    window.__ipc.handlers.engine_read = (args) => {
      if (args.method === "assets.sources")
        return JSON.stringify({
          files: Object.entries(notes).map(([path, note]) => ({
            path,
            by: note?.by === "hand" ? "hand" : "service",
            noted: !!note,
            service: note?.by === "stub" ? "stub" : "",
            model: "",
            licence: "",
            terms: "",
            changed: false,
            problem: null,
          })),
          unlicensed: [],
        });
      if (args.method === "assets.from") {
        const { path } = JSON.parse(args.params as string) as { path: string };
        if (Object.hasOwn(notes, path))
          return JSON.stringify({
            path,
            by: notes[path]?.by === "hand" ? "hand" : "service",
            note: notes[path],
            note_file: `${path}.from.toml`,
            hash: "sha256:00",
            came: "sha256:00",
            changed: false,
            problem: null,
          });
      }
      return read(args);
    };
  }, notes);
  await detectStudioProject(page);
  await expect.poll(() => page.getByRole("img", { name: "The game", exact: true }).getAttribute("data-step")).toBe("0");
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.assets.show");
  });
  const dock = page.getByTestId("studio-assets");
  if (sources)
    await dock.getByRole("group", { name: "What Assets shows" }).getByRole("button", { name: "Sources" }).click();
  return dock;
}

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

test("a three-step chain is in step order with the picked file marked and saved costs intact", async ({
  workbench: page,
}) => {
  const dock = await open(page);
  await dock.getByTestId("studio-sources").locator('[data-path="art/slime.png"]').click();
  const chain = page.getByTestId("source-chain");
  await expect(chain).toContainText("a chain of 3 steps");
  const rows = chain.locator("[data-path]");
  await expect(rows).toHaveText([
    "step 1art/hero.pngstub · no cost",
    "step 2art/slime.png0.00 · stubpicked",
    "step 3art/tiles.pngstub · no cost",
  ]);
  await expect(chain.locator('[aria-current="true"]')).toHaveCount(1);
  await expect(rows.nth(1)).toHaveAttribute("aria-current", "true");
  await chain.scrollIntoViewIfNeeded();
  await shots(page, "g9-chain");
});

test("two files at one step show the later keep first and the picked earlier keep as kept earlier", async ({
  workbench: page,
}) => {
  const dock = await open(page, true);
  await dock.getByTestId("studio-sources").locator('[data-path="walker.png"]').click();
  const chain = page.getByTestId("source-chain");
  await expect(chain).toContainText("a chain of 3 steps");
  await expect(chain.locator("[data-path]")).toHaveText([
    "step 1art/hero.pngstub · no cost",
    "step 2art/slime.png0.00 · stub",
    "step 2walker.pngstub · no costkept earlierpicked",
    "step 3art/tiles.pngstub · no cost",
  ]);
  await expect(chain.locator('[aria-current="true"]')).toHaveCount(1);
  await expect(chain.locator('[data-path="walker.png"]')).toHaveAttribute("aria-current", "true");
  await chain.scrollIntoViewIfNeeded();
  await shots(page, "g9-chain-earlier");
});

test("picking a note with no chain removes the chain rows", async ({ workbench: page }) => {
  const dock = await open(page);
  const sources = dock.getByTestId("studio-sources");
  await sources.locator('[data-path="art/slime.png"]').click();
  await expect(page.getByTestId("source-chain")).toContainText("a chain of 3 steps");
  await sources.locator('[data-path="demo.luau"]').click();
  const card = page.getByRole("region", { name: "Where it came from" });
  await expect(card).toContainText("by hand, in this editor or another");
  await expect(page.getByTestId("source-chain")).toHaveCount(0);
  await card.scrollIntoViewIfNeeded();
  await shots(page, "g9-no-chain");
});

test("the Inspector reads every step without opening Sources first", async ({ workbench: page }) => {
  const dock = await open(page, false, false);
  await dock.getByRole("listbox", { name: "Files" }).locator('[data-asset="art/slime.png"]').click();
  await expect(page.getByTestId("studio-sources")).toHaveCount(0);
  await expect(page.getByTestId("source-chain")).toContainText("a chain of 3 steps");
  await expect(page.getByTestId("source-chain").locator("[data-path]")).toHaveCount(3);
});

test("the stage strip picks a chain step and disappears for a file in no chain", async ({ workbench: page }) => {
  const dock = await open(page, true);
  const sources = dock.getByTestId("studio-sources");
  await sources.locator('[data-path="walker.png"]').click();
  const strip = page.getByTestId("make-steps");
  const cells = strip.getByRole("option");
  await expect(cells.locator("b")).toHaveText(["1 · hero.png", "2 · slime.png", "3 · tiles.png"]);
  await expect(cells.locator("img")).toHaveCount(3);
  for (const card of await cells.all()) {
    await expect(card).toContainText("stub · no cost");
    await expect(card).toContainText(/kept, \d{2}:\d{2}/);
  }
  await expect(page.getByTestId("make-chain-stage")).toContainText("3 steps, each a kept file with its note");
  await expect(cells.nth(1)).toHaveAttribute("aria-selected", "true");
  await shots(page, "g9-c-earlier-step");
  await cells.nth(2).click();
  await expect(cells.nth(2)).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("source-chain").locator('[data-path="art/tiles.png"]')).toHaveAttribute(
    "aria-current",
    "true",
  );
  await shots(page, "g9-c-picked-step");
  await sources.locator('[data-path="demo.luau"]').click();
  await expect(strip).toHaveCount(0);
  await shots(page, "g9-c-no-chain");
});

test("Make reads the picked step's detail while the source note stays in the Inspector", async ({
  workbench: page,
}) => {
  const dock = await open(page);
  await dock.getByTestId("studio-sources").locator('[data-path="art/slime.png"]').click();
  await dock
    .getByRole("group", { name: "What Assets shows" })
    .getByRole("button", { name: "Make", exact: true })
    .click();
  const detail = page.getByTestId("make-step-detail");
  await expect(detail).toContainText("Askeda slow walk");
  await expect(detail).toContainText("Inart/hero.png");
  await expect(detail).toContainText("Outart/slime.png");
  await expect(detail).toContainText("Step 2 · slime.png");
  await expect(detail).toContainText("art/hero.png · step 1");
  await expect(detail.getByRole("region", { name: "Saved note" })).toContainText('cost = "0.00 · stub"');
  await expect(detail).toContainText("Replayno cost");
  await expect(page.getByRole("region", { name: "Where it came from" })).toBeVisible();
  await expect(dock.getByText("Where it came from", { exact: true })).toHaveCount(0);
  await expect.poll(async () => (await ipcCalls(page, "connections_list")).length).toBeGreaterThan(0);
  await expect(dock).not.toContainText("connections_list is not stubbed");
  await shots(page, "g9-d-step-detail");
  await page.getByTestId("make-steps").getByRole("option").nth(0).click();
  await expect(detail).toContainText("Outart/hero.png");
  await expect(detail).not.toContainText("a slow walk");
  await shots(page, "g9-d-first-step");
});

for (const [button, steps] of [
  ["This step", [2]],
  ["From here · no cost", [2, 3]],
  ["Replay all · no cost", [1, 2, 3]],
] as const) {
  test(`${button} makes local tries one step at a time and keeps new files and notes`, async ({ workbench: page }) => {
    const dock = await open(page, false, true, true);
    await dock.getByTestId("studio-sources").locator('[data-path="art/slime.png"]').click();
    await dock
      .getByRole("group", { name: "What Assets shows" })
      .getByRole("button", { name: "Make", exact: true })
      .click();
    const make = page.getByTestId("studio-make");
    const localTool = make.getByRole("button", { name: "Open in Blender" });
    await expect(localTool).toHaveCount(0);
    await expect(dock.getByTestId("make-chain-head")).toContainText("Chain snail · 3 steps · replays from the notes");
    await expect(make.getByRole("button", { name: "Replay all · no cost", exact: true })).toHaveCount(0);
    await shots(page, `g9-e-${steps.join("-")}-ready`);
    await dock.getByRole("button", { name: button, exact: true }).click();
    for (const [index, step] of steps.entries()) {
      await expect(make).toContainText(`Replaying step ${step}`);
      const cards = make.getByRole("listbox", { name: "Tries, side by side" }).getByRole("option");
      await expect(cards).toHaveCount(3);
      expect(await ipcCalls(page, "make_keep")).toHaveLength(index);
      await cards.nth(0).click();
      await shots(page, `g9-e-${steps.join("-")}-step-${step}-tries`);
      await make.getByRole("button", { name: "Keep A", exact: true }).click();
      await expect.poll(async () => (await ipcCalls(page, "make_keep")).length).toBe(index + 1);
    }
    await expect(make.getByRole("status")).toContainText("A kept as");
    expect(await ipcCalls(page, "make_tries")).toHaveLength(steps.length);
    const kept = await ipcCalls(page, "make_keep");
    expect(kept.map((k) => (k.note as SourceNote).step)).toEqual([...steps]);
    for (const [index, keep] of kept.entries()) {
      expect(keep.replace).toBe(false);
      expect(keep.note).toMatchObject({ chain: "snail", cost: "stub · no cost" });
      if (index > 0) expect((keep.note as SourceNote).in).toEqual([kept[index - 1]!.path]);
    }
    const intact = await page.evaluate(() => {
      const state = window as unknown as {
        __chainOriginal: Record<string, unknown>;
        __chainNotes: Record<string, unknown>;
      };
      return Object.entries(state.__chainOriginal).every(
        ([path, note]) => JSON.stringify(note) === JSON.stringify(state.__chainNotes[path]),
      );
    });
    expect(intact).toBe(true);
    expect(await ipcCalls(page, "connections_real")).toEqual([]);
    expect(await ipcCalls(page, "connection_real_ask")).toEqual([]);
    await shots(page, `g9-e-${steps.join("-")}-kept`);
  });
}

test("Not these stops the remaining replay without keeping or rewriting anything", async ({ workbench: page }) => {
  const dock = await open(page, false, true, true);
  await dock.getByTestId("studio-sources").locator('[data-path="art/slime.png"]').click();
  await dock
    .getByRole("group", { name: "What Assets shows" })
    .getByRole("button", { name: "Make", exact: true })
    .click();
  const make = page.getByTestId("studio-make");
  await make.getByRole("button", { name: "From here · no cost", exact: true }).click();
  await expect(make.getByRole("listbox", { name: "Tries, side by side" }).getByRole("option")).toHaveCount(3);
  await make.getByRole("button", { name: "Not these", exact: true }).click();
  await expect(make.getByTestId("make-step-detail")).toContainText("Outart/slime.png");
  expect(await ipcCalls(page, "make_keep")).toEqual([]);
  expect(await ipcCalls(page, "make_tries")).toHaveLength(1);
  await shots(page, "g9-e-not-these");
});

test("a failed connections read leaves the step detail free of transport errors", async ({ workbench: page }) => {
  const dock = await open(page);
  await dock.getByTestId("studio-sources").locator('[data-path="art/slime.png"]').click();
  await page.evaluate(() => {
    window.__ipc.handlers.connections_list = () => {
      throw new Error("connections_list is not stubbed");
    };
  });
  await dock
    .getByRole("group", { name: "What Assets shows" })
    .getByRole("button", { name: "Make", exact: true })
    .click();
  await expect.poll(async () => (await ipcCalls(page, "connections_list")).length).toBeGreaterThan(0);
  await expect(dock.getByTestId("make-step-detail")).toContainText("Outart/slime.png");
  await expect(dock).not.toContainText("connections_list is not stubbed");
  await expect(dock.getByRole("status")).toHaveCount(0);
  await shots(page, "g11-connections-unread");
});
