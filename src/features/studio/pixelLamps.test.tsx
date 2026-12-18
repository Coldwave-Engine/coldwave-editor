/** Lamps the picture did not draw are one reason said once, not the engine's sentence again for each lamp. */
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { PixelLighting } from "./PixelLighting";

afterEach(cleanup);

// As r289 answers `blame.pixel` for a lamp it did not draw.
const NOT_DRAWN =
  "not drawn: a picture lights the 16 point and spot lights that give what the eye sees the most light, and this one gives none now (a `night` lamp by day), lights nothing in view, or gives less";

it("groups the lamps not drawn under one short reason, names four and counts the rest, with no backticks", () => {
  const lamps = Array.from({ length: 9 }, (_, i) => ({
    kind: "point",
    name: `ember_${i + 1}_glow`,
    share: 0,
    why: NOT_DRAWN,
  }));
  const { container } = render(
    <PixelLighting
      drawn={{
        entity: "e1",
        light: [
          { kind: "sky", name: null, share: 1 },
          { kind: "sun", name: "sky", share: 0, why: "faces away from the sun" },
          ...lamps,
        ],
      }}
    />,
  );
  const line = container.querySelector("[data-lights-nothing]")!.textContent!;
  expect(line).toBe(
    "10 lights give nothing here: sky (faces away from the sun); ember_1_glow, ember_2_glow, ember_3_glow, ember_4_glow and 5 more (off now, out of view, or not among the 16 lit at once)",
  );
  expect(line).not.toContain("`");
  expect(line.match(/not among/g)).toHaveLength(1);
});
