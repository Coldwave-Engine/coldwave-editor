/**
 * The sun's time of day (the world frame's sky, W6-lite). Picked, a 3D game's sun has a Time of
 * day section under its Light: the hour it is turned for (none for the car game's sun, which no
 * hour turns so) and where it stands in the sky. Setting an hour is a preview: its turn, colour
 * and strength are set in the running game and nothing is written; Keep writes the Transform's
 * and the Light's lines as one change, which one Undo takes back; Put back sets the game back
 * and writes nothing. The engine's side answers as r191 answered the car game (`carFixture.ts`).
 */
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, test } from "./fixtures";
import { idOf, openCarGame } from "./carFixture";

test.setTimeout(60_000);
test.use({ viewport: { width: 1442, height: 862 } });

const SHOTS = process.env.STUDIO_SHOTS;

const inspector = (page: Page) => page.locator('section[aria-label="Inspector"]');
const light = (page: Page) => inspector(page).getByRole("region", { name: "Light", exact: true });
const section = (page: Page) => inspector(page).getByRole("region", { name: "Time of day", exact: true });
const hour = (page: Page) => section(page).getByRole("textbox", { name: "Time of day", exact: true });
const stands = (page: Page) => page.getByTestId("studio-sun-stands");
const kept = (page: Page) => page.evaluate(() => (window as unknown as { __car: { kept: string[] } }).__car.kept);

async function run(page: Page, action: string, arg?: unknown) {
  await page.evaluate(
    async ({ action, arg }) => {
      const path = "/src/platform/actions.ts";
      await (await import(/* @vite-ignore */ path)).executeAction(action, arg);
    },
    { action, arg },
  );
}

async function shoot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const look of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, look);
    await expect(page.locator("html")).toHaveAttribute("data-theme", look);
    await page.screenshot({ path: `${SHOTS}/${name}-${look}.png`, animations: "disabled" });
  }
}

/** A value kept in the scene is a step that Undo takes back, as the host answers. */
async function withUndo(page: Page) {
  await page.evaluate(() => {
    const h = window.__ipc.handlers;
    const kept = () => (window as unknown as { __car: { kept: string[] } }).__car.kept.length;
    let undone = 0;
    const stack = () => ({ files: ["road.toml"], undo: kept() - undone, redo: undone });
    h.engine_steps = () => ({ kind: kept() > undone ? "value" : null, step: kept() - undone, ...stack() });
    h.engine_trial_undo = () => {
      const step = kept() - undone++;
      return { kind: "value", step, ...stack(), live: true };
    };
  });
}

/** What the sun was given in the running game, field by field, in order. */
const setsOf = async (page: Page) =>
  (await ipcCalls(page, "engine_set"))
    .filter((c) => c.entity === idOf("sun"))
    .map((c) => `${String(c.component)}.${String(c.field)}=${String((c.value as { value: unknown }).value)}`);

/** The sun as the recording has it: turned 60° down and 30° round, white, at 2. */
const BEFORE = [
  "Transform.qx=-0.4829629",
  "Transform.qy=0.22414386",
  "Transform.qz=0.12940952",
  "Transform.qw=0.8365163",
  `Light.color=${0xffffff}`,
  "Light.energy=2",
];

