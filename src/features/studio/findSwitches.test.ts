/** Each switch Find anything offers as a setting turns the switch it names, and only that one. */
import { expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));

import { studioActions } from "./actions";
import { FIND_SWITCHES } from "./findSwitches";
import { useEye } from "./switches";

it("each settings row's action turns the switch the row reads, and no other", async () => {
  const actions = studioActions(() => {});
  // A game with a tile map: the Grid has tiles to draw, Snap tiles to snap to.
  useEye.setState({ maps: [{ x: 0, y: 0, w: 16, h: 16, layer: 0 }] });
  for (const row of FIND_SWITCHES) {
    const action = actions.find((a) => a.id === row.action);
    if (!action) throw new Error(`${row.action} is not an action`);
    const before = { ...useEye.getState() };
    const was = row.on(useEye.getState());
    // oxlint-disable-next-line no-await-in-loop -- the test takes its steps in order, each after the one before has settled
    await action.run({} as Parameters<typeof action.run>[0]);
    expect(row.on(useEye.getState()), row.title).toBe(!was);
    // Nothing else of the eye moved.
    const after = useEye.getState() as unknown as Record<string, unknown>;
    const changed = Object.keys(before).filter((k) => (before as Record<string, unknown>)[k] !== after[k]);
    expect(changed.length, `${row.title}: ${changed.join(", ")}`).toBe(1);
    // oxlint-disable-next-line no-await-in-loop -- the test takes its steps in order, each after the one before has settled
    await action.run({} as Parameters<typeof action.run>[0]);
  }
});
