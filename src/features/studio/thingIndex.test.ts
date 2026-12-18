/** A thing looked up by id or name: the same answer as a search, and the list passed over once for all the lookups. */
import { expect, it } from "vitest";
import { thingById, thingNamed } from "./thingIndex";

it("finds what a search finds, passing over a list of 100,000 once for a thousand lookups", () => {
  const plain = Array.from({ length: 100_000 }, (_, i) => ({ id: `e${i}.0`, name: i % 2 ? `n${i % 50_000}` : null }));
  // Each thing read from the list is counted.
  let read = 0;
  const things = new Proxy(plain, {
    get(target, key, receiver) {
      if (typeof key === "string" && /^\d+$/.test(key)) read++;
      return Reflect.get(target, key, receiver);
    },
  });
  for (let i = 0; i < 1000; i++) {
    const id = `e${(i * 97) % 100_000}.0`;
    expect(thingById(things, id)).toBe(plain.find((e) => e.id === id));
    const name = `n${(i * 31) % 50_000}`;
    expect(thingNamed(things, name)).toBe(plain.find((e) => e.name === name));
  }
  expect(read).toBe(100_000);
  expect(thingById(things, null)).toBeUndefined();
  expect(thingNamed(things, "nobody")).toBeUndefined();
});