test("a sun's time of day is a preview until Keep, which is one change that one Undo takes back", async ({
  workbench: page,
}) => {
  await openCarGame(page, { pick: "sun" });
  await withUndo(page);
  await expect(light(page)).toBeVisible();
  // Under the Light: the hour (none: no hour turns a sun as the car game's is) and where it stands.
  await expect(section(page)).toBeVisible();
  await expect(hour(page)).toHaveValue("");
  await expect(hour(page)).toHaveAttribute("placeholder", "turned by hand");
  await expect(stands(page)).toHaveText("60.0° up, 30°");
  await expect(section(page)).toContainText("Scrub the time: the sun's turn, colour and strength follow.");
  await expect(section(page).getByRole("button", { name: "Keep", exact: true })).toHaveCount(0);

  // 17:51, typed: the sun low in the west, warm and fading, in the running game only.
  await hour(page).fill("17:51");
  await hour(page).press("Enter");
  await expect(hour(page)).toHaveValue("17:51");
  await expect(stands(page)).toHaveText("2.2° up, 268°");
  await expect
    .poll(() => setsOf(page))
    .toEqual([
      "Transform.qx=-0.0130593",
      "Transform.qy=-0.7207256",
      "Transform.qz=-0.0135825",
      "Transform.qw=0.6929643",
      `Light.color=${0xffa064}`,
      "Light.energy=1.79",
    ]);
  expect(await kept(page)).toEqual([]);
  await expect(section(page)).toContainText(
    "A preview: the engine draws the sun so, and nothing is written until Keep.",
  );
  await shoot(page, "sun-hour-preview");

  // An hour on with the arrow key, then Put back: the game has its sun again, nothing written.
  await hour(page).press("ArrowUp");
  await expect(hour(page)).toHaveValue("17:52");
  await section(page).getByRole("button", { name: "Put back", exact: true }).click();
  await expect(hour(page)).toHaveValue("");
  await expect(stands(page)).toHaveText("60.0° up, 30°");
  await expect.poll(async () => (await setsOf(page)).slice(-6)).toEqual(BEFORE);
  expect(await kept(page)).toEqual([]);

  // Again, and Keep: the four of the turn and the Light's two, one gesture.
  await hour(page).fill("17:51");
  await hour(page).press("Enter");
  await expect(stands(page)).toHaveText("2.2° up, 268°");
  await section(page).getByRole("button", { name: "Keep", exact: true }).click();
  await expect
    .poll(() => kept(page))
    .toEqual([
      "sun Transform.qx=-0.0130593",
      "sun Transform.qy=-0.7207256",
      "sun Transform.qz=-0.0135825",
      "sun Transform.qw=0.6929643",
      `sun Light.color=${0xffa064}`,
      "sun Light.energy=1.79",
    ]);
  await expect(section(page).getByRole("button", { name: "Keep", exact: true })).toHaveCount(0);
  // Kept, the hour is the sun's own: its turn is that hour's.
  await expect(hour(page)).toHaveValue("17:51");
  await shoot(page, "sun-hour-kept");

  // One Undo takes the whole change back, in the running game too.
  await run(page, "studio.step.undo");
  await expect(stands(page)).toHaveText("60.0° up, 30°");
  await expect(hour(page)).toHaveValue("");
  await expect.poll(async () => (await setsOf(page)).slice(-6).sort()).toEqual([...BEFORE].sort());
});

test("picking another thing puts a previewed sun back", async ({ workbench: page }) => {
  await openCarGame(page, { pick: "sun" });
  await hour(page).fill("12:00");
  await hour(page).press("Enter");
  await expect(stands(page)).toHaveText("55.0° up, 180°");
  await run(page, "studio.selectEntity", idOf("car"));
  await expect(section(page)).toHaveCount(0);
  await expect.poll(async () => (await setsOf(page)).slice(-6)).toEqual(BEFORE);
  expect(await kept(page)).toEqual([]);
  await run(page, "studio.selectEntity", idOf("sun"));
  await expect(stands(page)).toHaveText("60.0° up, 30°");
});

