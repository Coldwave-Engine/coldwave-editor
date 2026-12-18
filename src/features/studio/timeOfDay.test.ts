import { describe, expect, it } from "vitest";
import { clockOf, hourOf, MINUTE, sunAt, typedHour } from "./timeOfDay";

describe("the sun by the time of day", () => {
  it("rises at six in the east, stands 55° up at noon due south, and sets at six in the west", () => {
    expect(sunAt(6)).toMatchObject({ up: 0, round: 90 });
    expect(sunAt(12)).toMatchObject({ up: 55, round: 180 });
    expect(sunAt(18).round).toBe(270);
    expect(sunAt(18).up).toBeCloseTo(0, 9);
  });

  it("is turned as the frame turns it: pitched down by how far up it is, and yawed to its round", () => {
    const noon = sunAt(12);
    expect(noon.turn).toEqual({ x: -55, y: 180, z: 0 });
    // Yawed the short way: 267.75° round is -92.25°, as the engine reads a turn back.
    expect(sunAt(17 + 51 / 60).turn.y).toBeCloseTo(-92.25, 9);
    // Under the horizon it is held 4° under it, and gives no light.
    expect(sunAt(2).turn.x).toBe(4);
    expect(sunAt(2).energy).toBe(0);
  });

  it("is warm and weak low in the sky and white and strong high up, as the frame's colours", () => {
    expect(sunAt(12)).toMatchObject({ color: 0xfff0dc, energy: 4.2 });
    // 17:51: 2.2° up, warm, and fading with the light.
    const dusk = sunAt(17 + 51 / 60);
    expect(dusk.up).toBeCloseTo(2.2, 1);
    expect(dusk.round).toBeCloseTo(267.75, 2);
    expect(dusk.color).toBe(0xffa064);
    expect(dusk.energy).toBe(1.79);
    // Night: the colour of the last light, and none of it.
    expect(sunAt(23)).toMatchObject({ color: 0xff9a5a, energy: 0 });
  });

  it("names the hour a sun is turned for, and none for a turn no hour gives", () => {
    for (const hour of [6, 9.5, 12, 17 + 51 / 60, 21]) expect(hourOf(sunAt(hour).turn)).toBeCloseTo(hour, 6);
    // The car game's sun: 60° down and yawed 30°, which no hour of this sun gives.
    expect(hourOf({ x: -60, y: 30, z: 0 })).toBeNull();
    // A turn with a roll is not the sun of an hour either.
    expect(hourOf({ ...sunAt(12).turn, z: 10 })).toBeNull();
  });

  it("reads and writes the hour as a clock does, to the minute", () => {
    expect(clockOf(17 + 51 / 60)).toBe("17:51");
    expect(clockOf(6)).toBe("6:00");
    expect(clockOf(23 + 59.6 / 60)).toBe("23:59");
    expect(typedHour("17:51")).toBeCloseTo(17 + 51 / 60, 9);
    expect(typedHour(" 6 ")).toBe(6);
    expect(typedHour("24:00")).toBeNull();
    expect(typedHour("12:60")).toBeNull();
    expect(typedHour("dusk")).toBeNull();
    expect(MINUTE).toBeCloseTo(1 / 60, 12);
  });
});
