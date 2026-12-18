import { Compartment, Facet } from "@codemirror/state";

export const compartments = {
  language: new Compartment(),
  comments: new Compartment(),
  indent: new Compartment(),
  readOnly: new Compartment(),
  wrap: new Compartment(),
  sticky: new Compartment(),
  font: new Compartment(),
  heavy: new Compartment(),
  contributions: new Compartment(),
  lineNumbers: new Compartment(),
  folding: new Compartment(),
  caret: new Compartment(),
  prefs: new Compartment(),
  distractionFree: new Compartment(),
};

export interface EffectiveIndent {
  tabSize: number;
  insertSpaces: boolean;
  /** Indent width when it differs from the tab size (Code Style › Indent). */
  indentSize?: number;
}

/**
 * Indentation explicit reformat requests use: the Code Style without the file's
 * detected indents (detection affects editing, reformatting uses the configured
 * style, as in IDEA), or the indent chosen for the file in the status bar.
 * Unset (editors outside a document model), formatting keeps the editor's indent.
 */
export const formatIndentFacet = Facet.define<EffectiveIndent | null>({
  combine: (values) => [values.find((v) => v !== null) ?? null],
});
