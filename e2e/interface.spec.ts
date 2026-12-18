/**
 * The game's interface and its focus (rest frame 7): the Things tree lists the nodes the
 * engine laid out as a tree with each node's kind and how it stands, the picture outlines
 * their boxes with the one that has the focus in full, and a node is given the game's focus
 * through the engine's door. The stubbed engine answers `ui.tree` as the pinned engine did
 * for a pause menu (boxes in the frame's units, the middle and the size, y up), and gives the
 * focus only to a node that can have it.
 */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine, testLineSettled } from "./studioFixture";
import type { StudioGame } from "./studioFixtureFiles";

test.setTimeout(60_000);
test.use({ viewport: { width: 1442, height: 862 } });

/** Set to a folder to save pictures there, dark and light. */
const SHOTS = process.env.STUDIO_SHOTS;

type Ui = NonNullable<StudioGame["ui"]>;

/** A pause menu on a 960 by 540 frame, as the engine lists it: by id, with a slider and a switch. */
const node = (
  entity: string,
  name: string,
  parent: string | null,
  kind: string,
  box: [number, number, number, number],
  more: Partial<Ui["nodes"][number]> = {},
): Ui["nodes"][number] => ({
  entity,
  name,
  parent,
  kind,
  x: box[0],
  y: box[1],
  w: box[2],
  h: box[3],
  shown: true,
  off: false,
  locked: false,
  text: null,
  value: null,
  ...more,
});
const MENU: Ui = {
  focus: "resume",
  modal: "pause",
  nodes: [
    node("e30.0", "pause", null, "box", [480, 270, 272, 244]),
    node("e31.0", "pause_name", "e30.0", "box", [480, 360, 140, 32], { text: "PAUSED" }),
    node("e32.0", "resume", "e30.0", "button", [480, 310, 240, 36]),
    node("e33.0", "resume_text", "e32.0", "box", [480, 311, 70, 16], { text: "RESUME" }),
    node("e34.0", "volume", "e30.0", "slider", [480, 266, 240, 36], { value: 0.8 }),
    node("e35.0", "music", "e30.0", "toggle", [480, 222, 240, 36], { value: true, locked: true }),
    node("e36.0", "quit", "e30.0", "button", [480, 178, 240, 36], { off: true }),
    node("e37.0", "toast", null, "box", [480, 40, 200, 24], { shown: false, text: "SAVED" }),
  ],
};

/** `ui` "none": the shared stub's own game, which has no interface. */
async function openGame(page: Page, ui: Ui | null | "none" = MENU) {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate((ui) => {
    const game = (window as unknown as { __studioGame: StudioGame }).__studioGame;
    if (ui === "none") return;
    game.ui = ui;
    if (!ui) return;
    // The nodes are things of the game too, as the engine lists them: each written in the scene.
    const h = window.__ipc.handlers;
    const listed = h.engine_entities!;
    h.engine_entities = (args) => [
      ...(listed(args) as unknown[]),
      ...ui.nodes.map((n, i) => ({ id: n.entity, name: n.name, parent: null, file: "demo.toml", line: 40 + i * 6 })),
    ];
    h.engine_window_size = () => ({ width: 960, height: 540, written: true });
  }, ui);
  await detectStudioProject(page);
}

const tree = (page: Page) => page.getByRole("listbox", { name: "Things" });
const row = (page: Page, name: string) => tree(page).locator(`[data-node="${name}"]`);
const boxes = (page: Page) => page.getByTestId("studio-interface-boxes");

async function shoot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await testLineSettled(page);
  for (const look of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, look);
    await expect(page.locator("html")).toHaveAttribute("data-theme", look);
    await page.screenshot({ path: `${SHOTS}/${name}-${look}.png`, animations: "disabled" });
  }
}

