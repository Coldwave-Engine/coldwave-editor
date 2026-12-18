import { expect, it } from "vitest";
import { placeAt } from "./trialPlaces";

it("the caret is at the place it stands on or after, and at the first before any", () => {
  const places = [14, 31, 60];
  expect(placeAt(places, 1)).toBe(0);
  expect(placeAt(places, 14)).toBe(0);
  expect(placeAt(places, 30)).toBe(0);
  expect(placeAt(places, 31)).toBe(1);
  expect(placeAt(places, 200)).toBe(2);
  expect(placeAt([], 5)).toBe(0);
});
