/**
 * A store that keeps what it holds where a write brings the same data (settled.ts `keepsSame`):
 * a file's change asks the trial, the tuning and the test again, and an answer as before must
 * draw nothing again.
 */
import { describe, expect, it, vi } from "vitest";
import { create } from "zustand";
import { keepsSame } from "./settled";

interface S {
  counts: Record<string, { added: number }>;
  open: string[];
  running: boolean;
}

const store = () =>
  create<S>()(keepsSame<S>(() => ({ counts: { "a.toml": { added: 1 } }, open: ["a.toml"], running: false })));

describe("a store that keeps the same data", () => {
  it("keeps each value held where a write brings it again, and tells no one when nothing changed", () => {
    const use = store();
    const held = use.getState();
    const told = vi.fn();
    use.subscribe(told);
    use.setState({ counts: { "a.toml": { added: 1 } }, open: ["a.toml"] });
    expect(use.getState()).toBe(held);
    expect(told).not.toHaveBeenCalled();
    // A write by a function of the state is kept the same way.
    use.setState((s) => ({ open: [...s.open] }));
    expect(use.getState()).toBe(held);
  });

  it("takes what changed, and keeps beside it what did not", () => {
    const use = store();
    const held = use.getState();
    use.setState({ counts: { "a.toml": { added: 2 } }, open: ["a.toml"], running: true });
    const now = use.getState();
    expect(now.counts).toEqual({ "a.toml": { added: 2 } });
    expect(now.open).toBe(held.open);
    expect(now.running).toBe(true);
  });
});
