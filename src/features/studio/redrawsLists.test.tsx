// @vitest-environment jsdom
/**
 * Lists the engine is asked for again and again (the copies and who is in the game once a second
 * while Party shows, what each player held once a second of play, the game's events) keep the
 * list held when the answer is the same, and a window worked out again in a render keeps its
 * identity: what reads them draws again only when they changed. Counted.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { memo } from "react";
import { act, cleanup, render } from "@testing-library/react";

const engine = vi.hoisted(() => ({ copies: [] as object[], hands: [] as object[], runs: [] as object[] }));
vi.mock("@/platform/ipc", async (real) => ({
  ...(await real<object>()),
  call: async (run: Promise<unknown>) => run,
  commands: {
    engineCopies: async () => ({ copies: structuredClone(engine.copies), keeps: true, landing: 0 }),
    engineCopyLanded: async () => ({ entries: [], landing: 0 }),
    engineRead: async () => JSON.stringify({ hands: structuredClone(engine.hands), clock: null }),
    engineInput: async () => structuredClone(engine.runs),
  },
}));

import { readCopies, useCopies } from "./copies";
import { readInput, useInput } from "./input";
import { readHands, useParty } from "./party";
import { kept, useSame } from "./settled";
import { useStudio } from "./store";

afterEach(() => cleanup());

describe("a list asked for again", () => {
  it("keeps what is held when the same data came, and takes what came when it changed", () => {
    const held = [{ copy: "a", n: 1 }];
    expect(kept(held, [{ copy: "a", n: 1 }])).toBe(held);
    const came = [{ copy: "a", n: 2 }];
    expect(kept(held, came)).toBe(came);
  });

  it("keeps the copies, who is in the game and the record of keys through thirty reads that changed nothing", async () => {
    engine.copies = [{ copy: "first", state: "running" }];
    engine.hands = [{ hand: 1, name: "an agent" }];
    engine.runs = [{ player: 0, key: "ArrowLeft", from: 3, to: 9 }];
    useStudio.setState({ phase: "ready" });
    await readCopies();
    await readHands();
    await readInput();
    const [copies, hands, runs] = [useCopies.getState().copies, useParty.getState().hands, useInput.getState().runs];
    expect(copies).toHaveLength(1);
    for (let i = 0; i < 30; i++) {
      // oxlint-disable-next-line no-await-in-loop -- one read at a time, as the polls ask
      await Promise.all([readCopies(), readHands(), readInput()]);
    }
    expect(useCopies.getState().copies).toBe(copies);
    expect(useParty.getState().hands).toBe(hands);
    expect(useInput.getState().runs).toBe(runs);
    engine.copies = [{ copy: "first", state: "parked" }];
    await readCopies();
    expect(useCopies.getState().copies).not.toBe(copies);
  });

  it("hands the lanes a window worked out again as the same one while it is the same", () => {
    let drawn = 0;
    // The timeline's lanes are drawn again by what they are handed (GridLines, Ruler, Scrub).
    const Lane = memo(function Lane({ span }: { span: { from: number; to: number } }) {
      drawn++;
      return <i data-to={span.to} />;
    });
    function Lanes({ to }: { to: number; tick: number }) {
      return <Lane span={useSame({ from: 0, to })} />;
    }
    const { rerender } = render(<Lanes to={600} tick={0} />);
    for (let tick = 1; tick <= 30; tick++) act(() => rerender(<Lanes to={600} tick={tick} />));
    expect(drawn).toBe(1);
    act(() => rerender(<Lanes to={1200} tick={31} />));
    expect(drawn).toBe(2);
  });
});
