import { useEffect, useRef, useState } from "react";
import { EditorState, Prec, Text } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { foldKeymap } from "@codemirror/language";
import { openSearchPanel, searchKeymap } from "@codemirror/search";
import { findLanguageDescription, loadSupport } from "@/editor/core/cm/languages";
import { baseExtensions, compartments } from "@/editor/core/cm/setup";
import { tx } from "@/platform/i18n";
import { T, Button } from "@/ui";
import { JSON_PREVIEW_INPUT_LIMIT, type JsonPreviewResult } from "./jsonValue";
import type { JsonValueEditorProps } from "./jsonValueEditorTypes";
import { registerValueEditorActions } from "./valueEditorActions";
import styles from "./Database.module.css";

const jsonLanguage = findLanguageDescription("JSON", "value.json");

type PreviewStatus = JsonPreviewResult["status"] | "raw" | "pending" | "failed" | "timeout";

export function ReadOnlyJsonValue(props: JsonValueEditorProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const current = useRef(props);
  current.current = props;
  const controls = useRef<{ pretty(): void; raw(): void } | null>(null);
  const [display, setDisplay] = useState<{ source: string; status: PreviewStatus }>({
    source: props.initial,
    status: props.initial.length > JSON_PREVIEW_INPUT_LIMIT ? "inputLimit" : "pending",
  });
  const status =
    display.source === props.initial
      ? display.status
      : props.initial.length > JSON_PREVIEW_INPUT_LIMIT
        ? "inputLimit"
        : "pending";

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const raw = props.initial;
    let alive = true;
    let worker: Worker | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pretty: string | null = null;
    const stop = () => {
      clearTimeout(timer);
      worker?.terminate();
      worker = null;
    };
    const update = (next: PreviewStatus, text = raw) => {
      if (!alive) return;
      if (view.state.doc.toString() !== text)
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: Text.of(text.split("\n")) } });
      setDisplay({ source: raw, status: next });
    };
    const showRaw = () => {
      stop();
      update(raw.length > JSON_PREVIEW_INPUT_LIMIT ? "inputLimit" : "raw");
    };
    const showPretty = () => {
      stop();
      if (raw === "" && props.emptyIsNull) {
        update("raw");
        return;
      }
      if (raw.length > JSON_PREVIEW_INPUT_LIMIT) {
        update("inputLimit");
        return;
      }
      if (pretty !== null) {
        update("ready", pretty);
        return;
      }
      update("pending");
      try {
        worker = new Worker(new URL("./jsonValue.worker.ts", import.meta.url), { type: "module" });
        const task = worker;
        const fail = (reason: "failed" | "timeout") => {
          if (!alive || worker !== task) return;
          stop();
          update(reason);
        };
        worker.onmessage = (event: MessageEvent<JsonPreviewResult>) => {
          if (!alive || worker !== task) return;
          stop();
          const result = event.data;
          if (result.status === "ready") {
            pretty = result.text;
            update("ready", pretty);
          } else update(result.status);
        };
        worker.onerror = (event) => {
          event.preventDefault();
          fail("failed");
        };
        worker.onmessageerror = () => fail("failed");
        timer = setTimeout(() => fail("timeout"), 2000);
        worker.postMessage({ type: "preview", text: raw });
      } catch {
        stop();
        update("failed");
      }
    };
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        // Supplying Text preserves mixed CR/LF sequences in the reversible raw display.
        doc: Text.of(raw.split("\n")),
        extensions: baseExtensions({
          ctx: { doc: -1, path: "value.json", language: "json", uiMode: "JSON", readOnly: true, virtual: true },
          settings: undefined,
          info: undefined,
          language: null,
          docLength: raw.length,
          indent: { tabSize: 2, insertSpaces: true },
          wrapOverride: false,
          contributions: [],
          extra: [
            Prec.highest(keymap.of([...searchKeymap, ...foldKeymap])),
            EditorView.editable.of(false),
            Prec.highest(EditorView.contentAttributes.of({ "aria-label": props.ariaLabel, tabindex: "0" })),
          ],
        }),
      }),
    });
    if (jsonLanguage)
      void loadSupport(jsonLanguage).then((support) => {
        if (alive && support) view.dispatch({ effects: compartments.language.reconfigure(support) });
      });
    const unregister = registerValueEditorActions(host, {
      reformat: showPretty,
      find: () => {
        openSearchPanel(view);
      },
      openWindow: props.onOpenWindow ? () => current.current.onOpenWindow?.() : undefined,
      readOnly: true,
    });
    controls.current = { pretty: showPretty, raw: showRaw };
    current.current.onChange(raw, null, false);
    props.onReady?.({ reformat: showPretty, focus: () => view.focus() });
    showPretty();
    return () => {
      alive = false;
      stop();
      controls.current = null;
      unregister();
      props.onReady?.(null);
      view.destroy();
    };
    // A replacement value owns a fresh worker, display cache and editor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.initial, props.emptyIsNull]);

  const unavailable =
    status === "inputLimit" ||
    status === "outputLimit" ||
    status === "invalid" ||
    (props.initial === "" && props.emptyIsNull);
  return (
    <div className={styles.readOnlyValue}>
      <div className={styles.readOnlyValueToolbar} role="toolbar" aria-label={tx("JSON display")}>
        <Button
          size="small"
          aria-pressed={status === "ready"}
          disabled={status === "pending" || unavailable}
          onClick={() => controls.current?.pretty()}
        >
          <T>Pretty</T>
        </Button>
        <Button size="small" aria-pressed={status !== "ready"} onClick={() => controls.current?.raw()}>
          <T>Raw</T>
        </Button>
        {(status === "failed" || status === "timeout") && (
          <Button size="small" onClick={() => controls.current?.pretty()}>
            <T>Retry</T>
          </Button>
        )}
      </div>
      <div className={styles.readOnlyValueStatus} role="status">
        {status === "pending"
          ? tx("Preparing pretty view…")
          : status === "inputLimit"
            ? tx("Pretty view is limited to 2 million characters. Raw text is unchanged.")
            : status === "outputLimit"
              ? tx("Pretty view exceeds the display limit. Raw text is unchanged.")
              : status === "invalid"
                ? tx("Invalid JSON. Showing the original raw text.")
                : status === "timeout"
                  ? tx("Pretty view timed out. Raw text is unchanged.")
                  : status === "failed"
                    ? tx("Could not prepare pretty view. Raw text is unchanged.")
                    : tx("Display only. The stored value is unchanged.")}
      </div>
      <div ref={hostRef} className={styles.valueEditor} data-db-value-editor />
    </div>
  );
}
