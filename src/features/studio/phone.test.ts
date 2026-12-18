/**
 * The game on a phone, as the window reads it: which of the Display's targets is the device
 * the play went to, the words of the state line, the safe area a player printed, the device's
 * shape from the engine's screen, and the device menu's rows.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));

import type { EnginePhone } from "@/platform/ipc";
import { displayTargetOf, stepWords, usePhone, type PhonePlay } from "./phone";
import { phoneMenu } from "./PhoneMenu";
import { safeAreaOf, shapeOf } from "./PhoneView";

const tx = ((text: string | TemplateStringsArray, ...values: unknown[]) =>
  typeof text === "string" ? text : text.reduce((out, s, i) => out + String(values[i - 1]) + s)) as never;

const simulator: EnginePhone = {
  id: "sim:AAAAAAAA-0000-4000-8000-000000000017",
  name: "iPhone 17",
  kind: "ios",
  real: false,
  ready: false,
  state: "shutdown",
  os: "iOS 27.2",
  serial: null,
  screen: { w: 1206, h: 2622, scale: 3, corner: 186, cutout: { kind: "island", x: null, y: null, w: null, h: null } },
};
const emulator: EnginePhone = {
  id: "avd:coldwave36",
  name: "coldwave36",
  kind: "android",
  real: false,
  ready: false,
  state: "stopped",
  os: null,
  serial: null,
  screen: null,
};
const phone: EnginePhone = {
  ...emulator,
  id: "android:TESTSERIAL01",
  name: "Pixel 7",
  real: true,
  state: "unauthorized",
};

function played(step: PhonePlay["step"], more: Partial<PhonePlay> = {}): PhonePlay {
  return {
    id: 1,
    phone: simulator,
    step,
    lines: [],
    refusal: null,
    code: null,
    plain: null,
    fetch: false,
    ms: null,
    again: false,
    udid: null,
    serial: null,
    side: false,
    ...more,
  };
}

describe("the game on a phone", () => {
  it("opens the device the play went to, and nothing else, in the Display", () => {
    const targets = [
      { id: "android:7:emulator-5556", ready: true },
      { id: "android:9:emulator-5554", ready: true },
      { id: "ios:AAAAAAAA-0000-4000-8000-000000000017", ready: true },
      { id: "ios:BBBBBBBB-0000-4000-8000-000000000018", ready: false },
    ];
    expect(displayTargetOf({ udid: "AAAAAAAA-0000-4000-8000-000000000017", serial: null }, targets)).toBe(
      "ios:AAAAAAAA-0000-4000-8000-000000000017",
    );
    expect(displayTargetOf({ udid: null, serial: "emulator-5554" }, targets)).toBe("android:9:emulator-5554");
    // Not ready in the Display (no helper, not booted): not opened.
    expect(displayTargetOf({ udid: "BBBBBBBB-0000-4000-8000-000000000018", serial: null }, targets)).toBeNull();
    // A phone in a hand is not among the Display's targets.
    expect(displayTargetOf({ udid: null, serial: "TESTSERIAL01" }, targets)).toBeNull();
    expect(displayTargetOf({ udid: null, serial: null }, targets)).toBeNull();
  });

  it("says each step of a play in one line, with the time the host measured", () => {
    expect(stepWords(played("booting"))).toBe("Starting iPhone 17…");
    expect(stepWords(played("building"))).toBe("Building the app…");
    expect(stepWords(played("installing"))).toBe("Installing on iPhone 17…");
    expect(stepWords(played("playing", { ms: 41_234 }))).toBe("Playing on iPhone 17 · 41.2 s from the press");
    expect(stepWords(played("playing", { ms: 9_870, again: true }))).toBe(
      "Playing on iPhone 17 · the save reached it in 9.9 s",
    );
    // A refusal is the engine's own sentence.
    expect(stepWords(played("failed", { refusal: "`frost export ios` needs Xcode" }))).toBe(
      "`frost export ios` needs Xcode",
    );
    expect(stepWords(played("stopped"))).toBe("Stopped on iPhone 17");
  });

  it("reads the safe area a player printed, and draws the engine's corners and cutout", () => {
    expect(safeAreaOf(["the app's id is x", "safe area [0, 186, 0, 102] in 2622 by 1206"])).toEqual({
      inset: [0, 186, 0, 102],
      w: 2622,
      h: 1206,
    });
    expect(safeAreaOf(["playing on coldwave36"])).toBeNull();
    const upright = shapeOf(simulator.screen, 1206, 2622);
    expect(upright.corner).toBeCloseTo(186 / 1206);
    expect(upright.cutout?.island).toBe(true);
    // On its side the island is at the left.
    const side = shapeOf(simulator.screen, 2622, 1206);
    expect(side.cutout!.x).toBeLessThan(0.05);
    expect(side.cutout!.h).toBeGreaterThan(side.cutout!.w);
    // A camera hole is where the engine says.
    const hole = shapeOf(
      { w: 1080, h: 2400, scale: 2.625, corner: null, cutout: { kind: "rect", x: 486, y: 0, w: 108, h: 136 } },
      1080,
      2400,
    );
    expect(hole.cutout).toMatchObject({ x: 0.45, y: 0, w: 0.1, island: false });
    expect(shapeOf(null, 1, 2).cutout).toBeNull();
  });

  it("lists every device as a choice in its menu, the last one ticked, a phone in a hand marked, and why a system has none", () => {
    usePhone.setState({
      phones: [phone, simulator, emulator],
      none: ["Install Xcode and its iOS platform (Xcode › Settings › Components) to play in the iPhone simulator."],
      last: emulator.id,
      play: null,
      shown: false,
    });
    const rows = phoneMenu(tx);
    const devices = rows.filter((row) => "action" in row && row.action === "studio.phone.play");
    expect(devices.map((row) => ("label" in row ? row.label : ""))).toEqual([
      "Pixel 7 — Android phone · unauthorized",
      "iPhone 17 — iPhone simulator · not running",
      "coldwave36 — Android emulator · not running",
    ]);
    expect(devices.map((row) => ("checked" in row ? row.checked : null))).toEqual([false, false, true]);
    // Why a system has none is a line of the menu, not a command.
    expect(rows).toContainEqual({ kind: "header", label: expect.stringMatching(/^Install Xcode/) });
    // The phone's own controls are in its view: the menu offers only the devices.
    expect(rows.filter((row) => "action" in row && row.action !== "studio.phone.play")).toEqual([]);
  });
});
