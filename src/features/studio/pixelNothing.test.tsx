/** Lights that give a pixel nothing are one quiet line under the ones that light it, the strongest first. */
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { PixelLighting } from "./PixelLighting";
import fixture from "../../../e2e/fixtures/studio/surface-r251.json";

afterEach(cleanup);
const lines = (container: HTMLElement) =>
  [...container.querySelectorAll('[data-row="light"] [data-light]')].map((el) => el.textContent);

it("leads with the light that lights the pixel and folds the ones that give nothing", () => {
  const { container } = render(<PixelLighting drawn={fixture.at.drawn} />);
  expect(lines(container)).toEqual([
    "lamp84%1.95 m, 65% of its light left",
    "sky6%the sky's light, everywhere",
    "Haze10%3.95 m, haze from 2 to 12 m",
  ]);
  expect(container.querySelector("[data-lights-nothing]")).toHaveTextContent(
    "2 lights give nothing here: sky (the sky's sun: faces away from the sun); sun (a Sky's sun shines in its place)",
  );
  expect(container).not.toHaveTextContent(/(^|\D)0%/);
});
it("says one light alone in the singular, and a light with no reason by its name", () => {
  const { container } = render(
    <PixelLighting
      drawn={{
        entity: "e1",
        light: [
          { kind: "point", name: "lamp", share: 1 },
          { kind: "spot", name: null, share: 0 },
        ],
      }}
    />,
  );
  expect(container.querySelector("[data-lights-nothing]")).toHaveTextContent("1 light gives nothing here: Spot");
});
it("keeps a light with a small share that is not nothing, and has no quiet line without one at nothing", () => {
  const { container } = render(
    <PixelLighting drawn={{ entity: "e1", light: [{ kind: "sun", name: "sun", share: 0.004, why: "grazing" }] }} />,
  );
  expect(lines(container)).toEqual(["sun0%grazing"]);
  expect(container.querySelector("[data-lights-nothing]")).toBeNull();
});
