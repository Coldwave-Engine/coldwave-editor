/**
 * Whether the engine in use gives no hand in the game a token of its own (one from before
 * `session.token`): every conversation then joins by a copy of the session's file, and what
 * Plans only says of itself is held to what stays true (rowControls.ts). The studio keeps this
 * as the engine's status says it (studio/sharedHands.ts); with no game it is false.
 */
import { create } from "zustand";

export const useSharedHands = create<{ shared: boolean }>(() => ({ shared: false }));
