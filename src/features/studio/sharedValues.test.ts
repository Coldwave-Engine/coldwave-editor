import { describe, expect, it } from "vitest";
import type { EngineComponentValues } from "@/platform/ipc";
import { sharedValues } from "./sharedValues";

const n = (value: number) => ({ kind: "number" as const, value });
const thing = (x: number): EngineComponentValues[] => [
  {
    component: "Transform",
    fields: [
      { name: "x", value: n(x) },
      { name: "y", value: n(2) },
    ],
  },
  { component: "Sprite", fields: [{ name: "w", value: n(16) }] },
  { component: "Body", fields: [{ name: "mass", value: n(1) }] },
];

describe("the picked thing's values read again", () => {
  it("are the same list when nothing changed, so nothing that reads them draws again", () => {
    const held = thing(1);
    expect(sharedValues(held, thing(1))).toBe(held);
  });

  it("keep every part and field an edit did not change: one part of three is new", () => {
    const held = thing(1);
    const after = sharedValues(held, thing(5));
    expect(after).not.toBe(held);
    const kept = after.filter((part, i) => part === held[i]);
    expect(kept.map((p) => p.component)).toEqual(["Sprite", "Body"]);
    expect(after[0]!.fields[1]).toBe(held[0]!.fields[1]);
    expect(after[0]!.fields[0]!.value).toEqual(n(5));
  });

  it("take a part added or taken off", () => {
    const held = thing(1);
    const fewer = sharedValues(held, thing(1).slice(0, 2));
    expect(fewer).toHaveLength(2);
    expect(fewer[1]).toBe(held[1]);
    const more = sharedValues(fewer, thing(1));
    expect(more[2]!.component).toBe("Body");
  });
});
