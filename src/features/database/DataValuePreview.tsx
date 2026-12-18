import { useEffect, useMemo, useRef, useState } from "react";
import { EditorState, Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { foldAll, foldKeymap, unfoldAll } from "@codemirror/language";
import { baseExtensions, compartments } from "@/editor/core/cm/setup";
import { findLanguageDescription, loadSupport } from "@/editor/core/cm/languages";
import { tx } from "@/platform/i18n";
import { IconButton, T } from "@/ui";
import { formatJson, jsonErrorOf } from "./jsonValue";
import styles from "./DataWorkspace.module.css";

const PRETTY_LIMIT = 262_144;
const jsonLanguage = findLanguageDescription("JSON", "value.json");

/** A bounded, virtualized preview. Formatting changes whitespace, never JSON values. */
export function DataValuePreview({ text, encoding }: { text: string; encoding: string }) {
  const [raw, setRaw] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  const json = useMemo(
    () => encoding !== "base64" && text.length <= PRETTY_LIMIT && !jsonErrorOf(text),
    [text, encoding],
  );
  const jsonSyntax = encoding === "json" || json;
  const pretty = useMemo(() => (json ? formatJson(text, PRETTY_LIMIT) : text), [text, json]);
  const shown = raw ? text : pretty;
  useEffect(() => {
    if (!host.current) return;
    const view = new EditorView({
      parent: host.current,
      state: EditorState.create({
        extensions: baseExtensions({
          ctx: { doc: -1, path: "value.json", language: "json", uiMode: "JSON", readOnly: true, virtual: true },
          settings: undefined,
          info: undefined,
          language: null,
          docLength: 0,
          indent: { tabSize: 2, insertSpaces: true },
          wrapOverride: true,
          contributions: [],
          extra: [
            EditorView.editable.of(false),
            Prec.highest(EditorView.contentAttributes.of({ "aria-label": tx("Item value"), tabindex: "0" })),
            Prec.highest(keymap.of(foldKeymap)),
          ],
        }),
      }),
    });
    editor.current = view;
    return () => {
      editor.current = null;
      view.destroy();
    };
  }, []);
  useEffect(() => {
    const view = editor.current;
    if (view && shown !== view.state.doc.toString())
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: shown } });
  }, [shown]);
  useEffect(() => {
    let current = true;
    const view = editor.current;
    if (!jsonSyntax || !jsonLanguage) view?.dispatch({ effects: compartments.language.reconfigure([]) });
    else
      void loadSupport(jsonLanguage).then((support) => {
        if (current && support && editor.current === view)
          view?.dispatch({ effects: compartments.language.reconfigure(support) });
      });
    return () => {
      current = false;
    };
  }, [jsonSyntax]);
  return (
    <div className={styles.valuePreview}>
      <div className={styles.previewTools}>
        {json ? (
          <>
            <div role="group" aria-label={tx("Value display")} className={styles.previewModes}>
              <button type="button" aria-pressed={!raw} onClick={() => setRaw(false)}>
                <T>Pretty</T>
              </button>
              <button type="button" aria-pressed={raw} onClick={() => setRaw(true)}>
                <T>Raw</T>
              </button>
            </div>
            <span className={styles.grow} />
            <IconButton
              size="small"
              icon="collapse-all"
              title="Collapse JSON"
              onClick={() => {
                if (editor.current) foldAll(editor.current);
              }}
            />
            <IconButton
              size="small"
              icon="expand-all"
              title="Expand JSON"
              onClick={() => {
                if (editor.current) unfoldAll(editor.current);
              }}
            />
          </>
        ) : (
          <span>
            <T>Raw</T>
          </span>
        )}
      </div>
      <div ref={host} className={styles.valueCode} />
    </div>
  );
}
