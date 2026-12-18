import { describe, expect, it } from "vitest";
import { clock, grouped } from "./time";

describe("the game's time and counts", () => {
  it("group a count's digits as the dock does", () => {
    expect(grouped(132)).toBe("132");
    expect(grouped(1250)).toBe("1,250");
    expect(grouped(14212)).toBe("14,212");
  });

  it("read as the clock does", () => {
    expect(clock(0)).toBe("0:00.0");
    expect(clock(61 * 60 + 6)).toBe("1:01.1");
  });
});
