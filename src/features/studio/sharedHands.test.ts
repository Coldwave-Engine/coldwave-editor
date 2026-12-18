import { beforeEach, describe, expect, it, vi } from "vitest";

let shares = false;
let asked = 0;
vi.mock("@/platform/ipc", async (actual) => ({
  ...(await actual<object>()),
  commands: { engineStatus: (frostPath: string | null) => ({ command: "status", frostPath }) },
  call: async () => {
    asked += 1;
    return { handsShareAFile: shares };
  },
}));

const { useSharedHands } = await import("@/features/agents/sharedHands");
const { useStudio } = await import("./store");
const { watchSharedHands } = await import("./sharedHands");

const settled = () => new Promise((done) => setTimeout(done, 0));

describe("what Plans only may say of itself follows the engine in use", () => {
  beforeEach(() => {
    shares = false;
    asked = 0;
    useSharedHands.setState({ shared: false });
    useStudio.setState({ phase: "stopped", engine: null });
  });

  it("asks the engine's status as the studio starts, and again when the game or the engine changes", async () => {
    const stop = watchSharedHands();
    await settled();
    expect(asked).toBe(1);
    // An engine that gives each hand a token of its own: nothing is shared.
    expect(useSharedHands.getState().shared).toBe(false);
    // The person names an engine from before: its hands share the session's file.
    shares = true;
    useStudio.setState({ engine: { frost: "/opt/before/frost", from: null, version: "0.0.1 r180" } });
    await settled();
    expect(useSharedHands.getState().shared).toBe(true);
    // Back on one that gives tokens, known when the game is up again.
    shares = false;
    useStudio.setState({ phase: "ready" });
    await settled();
    expect(useSharedHands.getState().shared).toBe(false);
    expect(asked).toBe(3);
    // A step of the game asks nothing.
    useStudio.setState({ step: 4 });
    await settled();
    expect(asked).toBe(3);
    stop();
    useStudio.setState({ phase: "stopped" });
    await settled();
    expect(asked).toBe(3);
  });
});
