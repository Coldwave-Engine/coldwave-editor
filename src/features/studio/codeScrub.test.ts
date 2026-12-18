import { describe, expect, it } from "vitest";
import { numberAt, written } from "./codeScrub";

/** The number at `|` of `source`. */
const at = (source: string) => {
  const pos = source.indexOf("|");
  return numberAt(source.slice(0, pos) + source.slice(pos + 1), pos);
};

describe("a number written in a script", () => {
  it("is found under the pointer with the step its decimals give", () => {
    expect(at("    jump_speed = 6|20, -- upwards")).toEqual({ from: 17, to: 20, value: 620, step: 1 });
    expect(at("    landing_slack = 0.0|1,")).toMatchObject({ value: 0.01, step: 0.01 });
    expect(at("local GRAVITY, FASTEST = 420, 3|00")).toMatchObject({ value: 300 });
    expect(at("local x = 1_0|00")).toMatchObject({ value: 1000, step: 1 });
  });

  it("is not a digit of a name, of a field after a dot, in a text or in a comment", () => {
    expect(at("local x|2 = 1")).toBeNull();
    expect(at("local v = t.1|0")).toBeNull();
    expect(at('sound.play("hit|2.wav")')).toBeNull();
    expect(at("-- jump 6|20 high")).toBeNull();
  });

  it("is written back with as many decimals as it had", () => {
    expect(written(640, 1)).toBe("640");
    expect(written(0.02, 0.01)).toBe("0.02");
    expect(written(0.30000000000000004, 0.1)).toBe("0.3");
  });
});
