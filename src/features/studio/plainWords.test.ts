import { describe, expect, it } from "vitest";
import { eventWords, markText } from "./gameEvents";
// Read with the file, not inside a test: on a loaded machine reading `parts` and all it stands on
// took longer than a test's five seconds, and the test failed on its clock, not on its words.
import { lookField } from "./lookRows";
import { partAbout } from "./parts";

describe("the events lane says the engine's events in words", () => {
  it("never shows the engine's own names for bodies touching", () => {
    expect(eventWords("contact_enter", 3)).toBe("3 contacts");
    expect(eventWords("contact_enter", 1)).toBe("1 contact");
    expect(eventWords("contact_end", 2)).toBe("2 contacts end");
    expect(eventWords("sensor_enter", 1)).toBe("1 into a sensor");
    // A game's own event keeps the name its maker gave it.
    expect(eventWords("coin_taken", 5)).toBe("coin_taken ×5");
  });

  it("says them so when pointed at too", () => {
    const text = markText({ step: 4, names: [{ name: "contact_enter", count: 2, things: ["hero", "wall"] }] } as never);
    expect(text).toBe("2 contacts: hero, wall");
  });
});

describe("a material's shader numbers are said in words", () => {
  it("names p0…p7 as the shader's values, never by the engine's field", () => {
    expect(lookField("Material", "p0").title).toBe("Shader value 1");
    expect(lookField("Material", "p3").title).toBe("Shader value 4");
    expect(lookField("Mesh", "p0").title).toBeUndefined();
  });
});

describe("the Add a part picker says a part in a person's words", () => {
  it("keeps the first sentence, and none that speaks of how the engine works inside", () => {
    expect(partAbout("Joins two bodies. More about joints follows.")).toBe("Joins two bodies.");
    expect(partAbout("Sends the thing's values over the protocol each step.")).toBeNull();
    expect(partAbout("A frame graph pass that draws the bloom.")).toBeNull();
    expect(partAbout("A body the world pushes (see Physics).")).toBeNull();
    expect(partAbout(null)).toBeNull();
  });
});
