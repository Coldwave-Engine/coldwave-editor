/**
 * The phone's own bar over the phone's view: it lies along the phone's top, stands up when
 * dragged to a side and snaps to whichever edge it is let go nearest, keeps that place, and is
 * quiet until the phone is pointed at. Each press runs the command of the same words (the one
 * the command search runs), a press an iPhone cannot take is dimmed with why, and Let agents
 * play is the person's switch. The engine and the Display are stubbed with what they answer.
 */
import type { Locator, Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

test.setTimeout(60_000);

const SIMULATOR = {
  id: "sim:AAAAAAAA-0000-4000-8000-000000000017",
  name: "iPhone 17",
  kind: "ios",
  real: false,
  ready: true,
  state: "booted",
  os: "iOS 27.2",
  serial: null,
  screen: { w: 1206, h: 2622, scale: 3, corner: 186, cutout: { kind: "island", x: null, y: null, w: null, h: null } },
};
const EMULATOR = {
  id: "android:emulator-5554",
  name: "coldwave36",
  kind: "android",
  real: false,
  ready: true,
  state: "ready",
  os: "16",
  serial: "emulator-5554",
  screen: { w: 1080, h: 2400, scale: 2.625, corner: null, cutout: { kind: "rect", x: 486, y: 0, w: 108, h: 136 } },
};

async function playOn(page: Page, row: string) {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate(
    ({ phones }) => {
      const h = window.__ipc.handlers;
      let side = false;
      h.engine_phones = () => ({ phones, ios: null, android: null, engine: null });
      h.engine_phone_play = ({ phone, onEvent }) => {
        const p = phone as { kind: string; serial: string | null };
        const send = (event: unknown) => window.__ipc.send(onEvent, event);
        send({
          kind: "device",
          udid: p.kind === "ios" ? "AAAAAAAA-0000-4000-8000-000000000017" : null,
          serial: p.serial,
        });
        send({ kind: "phase", phase: "playing" });
        return {
          end: { code: 0, stopped: false, refusal: null },
          playing: true,
          plain: null,
          fetch: false,
          ms: 9400,
          app: "dev.coldwave.acme",
        };
      };
      h.engine_phone_stop = () => true;
      h.engine_phone_agents = ({ allowed }) => allowed;
      let frame: ((w: number, h: number) => void) | null = null;
      // The device turns, and the Display's next picture of it is turned too.
      h.engine_phone_turn = ({ side: to }) => {
        side = to === null ? !side : (to as boolean);
        if (side) frame?.(2400, 1080);
        else frame?.(1080, 2400);
        return side;
      };
      h.engine_phone_press = () => null;
      h.engine_phone_screenshot = () => "/games/acme/export/screenshots/coldwave36 1.png";
      h.display_simulators = () => ({
        targets: [
          { id: "ios:AAAAAAAA-0000-4000-8000-000000000017", name: "iPhone 17", kind: "ios", ready: true },
          { id: "android:9:emulator-5554", name: "coldwave36", kind: "android", ready: true },
        ],
        androidError: null,
        iosError: null,
      });
      h.display_open_simulator = ({ simulatorId }) => ({
        id: `session-${simulatorId as string}`,
        window: { id: 0, app: "Simulator", title: "", width: 0, height: 0 },
        interactive: false,
        controlEpoch: 0,
        simulator: (simulatorId as string).startsWith("ios:") ? "ios" : "android",
        targetId: simulatorId,
      });
      h.display_mode = ({ sessionId, interactive }) => ({
        id: sessionId,
        window: { id: 0, app: "Android emulator", title: "", width: 0, height: 0 },
        interactive,
        controlEpoch: 1,
        simulator: "android",
      });
      h.display_stream = ({ sessionId, onFrame }) => {
        let sequence = 0;
        frame = (w, h) => {
          const canvas = document.createElement("canvas");
          [canvas.width, canvas.height] = [w / 20, h / 20];
          const g = canvas.getContext("2d")!;
          g.fillStyle = "#15171c";
          g.fillRect(0, 0, w, h);
          const png = canvas.toDataURL("image/png").split(",")[1];
          window.__ipc.send(onFrame, {
            sequence: ++sequence,
            sessionId,
            geometryRevision: sequence,
            width: w,
            height: h,
            jpeg: "",
            png,
          });
        };
        frame(1080, 2400);
        return new Promise(() => {});
      };
      h.display_ack = () => null;
      h.display_close = () => null;
      h.display_input = () => null;
    },
    { phones: [SIMULATOR, EMULATOR] },
  );
  await detectStudioProject(page);
  await page.evaluate(async () => {
    const path = "/src/platform/project.ts";
    const { useProject } = await import(/* @vite-ignore */ path);
    const { project } = useProject.getState();
    useProject.setState({ project: { ...project, sessionId: "project-session" } });
  });
  await page.getByTestId("studio-target").click();
  await page.getByRole("menu").getByRole("menuitemcheckbox", { name: row }).click();
  await expect(view(page).getByRole("status")).toContainText("Playing on");
}

const view = (page: Page) => page.getByRole("region", { name: "The phone", exact: true });
const bar = (page: Page) => view(page).getByRole("toolbar", { name: "The phone's bar" });
const device = (page: Page) => view(page).locator("[data-phone-device]");
const press = (page: Page, name: string) => bar(page).getByRole("button", { name, exact: true });

async function run(page: Page, id: string, arg?: unknown) {
  await page.evaluate(
    async ({ id, arg }) => {
      const path = "/src/platform/actions.ts";
      await (await import(/* @vite-ignore */ path)).executeAction(id, arg);
    },
    { id, arg },
  );
}

/** Drags the bar by its grip to a point just past `edge` of the phone. */
async function dragTo(page: Page, edge: "top" | "bottom" | "left" | "right") {
  const grip = (await bar(page)
    .getByRole("button", { name: /^Move the phone's bar/ })
    .boundingBox())!;
  const phone = (await device(page).boundingBox())!;
  const middle = { x: phone.x + phone.width / 2, y: phone.y + phone.height / 2 };
  const to = {
    top: { x: middle.x, y: phone.y - 30 },
    bottom: { x: middle.x, y: phone.y + phone.height + 30 },
    left: { x: phone.x - 30, y: middle.y },
    right: { x: phone.x + phone.width + 30, y: middle.y },
  }[edge];
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
}

/** Where the bar stands against the phone: the gap on its side, and the way it lies. */
async function standing(page: Page, edge: "top" | "bottom" | "left" | "right", orientation: string) {
  await expect(bar(page)).toHaveAttribute("data-edge", edge);
  await expect(bar(page)).toHaveAttribute("aria-orientation", orientation);
  await expect
    .poll(async () => {
      const b = (await bar(page).boundingBox())!;
      const p = (await device(page).boundingBox())!;
      const gap = {
        top: p.y - (b.y + b.height),
        bottom: b.y - (p.y + p.height),
        left: p.x - (b.x + b.width),
        right: b.x - (p.x + p.width),
      }[edge];
      const lies = b.width > b.height ? "horizontal" : "vertical";
      return `${Math.round(gap)} ${lies}`;
    })
    .toBe(`12 ${orientation}`);
}

const opacity = (l: Locator) => l.evaluate((el) => Number(getComputedStyle(el).opacity));

test("The bar stands beside an upright phone, turns with it, and keeps the side chosen for each way it stands", async ({
  workbench: page,
}) => {
  await playOn(page, "coldwave36 — Android emulator");
  // Upright: it stands up at the phone's right, where the free room is.
  await standing(page, "right", "vertical");
  // Quiet until the phone is pointed at.
  await page.mouse.move(2, 2);
  await expect.poll(() => opacity(bar(page))).toBe(0);
  await device(page).hover();
  await expect.poll(() => opacity(bar(page))).toBe(1);
  // Its device at the top, its state at the foot.
  const order = await bar(page)
    .locator("button, input, [data-tone]")
    .evaluateAll((all) => all.map((el) => el.getAttribute("aria-label") ?? el.getAttribute("data-tone")));
  expect(order.slice(1)).toEqual([
    "The phone: coldwave36. Choose another",
    "Stop the game on the phone",
    "Rotate the phone",
    "Go home on the phone",
    "Go back on the phone",
    "Keep a screenshot of the phone",
    "Let agents play the phone",
    "playing",
  ]);
  // Dragged to the other side it snaps there.
  await dragTo(page, "left");
  await standing(page, "left", "vertical");

  // Rotate: the phone lies on its side and the bar turns with it, flat over the phone.
  await press(page, "Rotate the phone").click();
  await expect(view(page).locator("[data-turning]")).toHaveAttribute("data-turning", "side");
  await standing(page, "top", "horizontal");
  await dragTo(page, "bottom");
  await standing(page, "bottom", "horizontal");
  // Upright again: the side chosen for upright is kept, and so is the one for on its side.
  await device(page).hover();
  await press(page, "Rotate the phone").click();
  await standing(page, "left", "vertical");
  await run(page, "studio.phone.rotate", "side");
  await standing(page, "bottom", "horizontal");
  // The grip takes an arrow key too, as the command of the same words.
  await bar(page)
    .getByRole("button", { name: /^Move the phone's bar/ })
    .press("ArrowUp");
  await standing(page, "top", "horizontal");

  // The sides are remembered: the phone shown again has its bar where it was left.
  expect(JSON.parse((await page.evaluate(() => localStorage.getItem("coldwave.phone.bar")))!)).toEqual({
    upright: "left",
    turned: "top",
  });
  await view(page).getByRole("button", { name: "Back to the game" }).click();
  await expect(view(page)).toHaveCount(0);
  await run(page, "studio.phone.view");
  await standing(page, "top", "horizontal");
});

test("Each press runs its command, the one the command search runs; the device menu closes on Esc or a click outside, and nothing else", async ({
  workbench: page,
}) => {
  await playOn(page, "coldwave36 — Android emulator");
  await device(page).hover();
  await press(page, "Rotate the phone").click();
  await expect.poll(() => ipcCalls(page, "engine_phone_turn")).toEqual([{ side: null }]);
  await press(page, "Go home on the phone").click();
  await press(page, "Go back on the phone").click();
  await expect.poll(() => ipcCalls(page, "engine_phone_press")).toEqual([{ button: "home" }, { button: "back" }]);
  await press(page, "Keep a screenshot of the phone").click();
  await expect.poll(async () => (await ipcCalls(page, "engine_phone_screenshot")).length).toBe(1);
  await expect(page.getByText("The phone's screen is kept")).toBeVisible();
  // The command search's twins go the same way.
  await run(page, "studio.phone.rotate", "upright");
  await run(page, "studio.phone.home");
  await run(page, "studio.phone.back");
  await run(page, "studio.phone.screenshot");
  await expect.poll(() => ipcCalls(page, "engine_phone_turn")).toEqual([{ side: null }, { side: false }]);
  expect(await ipcCalls(page, "engine_phone_press")).toEqual([
    { button: "home" },
    { button: "back" },
    { button: "home" },
    { button: "back" },
  ]);
  expect(await ipcCalls(page, "engine_phone_screenshot")).toHaveLength(2);

  // The device menu: the phones, and Look for phones again. Esc closes it and nothing else.
  const chip = bar(page).getByRole("button", { name: "The phone: coldwave36. Choose another" });
  await chip.click();
  const menu = page.getByRole("menu", { name: "Phones" });
  await expect(menu.getByRole("menuitemcheckbox", { name: "coldwave36 — Android emulator" })).toBeChecked();
  await expect(menu.getByRole("menuitem", { name: "Look for phones again" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(view(page)).toBeVisible();
  await expect(view(page).getByRole("status")).toContainText("Playing on coldwave36");
  // A click outside it closes it and is spent: the phone's screen under it is not touched.
  await chip.click();
  await expect(menu).toBeVisible();
  await expect(bar(page)).toHaveAttribute("data-held", "true");
  const screen = (await view(page)
    .getByRole("img", { name: /^The phone's screen/ })
    .boundingBox())!;
  await page.mouse.click(screen.x + screen.width / 2, screen.y + screen.height / 2);
  await expect(menu).toHaveCount(0);
  expect(await ipcCalls(page, "display_input")).toEqual([]);

  // Stop, then Play on the same phone.
  await press(page, "Stop the game on the phone").click();
  await expect.poll(async () => (await ipcCalls(page, "engine_phone_stop")).length).toBe(1);
  await expect(press(page, "Rotate the phone")).toBeDisabled();
  await press(page, "Play on coldwave36").click();
  await expect.poll(async () => (await ipcCalls(page, "engine_phone_play")).length).toBe(2);
  // A row of the menu plays on another device.
  await chip.click();
  await menu.getByRole("menuitemcheckbox", { name: "iPhone 17 — iPhone simulator" }).click();
  await expect.poll(async () => (await ipcCalls(page, "engine_phone_play")).length).toBe(3);
  expect(((await ipcCalls(page, "engine_phone_play"))[2]!.phone as { id: string }).id).toBe(SIMULATOR.id);
});

test("On the iPhone simulator Rotate, Home and Back are dimmed with why, and agents cannot be let play", async ({
  workbench: page,
}) => {
  await playOn(page, "iPhone 17 — iPhone simulator");
  await device(page).hover();
  for (const [name, why] of [
    ["Rotate the phone", "turned in the Simulator app"],
    ["Go home on the phone", "Home is in the Simulator app"],
    ["Go back on the phone", "no Back button"],
  ]) {
    await expect(press(page, name!)).toBeDisabled();
    await expect(press(page, name!)).toHaveAttribute("data-tooltip-description", new RegExp(why!));
    await press(page, name!).click({ force: true });
  }
  expect(await ipcCalls(page, "engine_phone_turn")).toEqual([]);
  expect(await ipcCalls(page, "engine_phone_press")).toEqual([]);
  // Its screen is kept all the same.
  await expect(press(page, "Keep a screenshot of the phone")).toBeEnabled();
  const agents = bar(page).getByRole("checkbox", { name: "Let agents play the phone" });
  await expect(agents).toBeDisabled();
  await agents.click({ force: true });
  await expect(agents).not.toBeChecked();
  expect(await ipcCalls(page, "engine_phone_agents")).toEqual([]);
  // Upright, it stands beside the phone, at the side chosen.
  await expect(bar(page)).toHaveAttribute("aria-orientation", "vertical");
  await run(page, "studio.phone.bar", "left");
  await expect(bar(page)).toHaveAttribute("data-edge", "left");
});

test("Let agents play is the person's switch on the bar, and their own touch takes it back", async ({
  workbench: page,
}) => {
  await playOn(page, "coldwave36 — Android emulator");
  await device(page).hover();
  const agents = bar(page).getByRole("checkbox", { name: "Let agents play the phone" });
  await expect(agents).toBeEnabled();
  await agents.check();
  await expect.poll(() => ipcCalls(page, "engine_phone_agents")).toEqual([{ allowed: true }]);
  await agents.uncheck();
  await expect.poll(() => ipcCalls(page, "engine_phone_agents")).toEqual([{ allowed: true }, { allowed: false }]);
  // The command search's twin turns the same switch.
  await run(page, "studio.phone.agents", true);
  await expect(agents).toBeChecked();
  // A touch of the person's own on the screen takes it back.
  const screen = (await view(page).getByRole("img", { name: "The phone's screen: press to touch it" }).boundingBox())!;
  await page.mouse.click(screen.x + screen.width / 2, screen.y + screen.height / 2);
  await expect(agents).not.toBeChecked();
});

test("A refused play leads with what to do, the engine's sentence under Details, and the screen says it short", async ({
  workbench: page,
}) => {
  await playOn(page, "coldwave36 — Android emulator");
  await page.evaluate(() => {
    window.__ipc.handlers.engine_phone_play = () => ({
      end: {
        code: 1,
        stopped: false,
        refusal: {
          code: "E0517",
          message: "this `frost` was built from the engine at commit aaaa, and the checkout is now at bbbb",
        },
      },
      playing: false,
      plain: "The engine's checkout has moved on since this frost was built: build frost again there, then play again.",
      fetch: false,
      ms: 900,
      app: null,
    });
  });
  await device(page).hover();
  await press(page, "Stop the game on the phone").click();
  await press(page, "Play on coldwave36").click();
  const line = view(page).getByRole("status");
  await expect(line.locator("span").first()).toHaveText(/^The engine's checkout has moved on/);
  const sentence = line.getByText("this `frost` was built from the engine");
  await expect(sentence).toBeHidden();
  await line.getByText("Details", { exact: true }).click();
  await expect(sentence).toBeVisible();
  // On the screen, once and short.
  const screen = view(page).getByRole("img", { name: /^The phone's screen/ });
  await expect(screen).toHaveText("Can't play: frost is older than the engine's checkout");
  await expect(bar(page).getByText("Not playing")).toBeVisible();
});
