import { describe, expect, it } from "vitest";
import { clock, leftWhen, shortWhen, steps } from "./when";

const at = (day: number, hour: number, minute: number) => new Date(2026, 10, day, hour, minute).getTime();

describe("the landing's times", () => {
  it("says a moment of a game and a step as the frames do", () => {
    expect(clock(6.4)).toBe("0:06.4");
    expect(clock(72.4)).toBe("1:12.4");
    expect(steps(2517)).toBe("2,517");
  });

  it("says minutes under an hour, even across midnight", () => {
    expect(leftWhen(at(24, 23, 43), at(25, 0, 1))).toBe("18 minutes ago");
    expect(shortWhen(at(24, 23, 43), at(25, 0, 1))).toBe("18 min");
  });

  it("says the day and the time past an hour", () => {
    expect(leftWhen(at(24, 18, 40), at(25, 9, 0))).toBe("yesterday at 18:40");
    expect(shortWhen(at(24, 18, 40), at(25, 9, 0))).toBe("Yesterday");
    expect(leftWhen(at(25, 7, 5), at(25, 9, 0))).toBe("today at 07:05");
  });
});
