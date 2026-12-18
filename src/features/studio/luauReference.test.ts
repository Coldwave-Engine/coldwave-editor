import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { referencePage } from "./luauReference";

/** `frost reference --all` of engine r336, as recorded. */
const { text } = JSON.parse(readFileSync("e2e/fixtures/studio/code-intel-r336.json", "utf8")) as { text: string };

describe("a name's page of the reference", () => {
  it("is a call's row and the section of prose named after it", () => {
    const page = referencePage(text, "sound.play")!;
    expect(page.startsWith("### sound.play\n\n| In a script | Does |\n| --- | --- |\n| `sound.play(")).toBe(true);
    expect(page).toContain("### Sound\n");
    expect(page).toContain("A sound is named as the project lists it under `sounds`");
  });

  it("is a call's row and the page it is on, where no section is its own", () => {
    const page = referencePage(text, "get")!;
    expect(page).toContain('| `get(entity, "Component", "field")` | Reads one field |');
    expect(page.endsWith("On the reference's page Scripts.")).toBe(true);
  });

  it("is a part's rows, and a field's own row", () => {
    expect(referencePage(text, "Transform")).toContain("| `Transform` |");
    const field = referencePage(text, "Transform.x")!;
    expect(field.split("\n").filter((l) => l.startsWith("| `Transform`"))).toHaveLength(1);
  });

  it("is nothing for a name the reference does not have", () => {
    expect(referencePage(text, "Player")).toBeNull();
    expect(referencePage(text, "nothing.here")).toBeNull();
  });
});