test("the Things tree lists the interface as the engine lays it out: each node under the one it is in", async ({
  workbench: page,
}) => {
  await openGame(page);
  const head = tree(page).locator('[data-kind="interface"]');
  await expect(head).toHaveText("interface8");
  await expect(head).toHaveAttribute("aria-expanded", "false");
  // The nodes are listed once, in the interface, not once more among the things.
  await expect(tree(page).locator('[data-thing="e32.0"]')).toHaveCount(0);
  await head.click();
  await expect(tree(page).locator("[data-node]")).toHaveText([
    "pauseNode",
    "pause_nameText",
    "resumefocus · Button",
    "resume_textText",
    "volumeSlider",
    "musicToggle · locked",
    "quitButton · off",
    "toastText · hidden",
  ]);
  // A level is 14 to the right of the one above it: the scene 8, the interface 22, its nodes from 36.
  expect(await row(page, "pause").evaluate((el) => getComputedStyle(el).paddingLeft)).toBe("36px");
  expect(await row(page, "resume").evaluate((el) => getComputedStyle(el).paddingLeft)).toBe("50px");
  expect(await row(page, "resume_text").evaluate((el) => getComputedStyle(el).paddingLeft)).toBe("64px");
  expect(await row(page, "resume").evaluate((el) => (el as HTMLElement).offsetHeight)).toBe(22);
  await expect(row(page, "resume")).toHaveAttribute("data-focus", "true");
  // A node folds what is in it.
  await row(page, "resume").getByRole("button", { name: "Fold resume" }).click();
  await expect(row(page, "resume_text")).toHaveCount(0);
  await row(page, "resume").getByRole("button", { name: "Show what is in resume" }).click();
  await expect(row(page, "resume_text")).toHaveCount(1);
  // Only a node that can have the focus, and has not, offers it.
  await expect(row(page, "volume").getByRole("button", { name: "Give volume the focus" })).toHaveCount(1);
  for (const name of ["pause", "resume", "quit", "toast"]) {
    await expect(row(page, name).getByRole("button", { name: `Give ${name} the focus` })).toHaveCount(0);
  }
  await shoot(page, "R7-tree");
});

test("picking a node picks its thing and outlines its box where the engine laid it out", async ({
  workbench: page,
}) => {
  await openGame(page);
  await tree(page).locator('[data-kind="interface"]').click();
  await expect(boxes(page)).toHaveCount(0);
  await row(page, "volume").getByRole("button").first().click();
  await expect(row(page, "volume")).toHaveAttribute("aria-selected", "true");
  const selected = await page.evaluate(async () => {
    const path = "/src/features/studio/store.ts";
    return (await import(/* @vite-ignore */ path)).useStudio.getState().selection as string;
  });
  expect(selected).toBe("e34.0");
  // Its box alone, on the picture: the middle and the size in the frame's units, y up.
  const rect = boxes(page).locator("rect");
  await expect(rect).toHaveCount(1);
  await expect(rect).toHaveAttribute("data-node", "volume");
  const picture = (await boxes(page).boundingBox())!;
  const scale = picture.width / 960;
  const at = (await rect.boundingBox())!;
  expect(Math.abs(at.x - (picture.x + (480 - 120) * scale - 1.5))).toBeLessThan(1.5);
  expect(Math.abs(at.y - (picture.y + (540 - (266 + 18)) * scale - 1.5))).toBeLessThan(1.5);
  expect(Math.abs(at.width - (240 * scale + 3))).toBeLessThan(1.5);
  expect(Math.abs(at.height - (36 * scale + 3))).toBeLessThan(1.5);
  await shoot(page, "R7-picked");
});

