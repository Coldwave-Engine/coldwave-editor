import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ land: vi.fn(), rebase: vi.fn(), send: vi.fn(), test: vi.fn() }));
vi.mock("./actions", () => ({ tellAgent: mocks.send }));
vi.mock("./party", () => ({
  handConversation: (_hand: unknown, who: string) => ({ id: who, status: "ready" }),
  sendHandMessage: mocks.send,
}));
vi.mock("./twoHandsCompare", () => ({ openTwoHandsComparison: vi.fn() }));
vi.mock("@/platform/ipc", () => ({ call: (p: unknown) => p, commands: { engineCopyTest: mocks.test } }));
vi.mock("./copies", async () => {
  const { create } = await import("zustand");
  return {
    useCopies: create(() => ({ copies: [], busy: null, said: {}, landing: 0 })),
    landCopy: mocks.land,
    rebaseCopy: mocks.rebase,
  };
});
vi.mock("./store", async () => {
  const { create } = await import("zustand");
  return { useStudio: create(() => ({ project: null })) };
});
import { useCopies } from "./copies";
import { compareHands, useTwoHands } from "./twoHands";
import { twoHandsActions } from "./twoHandsActions";

const choose = (arg: unknown) => twoHandsActions()[1]!.run({ ctx: {}, arg });
beforeEach(async () => {
  vi.clearAllMocks();
  useCopies.setState({
    copies: [
      { copy: "lip", who: "Ana" },
      { copy: "thud", who: "Bo" },
    ],
    busy: null,
    said: {},
    landing: 0,
  });
  useTwoHands.setState({ result: null, busy: false, error: null, held: false });
  mocks.test.mockImplementation(async (_copy, _says, withCopies) =>
    withCopies.length
      ? { passes: false, differs: { step: 76 }, line: "The run differs at step 76." }
      : { passes: true },
  );
  mocks.land.mockImplementation(async (copy) => {
    useCopies.setState({
      said: { [copy.copy]: { what: "land", state: "landed", word: "Landed", short: "", why: null } },
    });
  });
  mocks.rebase.mockImplementation(async (copy) => {
    useCopies.setState((state) => ({
      said: { ...state.said, [copy.copy]: { what: "rebase", state: "done", word: "Rebased", short: "", why: null } },
    }));
  });
  mocks.send.mockResolvedValue(true);
  await compareHands("lip", "thud");
});
describe("the three ways for two hands", () => {
  it("ignores stale choices after the game or copies moved on", async () => {
    useCopies.setState({ landing: 1 });
    await choose(0);
    expect(mocks.land).not.toHaveBeenCalled();
  });
  it("reports a refused rebase without claiming the other hand received a note", async () => {
    mocks.rebase.mockImplementation(async () => {});
    await choose(0);
    expect(mocks.send).not.toHaveBeenCalled();
    expect(useTwoHands.getState().error).toContain("could not be updated");
  });
  it("holds both without writing, sending, or moving the game", async () => {
    await choose("hold");
    expect(useTwoHands.getState().held).toBe(true);
    expect(mocks.land).not.toHaveBeenCalled();
    expect(mocks.rebase).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it("retests, lands the first, rebases the other and sends the finding to the other hand", async () => {
    await choose(0);
    expect(mocks.test).toHaveBeenCalledTimes(6);
    expect(mocks.land).toHaveBeenCalledWith(expect.objectContaining({ copy: "lip" }));
    expect(mocks.rebase).toHaveBeenCalledWith(expect.objectContaining({ copy: "thud" }));
    expect(mocks.send).toHaveBeenCalledWith("Bo", expect.stringContaining("For Bo:"));
    expect(mocks.send.mock.calls[0]![1]).toContain("step 76");
  });
  it("lands the second and keeps the first copy for revision", async () => {
    await choose(1);
    expect(mocks.land).toHaveBeenCalledWith(expect.objectContaining({ copy: "thud" }));
    expect(mocks.rebase).not.toHaveBeenCalled();
    expect(mocks.send.mock.calls[0]![1]).toContain("For Ana:");
  });
  it("does nothing further when the engine refuses the landing", async () => {
    mocks.land.mockImplementation(async () => {});
    await choose(0);
    expect(mocks.rebase).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it("does not land if the test no longer proves a together failure", async () => {
    mocks.test.mockResolvedValue({ passes: true });
    await choose(0);
    expect(mocks.land).not.toHaveBeenCalled();
  });
  it("does not land on an old answer while a copy is busy: no test could run, so it says whose copy and stops", async () => {
    // Bo's agent is mid-command in its copy, and together now passes.
    useCopies.setState((state) => ({
      copies: (state.copies ?? []).map((c) => (c.copy === "thud" ? { ...c, busy: true } : c)),
    }));
    mocks.test.mockClear();
    mocks.test.mockResolvedValue({ passes: true });
    await choose(1);
    expect(mocks.test).not.toHaveBeenCalled();
    expect(mocks.land).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
    expect(useTwoHands.getState()).toMatchObject({ error: "Bo's copy is busy.", busy: false });
  });
  it("does not silently lose a finding when the conversation sender declines", async () => {
    mocks.send.mockResolvedValue(false);
    await choose(1);
    expect(useTwoHands.getState().error).toContain("The landing stands");
    expect(useTwoHands.getState().busy).toBe(false);
  });
});
