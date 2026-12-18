import { compareOff, studioPicturesReady } from "./steadyFixture";
/** A change on trial, reviewed in the picture: before and after on one run, a line to drag. */
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { changeOnTrial, detectStudioProject, stubStudioEngine, testLineSettled } from "./studioFixture";
import { stubConversation, stubHands } from "./handsFixture";
import { stubTrialTexts } from "./trialFixture";

const SHOTS = process.env.STUDIO_SHOTS;
const FRAME = { width: 1442, height: 862 };

async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  await testLineSettled(page);
  mkdirSync(SHOTS, { recursive: true });
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await studioPicturesReady(page);
    await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png`, animations: "disabled" });
  }
}

const conversation = (page: Page) => page.locator('[data-toolwindow="agents"]');

test("a change on trial is reviewed in the picture: each side named at the line, a grip to drag, a key for before", async ({
  workbench: page,
}) => {
  await page.setViewportSize(FRAME);
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
  await conversation(page).getByRole("textbox", { name: "Message" }).click();
  await stubHands(
    page,
    [
      { hand: 1, who: "You", kind: "person", tag: null },
      { hand: 2, who: "Claude", kind: "agent", tag: "t1" },
    ],
    [
      { hand: 1, what: "world.set", name: "player", line: null, step: 132, n: 1 },
      { hand: 2, what: "script.reload", name: "demo.luau", line: 14, step: 384, n: 4 },
      { hand: 2, what: "world.set", name: "platform", line: null, step: 504, n: 6 },
    ],
  );
  await stubConversation(page, {
    id: "t1",
    asked: "Keep the walker inside, and make the platform something the player can push.",
    status: "ready",
    steps: [{ title: "Played the whole run: it differs from step 362", status: "completed" }],
  });
  await stubTrialTexts(page, {
    "demo.luau": {
      kind: "changed",
      text: true,
      before: "local speed = 4\n",
      after: "local speed = 5\n",
      added: 1,
      removed: 1,
    },
    "demo.toml": {
      kind: "changed",
      text: true,
      before: "[platform]\n",
      after: "[platform]\nBody = 1\n",
      added: 1,
      removed: 0,
    },
  });
  await changeOnTrial(page, ["demo.luau", "demo.toml"]);
  const bar = conversation(page).getByRole("group", { name: "A change on trial" });
  await expect(bar).toContainText("2 changes on trial");
  const compare = bar.getByRole("button", { name: "Compare" });
  // The change shows itself once its turn is over. A probe followed by a toggle can
  // close it again if the automatic opening lands between the probe and the click.
  const before = page.getByTestId("studio-before");
  await expect(before).toBeVisible();
  // Compare is on, as the frame's pressed button: the raised surface, the frame's line.
  await expect(compare).toHaveAttribute("aria-pressed", "true");
  const token = (name: string) =>
    page.evaluate((name) => {
      const probe = document.body.appendChild(document.createElement("i"));
      probe.style.color = `var(${name})`;
      const said = getComputedStyle(probe).color;
      probe.remove();
      return said;
    }, name);
  expect(await compare.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(await token("--s4"));

  // Each side is named at the line: before ends 7 left of it, after starts 8 right of it.
  const stage = page.locator("[data-stage]");
  const line = stage.getByRole("slider", { name: "Divider between before and after" });
  const [sideBefore, sideAfter] = [stage.locator('[data-side="before"]'), stage.locator('[data-side="after"]')];
  await expect(sideBefore).toHaveText("Beforethe run as kept");
  await expect(sideAfter).toHaveText("Afterwith the changes on trial");
  const at = async () => {
    const [l, b, a] = [
      (await line.boundingBox())!,
      (await sideBefore.boundingBox())!,
      (await sideAfter.boundingBox())!,
    ];
    const x = l.x + l.width / 2;
    return { x, left: x - (b.x + b.width), right: a.x - x };
  };
  const first = await at();
  expect(Math.abs(first.left - 7)).toBeLessThanOrEqual(1.5);
  expect(Math.abs(first.right - 8)).toBeLessThanOrEqual(1.5);
  // The line spans the whole view under the ruler, past the picture's own edges, and each
  // side's name stands over the picture's top edge, clear of the tools that float there; where
  // the view has no room for that (a short window), the names stand at the picture's top.
  const pictureOf = page.getByRole("img", { name: "The game", exact: true });
  const game = (await pictureOf.boundingBox())!;
  const view = (await stage.boundingBox())!;
  const sidesAt = async () => {
    const top = (await pictureOf.boundingBox())!.y;
    const tools = (await stage.getByRole("toolbar").first().boundingBox())!;
    const over = top - (tools.y + tools.height);
    const boxes = [(await sideBefore.boundingBox())!, (await sideAfter.boundingBox())!];
    return { over, top, boxes };
  };
  const here = await sidesAt();
  expect(here.over).toBeGreaterThanOrEqual(26);
  await expect(sideBefore).toHaveAttribute("data-above", "");
  // Each stands on the picture's top edge, as agents frame 2's: its foot is the picture's top.
  for (const at of here.boxes) {
    expect(Math.round(at.height)).toBe(22);
    expect(Math.abs(here.top - (at.y + at.height))).toBeLessThanOrEqual(0.5);
  }
  const whole = (await line.boundingBox())!;
  expect(whole.y).toBeLessThan(game.y - 10);
  expect(Math.abs(whole.y + whole.height - (view.y + view.height))).toBeLessThanOrEqual(1);
  // In a short window the tools reach the picture: the names are at its top, on it.
  await page.setViewportSize({ width: FRAME.width, height: 600 });
  await expect.poll(async () => (await sidesAt()).over).toBeLessThan(26);
  await expect(sideBefore).not.toHaveAttribute("data-above", "");
  const short = await sidesAt();
  for (const at of short.boxes) expect(Math.round(at.y - short.top)).toBe(10);
  await page.setViewportSize(FRAME);
  await expect(sideBefore).toHaveAttribute("data-above", "");
  // The grip is the frame's: 23 by 28, 40 above the view's foot.
  const grip = line.locator("svg");
  const [gripAt, picture] = [(await grip.boundingBox())!, (await line.boundingBox())!];
  expect([Math.round(gripAt.width), Math.round(gripAt.height)]).toEqual([23, 28]);
  expect(Math.round(picture.y + picture.height - (gripAt.y + gripAt.height))).toBe(40);
  // At the picture's foot: what is shown, at which step, and how to move it.
  const foot = page.getByTestId("studio-compare-tag");
  await expect(foot).toHaveText("Before | Afterstep 0 · drag the line · hold\\for before everywhere");
  // The agent's name stays on what it changed, in the picture compared.
  await expect(stage.locator('[data-hand-tag="e2.0"]')).toHaveText("Claude · platform");
  await shots(page, "a2-compare");

  // Dragged, the names go with the line.
  await line.focus();
  await page.keyboard.press("Shift+ArrowRight");
  await expect(line).toHaveAttribute("aria-valuenow", "60");
  const moved = await at();
  expect(moved.x).toBeGreaterThan(first.x + 40);
  expect(Math.abs(moved.left - 7)).toBeLessThanOrEqual(1.5);
  // Held, the key shows before everywhere; let go, the line is where it was.
  await page.locator("body").click({ position: { x: 5, y: 400 } });
  await page.keyboard.down("\\");
  await expect(line).toHaveAttribute("aria-valuenow", "100");
  await page.keyboard.up("\\");
  await expect(line).toHaveAttribute("aria-valuenow", "60");
  // In the message field the key writes itself.
  const field = conversation(page).getByRole("textbox", { name: "Message" });
  await field.click();
  await page.keyboard.press("\\");
  await expect(line).toHaveAttribute("aria-valuenow", "60");
  // Compare off: the picture is the game alone, and its tag is gone.
  await compare.click();
  await expect(before).toHaveCount(0);
  await expect(foot).toHaveCount(0);
  // Not compared, with something on trial: the picture says it is the game after, and the key for before.
  const after = page.getByTestId("studio-trial-tag");
  await expect(after).toHaveText("After2 changes on trial · hold\\for before");
  await page.locator("body").click({ position: { x: 5, y: 400 } });
  await page.keyboard.down("\\");
  await expect(before).toBeVisible();
  await expect(line).toHaveAttribute("aria-valuenow", "100");
  await page.keyboard.up("\\");
  await expect(before).toHaveCount(0);
  await expect(after).toBeVisible();
});

const BALL_BEFORE = [
  "local RADIUS = 3",
  "function step(ball, state, dt)",
  '  local x = get(ball, "Transform", "x")',
  '  set(ball, "Transform", "x", x + state.vx * dt)',
  "end",
  "",
].join("\n");
const BALL_AFTER = [
  "local RADIUS = 3",
  "function step(ball, state, dt)",
  '  local x = get(ball, "Transform", "x")',
  "  if x <= RADIUS or x >= 320 - RADIUS then state.vx = -state.vx end",
  '  set(ball, "Transform", "x", math.clamp(x + state.vx * dt, RADIUS, 320 - RADIUS))',
  "end",
  "",
].join("\n");

test("in Compare the drawer lists each file on trial with its counts and its lines, and keeps one by itself", async ({
  workbench: page,
}) => {
  await page.setViewportSize(FRAME);
  await stubDesktop(page);
  await stubStudioEngine(page);
  // The scene file writes each thing at a line, as the engine says of every thing a file writes.
  await page.evaluate(() => {
    const listed = window.__ipc.handlers.engine_entities!;
    const lines: Record<string, number> = { ground: 1, platform: 4, player: 6 };
    window.__ipc.handlers.engine_entities = (args) =>
      (listed(args) as { id: string; name: string | null }[]).map((e) =>
        e.name && lines[e.name] ? { ...e, file: "demo.toml", line: lines[e.name] } : e,
      );
  });
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
  await conversation(page).getByRole("textbox", { name: "Message" }).click();
  await stubTrialTexts(page, {
    "demo.luau": { kind: "changed", text: true, before: BALL_BEFORE, after: BALL_AFTER, added: 2, removed: 1 },
    "demo.toml": {
      kind: "changed",
      text: true,
      before: "[ground]\nw = 960\n\n[platform]\n\n[player]\n",
      after: '[ground]\nw = 960\n\n[platform]\nBody = { kind = "dynamic" }\n\n[player]\n',
      added: 1,
      removed: 0,
    },
    "art/hero.png": { kind: "changed", text: false, before: null, after: null, added: null, removed: null },
  });
  // The game's own run fails at a step the engine names, with the change on disk.
  await page.evaluate(() => {
    window.__studio.test = {
      passed: false,
      runs: 1,
      failed: 1,
      run: "demo.toml",
      own: true,
      said: "the run first differs at step 80: player.Transform.x is 131.5 and was 131.0; last written by script demo.luau:2 in step.",
      problem: {
        file: "demo.luau",
        line: 1,
        code: null,
        error: true,
        message: "The test fails at step 80: player.Transform.x is 131.5 and was 131.0",
      },
      line: "player.Transform.x is 131.5 and was 131.0",
      step: 80,
      steps: 600,
      until: null,
      against: "accepted",
    } as never;
  });
  await changeOnTrial(page, ["demo.luau", "demo.toml", "art/hero.png"]);
  // The files on trial changed on disk, as the host says when a change comes on trial: the run
  // is tested again with them (the game's first test may have answered before the stub's).
  await page.evaluate(async () => {
    const projectPath = "/src/platform/project.ts";
    const { useProject } = await import(/* @vite-ignore */ projectPath);
    const root = useProject.getState().project.root;
    const modified = ["demo.luau", "demo.toml", "art/hero.png"].map((name) => `${root}/${name}`);
    window.__ipc.emit({ type: "fsChanged", created: [], modified, removed: [] });
  });
  const bar = conversation(page).getByRole("group", { name: "A change on trial" });
  await expect(bar).toContainText("3 changes on trial");
  // After the count, the files at their first changed line with what the host counted (said in
  // the bar where there is room); a picture has no line.
  await expect(bar.locator("[data-trial-names]")).toHaveText("hero.png · demo.luau:4 +2 −1 · demo.toml:5 +1");
  // In the narrow column the names take no room: the bar's last button ends inside the bar.
  const [barBox, keepBox] = [
    (await bar.boundingBox())!,
    (await bar.getByRole("button", { name: "Keep" }).boundingBox())!,
  ];
  expect(keepBox.x + keepBox.width).toBeLessThanOrEqual(barBox.x + barBox.width);
  // The transport says the run tested is the one with the change.
  await expect(
    page
      .getByRole("group", { name: "The game's test" })
      .getByRole("button", { name: "On trial, the run differs from step 80" }),
  ).toBeVisible();
  const drawer = conversation(page).getByRole("group", { name: "The changes on trial" });
  const before = page.getByTestId("studio-before");
  // Wait for the automatic opening; never race it with a click of the same toggle.
  await expect(before).toBeVisible();
  // The value the two runs part on has its lane, named as the test names it, with what it is
  // now and what it was at the step shown (one number where they are the same).
  const lane = page.getByRole("group", { name: "player.x" });
  await expect(lane.locator("[data-runs-at]")).toHaveText(/^-?[\d.]+( ← -?[\d.]+)?$/);
  // In the Things tree: the thing whose own lines in the scene file differ is on trial, and no other.
  const tree = page.getByRole("region", { name: "Things" });
  await expect(tree.locator("[data-trial-row]")).toHaveText(["on trial"]);
  await expect(tree.locator('[data-trial-row="e2.0"]')).toBeVisible();
  // The drawer: under the bar and over the composer, as wide as both, joined to both.
  await expect(drawer).toBeVisible();
  // Visibility precedes the effect that opens the first files and their text replies.
  // Read those before measuring: adding their lines moves the bar and the drawer.
  const rows = drawer.locator("[data-change]");
  await expect(rows).toHaveCount(3);
  const luau = drawer.locator('[data-change="demo.luau"]');
  await expect(luau.getByRole("button", { name: "demo.luau:4" })).toBeVisible();
  await expect(luau).toContainText("+2 −1");
  const lines = luau.getByRole("listitem");
  await expect(lines).toHaveText([
    '4−  set(ball, "Transform", "x", x + state.vx * dt)',
    "4+  if x <= RADIUS or x >= 320 - RADIUS then state.vx = -state.vx end",
    '5+  set(ball, "Transform", "x", math.clamp(x + state.vx * dt, RADIUS, 320 - RADIUS))',
  ]);
  const png = drawer.locator('[data-change="art/hero.png"]');
  await expect(png).not.toContainText("+");
  await expect(png).toContainText("Not text, or too long to show: only that it differs is known.");
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const composer = conversation(page).locator("[data-agent-composer][data-plain]");
  const [barAt, drawerAt, composerAt] = [
    (await bar.boundingBox())!,
    (await drawer.boundingBox())!,
    (await composer.boundingBox())!,
  ];
  expect(Math.abs(drawerAt.x - barAt.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(drawerAt.width - composerAt.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(barAt.y + barAt.height - drawerAt.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(drawerAt.y + drawerAt.height - composerAt.y)).toBeLessThanOrEqual(1);
  expect(Math.round((await luau.locator("> div").first().boundingBox())!.height)).toBe(28);
  // The gutter as the frame's (.vxa-dl): 4 in, the number in 22, the sign in 14, the text 40 in.
  expect(
    await lines.nth(1).evaluate((el) => {
      const x0 = el.getBoundingClientRect().x;
      return [...el.children].map((c) => {
        const b = c.getBoundingClientRect();
        return [Math.round(b.x - x0), Math.round(b.width)];
      });
    }),
  ).toEqual([
    [4, 22],
    [26, 14],
    [40, expect.any(Number)],
  ]);
  const token = (name: string, property = "color") =>
    page.evaluate(
      ({ name, property }) => {
        const probe = document.body.appendChild(document.createElement("i"));
        probe.style.setProperty(property, `var(${name})`);
        const said = getComputedStyle(probe).getPropertyValue(property);
        probe.remove();
        return said;
      },
      { name, property },
    );
  expect(await lines.nth(0).evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(
    await token("--s0", "background-color"),
  );
  expect(await lines.nth(1).evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(
    await token("--s2", "background-color"),
  );
  expect(await lines.nth(0).evaluate((el) => getComputedStyle(el).color)).toBe(await token("--ink4"));
  // A picture has no lines to show, and says so; folded and opened by the keyboard.
  await png.getByRole("button", { name: "Fold the lines of art/hero.png" }).focus();
  await page.keyboard.press("Enter");
  await expect(png).not.toContainText("Not text");
  const toml = drawer.locator('[data-change="demo.toml"]');
  await expect(toml.getByRole("listitem")).toHaveCount(0);
  await toml.getByRole("button", { name: "Show the lines of demo.toml" }).focus();
  await page.keyboard.press("Enter");
  await expect(toml.getByRole("listitem")).toHaveText(['5+Body = { kind = "dynamic" }']);
  await expect(toml.getByRole("button", { name: "demo.toml:5" })).toBeVisible();
  // Each file has its two ways out, in the frame's order; with nothing decided yet the foot says nothing.
  await expect(luau.getByRole("button")).toHaveText(["", "demo.luau:4", "Not this one", "Keep", "demo.luau:2"]);
  const foot = drawer.locator("[data-undo-foot]");
  await expect(foot).toHaveCount(0);
  // The rows to the pixel, as agents frame 2 draws them (.vxa-chh, .vxa-vd): a 12 px fold, the
  // place in mono 11, the counts, and two 20 px keys in 11.5.
  const rowAt = async (row: typeof luau) => {
    const head = row.locator("> div").first();
    const from = (await head.boundingBox())!;
    return head.evaluate(
      (el, x0) =>
        [...el.children].map((c) => {
          const b = c.getBoundingClientRect();
          return [Math.round((b.x - x0) * 10) / 10, Math.round(b.width * 10) / 10, b.height];
        }),
      from.x,
    );
  };
  const cells = await rowAt(luau);
  expect(cells[0]).toEqual([8, 12, 12]);
  expect(cells[1]!.slice(0, 1)).toEqual([26]);
  expect(cells[1]![2]).toBe(16);
  expect(cells[2]![2]).toBe(16);
  // (The frame's letters run 0.7 px longer over "Not this one": 80.3 wide there.)
  expect(cells[4]).toEqual([186.3, 79.6, 20]);
  expect(cells[5]![0]! + cells[5]![1]!).toBeCloseTo(314, 0);
  expect(cells[5]![2]).toBe(20);
  expect(cells[5]![0]! - cells[4]![0]! - cells[4]![1]!).toBeCloseTo(6, 0);
  const place = luau.getByRole("button", { name: "demo.luau:4" });
  expect(
    await place.evaluate((el) => {
      const style = getComputedStyle(el);
      return [style.fontSize, style.fontFamily.includes("Mono"), style.color, style.textDecorationLine];
    }),
  ).toEqual(["11px", true, await token("--ink"), "underline"]);
  expect(await luau.getByRole("button", { name: "Not this one" }).evaluate((el) => getComputedStyle(el).fontSize)).toBe(
    "11.5px",
  );
  // Under the lines of the file the engine names: what the test says of the run with the change.
  const verdict = luau.locator("[data-verdict]");
  await expect(verdict).toHaveText(
    "The run differs from step 80: player.Transform.x is 131.5 and was 131.0; last written by demo.luau:2.",
  );
  await expect(verdict).toHaveAttribute("data-verdict", "differs");
  expect(await verdict.locator("svg").evaluate((el) => getComputedStyle(el).color)).toBe(await token("--amb"));
  const [lastLine, verdictAt] = [(await lines.nth(2).boundingBox())!, (await verdict.boundingBox())!];
  expect(verdictAt.y).toBe(lastLine.y + lastLine.height);
  expect(await verdict.evaluate((el) => getComputedStyle(el).padding)).toBe("5px 8px 7px");
  // No other file is named by the engine: nothing is said under them.
  await expect(drawer.locator("[data-verdict]")).toHaveCount(1);
  // The picture is the drawer at rest: the keyboard's ring left on a chevron by the checks above
  // is let go first (the frame draws none).
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await shots(page, "a2-drawer");
  // Not this one on one file: that file is put back, the rest stays on trial and compared.
  await luau.getByRole("button", { name: "Not this one" }).click();
  await expect(rows).toHaveCount(2);
  await expect(bar).toContainText("2 changes on trial");
  expect(await ipcCalls(page, "engine_trial_discard_files")).toEqual([{ paths: ["demo.luau"] }]);
  await expect(before).toBeVisible();
  // Its row stays, decided: what was done with it, and the way back; the foot says what Undo takes back.
  const luauDone = drawer.locator('[data-decided][data-path="demo.luau"]');
  await expect(luauDone).toHaveAttribute("data-decided", "putBack");
  await expect(luauDone).toContainText("demo.luauput back as it was");
  await expect(luauDone.getByRole("button", { name: "Back on trial" })).toBeVisible();
  await expect(foot).toContainText("Undo: put back demo.luau");
  // Keep on another: one step too. Only the newest decision has its way back on its row.
  await png.getByRole("button", { name: "Keep" }).click();
  await expect(rows).toHaveCount(1);
  expect(await ipcCalls(page, "engine_trial_keep_files")).toEqual([{ paths: ["art/hero.png"] }]);
  const pngDone = drawer.locator('[data-decided][data-path="art/hero.png"]');
  await expect(pngDone).toContainText("art/hero.pngkept");
  await expect(pngDone.getByRole("button", { name: "Back on trial" })).toBeVisible();
  await expect(luauDone.getByRole("button", { name: "Back on trial" })).toHaveCount(0);
  await expect(foot).toContainText("Undo: kept art/hero.png");
  // The foot as the frame's (.vxa-rf): 26 high, the second ink, the key right after the words.
  expect((await foot.boundingBox())!.height).toBe(26);
  expect(await foot.evaluate((el) => getComputedStyle(el).color)).toBe(await token("--ink2"));
  const [words, cap] = [
    (await foot.locator("span").first().boundingBox())!,
    (await foot.locator("span").nth(1).boundingBox())!,
  ];
  expect(Math.round(cap.x - (words.x + words.width))).toBe(6);
  // A decided row: its mark 14 at 8, the place 6 after it (.vxa-chh).
  const done = await rowAt(pngDone);
  expect(done[0]).toEqual([8, 14, 14]);
  expect(done[1]![0]).toBe(28);
  expect(done.at(-1)![2]).toBe(20);
  await shots(page, "a2-drawer-decided");
  // Back on trial is Undo of that step: the file is on trial again, and the one before it has its way back.
  await pngDone.getByRole("button", { name: "Back on trial" }).click();
  await expect(pngDone).toHaveCount(0);
  await expect(rows).toHaveCount(2);
  await expect(foot).toContainText("Undo: put back demo.luau");
  // Done again from the title bar (or by its key), which asks first as Undo does: the second press makes the
  // decision again, and the row is back as decided, as if pressed here.
  await page.getByRole("banner").getByRole("button", { name: "Redo" }).click();
  await expect(
    page.locator("span[title]").filter({ hasText: "Redo: kept art/hero.png · press ⇧⌘Z again" }),
  ).toBeVisible();
  await expect(pngDone).toHaveCount(0);
  await page.getByRole("banner").getByRole("button", { name: "Redo" }).click();
  await expect(pngDone).toContainText("art/hero.pngkept");
  await expect(rows).toHaveCount(1);
  await expect(foot).toContainText("Undo: kept art/hero.png");
  await pngDone.getByRole("button", { name: "Back on trial" }).click();
  await expect(pngDone).toHaveCount(0);
  await luauDone.getByRole("button", { name: "Back on trial" }).focus();
  await page.keyboard.press("Enter");
  await expect(rows).toHaveCount(3);
  await expect(drawer.locator("[data-decided]")).toHaveCount(0);
  await expect(foot).toHaveCount(0);
  expect((await ipcCalls(page, "engine_trial_undo")).length).toBe(3);
  // The last file on trial is the whole change: kept as the whole is.
  await png.getByRole("button", { name: "Not this one" }).click();
  await luau.getByRole("button", { name: "Not this one" }).click();
  await expect(rows).toHaveCount(1);
  await toml.getByRole("button", { name: "Keep" }).click();
  await expect(drawer).toHaveCount(0);
  await expect(bar).toHaveCount(0);
  expect((await ipcCalls(page, "engine_trial_keep")).at(-1)).toEqual({ paths: null });
});

async function openTrialOrdering(page: Page) {
  await page.setViewportSize({ width: 1442, height: 862 });
  await stubDesktop(page);
  await stubStudioEngine(page);
  await detectStudioProject(page);
  await expect(page.getByRole("img", { name: "The game", exact: true })).toHaveAttribute("data-step", "0");
  await page.getByRole("textbox", { name: "Message" }).click();
  await stubTrialTexts(page, {
    "demo.luau": { kind: "changed", text: true, before: "old", after: "current", added: 1, removed: 1 },
  });
  await changeOnTrial(page, ["demo.luau"]);
  await expect(page.getByRole("group", { name: "The changes on trial" })).toContainText("current");
}

test("a reopened trial file keeps its latest text when an earlier read arrives last", async ({ workbench: page }) => {
  await openTrialOrdering(page);
  const drawer = page.getByRole("group", { name: "The changes on trial" });
  await drawer.getByRole("button", { name: "Fold the lines of demo.luau" }).click();
  await page.evaluate(() => {
    const read = window.__ipc.handlers.engine_trial_text!;
    let first = true;
    window.__ipc.handlers.engine_trial_text = (args) => {
      const answer = read(args) as object;
      if (!first) return { ...answer, after: "newest text" };
      first = false;
      return new Promise((done) => {
        (window as unknown as { __releaseText: () => void }).__releaseText = () =>
          done({ ...answer, after: "stale text" });
      });
    };
  });
  await drawer.getByRole("button", { name: "Show the lines of demo.luau" }).click();
  await expect
    .poll(() => page.evaluate(() => typeof (window as unknown as { __releaseText?: () => void }).__releaseText))
    .toBe("function");
  await drawer.getByRole("button", { name: "Fold the lines of demo.luau" }).click();
  await drawer.getByRole("button", { name: "Show the lines of demo.luau" }).click();
  await expect(drawer).toContainText("newest text");
  await page.evaluate(async () => {
    (window as unknown as { __releaseText: () => void }).__releaseText();
    // The stub's reply and the store's promise continuations run before this render.
    await new Promise<void>((done) => requestAnimationFrame(() => done()));
  });
  await expect(drawer).toContainText("newest text");
  await expect(drawer).not.toContainText("stale text");
});

test("the drawer keeps the newest undo step when an older stack read finishes later", async ({ workbench: page }) => {
  await openTrialOrdering(page);
  await page.evaluate(async () => {
    const path = "/src/features/studio/trial.ts";
    const { useTrial } = await import(/* @vite-ignore */ path);
    const h = window.__ipc.handlers;
    let releaseTop!: (value: unknown) => void;
    let releaseList!: (value: unknown) => void;
    let topStarted!: () => void;
    let listStarted!: () => void;
    const started = Promise.all([
      new Promise<void>((done) => {
        topStarted = done;
      }),
      new Promise<void>((done) => {
        listStarted = done;
      }),
    ]);
    h.engine_steps = () =>
      new Promise((done) => {
        releaseTop = done;
        topStarted();
      });
    h.engine_steps_list = () =>
      new Promise((done) => {
        releaseList = done;
        listStarted();
      });
    useTrial.setState({ undo: useTrial.getState().undo + 1 });
    await started;
    const top = { step: 2, kind: "kept", files: ["newest.luau"], undo: 2, redo: 0 };
    h.engine_steps = () => top;
    h.engine_steps_list = () => [{ ...top, undone: false, fromTop: 0 }];
    useTrial.setState({ undo: useTrial.getState().undo + 1 });
    (window as unknown as { __releaseStack: () => void }).__releaseStack = () => {
      releaseTop({ ...top, step: 1, files: ["stale.luau"] });
      releaseList([{ ...top, step: 1, files: ["stale.luau"], undone: false, fromTop: 0 }]);
    };
  });
  const drawer = page.getByRole("group", { name: "The changes on trial" });
  await expect(drawer.locator('[data-decided="kept"]')).toContainText("newest.luau");
  await page.evaluate(async () => {
    (window as unknown as { __releaseStack: () => void }).__releaseStack();
    await new Promise<void>((done) => requestAnimationFrame(() => done()));
  });
  await expect(drawer.locator('[data-decided="kept"]')).toContainText("newest.luau");
  await expect(drawer).not.toContainText("stale.luau");
  await expect(drawer.getByRole("button", { name: "Back on trial" })).toBeVisible();
});

test("Compare does not report a painted step until its bitmap finishes decoding", async ({ workbench: page }) => {
  await openTrialOrdering(page);
  await studioPicturesReady(page);
  await compareOff(page);
  // Decode all requested bitmaps, then hold their delivery. Main and kept pictures may both ask.
  await page.evaluate(() => {
    const decode = window.createImageBitmap.bind(window);
    const w = window as unknown as { __decoded: (() => void)[]; __holdDecode: boolean };
    w.__decoded = [];
    w.__holdDecode = true;
    window.createImageBitmap = (async (...args: Parameters<typeof createImageBitmap>) => {
      const bitmap = await decode(...args);
      if (w.__holdDecode) await new Promise<void>((done) => w.__decoded.push(done));
      return bitmap;
    }) as typeof createImageBitmap;
  });
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  const before = page.getByTestId("studio-before");
  await expect(before).toBeVisible();
  await expect(before).not.toHaveAttribute("data-step");
  await page.evaluate(() => {
    const w = window as unknown as { __decoded: (() => void)[]; __holdDecode: boolean };
    w.__holdDecode = false;
    for (const done of w.__decoded) done();
  });
  await expect(before).toHaveAttribute("data-step", "0");
  await studioPicturesReady(page);
});
