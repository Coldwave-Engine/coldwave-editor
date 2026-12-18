import { beforeEach, describe, expect, it, vi } from "vitest";

const door = vi.hoisted(() => ({
  readTuning: vi.fn(),
  setTuning: vi.fn(),
  writeTuning: vi.fn(),
}));
vi.mock("./door", () => door);
vi.mock("@/platform/ipc", () => ({ onIdeEvent: () => () => {} }));

import { useStudio } from "./store";
import {
  ahead,
  moved,
  notch,
  rangeText,
  refreshTuning,
  sameValues,
  setNumber,
  tunedOf,
  useTuning,
  writeNumbers,
} from "./tuning";

/** As the door answers for a game of three numbers, one with a range, the engine's order (by name). */
const SAID = [
  { name: "bounce", value: 0.92, default: 0.92, min: null, max: null, step: null, file: 0.92, line: 9, setAt: null },
  { name: "jump", value: 320, default: 280, min: 100, max: 500, step: 20, file: 280, line: 7, setAt: 3 },
  { name: "speed", value: 48, default: 48, min: null, max: null, step: null, file: 48, line: 8, setAt: null },
];

beforeEach(async () => {
  for (const fn of Object.values(door)) fn.mockReset();
  door.readTuning.mockResolvedValue(structuredClone(SAID));
  useStudio.setState({ project: "/games/first/game.toml", phase: "ready" });
  await refreshTuning();
});

describe("the numbers a game is tuned by", () => {
  it("stand in the order the project file writes them, and say which the file does not have yet", () => {
    const values = useTuning.getState().values!;
    expect(values.map((t) => t.name)).toEqual(["jump", "speed", "bounce"]);
    expect(ahead(values).map((t) => [t.name, t.value, t.file])).toEqual([["jump", 320, 280]]);
    // A number the file does not write comes last and is one to write; one with no value is left out.
    const more = tunedOf([
      ...SAID,
      { ...SAID[2]!, name: "air", file: null, line: null },
      { ...SAID[2]!, name: "gone", value: null },
    ]);
    expect(more.map((t) => t.name)).toEqual(["jump", "speed", "bounce", "air"]);
    expect(ahead(more).map((t) => t.name)).toEqual(["jump", "air"]);
  });

  it("move by the file's step, else by one, or a hundredth for a number with places, inside the range", () => {
    const [jump, speed, bounce] = useTuning.getState().values!;
    expect([notch(jump!), notch(speed!), notch(bounce!)]).toEqual([20, 1, 0.01]);
    expect(moved(jump!, 320, 2)).toBe(360);
    expect(moved(jump!, 320, 40)).toBe(500);
    expect(moved(jump!, 320, -40)).toBe(100);
    expect(moved(bounce!, 0.92, 3)).toBe(0.95);
    expect(moved(speed!, 48, -60)).toBe(-12);
    expect(rangeText(jump!, String)).toBe("100 – 500");
    expect(rangeText(speed!, String)).toBeNull();
    expect(rangeText({ min: 0, max: null }, String)).toBe("≥ 0");
  });

  it("set a number at once and keep what the engine answers, the step it was set at with it", async () => {
    door.setTuning.mockResolvedValue({ name: "speed", value: 56, step: 132 });
    const going = setNumber("speed", 56);
    expect(useTuning.getState().values!.find((t) => t.name === "speed")!.value).toBe(56);
    await going;
    expect(door.setTuning).toHaveBeenCalledWith("speed", 56);
    const speed = useTuning.getState().values!.find((t) => t.name === "speed")!;
    expect([speed.value, speed.setAt, speed.file]).toEqual([56, 132, 48]);
    expect(useTuning.getState().mine).toEqual(["speed"]);
    expect(sameValues([{ name: "speed", value: 56 }])).toBe(false);
    expect(sameValues(useTuning.getState().values!)).toBe(true);
  });

  it("send only the latest of the values a drag asks for while one is on its way", async () => {
    let answer: (said: unknown) => void = () => {};
    door.setTuning.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    door.setTuning.mockImplementation(async (name: string, value: number) => ({ name, value, step: 5 }));
    const going = setNumber("speed", 49);
    void setNumber("speed", 50);
    void setNumber("speed", 51);
    answer({ name: "speed", value: 49, step: 5 });
    await going;
    expect(door.setTuning.mock.calls).toEqual([
      ["speed", 49],
      ["speed", 51],
    ]);
    expect(useTuning.getState().values!.find((t) => t.name === "speed")!.value).toBe(51);
  });

  it("keep the engine's refusal in its words and read the number again as it is", async () => {
    const words =
      "E0435: the tuning value `jump` cannot be 9999: it is from 100 to 500. The project file says what it may be, under `[tuning]`: change `min` and `max` there, or set a value inside them. Nothing was changed.";
    door.setTuning.mockRejectedValue({ kind: "invalid", message: words });
    await setNumber("jump", 9999);
    expect(useTuning.getState().refused).toEqual({ name: "jump", text: words });
    expect(useTuning.getState().values!.find((t) => t.name === "jump")!.value).toBe(320);
    // The next number set takes the words away.
    door.setTuning.mockResolvedValue({ name: "jump", value: 340, step: 6 });
    await setNumber("jump", 340);
    expect(useTuning.getState().refused).toBeNull();
  });

  it("write the numbers the file does not have as one step, and then the file has them", async () => {
    door.writeTuning.mockResolvedValue({
      step: 4,
      file: "game.toml",
      wrote: [{ name: "jump", was: 280, now: 320, line: 7 }],
    });
    door.readTuning.mockResolvedValue(SAID.map((t) => (t.name === "jump" ? { ...t, file: 320 } : t)));
    expect(await writeNumbers()).toEqual({ file: "game.toml", names: ["jump"] });
    expect(door.writeTuning).toHaveBeenCalledWith();
    expect(ahead(useTuning.getState().values!)).toEqual([]);
    // Refused: said in the host's words, and nothing is marked written.
    door.writeTuning.mockRejectedValue({
      kind: "invalid",
      message: "game.toml writes its numbers in a way that cannot be written over: change them there",
    });
    expect(await writeNumbers()).toBeNull();
    expect(useTuning.getState().refused).toEqual({
      name: null,
      text: "game.toml writes its numbers in a way that cannot be written over: change them there",
    });
  });
});
