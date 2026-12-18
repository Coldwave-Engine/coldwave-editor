/** The pixel card speaks of light as a person sees it; how the engine drew it is under Details. */
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { PixelLighting } from "./PixelLighting";

afterEach(cleanup);

it("says the sun and the sky in words, and keeps the engine's drawing words under Details", () => {
  const { container } = render(
    <PixelLighting
      drawn={{
        entity: "e1",
        light: [
          { kind: "sun", name: "moon", share: 0.6, why: "phase-lit directional light through the atmosphere" },
          { kind: "sky", name: "sky", share: 0.12, why: "cosine-convolved spherical harmonics of the sky" },
        ],
        unread: ["[render] ao", "the spot shadow map"],
      }}
    />,
  );
  const seen = [...container.querySelectorAll("[data-light]")].map((el) => el.textContent);
  expect(seen).toEqual(["moon60%the sun's light", "sky12%the sky's light, everywhere"]);
  const details = container.querySelector("details")!;
  expect(details.open).toBe(false);
  expect(details.textContent).toContain("spherical harmonics");
  expect(details.textContent).toContain("Not counted here: [render] ao, the spot shadow map");
  // Nothing of the engine's words outside Details.
  const outside = container.textContent!.replace(details.textContent!, "");
  expect(outside).not.toMatch(/harmonic|phase-lit|\[render\]|Not read/);
});
