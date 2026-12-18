import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EngineChangeTested, EngineCopy } from "@/bindings";
const { testCopy } = vi.hoisted(() => ({ testCopy: vi.fn() }));
vi.mock("@/platform/ipc", async (original) => ({
  ...(await original<typeof import("@/platform/ipc")>()),
  call: (p: unknown) => p,
  commands: { engineCopyTest: testCopy },
}));
import { compareHands, twoHandLanes, useTwoHands } from "./twoHands";
import { useCopies } from "./copies";

const copies: EngineCopy[] = [
  { copy: "lip", hand: 1, who: "Ana", last_change: { n: 2 } },
  { copy: "thud", hand: 2, who: "Bo", last_change: { n: 3 } },
];
const alone: EngineChangeTested = { passes: true, steps: 360, said: [{ part: "Player", first_differs: 42 }] };
const together: EngineChangeTested = {
  passes: false,
  differs: { step: 76, entity: "player", component: "Transform", field: "y", value: "2.0", was: "3.0" },
  on: { with: ["lip"] },
  hands: [{ copy: "lip" }, { copy: "thud" }],
};
beforeEach(() => {
  useCopies.setState({ copies, landing: 0, busy: null });
  useTwoHands.setState({ result: null, busy: false, error: null });
  testCopy.mockReset().mockResolvedValueOnce(alone).mockResolvedValueOnce(alone).mockResolvedValueOnce(together);
});
describe("two changes tested together", () => {
  it("asks for each alone then the pair, retaining the engine's answers", async () => {
    await compareHands("lip", "thud");
    expect(testCopy.mock.calls).toEqual([
      ["lip", [], []],
      ["thud", [], []],
      ["thud", [], ["lip"]],
    ]);
    expect(useTwoHands.getState().result).toMatchObject({ together, alone: [alone, alone] });
  });
  it("does not claim together failed when an alone run failed", async () => {
    testCopy.mockReset().mockResolvedValueOnce({ passes: false }).mockResolvedValueOnce(alone);
    await compareHands("lip", "thud");
    expect(testCopy).toHaveBeenCalledTimes(2);
    expect(useTwoHands.getState().result?.together).toBeNull();
  });
  it("drops an answer if the copies changed while it ran", async () => {
    testCopy.mockReset().mockImplementation(async () => {
      useCopies.setState({ landing: 1 });
      return alone;
    });
    await compareHands("lip", "thud");
    expect(useTwoHands.getState().result).toBeNull();
  });
  it("says the changes moved on when the copies changed while the test ran, rather than ending in nothing", async () => {
    testCopy.mockReset().mockImplementation(async () => {
      useCopies.setState({ landing: 1 });
      return alone;
    });
    await compareHands("lip", "thud");
    expect(useTwoHands.getState()).toMatchObject({
      busy: false,
      result: null,
      error: "The two changes moved on. Test them together again.",
      errorOf: ["lip", "thud"],
    });
  });
  it("clears the error with the evidence it was said about", async () => {
    await compareHands("lip", "thud");
    useTwoHands.setState({ error: "Ana is mid-turn.", errorOf: ["lip", "thud"] });
    useCopies.setState({ landing: 1 });
    expect(useTwoHands.getState()).toMatchObject({ result: null, held: false, error: null, errorOf: null });
  });
  it("says whether it tested: not while either copy is busy", async () => {
    expect(await compareHands("lip", "thud")).toBe(true);
    useCopies.setState({ copies: [copies[0]!, { ...copies[1]!, busy: true }] });
    testCopy.mockClear();
    expect(await compareHands("lip", "thud")).toBe(false);
    expect(testCopy).not.toHaveBeenCalled();
  });
  it("shows a refusal and permits another attempt", async () => {
    testCopy.mockReset().mockRejectedValue(new Error("the copy is busy"));
    await compareHands("lip", "thud");
    expect(useTwoHands.getState()).toMatchObject({ busy: false, result: null, error: "the copy is busy" });
  });
  it("has engine marks on each alone lane and only the failing step together", async () => {
    await compareHands("lip", "thud");
    expect(twoHandLanes(useTwoHands.getState().result!)).toEqual([
      {
        name: "Ana",
        together: false,
        marks: [
          { step: 42, label: "Player from step 42", failed: false, start: true },
          { step: 360, label: "passes at step 360", failed: false },
        ],
      },
      {
        name: "Bo",
        together: false,
        marks: [
          { step: 42, label: "Player from step 42", failed: false, start: true },
          { step: 360, label: "passes at step 360", failed: false },
        ],
      },
      { name: "Together", together: true, marks: [{ step: 76, label: "step 76: fails", failed: true }] },
    ]);
  });
  it("does not invent a mark for a result with no step", async () => {
    testCopy
      .mockReset()
      .mockResolvedValueOnce({ passes: true })
      .mockResolvedValueOnce({ passes: true })
      .mockResolvedValueOnce({ passes: false });
    await compareHands("lip", "thud");
    expect(twoHandLanes(useTwoHands.getState().result!).every((lane) => lane.marks.length === 0)).toBe(true);
  });
});
