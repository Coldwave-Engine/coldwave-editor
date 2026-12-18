/**
 * The game on a phone: the device menu beside where the game goes, one press to play there,
 * the state line through the engine's steps, the phone's screen from the Display in place of
 * the game, a press on it sent as a tap, and a refusal said with what to install. The engine
 * and the Display are stubbed with what r465 and the Display answer; the engine crate's tests
 * hold the door to reading the engine's own lines into these steps.
 */
import type { Page } from "@playwright/test";
import { expect, ipcCalls, stubDesktop, test } from "./fixtures";
import { detectStudioProject, stubStudioEngine } from "./studioFixture";

test.setTimeout(60_000);

declare global {
  interface Window {
    __phone: { go(): void; refuse: boolean };
  }
}

const SIMULATOR = {
  id: "sim:AAAAAAAA-0000-4000-8000-000000000017",
  name: "iPhone 17",
  kind: "ios",
  real: false,
  ready: false,
  state: "shutdown",
  os: "iOS 27.2",
  serial: null,
  screen: null,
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

async function openGame(page: Page) {
  await stubDesktop(page);
  await stubStudioEngine(page);
  await page.evaluate(
    ({ phones }) => {
      const h = window.__ipc.handlers;
      let release: (() => void) | null = null;
      window.__phone = {
        go: () => release?.(),
        refuse: false,
      };
      h.engine_phones = () => ({ phones, ios: null, android: null, engine: null });
      h.engine_phone_play = async ({ phone, onEvent }) => {
        const p = phone as { kind: string; serial: string | null };
        const send = (event: unknown) => window.__ipc.send(onEvent, event);
        if (window.__phone.refuse) {
          send({ kind: "phase", phase: "building" });
          return {
            end: {
              code: 1,
              stopped: false,
              refusal: { code: "E0500", message: "`frost export ios` needs Xcode with the iphonesimulator SDK" },
            },
            playing: false,
            plain: "Install Xcode and its iOS platform (Xcode › Settings › Components), then play again.",
            fetch: false,
            ms: 1200,
            app: null,
          };
        }
        if (p.kind === "ios") {
          send({ kind: "phase", phase: "booting" });
          await new Promise<void>((go) => (release = go));
          send({ kind: "device", udid: "AAAAAAAA-0000-4000-8000-000000000017", serial: null });
        } else send({ kind: "device", udid: null, serial: p.serial });
        send({ kind: "phase", phase: "building" });
        send({ kind: "line", text: "the app's id is dev.coldwave.acme" });
        send({ kind: "phase", phase: "installing" });
        send({ kind: "phase", phase: "playing" });
        return {
          end: { code: 0, stopped: false, refusal: null },
          playing: true,
          plain: null,
          fetch: false,
          ms: 41234,
          app: "dev.coldwave.acme",
        };
      };
      h.engine_phone_stop = () => true;
      h.engine_phone_agents = ({ allowed }) => allowed;
      // The Display: the device among its targets, a session, and one picture of its screen.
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
        const canvas = document.createElement("canvas");
        [canvas.width, canvas.height] = [54, 120];
        const g = canvas.getContext("2d")!;
        g.fillStyle = "#15171c";
        g.fillRect(0, 0, 54, 120);
        g.fillStyle = "#f2364b";
        g.fillRect(20, 80, 10, 10);
        const png = canvas.toDataURL("image/png").split(",")[1];
        window.__ipc.send(onFrame, {
          sequence: 1,
          sessionId,
          geometryRevision: 1,
          width: 1080,
          height: 2400,
          jpeg: "",
          png,
        });
        return new Promise(() => {});
      };
      h.display_ack = () => null;
      h.display_close = () => null;
      h.display_input = () => null;
    },
    { phones: [SIMULATOR, EMULATOR] },
  );
  await detectStudioProject(page);
  // The Display opens a device for the project's session, which the stubbed project is given here.
  await page.evaluate(async () => {
    const path = "/src/platform/project.ts";
    const { useProject } = await import(/* @vite-ignore */ path);
    const { project } = useProject.getState();
    useProject.setState({ project: { ...project, sessionId: "project-session" } });
  });
}

const view = (page: Page) => page.getByRole("region", { name: "The phone", exact: true });

async function playOn(page: Page, row: string) {
  await page.getByTestId("studio-target").click();
  await page.getByRole("menu").getByRole("menuitemcheckbox", { name: row }).click();
}

