/**
 * How the Game layout arranges its parts: as the window at rest (`game`), or for a purpose,
 * as the published frame names them ("Layouts (Level, Animation, Debug) rearrange the same
 * parts, they never bring new chrome"). Debug: the game above, the stop below. Animation: the
 * assets over a picture's clips, the picture with its clips outlined where the game was, the
 * picked clip in the Inspector, and which clip a thing plays on the timeline. The bar shows
 * the arrangement in use when it is not the one at rest, with the way back.
 */
import { create } from "zustand";

export type Arrangement = "game" | "debug" | "animation";

export const useArrangement = create<{ arrangement: Arrangement }>(() => ({ arrangement: "game" }));

/** Arranges the window for `arrangement`, or back as at rest when it is the one in use. */
export function toggleArrangement(arrangement: Exclude<Arrangement, "game">): void {
  useArrangement.setState((s) => ({ arrangement: s.arrangement === arrangement ? "game" : arrangement }));
}

export function setArrangement(arrangement: Arrangement): void {
  useArrangement.setState({ arrangement });
}
