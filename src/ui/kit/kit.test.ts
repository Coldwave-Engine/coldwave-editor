// @vitest-environment node
/**
 * The kit is one set of parts: the icons are one sprite and every name drawn is in it, and
 * the tokens have a value in each theme.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ICONS } from "./Icon";

const here = import.meta.dirname;
const sprite = readFileSync(join(here, "icons.svg"), "utf8");
const css = readFileSync(join(here, "../../styles/kit.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** The custom properties a block of kit.css declares, by its selector. */
function block(selector: string): Map<string, string> {
  const at = css.indexOf(`${selector} {`);
  expect(at, selector).toBeGreaterThanOrEqual(0);
  const body = css.slice(css.indexOf("{", at) + 1, css.indexOf("}", at));
  return new Map([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
}

describe("the kit", () => {
  it("has its 75 icons in one sprite, each named once, all on a 16 px box", () => {
    const symbols = [...sprite.matchAll(/<symbol id="vi-([\w-]+)" viewBox="0 0 16 16">/g)].map((m) => m[1]);
    expect(symbols).toHaveLength(75);
    expect(symbols).toEqual([...ICONS]);
    expect(sprite.match(/<symbol /g)).toHaveLength(75);
  });

  it("gives every colour of the dark theme a value in the light one, and spends colour on state alone", () => {
    const dark = block(":root");
    const light = block(':root[data-theme="light"]');
    const colours = [...dark].filter(([, value]) => value.startsWith("#")).map(([name]) => name);
    // Five steps of surface, three of line, four of ink, five of state, the ink on red and on blue, a script's strings, and the second and third agents' colours.
    expect(colours).toEqual([
      "--s0",
      "--s1",
      "--s2",
      "--s3",
      "--s4",
      "--ln",
      "--ln2",
      "--ln3",
      "--ink",
      "--ink2",
      "--ink3",
      "--ink4",
      "--red",
      "--onred",
      "--grn",
      "--amb",
      "--blu",
      "--onblu",
      "--ag2",
      "--ag3",
      "--tel",
      "--nm",
      "--pit",
    ]);
    // What lies behind the picture is the same dark in both themes, the ink on red the same white;
    // the rest changes, and so does the shadow a floating card casts.
    expect(dark.get("--sh")).toMatch(/^rgb\(/);
    expect([...light.keys()]).toEqual([...colours.filter((name) => name !== "--pit" && name !== "--onred"), "--sh"]);
    expect(dark.get("--ui")).toMatch(/^"Inter Variable", Inter,/);
    expect(dark.get("--mn")).toMatch(/^"JetBrains Mono"/);
  });
});
