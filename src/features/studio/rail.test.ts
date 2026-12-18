import { describe, expect, it } from "vitest";
import { planMarks } from "./rail";

const mark = (key: string, step: number) => ({ key, step, label: `label ${key}` });

describe("labels on the rail", () => {
  it("writes out one label, that of the mark nearest the moment on screen", () => {
    const plan = planMarks([mark("a", 100), mark("b", 300), mark("c", 500)], 600, 320);
    expect([...plan].filter(([, p]) => p.near).map(([key]) => key)).toEqual(["b"]);
    expect([...plan.values()].every((p) => p.lead && p.more === 0)).toBe(true);
  });

  it("makes one cluster of marks too close to tell apart: the latest speaks and counts the rest", () => {
    // Three at one paused moment, in the order they happened, and one far away.
    const plan = planMarks([mark("changed", 150), mark("kept", 150), mark("far", 400), mark("set", 151)], 600, 150);
    expect(plan.get("set")).toMatchObject({
      lead: true,
      more: 2,
      near: true,
      all: ["label changed", "label kept", "label set"],
    });
    expect(plan.get("changed")).toMatchObject({ lead: false, near: false, more: 0 });
    expect(plan.get("kept")).toMatchObject({ lead: false, near: false });
    expect(plan.get("far")).toMatchObject({ lead: true, more: 0, near: false });
  });

  it("never has two labels written out, however many marks there are", () => {
    const marks = Array.from({ length: 40 }, (_, i) => mark(`m${i}`, i * 7));
    for (const now of [0, 90, 279]) {
      expect([...planMarks(marks, 600, now).values()].filter((p) => p.near)).toHaveLength(1);
    }
  });

  it("does not let a long run of close marks become one cluster", () => {
    // Each is within reach of the one before, the last is far from the first.
    const plan = planMarks(
      [0, 3, 6, 9, 12].map((step) => mark(`s${step}`, step)),
      600,
      0,
    );
    expect([...plan.values()].filter((p) => p.lead).length).toBeGreaterThan(1);
  });

  it("hangs a label near an end of the rail inwards, and of two as near takes the later", () => {
    const plan = planMarks([mark("first", 10), mark("mid", 300), mark("last", 590)], 600, 300);
    expect([plan.get("first")!.hang, plan.get("mid")!.hang, plan.get("last")!.hang]).toEqual([
      "start",
      "middle",
      "end",
    ]);
    const tie = planMarks([mark("before", 100), mark("after", 300)], 600, 200);
    expect(tie.get("after")!.near).toBe(true);
  });
});
