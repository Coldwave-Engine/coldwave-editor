/**
 * The phone's own bar, as the window reads it: the edge of the phone a drag ends nearest, the
 * place remembered, each press's action, and which presses a device cannot take, with why.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));

import type { EnginePhone } from "@/platform/ipc";
import { refusedShort, type PhonePlay } from "./phone";
import { barPresses } from "./PhoneBar";
import { agentsWhy, barEdge, barState, barVertical, edgeNear, setBarEdge, usePhoneBar } from "./phoneDock";

const phone = (kind: "ios" | "android", real: boolean): EnginePhone => ({
  id: `${kind}:${real ? "phone" : "sim"}`,
  name: kind === "ios" ? "iPhone 17" : "coldwave36",
  kind,
  real,
  ready: true,
  state: "ready",
  os: null,
  serial: kind === "android" ? "emulator-5554" : null,
  screen: null,
});

const play = (p: EnginePhone, step: PhonePlay["step"] = "playing"): PhonePlay => ({
  id: 1,
  phone: p,
  step,
  lines: [],
  refusal: null,
  code: null,
  plain: null,
  fetch: false,
  ms: 9_400,
  again: false,
  udid: null,
  serial: p.serial,
  side: false,
});

const dimmed = (p: PhonePlay) =>
  Object.fromEntries(
    barPresses(p)
      .filter((press) => press.why)
      .map((press) => [press.id, press.why]),
  );

describe("the phone's bar", () => {
  beforeEach(() => localStorage.clear());

  it("stands beside an upright phone and lies over or under one on its side, on the side chosen for each", () => {
    expect(usePhoneBar.getState()).toEqual({ upright: "right", turned: "top" });
    expect(barEdge(usePhoneBar.getState(), false)).toBe("right");
    expect(barEdge(usePhoneBar.getState(), true)).toBe("top");
    setBarEdge("left");
    setBarEdge("bottom");
    // A turn changes which way it lies, never the side chosen for the other way.
    expect(barEdge(usePhoneBar.getState(), false)).toBe("left");
    expect(barEdge(usePhoneBar.getState(), true)).toBe("bottom");
    expect(JSON.parse(localStorage.getItem("coldwave.phone.bar")!)).toEqual({ upright: "left", turned: "bottom" });
    setBarEdge("middle");
    expect(usePhoneBar.getState()).toEqual({ upright: "left", turned: "bottom" });
    setBarEdge("right");
    setBarEdge("top");
    expect([barVertical("top"), barVertical("bottom"), barVertical("left"), barVertical("right")]).toEqual([
      false,
      false,
      true,
      true,
    ]);
  });

  it("snaps a dragged bar to the side of the phone the pointer is on", () => {
    // A phone 200 by 400 at (100, 100): its middle is (200, 300).
    const box = new DOMRect(100, 100, 200, 400);
    expect(edgeNear({ x: 150, y: 40 }, box, false)).toBe("left");
    expect(edgeNear({ x: 260, y: 560 }, box, false)).toBe("right");
    expect(edgeNear({ x: 40, y: 280 }, box, true)).toBe("top");
    expect(edgeNear({ x: 40, y: 320 }, box, true)).toBe("bottom");
  });

  it("runs the actions of the same words, Stop while the play goes and Play after it", () => {
    const going = barPresses(play(phone("android", false)));
    expect(going.map((p) => [p.id, p.action])).toEqual([
      ["play", "studio.phone.stop"],
      ["rotate", "studio.phone.rotate"],
      ["home", "studio.phone.home"],
      ["back", "studio.phone.back"],
      ["screenshot", "studio.phone.screenshot"],
    ]);
    expect(going[0]!.words).toBe("Stop the game on the phone");
    const after = barPresses(play(phone("android", false), "stopped"))[0]!;
    expect([after.action, after.arg, after.words]).toEqual(["studio.phone.play", "android:sim", "Play on coldwave36"]);
  });

  it("dims what the device cannot take, and says why", () => {
    // An Android emulator or phone takes every press.
    expect(dimmed(play(phone("android", false)))).toEqual({});
    expect(dimmed(play(phone("android", true)))).toEqual({});
    // The iPhone simulator: turned and Home in the Simulator app, no Back; its screen is kept.
    const simulator = dimmed(play(phone("ios", false)));
    expect(Object.keys(simulator)).toEqual(["rotate", "home", "back"]);
    expect(simulator.rotate).toContain("turned in the Simulator app");
    expect(simulator.home).toContain("Home is in the Simulator app");
    expect(simulator.back).toContain("no Back button");
    // An iPhone in a hand: nothing but Play or Stop.
    expect(Object.keys(dimmed(play(phone("ios", true))))).toEqual(["rotate", "home", "back", "screenshot"]);
    // Not playing yet: Stop is there, the rest waits.
    expect(Object.keys(dimmed(play(phone("android", false), "building")))).toEqual([
      "rotate",
      "home",
      "back",
      "screenshot",
    ]);
  });

  it("lets agents play only a screen the person can touch here", () => {
    expect(agentsWhy(play(phone("android", false)), true)).toBeNull();
    expect(agentsWhy(play(phone("ios", false)), false)).toContain("takes no touch");
    expect(agentsWhy(play(phone("android", false), "building"), true)).toContain("not playing");
  });

  it("says the state line short beside its dot", () => {
    expect(barState(play(phone("android", false)))).toEqual({ tone: "playing", words: "Playing · 9.4 s" });
    expect(barState(play(phone("android", false), "building"))).toEqual({ tone: "busy", words: "Building…" });
    expect(barState(play(phone("android", false), "failed")).tone).toBe("failed");
  });

  it("says a refused play short on the screen, the whole refusal staying in the line above", () => {
    expect(refusedShort({ code: "E0517" })).toBe("Can't play: frost is older than the engine's checkout");
    expect(refusedShort({ code: "E0510" })).toContain("no phone players");
    expect(refusedShort({ code: null })).toBe("Can't play on this phone");
  });
});
