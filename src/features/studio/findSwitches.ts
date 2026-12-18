/**
 * The eye's switches Find anything offers as settings: each row's words, the action it runs and
 * the state it reads, in one table, so a row can only turn the switch it names.
 */
import type { useEye } from "./switches";

type Eye = ReturnType<typeof useEye.getState>;

export interface FindSwitch {
  title: string;
  description: string;
  /** The action the row runs: the eye's own switch. */
  action: string;
  /** Whether the switch is on, read from the eye's state. */
  on: (eye: Eye) => boolean;
  /** The sentence says a size the game decides: the tile's, or the picture the camera draws. */
  sized?: "tile" | "picture";
}

export const FIND_SWITCHES: readonly FindSwitch[] = [
  {
    title: "Snap to the tiles",
    description: "With Snap on, an edge within 3 pixels of a tile's edge goes to it.",
    action: "studio.view.snap",
    on: (eye) => eye.snap,
  },
  {
    title: "Grid",
    description: "Grid: this game has no tiles",
    action: "studio.view.grid",
    on: (eye) => eye.grid,
    sized: "tile",
  },
  {
    title: "Bodies and zones",
    description: "The shapes the engine collides, and the zones it watches.",
    action: "studio.view.bodies",
    on: (eye) => eye.bodies,
  },
  {
    title: "The camera's frame",
    description: "What the player sees.",
    action: "studio.view.camera",
    on: (eye) => eye.camera,
    sized: "picture",
  },
];
