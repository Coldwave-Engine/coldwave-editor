import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { OWN_TEMPLATES_KEY, templateDoc, templatesAt } from "@/features/templates/editor";

/** The seam in `src/features/templates/editor.ts`: a game script takes no template we did not choose. */
describe("the editor's own templates", () => {
  const state = (own: boolean) =>
    EditorState.create({
      doc: "fi",
      extensions: [
        templateDoc.of({ ...EditorState.create().facet(templateDoc), language: "luau" }),
        EditorState.languageData.of(() => (own ? [{ [OWN_TEMPLATES_KEY]: true }] : [])),
      ],
    });

  it("are offered in a language that says nothing, and left out of one that takes only its own", () => {
    expect(templatesAt(state(false), 2).map((t) => t.abbrev)).toContain("fixme");
    expect(templatesAt(state(true), 2)).toEqual([]);
  });
});
