/** r251 Inspector controls over the existing car stub; pictures verify rows, not new engine rendering. */
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import type { EngineComponent, EngineComponentValues } from "../src/bindings";
import { expect, ipcCalls, test } from "./fixtures";
import { CAR, openCarGame } from "./carFixture";
import { testLineSettled } from "./studioFixture";

const fixture = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures/studio/look-r251.json"), "utf8"),
);

test.use({ viewport: { width: 1442, height: 862 } });
const SHOTS = process.env.STUDIO_SHOTS;
const inspector = (page: Page) => page.locator('section[aria-label="Inspector"]');
const part = (page: Page, name: string) => inspector(page).getByRole("region", { name, exact: true });

async function open(page: Page, names: string[]) {
  const recorded = structuredClone(CAR);
  const schemas = fixture.components as EngineComponent[];
  recorded.components = [...recorded.components.filter((c) => !schemas.some((s) => s.name === c.name)), ...schemas];
  for (const turn of [recorded.step20, recorded.step120]) {
    const old = turn.values.car!;
    turn.values.car = [
      old.find((c) => c.component === "Transform")!,
      ...names.map((component): EngineComponentValues => {
        const schema = schemas.find((s) => s.name === component)!;
        return {
          component,
          fields: schema.fields.map((f) => ({
            name: f.name,
            value:
              old.find((c) => c.component === component)?.fields.find((v) => v.name === f.name)?.value ?? f.default,
          })),
        };
      }),
    ];
  }
  await openCarGame(page, { recorded, pick: "car" });
  await page.evaluate(async (names) => {
    const path = "/src/features/studio/parts.ts";
    (await import(/* @vite-ignore */ path)).usePartFolds.setState({
      chosen: {
        Transform: false,
        "Mesh material": true,
        ...Object.fromEntries(
          names
            .filter((name) => !["Opacity", "Tint", "Emission"].includes(name))
            .map((name) => [name, name !== "Mesh"]),
        ),
      },
    });
  }, names);
}

async function shoot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await testLineSettled(page);
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate(async (theme) => {
      const path = "/src/workbench/theme.ts";
      (await import(/* @vite-ignore */ path)).useThemeOverride.setState({ theme });
    }, theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await page.screenshot({ path: `${SHOTS}/${name}-${theme}.png`, animations: "disabled" });
  }
}

async function setNumber(page: Page, label: string, value: string) {
  const choice = inspector(page).getByRole("button", { name: label, exact: true });
  if (await choice.count()) {
    await choice.click();
    await page.getByRole("menuitemcheckbox", { name: "Set a value…", exact: true }).click();
  }
  const input = inspector(page).getByRole("textbox", { name: label, exact: true });
  await input.fill(value);
  await input.press("Enter");
  await input.blur();
}

test("a model's inherited paint, overrides, opacity, tint and glow use the existing Inspector rows", async ({
  workbench: page,
}) => {
  await open(page, ["Mesh", "Opacity", "Tint", "Emission"]);
  const material = part(page, "Material");
  await expect(material.getByRole("button", { name: "Mesh roughness", exact: true })).toHaveText("From model");
  await expect(material.getByRole("slider")).toHaveCount(0);
  await expect(material.getByRole("button", { name: "Mesh blend", exact: true })).toHaveText("From model");
  for (const [partName, title] of [
    ["Opacity", "Opacity"],
    ["Colour multiplier", "Colour multiplier"],
    ["Emission", "Emission"],
  ])
    await expect(part(page, partName!).getByRole("button", { name: title!, exact: true })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  await expect(material.getByRole("textbox", { name: "Mesh material", exact: true })).toHaveCount(0);
  await shoot(page, "look-inherited");

  await setNumber(page, "Mesh roughness", "0.25");
  await setNumber(page, "Mesh metallic", "0");
  for (const field of ["roughness", "metallic"]) {
    await expect(material.getByRole("slider", { name: `Mesh ${field} slider` })).toHaveCount(0);
    await expect(material.getByRole("textbox", { name: `Mesh ${field}`, exact: true })).toBeVisible();
  }
  await material.getByRole("button", { name: "Mesh blend", exact: true }).click();
  await page.getByRole("menuitemcheckbox", { name: "alpha", exact: true }).click();
  await expect(material.getByRole("button", { name: "Mesh blend", exact: true })).toHaveText("alpha");
  for (const title of ["Opacity", "Colour multiplier", "Emission"])
    await inspector(page).getByRole("button", { name: title, exact: true }).click();
  await setNumber(page, "Opacity alpha", "0.5");
  await part(page, "Colour multiplier").getByLabel("Tint color colour").fill("#80c0ff");
  await part(page, "Emission").getByLabel("Emission color colour").fill("#ffe080");
  await setNumber(page, "Emission strength", "3");
  await expect(part(page, "Emission").getByRole("textbox", { name: "Emission strength", exact: true })).toHaveValue(
    "3",
  );
  await shoot(page, "look-overrides");

  await material.getByRole("button", { name: "More for Rough" }).click();
  await page.getByRole("menuitem", { name: "Use model roughness" }).click();
  await expect(material.getByRole("button", { name: "Mesh roughness", exact: true })).toHaveText("From model");
  expect(await ipcCalls(page, "engine_set")).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ component: "Mesh", field: "roughness", value: { kind: "number", value: -1 } }),
      expect.objectContaining({ component: "Mesh", field: "blend", value: { kind: "text", value: "blend" } }),
      expect.objectContaining({ component: "Tint", field: "color", value: { kind: "int", value: 0x80c0ff } }),
      expect.objectContaining({ component: "Emission", field: "strength", value: { kind: "number", value: 3 } }),
    ]),
  );
});

test("an emitter shows its colours, fractional seconds and degrees, addition and engine-written count", async ({
  workbench: page,
}) => {
  await open(page, ["Emitter"]);
  const emitter = part(page, "Emitter");
  await expect(emitter.getByRole("status", { name: "Emitter fired" })).toHaveText("0");
  await expect(emitter.getByRole("textbox", { name: "Emitter fired", exact: true })).toHaveCount(0);
  await expect(emitter.getByRole("slider", { name: "Emitter add slider" })).toHaveAttribute("max", "1");
  await setNumber(page, "Emitter life", "1.25 s");
  await setNumber(page, "Emitter spread", "45.5°");
  await setNumber(page, "Emitter add", "0.5");
  await expect(emitter.getByRole("textbox", { name: "Emitter life", exact: true })).toHaveValue("1.25 s");
  await expect(emitter.getByRole("textbox", { name: "Emitter spread", exact: true })).toHaveValue("45.5°");
  for (const field of ["color", "color_end"])
    await expect(emitter.getByLabel(`Emitter ${field} colour`)).toHaveAttribute("type", "color");
  await expect(emitter.getByRole("button", { name: /Let go/ })).toHaveCount(0);
  await shoot(page, "look-emitter");
  expect(await ipcCalls(page, "engine_set")).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ component: "Emitter", field: "life", value: { kind: "number", value: 1.25 } }),
      expect.objectContaining({ component: "Emitter", field: "spread", value: { kind: "number", value: 45.5 } }),
    ]),
  );
});
