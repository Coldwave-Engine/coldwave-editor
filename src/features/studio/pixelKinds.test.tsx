/** r258's frame.at names eight kinds of light; each is said in words, in the person's language. */
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { setLocale } from "@/platform/i18n";
import { PixelLighting } from "./PixelLighting";

afterEach(async () => {
  cleanup();
  await setLocale("en");
});
const KINDS = ["ambient", "sky", "sun", "point", "spot", "reflection", "glow", "haze"];
const names = (container: HTMLElement) =>
  [...container.querySelectorAll('[data-row="light"] [data-light]')].map((el) => el.firstElementChild!.textContent);
const drawn = { entity: "e1", light: KINDS.map((kind) => ({ kind, share: 0.125 })) };

it("names a light with no name of its own by its kind, in words", () => {
  const { container } = render(<PixelLighting drawn={drawn} />);
  expect(names(container)).toEqual(["Ambient", "Sky", "Sun", "Point", "Spot", "Reflection", "Glow", "Haze"]);
});
it("has every kind in Chinese", async () => {
  await setLocale("zh");
  const { container } = render(<PixelLighting drawn={drawn} />);
  for (const name of names(container)) expect(name).not.toMatch(/[a-z]/i);
});