test("the eye's switch outlines every node shown, names the focus and the modal node, and says who has the focus", async ({
  workbench: page,
}) => {
  await openGame(page);
  await page.getByRole("button", { name: "What the picture shows" }).click();
  const show = page.getByRole("button", { name: "The interface", exact: true });
  await expect(show).toHaveAttribute("title", "The interface: each node's box, and the focus");
  await expect(show).toHaveAttribute("aria-pressed", "false");
  await show.click();
  await expect(show).toHaveAttribute("aria-pressed", "true");
  // Every node the game shows, dashed; the one with the focus in full. The hidden one is not drawn.
  await expect(boxes(page).locator("rect")).toHaveCount(7);
  await expect(boxes(page).locator('rect[data-node="toast"]')).toHaveCount(0);
  await expect(boxes(page).locator('rect[data-node="quit"]')).toHaveCSS("stroke-dasharray", "3px, 3px");
  await expect(boxes(page).locator('rect[data-node="resume"]')).toHaveCSS("stroke-dasharray", "none");
  await expect(page.getByTestId("studio-interface-focus")).toHaveText("resume · focus");
  await expect(page.getByTestId("studio-interface-modal")).toHaveText("pause · modal");
  await expect(page.getByTestId("studio-interface-line")).toHaveText(
    "Focus: resumepause is modal: nothing behind it takes the focus",
  );
  await expect(page.getByText("ui.tree at step 0 · 8 nodes · the focus on resume")).toBeVisible();
  // Rest frame 7 keeps the counts beside it, through its first second, not only as it is first drawn.
  for (let look = 0; look < 4; look++) {
    await expect(page.getByTestId("studio-stats")).toBeVisible({ timeout: 100 });
    await page.waitForTimeout(250);
  }
  await expect(page.getByText("ui.tree at step 0 · 8 nodes · the focus on resume")).toBeVisible();
  await shoot(page, "R7-boxes");
  // Off again: nothing is outlined.
  await show.click();
  await expect(boxes(page)).toHaveCount(0);
  await expect(page.getByTestId("studio-interface-line")).toHaveCount(0);
});

test("a node is given the game's focus through the door, and the engine's answer is what is shown", async ({
  workbench: page,
}) => {
  await openGame(page);
  await tree(page).locator('[data-kind="interface"]').click();
  // Reached by the keyboard as by the pointer.
  const give = row(page, "volume").getByRole("button", { name: "Give volume the focus" });
  await give.focus();
  await page.keyboard.press("Enter");
  await expect(row(page, "volume")).toHaveAttribute("data-focus", "true");
  await expect(row(page, "volume")).toContainText("focus · Slider");
  await expect(row(page, "resume")).not.toHaveAttribute("data-focus");
  expect(await ipcCalls(page, "engine_ui_focus")).toEqual([{ entity: "e34.0" }]);
  await expect(page.getByText("ui.focus volume")).toBeVisible();
  // A node the engine will not give it to: the focus stays, and the line says where it is.
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.ui.focus", { entity: "quit" });
  });
  await expect(page.getByText("quit cannot take the focus now: it is on volume")).toBeVisible();
  await expect(row(page, "volume")).toHaveAttribute("data-focus", "true");
  // A name no living thing has: the engine's refusal, in its words.
  await page.evaluate(async () => {
    const path = "/src/platform/actions.ts";
    await (await import(/* @vite-ignore */ path)).executeAction("studio.ui.focus", { entity: "nobody" });
  });
  await expect(page.getByRole("alert").filter({ hasText: "E0414" })).toHaveText(
    /^E0414: no living entity has the id or scene name "nobody" at step 0/,
  );
});

test("a game with no interface lists none and says so on the eye's switch", async ({ workbench: page }) => {
  await openGame(page, "none");
  await expect(tree(page).locator("[data-thing]").first()).toBeVisible();
  await expect(tree(page).locator('[data-kind="interface"]')).toHaveCount(0);
  await page.getByRole("button", { name: "What the picture shows" }).click();
  const show = page.getByRole("button", { name: "The interface", exact: true });
  await expect(show).toBeDisabled();
  await expect(show).toHaveAttribute("title", "The interface: this game has none");
});

test("an engine that cannot read the interface says so on the eye's switch", async ({ workbench: page }) => {
  await openGame(page, null);
  await expect(tree(page).locator("[data-thing]").first()).toBeVisible();
  await page.getByRole("button", { name: "What the picture shows" }).click();
  const show = page.getByRole("button", { name: "The interface", exact: true });
  await expect(show).toBeDisabled();
  await expect(show).toHaveAttribute("title", "The interface: this engine does not say how it is laid out");
});
