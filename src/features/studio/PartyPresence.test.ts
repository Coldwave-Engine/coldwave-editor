import { describe, expect, it } from "vitest";
import { initial } from "./PartyPresence";

describe("a Party chip's letters", () => {
  it("is a name's first letter, and the number it ends with", () => {
    expect(initial("Claude")).toBe("C");
    expect(initial("Claude 2")).toBe("C2");
    expect(initial("ana")).toBe("A");
  });
  it("takes two letters where two names begin alike", () => {
    expect(initial("Codex", 2)).toBe("Co");
    expect(initial("Claude 3", 2)).toBe("Cl3");
  });
});