test("A press in the device menu plays the game on the iPhone simulator, its screen in place of the game", async ({
  workbench: page,
}) => {
  await openGame(page);
  // The device menu is the lower part of the target's menu: the bar keeps the frame's controls.
  await page.getByTestId("studio-target").click();
  const menu = page.getByRole("menu");
  await expect(menu).toContainText("Play on a phone");
  await expect(
    menu.getByRole("menuitemcheckbox", { name: "iPhone 17 — iPhone simulator · not running" }),
  ).toBeVisible();
  await expect(menu.getByRole("menuitemcheckbox", { name: "coldwave36 — Android emulator" })).toBeVisible();
  await menu.getByRole("menuitemcheckbox", { name: "iPhone 17 — iPhone simulator · not running" }).click();

  // The phone stands in place of the game, and its line follows the engine's steps.
  await expect(view(page)).toBeVisible();
  await expect(page.locator("[data-stage]")).toBeHidden();
  const line = view(page).getByRole("status");
  await expect(line).toHaveText("Starting iPhone 17…");
  await page.evaluate(() => window.__phone.go());
  await expect(line).toHaveText("Playing on iPhone 17 · 41.2 s from the press");
  // The Display's picture of the simulator's screen, which takes no touch from here.
  await expect(view(page).getByRole("img", { name: "The phone's screen", exact: true }).locator("img")).toBeVisible();
  await expect(view(page)).toContainText("touch it in the Simulator app");
  expect((await ipcCalls(page, "display_open_simulator"))[0]).toMatchObject({
    simulatorId: "ios:AAAAAAAA-0000-4000-8000-000000000017",
  });
  // The device is remembered: the menu ticks it.
  await page.getByTestId("studio-target").click();
  await expect(
    page.getByRole("menu").getByRole("menuitemcheckbox", { name: "iPhone 17 — iPhone simulator · not running" }),
  ).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");

  await view(page).getByRole("button", { name: "Stop" }).click();
  await expect(line).toContainText("Stopped on iPhone 17");
  expect(await ipcCalls(page, "engine_phone_stop")).toHaveLength(1);
  await view(page).getByRole("button", { name: "Back to the game" }).click();
  await expect(view(page)).toHaveCount(0);
  // The target's menu offers the devices as a choice beside Desktop and Web, and no other command.
  await page.getByTestId("studio-target").click();
  await expect(page.getByRole("menu").getByRole("menuitem")).toHaveText(["Play in a window", "Play in the browser"]);
  await expect(page.locator("[data-stage]")).toBeVisible();
});

test("On the Android emulator a press on its screen is a tap, and it takes back the agents' leave", async ({
  workbench: page,
}) => {
  await openGame(page);
  await playOn(page, "coldwave36 — Android emulator");
  await expect(view(page).getByRole("status")).toHaveText("Playing on coldwave36 · 41.2 s from the press");
  const screen = view(page).getByRole("img", { name: "The phone's screen: press to touch it" });
  await expect(screen.locator("img")).toBeVisible();
  await view(page).getByRole("checkbox", { name: "Let agents play" }).check();
  await expect.poll(() => ipcCalls(page, "engine_phone_agents")).toEqual([{ allowed: true }]);
  const box = (await screen.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 4);
  await expect.poll(async () => (await ipcCalls(page, "display_input")).length).toBe(1);
  const [sent] = await ipcCalls(page, "display_input");
  expect(sent!.input).toMatchObject({ type: "click" });
  expect((sent!.input as { x: number }).x).toBeCloseTo(0.5, 1);
  expect((sent!.input as { y: number }).y).toBeCloseTo(0.25, 1);
  await expect(view(page).getByRole("checkbox", { name: "Let agents play" })).not.toBeChecked();
});

test("A refusal is the engine's sentence, with what to install", async ({ workbench: page }) => {
  await openGame(page);
  await page.evaluate(() => (window.__phone.refuse = true));
  await playOn(page, "iPhone 17 — iPhone simulator · not running");
  const line = view(page).getByRole("status");
  await expect(line).toContainText("`frost export ios` needs Xcode with the iphonesimulator SDK");
  await expect(line).toContainText("Install Xcode and its iOS platform");
  await expect(line.getByRole("button", { name: "Play again" })).toBeVisible();
});
