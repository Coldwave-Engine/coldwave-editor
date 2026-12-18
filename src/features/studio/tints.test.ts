import { describe, expect, it } from "vitest";
import { readTints, tintKey, withTint, writeTints } from "./tints";

describe("a thing's tints by material (r289's Tints.list)", () => {
  it("reads the reference's own example, names and places, in its order", () => {
    expect(readTints("wax_seal = 0xff3020, #2 = 0x2050ff")).toEqual([
      { material: "wax_seal", color: 0xff3020 },
      { material: "#2", color: 0x2050ff },
    ]);
  });

  it("reads a quoted name with a comma in it, spaces and a last comma", () => {
    expect(readTints(' "red, worn" =0x101010 ,  hull = 0xABCDEF, ')).toEqual([
      { material: "red, worn", color: 0x101010 },
      { material: "hull", color: 0xabcdef },
    ]);
  });

  it("leaves out of the rows an entry it cannot read; the engine says what is wrong with it", () => {
    expect(readTints("hull = red, = 0x000000, sail = 0x12345")).toEqual([]);
  });

  it("writes the list back as the engine reads it, quoting a name that needs it", () => {
    expect(
      writeTints([
        { material: "hull", color: 0x00ff00 },
        { material: "red, worn", color: 0x0000ff },
        { material: "#3", color: 0 },
      ]),
    ).toBe('hull = 0x00ff00, "red, worn" = 0x0000ff, #3 = 0x000000');
  });

  it("sets one material's colour in place, adds a new one at the end, and takes one out", () => {
    const list = "hull = 0x111111, sail = 0x222222";
    expect(withTint(list, "sail", 0xffffff)).toBe("hull = 0x111111, sail = 0xffffff");
    expect(withTint(list, "#0", 0x333333)).toBe("hull = 0x111111, sail = 0x222222, #0 = 0x333333");
    expect(withTint(list, "hull", null)).toBe("sail = 0x222222");
  });

  it("names a material the file leaves unnamed by its place, as the engine's list does", () => {
    expect(tintKey("material 2")).toBe("#2");
    expect(tintKey("wax_seal")).toBe("wax_seal");
  });
});
