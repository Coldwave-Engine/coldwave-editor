import { describe, expect, it } from "vitest";
import { sparing } from "./sparing";

describe("a read asked sparingly", () => {
  it("is due at once before it has run, and again once its share of the time has passed", async () => {
    let now = 1000;
    const read = sparing(() => now);
    expect(read.due(20)).toBe(true);
    // It takes 400 ms: at a twentieth of the time it is due eight seconds after it ended.
    await read.run(async () => {
      now += 400;
    });
    expect(read.cost()).toBe(400);
    expect(read.due(20)).toBe(false);
    now += 7999;
    expect(read.due(20)).toBe(false);
    now += 1;
    expect(read.due(20)).toBe(true);
    // At a hundredth it is due after forty seconds.
    expect(read.due(100)).toBe(false);
    now += 32_000;
    expect(read.due(100)).toBe(true);
  });

  it("costs a small read nothing: one of 2 ms is always due, as if it were not counted", async () => {
    let now = 0;
    const read = sparing(() => now);
    await read.run(async () => {
      now += 2;
    });
    expect(read.due(100)).toBe(true);
    await read.run(async () => {
      now += 5;
    });
    expect(read.due(100)).toBe(false);
  });

  it("times a read that fails too, and hands its failure on", async () => {
    let now = 0;
    const read = sparing(() => now);
    await expect(
      read.run(async () => {
        now += 50;
        throw new Error("gone");
      }),
    ).rejects.toThrow("gone");
    expect(read.cost()).toBe(50);
    expect(read.due(20)).toBe(false);
  });
});
