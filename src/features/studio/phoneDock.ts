/**
 * The phone's own bar (PhoneBar.tsx), floating beside the phone in its view: the device, Play
 * or Stop, Rotate, Home, Back, Screenshot, Let agents play, and where the play is. Its turn
 * follows the phone's, as a simulator's tools do: beside an upright phone it stands up, at its
 * right by default, where the free room is; over or under a phone on its side it lies flat.
 * Dragged to the other side it snaps there, and that side is remembered for each way the
 * phone stands: a turn of the phone changes which way the bar lies, never the side chosen.
 * Each press runs the action of the same words that the command search and the phone's MCP
 * tools run; a press the device cannot take is drawn dimmed, with why.
 */
import { create } from "zustand";
import { tx } from "@/platform/i18n";
import { seconds, type PhonePlay } from "./phone";

/** Where the bar's sides are remembered. */
const SIDES = "coldwave.phone.bar";

export type BarEdge = "top" | "bottom" | "left" | "right";
export const EDGES: readonly BarEdge[] = ["top", "bottom", "left", "right"];

/** The side chosen beside an upright phone, and over or under one on its side. */
export interface BarSides {
  upright: "left" | "right";
  turned: "top" | "bottom";
}

const DEFAULT: BarSides = { upright: "right", turned: "top" };

function remembered(): BarSides {
  try {
    const said = JSON.parse(localStorage.getItem(SIDES) ?? "null") as Partial<BarSides> | null;
    return {
      upright: said?.upright === "left" ? "left" : DEFAULT.upright,
      turned: said?.turned === "bottom" ? "bottom" : DEFAULT.turned,
    };
  } catch {
    return DEFAULT;
  }
}

export const usePhoneBar = create<BarSides>(() => remembered());

/**
 * Puts the bar at `edge` of the phone and remembers it: left or right beside an upright
 * phone, top or bottom by one on its side.
 */
export function setBarEdge(edge: unknown) {
  if (!EDGES.includes(edge as BarEdge)) return;
  const sides =
    edge === "left" || edge === "right"
      ? { ...usePhoneBar.getState(), upright: edge as "left" | "right" }
      : { ...usePhoneBar.getState(), turned: edge as "top" | "bottom" };
  usePhoneBar.setState(sides);
  try {
    localStorage.setItem(SIDES, JSON.stringify(sides));
  } catch {
    // Remembered for this run only.
  }
}

/** The edge the bar stands at for a phone upright or on its side (`landscape`). */
export function barEdge(sides: BarSides, landscape: boolean): BarEdge {
  return landscape ? sides.turned : sides.upright;
}

/** Along the top or the foot the bar lies flat; at a side it stands up. */
export function barVertical(edge: BarEdge): boolean {
  return edge === "left" || edge === "right";
}

/**
 * The side a dragged bar snaps to: beside an upright phone, the side of its middle the point
 * is on; by a phone on its side, above or below its middle.
 */
export function edgeNear(at: { x: number; y: number }, phone: DOMRectReadOnly | DOMRect, landscape: boolean): BarEdge {
  if (landscape) return at.y < phone.top + phone.height / 2 ? "top" : "bottom";
  return at.x < phone.left + phone.width / 2 ? "left" : "right";
}

/** Why agents cannot be let play the phone now, or null: they touch what the person touches here. */
export function agentsWhy(play: PhonePlay, touch: boolean): string | null {
  if (play.step !== "playing") return tx("The game is not playing on the phone.");
  if (touch) return null;
  if (play.phone.kind === "ios" && !play.phone.real)
    return tx("The iPhone simulator takes no touch from the editor yet: play it in the Simulator app.");
  return tx("The phone's screen is not shown here, so there is nothing to touch.");
}

export type BarTone = "playing" | "busy" | "failed" | "stopped";

/** The bar's dot and its few words: the state line's, said short. */
export function barState(play: PhonePlay): { tone: BarTone; words: string } {
  switch (play.step) {
    case "playing":
      return { tone: "playing", words: play.ms === null ? tx("Playing") : tx`Playing · ${seconds(play.ms)}` };
    case "failed":
      return { tone: "failed", words: tx("Not playing") };
    case "stopped":
      return { tone: "stopped", words: tx("Stopped") };
    case "booting":
      return { tone: "busy", words: tx("Starting…") };
    case "building":
      return { tone: "busy", words: tx("Building…") };
    case "installing":
      return { tone: "busy", words: tx("Installing…") };
    case "starting":
      return { tone: "busy", words: tx("Starting the game…") };
  }
}
