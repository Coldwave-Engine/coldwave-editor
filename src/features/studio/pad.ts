/**
 * Playing with a gamepad. While the game has the keys, the first pad the webview sees (with
 * the standard layout) is read once a frame: its buttons are the keys PadA to PadRight of the
 * game's key map, and its sticks the axes PadLeftX to PadRightY, right and up as 1, by the
 * names the engine lists in `input.keys`.
 */
import { keyChanged, stickMoved, useStudio } from "./store";

/** The standard layout's sixteen buttons, in `Gamepad.buttons` order, by the engine's names. */
export const PAD_BUTTONS = [
  "PadA",
  "PadB",
  "PadX",
  "PadY",
  "PadL1",
  "PadR1",
  "PadL2",
  "PadR2",
  "PadSelect",
  "PadStart",
  "PadL3",
  "PadR3",
  "PadUp",
  "PadDown",
  "PadLeft",
  "PadRight",
];
/** Its four stick axes, in `Gamepad.axes` order; the pad says down as 1, the engine up. */
const PAD_STICKS: [string, number][] = [
  ["PadLeftX", 1],
  ["PadLeftY", -1],
  ["PadRightX", 1],
  ["PadRightY", -1],
];
/** The engine's dead centre of a stick: inside it is rest, and past it the travel covers 0 to 1. */
const DEAD = 0.2;

export function deadCentre(value: number): number {
  const size = Math.max(0, Math.abs(value) - DEAD) / (1 - DEAD);
  return Math.sign(value) * Math.min(1, size);
}

/** What a pad holds now: each button down or not, and each stick's value, by the engine's names. */
export function padState(pad: { buttons: readonly { pressed: boolean }[]; axes: readonly number[] }): {
  down: Map<string, boolean>;
  sticks: Map<string, number>;
} {
  const down = new Map(PAD_BUTTONS.map((name, i) => [name, Boolean(pad.buttons[i]?.pressed)]));
  const sticks = new Map(PAD_STICKS.map(([name, way], i) => [name, deadCentre((pad.axes[i] ?? 0) * way)]));
  return { down, sticks };
}

function firstPad(): Gamepad | null {
  const pads = typeof navigator !== "undefined" && navigator.getGamepads ? navigator.getGamepads() : [];
  return [...pads].find((pad): pad is Gamepad => Boolean(pad?.connected && pad.mapping === "standard")) ?? null;
}

/** Reads the pad once a frame while the game has the keys; each change goes to the game. */
export function installPad(): () => void {
  let frame = 0;
  const read = () => {
    frame = requestAnimationFrame(read);
    const pad = firstPad();
    if (!pad) return;
    const { down, sticks } = padState(pad);
    for (const [name, pressed] of down) keyChanged(name, pressed);
    for (const [name, value] of sticks) stickMoved(name, value);
  };
  const follow = (on: boolean) => {
    cancelAnimationFrame(frame);
    frame = on ? requestAnimationFrame(read) : 0;
  };
  const off = useStudio.subscribe((s, was) => s.keyboard !== was.keyboard && follow(s.keyboard));
  follow(useStudio.getState().keyboard);
  return () => {
    off();
    cancelAnimationFrame(frame);
  };
}