test("the time of day is the sun's first section, and the scene's lamps come on after sundown in the preview, nothing of them written", async ({
  workbench: page,
}) => {
  await openCarGame(page, { pick: "sun" });
  // Two of the car game's things are lamps here: point lights of their own strength.
  await page.evaluate(
    ({ post, door }) => {
      const h = window.__ipc.handlers;
      const read = h.engine_entity!;
      const lamp = (energy: number) => ({
        component: "Light",
        fields: [
          { name: "kind", value: { kind: "text", value: "point" } },
          { name: "energy", value: { kind: "number", value: energy } },
        ],
      });
      h.engine_entity = (args) => {
        const values = read(args) as unknown[];
        if (args.entity === post) return [...values, lamp(3)];
        if (args.entity === door) return [...values, lamp(1.5)];
        return values;
      };
    },
    { post: idOf("post"), door: idOf("door") },
  );
  await run(page, "studio.selectEntity", idOf("car"));
  await run(page, "studio.selectEntity", idOf("sun"));
  // First in the Inspector, above the sun's parts.
  const first = inspector(page).locator("section[aria-label]").first();
  await expect(first).toHaveAttribute("aria-label", "Time of day");
  const lamps = page.getByTestId("studio-sun-lamps");
  await expect(lamps).toHaveText("on, as the sun goes down");
  await expect(lamps).toHaveAttribute("data-lamps", "2");
  // On one line, as the frame's.
  expect((await lamps.boundingBox())!.height).toBeLessThanOrEqual(20);
  await expect(section(page)).toContainText("Scrub the time: the sun follows, and the lamps come on after sundown.");
  // In the order the things are listed: the door before the post.
  const lampSets = async () =>
    (await ipcCalls(page, "engine_set"))
      .filter((c) => c.entity === idOf("post") || c.entity === idOf("door"))
      .map((c) => `${c.entity === idOf("post") ? "post" : "door"}=${String((c.value as { value: unknown }).value)}`);
  // By day the lamps are off in the preview; after sundown, on at their own strength.
  await hour(page).fill("12:00");
  await hour(page).press("Enter");
  await expect.poll(lampSets).toEqual(["door=0", "post=0"]);
  await hour(page).fill("21:00");
  await hour(page).press("Enter");
  await expect.poll(lampSets).toEqual(["door=0", "post=0", "door=1.5", "post=3"]);
  await shoot(page, "sun-hour-lamps");
  // Kept: the sun is written, and nothing of a lamp; each is as its scene writes it.
  await section(page).getByRole("button", { name: "Keep", exact: true }).click();
  await expect.poll(() => kept(page)).not.toEqual([]);
  expect((await kept(page)).filter((k) => k.startsWith("post") || k.startsWith("door"))).toEqual([]);
  // Put back after a day hour sets the lamps back as written too.
  await hour(page).fill("10:00");
  await hour(page).press("Enter");
  await expect.poll(async () => (await lampSets()).slice(-2)).toEqual(["door=0", "post=0"]);
  await section(page).getByRole("button", { name: "Put back", exact: true }).click();
  await expect.poll(async () => (await lampSets()).slice(-2)).toEqual(["door=1.5", "post=3"]);
});

/**
 * What the preview sets reaches the picture: a lamp by a wall under a sun, drawn by the pinned
 * engine as the preview sets it at noon and at nine at night (ide-host ops/engine/lamps_test.rs
 * with COLDWAVE_LAMP_OUT). Near the lamp the night picture is brighter than the scene's mean;
 * at noon it is not.
 */
test("the lamp's light is in the engine's picture at nine at night, and not at noon", async ({ page }) => {
  const here = dirname(fileURLToPath(import.meta.url));
  const read = (name: string) => readFileSync(join(here, `fixtures/studio/lamp/${name}.png.b64`), "utf8").trim();
  const [noon, night] = [read("noon"), read("night")];
  await page.setContent("<html><body></body></html>");
  const lit = await page.evaluate(
    async ({ noon, night }) => {
      const measure = async (png: string) => {
        const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
        const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const pen = canvas.getContext("2d")!;
        pen.drawImage(bitmap, 0, 0);
        const { data, width, height } = pen.getImageData(0, 0, bitmap.width, bitmap.height);
        const light = (x: number, y: number) => {
          const i = (y * width + x) * 4;
          return 0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!;
        };
        let all = 0;
        for (let y = 0; y < height; y += 4) for (let x = 0; x < width; x += 4) all += light(x, y);
        const mean = all / (Math.ceil(height / 4) * Math.ceil(width / 4));
        // The wall just over the lamp: the middle of the picture, a little above it (the eye looks at it).
        let near = 0;
        const [cx, cy] = [Math.round(width / 2), Math.round(height * 0.46)];
        for (let y = cy - 10; y <= cy + 10; y++) for (let x = cx - 10; x <= cx + 10; x++) near += light(x, y);
        return { near: near / 441, mean };
      };
      return { noon: await measure(noon), night: await measure(night) };
    },
    { noon, night },
  );
  expect(lit.night.near / lit.night.mean).toBeGreaterThan(1.5);
  expect(lit.night.near / lit.night.mean).toBeGreaterThan((lit.noon.near / lit.noon.mean) * 1.3);
});
