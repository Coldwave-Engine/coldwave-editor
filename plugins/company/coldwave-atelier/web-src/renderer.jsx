import { prepareFullScenePreview } from "./proposal-preview.mjs";
import { sameJson } from "./json-equal.mjs";
import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Excalidraw, CaptureUpdateAction, restoreLibraryItems } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import { openDocumentAdapter, readBoundDocument } from "./ide-adapter.mjs";
import { createPluginClient, createRecovery } from "./plugin-client.mjs";
import { createToolAdapter } from "./tools.mjs";
import {
  sceneFromRenderer,
  sceneToRenderer,
  createElement,
  importDocument,
  exportScene,
  prepareScene,
  normalizeScene,
} from "./renderer-adapter.mjs";
import { DocumentError, parseDocument } from "./core.mjs";
import { diffScenes, same } from "./transactions.mjs";
import { restoreReviewedRecord } from "./recovery-flow.mjs";
import { text } from "./text.mjs";
import styles from "./Editor.module.css";
import { Home } from "./Home.jsx";
import { AtelierHeader, AtelierToolbar, AtelierViewport } from "./Chrome.jsx";
import { ENGINE_UI_OPTIONS, selectEngineTool, openEngineLibrary, containUIKeyboardEvent } from "./engine-chrome.mjs";
import { initialDrawingStyle, presentationState, updateDrawingProperties, setDrawingZoom } from "./presentation.mjs";
import engineStyles from "./EngineChrome.module.css";
import { createImageGesture } from "./image-gesture.mjs";
import { settleGesture } from "./settle-gesture.mjs";
import { LibraryImport, LibraryImportNotice } from "./LibraryImport.jsx";
import { parseLibrary } from "./library-import.mjs";
import { createLibraryController } from "./library-controller.mjs";
import { waitForDrawingFonts } from "./font-readiness.mjs";
import { createOperationErrors } from "./operation-errors.mjs";

const bridge = window.openidea;
const tx = text();
const plugin = createPluginClient(bridge);
const normalizeLibraryItems = (items) =>
  restoreLibraryItems(
    items.map((item) => ({ ...item, elements: normalizeScene({ elements: item.elements, assets: [] }).elements })),
    "unpublished",
  );
const nextFrame = () => settleGesture();
const payloadBytes = (result) =>
  result.encoding === "base64" ? Uint8Array.from(atob(result.data), (char) => char.charCodeAt(0)) : result.data;

function Button({ primary, children, ...props }) {
  return (
    <button className={`${styles.button} ${primary ? styles.primary : ""}`} {...props}>
      {children}
    </button>
  );
}

function Editor() {
  const [loaded, setLoaded] = useState(null);
  const [snapshot, setSnapshot] = useState(null);
  const [error, setErrorValue] = useState(null);
  const [recoveryOffer, setRecoveryOffer] = useState(null);
  const [proposal, setProposal] = useState(null);
  const [previewImages, setPreviewImages] = useState(null);
  const [previewProgress, setPreviewProgress] = useState(0);
  const [exportScope, setExportScope] = useState("document");
  const [recoveryReady, setRecoveryReady] = useState(false);
  const [theme, setTheme] = useState(bridge.theme?.dark === false ? "light" : "dark");
  const api = useRef(null);
  const adapter = useRef(null);
  const tools = useRef(null);
  const recovery = useRef(null);
  const applying = useRef(false);
  const lastScene = useRef(null);
  const pointer = useRef(false);
  const typing = useRef(false);
  const scheduled = useRef(null);
  const [selectionCount, setSelectionCount] = useState(0);
  const [chromeState, setChromeState] = useState(null);
  const [libraryBusy, setLibraryBusy] = useState(false);
  const [libraryError, setLibraryError] = useState(null);
  const [libraryState, setLibraryState] = useState({
    ready: false,
    pending: false,
    busy: true,
    error: null,
    conflict: false,
  });
  const library = useRef(null);
  const fontLoad = useRef(null);
  const fontAbort = useRef(null);
  const [fontsLoading, setFontsLoading] = useState(false);
  const [fontsReady, setFontsReady] = useState(false);
  const [fontError, setFontError] = useState(null);
  const fontReady = useRef(false);
  const images = useRef(null);
  if (!images.current) images.current = createImageGesture({ nextFrame, captureUpdate: CaptureUpdateAction.NEVER });
  const operationErrors = useRef(null);
  if (!operationErrors.current)
    operationErrors.current = createOperationErrors({
      format: (reason) => tx.errors?.[reason?.code] ?? tx.error,
      onChange: setErrorValue,
      onFailure: (failure) => console.warn("Atelier operation failed", failure),
    });
  const setError = (message) => operationErrors.current.show(message);
  const report = (reason, operation = "operation") => operationErrors.current.report(reason, operation);
  const documentError = (reason) => report(reason, "document");
  const flush = () => adapter.current?.flush({ snapshot: false }).catch(documentError);
  const save = () =>
    operationErrors.current.run("save", () => adapter.current?.save(), {
      clears: ["save", "document"],
      canClear: () => {
        const state = adapter.current?.metadata();
        return !!state && !state.dirty && !state.pending && !state.conflict;
      },
    });
  const applyScene = (scene) => {
    if (!api.current) return;
    applying.current = true;
    images.current.cancel(api.current);
    images.current.reset();
    lastScene.current = scene;
    const rendered = sceneToRenderer(scene);
    api.current.updateScene({
      elements: rendered.elements,
      appState: rendered.appState,
      captureUpdate: CaptureUpdateAction.NEVER,
    });
    api.current.addFiles(Object.values(rendered.files));
    api.current.history.clear();
    queueMicrotask(() => {
      applying.current = false;
    });
  };
  const selected = () =>
    Object.keys(api.current?.getAppState().selectedElementIds ?? {}).filter(
      (id) => api.current.getAppState().selectedElementIds[id],
    );
  const finishGesture = async (request = {}) => {
    clearTimeout(scheduled.current);
    if (!fontReady.current) {
      pointer.current = false;
      typing.current = false;
      return;
    }
    const focused = document.activeElement;
    if (focused instanceof HTMLElement) focused.blur();
    if (pointer.current) window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1 }));
    pointer.current = false;
    typing.current = false;
    await settleGesture({ signal: request.signal });
    if (request.signal?.aborted) return;
    if (api.current && !adapter.current.metadata().readOnly) {
      const settled = await images.current.finish(api.current, { signal: request.signal });
      const scene = sceneFromRenderer(settled.elements, settled.appState, settled.files);
      if (sameJson(lastScene.current, scene)) return;
      if (request.signal?.aborted) return;
      adapter.current.stageScene(scene);
      lastScene.current = scene;
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  };
  useEffect(() => {
    let live = true;
    const cleanups = [];
    const abortFonts = new AbortController();
    fontAbort.current = abortFonts;
    async function boot() {
      const personalLibrary = createLibraryController({
        plugin,
        normalize: normalizeLibraryItems,
        waitForHydration: true,
        unsavedMessage: tx.libraryUnsaved,
        onState(state) {
          if (live) setLibraryState(state);
        },
        apply: (libraryItems) => api.current?.updateLibrary({ libraryItems, merge: false, prompt: false }),
      });
      library.current = personalLibrary;
      cleanups.push(
        bridge.onMessage((raw) => {
          try {
            const event = JSON.parse(raw);
            if (event.event === "library.changed") personalLibrary.changed(event.revision);
          } catch {
            /* Other view messages do not change the library. */
          }
        }),
      );
      const initialLibrary = personalLibrary.initialize().catch(() => []);
      const durable = createRecovery({
        plugin,
        onAvailable(result) {
          try {
            parseDocument(result.record.draftText);
            const current = adapter.current?.snapshot();
            if (live && (!current || current.recoveryRequired || result.record.generation !== current.generation)) {
              adapter.current?.setBlocked(true);
              setRecoveryOffer(result);
            }
          } catch {
            if (live) setError(tx.recoveryError);
          }
        },
        onError() {
          if (live) setError(tx.recoveryError);
        },
      });
      recovery.current = durable;
      const acceptState = (state) => {
        if (!live) return;
        setSnapshot((previous) => ({ ...previous, ...state }));
        if (state.recoveryRequired && !state.blocked && adapter.current) {
          adapter.current.setBlocked(true);
          void loadRecovery(durable);
        }
      };
      const documentAdapter = await openDocumentAdapter(bridge.document, {
        beforeFlush: async (request) => {
          await finishGesture(request);
          await personalLibrary.flushForDocument(request);
        },
        onState(state, source) {
          if (!live) return;
          acceptState(state);
          if (["host", "commit"].includes(source) && !state.conflict) {
            if (source === "host" || !state.pending) applyScene(state.document.scene);
            if (source === "host" || (source === "commit" && state.dirty))
              durable.checkpoint({
                documentId: state.document.documentId,
                draftText: state.text,
                generation: state.generation,
                version: state.version,
                frameId: state.frameId,
                pending: false,
              });
          }
        },
        onMetadata: acceptState,
        onDraft(draftText, state) {
          if (adapter.current) {
            durable.checkpoint({
              documentId: state.documentId,
              draftText: draftText ?? adapter.current.metadata().text,
              generation: state.generation,
              version: state.version,
              frameId: state.frameId,
              pending: draftText !== null,
            });
          }
        },
        onCheckpoint: async (event) => {
          await durable.clear(event.state, event.signal);
          if (live) setRecoveryOffer(null);
          if (event.kind === "saved") void plugin.call("recents.record", { kind: "saved" }).catch(() => {});
        },
        onConflict() {
          if (live) setError(tx.conflict);
        },
        onError: documentError,
      });
      if (!live) {
        documentAdapter.dispose();
        return;
      }
      adapter.current = documentAdapter;
      documentAdapter.setBlocked(true);
      const initial = documentAdapter.snapshot();
      lastScene.current = initial.document.scene;
      setSnapshot(initial);
      const rendered = sceneToRenderer(initial.document.scene);
      const libraryItems = await initialLibrary;
      if (!live) return;
      setLoaded({ ...rendered, libraryItems, appState: { ...rendered.appState, ...initialDrawingStyle() } });
      void plugin.call("recents.record", { kind: "opened" }).catch(() => {});
      const toolAdapter = createToolAdapter({
        document: documentAdapter,
        selection: selected,
        createElement,
        normalizeScene: prepareScene,
        exportScene: (scene, format, control) => {
          const state = documentAdapter.snapshot();
          return exportScene(
            scene,
            format,
            state.document.documentId,
            api.current?.getAppState(),
            {
              revision: state.document.revision,
              provenance: state.document.provenance,
            },
            control,
          );
        },
        onProposal(value) {
          setProposal(value);
          setPreviewImages(null);
          setPreviewProgress(0);
        },
      });
      tools.current = toolAdapter;
      cleanups.push(
        bridge.document.onRequest(async ({ request, signal }) => {
          try {
            if (signal.aborted) throw new Error("cancelled");
            const incoming = JSON.parse(request);
            if (!fontReady.current && incoming.method !== "scene_read")
              throw new DocumentError("font-not-ready", "The local drawing font is not ready");
            const result = await toolAdapter.request(incoming, { signal });
            return JSON.stringify({ result });
          } catch (reason) {
            return JSON.stringify({ error: { code: reason.code ?? "failed", message: reason.message } });
          }
        }),
      );
      void loadFonts();
      await loadRecovery(durable);
    }
    boot().catch(() => setError(tx.invalid));
    bridge.onThemeChange((value) => {
      if (live) setTheme(value.dark ? "dark" : "light");
    });
    return () => {
      live = false;
      abortFonts.abort();
      clearTimeout(scheduled.current);
      adapter.current?.dispose();
      recovery.current?.dispose();
      void library.current?.dispose().catch(() => {});
      for (const off of cleanups) off?.();
    };
  }, []);
  async function loadFonts() {
    try {
      if (!fontLoad.current) {
        setFontsLoading(true);
        const signal = fontAbort.current.signal;
        fontLoad.current = waitForDrawingFonts(document.fonts, { signal })
          .catch((reason) => {
            fontLoad.current = null;
            throw reason;
          })
          .finally(() => {
            if (!signal.aborted) setFontsLoading(false);
          });
      }
      await fontLoad.current;
      if (fontAbort.current.signal.aborted) return;
      fontReady.current = true;
      setFontsReady(true);
      setFontError(null);
    } catch (reason) {
      if (reason.code !== "cancelled") setFontError(reason.code);
    }
  }
  async function loadRecovery(durable = recovery.current) {
    try {
      const result = await durable.load();
      const current = adapter.current.snapshot();
      const needsReview =
        !!result.record && (current.recoveryRequired || result.record.generation !== current.generation);
      adapter.current.setBlocked(needsReview || (current.recoveryRequired && !result.record));
      setRecoveryReady(true);
      if (current.recoveryRequired && !result.record) setError(tx.missingRecovery);
      else if (!needsReview) setError(null);
    } catch {
      setError(tx.recoveryError);
    }
  }
  useEffect(() => {
    if (!proposal) return;
    const controller = new AbortController();
    let dispose = () => {};
    prepareFullScenePreview({
      proposal,
      exportScene,
      current: () => adapter.current.metadata(),
      signal: controller.signal,
      onProgress: setPreviewProgress,
    })
      .then((result) => {
        dispose = result.dispose;
        if (controller.signal.aborted) dispose();
        else setPreviewImages(result.images);
      })
      .catch((reason) => {
        if (!controller.signal.aborted) {
          setPreviewProgress(null);
          report(reason);
        }
      });
    return () => {
      controller.abort();
      dispose();
    };
  }, [proposal]);
  useEffect(() => {
    const keydown = (event) => {
      if (event.isComposing || !(event.metaKey || event.ctrlKey)) return;
      const key = event.key.toLowerCase();
      const target = event.target;
      // Canvas text uses coordinated document history; other fields own their editing shortcuts.
      if (
        key !== "s" &&
        !target?.closest?.('[data-type="wysiwyg"]') &&
        (target?.isContentEditable ||
          target?.closest?.(
            'input, textarea, select, [role="textbox"], [role="searchbox"], [role="combobox"], [role="spinbutton"]',
          ))
      )
        return;
      if (key === "z" || key === "y") {
        event.preventDefault();
        event.stopImmediatePropagation();
        adapter.current?.history(key === "y" || event.shiftKey ? "redo" : "undo").catch(report);
      } else if (key === "s") {
        event.preventDefault();
        event.stopImmediatePropagation();
        void save();
      } else if ((key === "c" || key === "x") && !typing.current && selected().length) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (key === "x" && !fontReady.current) return;
        const ids = new Set(selected());
        const elements = api.current.getSceneElements().filter((element) => ids.has(element.id));
        const files = api.current.getFiles();
        const data = JSON.stringify({ type: "excalidraw/clipboard", elements, files });
        bridge.clipboard
          .writeText(data)
          .then(() => {
            if (key === "x" && fontReady.current) {
              api.current.updateScene({
                elements: api.current.getSceneElements().filter((element) => !ids.has(element.id)),
                captureUpdate: CaptureUpdateAction.NEVER,
              });
              setTimeout(flush, 0);
            }
          })
          .catch(report);
      }
    };
    const up = () => {
      pointer.current = false;
      if (!typing.current) scheduled.current = setTimeout(flush, 0);
    };
    window.addEventListener("keydown", keydown, true);
    window.addEventListener("pointerup", up);
    return () => {
      window.removeEventListener("keydown", keydown, true);
      window.removeEventListener("pointerup", up);
    };
  }, []);
  const onChange = (elements, appState, files) => {
    if (!api.current || !adapter.current) return;
    const presentation = presentationState(elements, appState);
    setChromeState((current) => (same(current, presentation) ? current : presentation));
    if (applying.current) return;
    const count = Object.values(appState.selectedElementIds).filter(Boolean).length;
    setSelectionCount(count);
    if (!count) setExportScope("document");
    if (!fontReady.current) return;
    const wasTyping = typing.current;
    typing.current = !!appState.editingTextElement;
    try {
      const scene = sceneFromRenderer(images.current.observe(elements, appState, files), appState, files);
      if (sameJson(lastScene.current, scene)) {
        if (wasTyping && !typing.current && !pointer.current) {
          clearTimeout(scheduled.current);
          scheduled.current = setTimeout(flush, 0);
        }
        return;
      }
      adapter.current.stageScene(scene);
      lastScene.current = scene;
      queueMicrotask(() => api.current?.history.clear());
      clearTimeout(scheduled.current);
      if (!pointer.current && !typing.current) scheduled.current = setTimeout(flush, wasTyping ? 0 : 250);
    } catch (reason) {
      if (lastScene.current) applyScene(lastScene.current);
      documentError(reason);
    }
  };
  const doExport = async (format) => {
    const signal = fontAbort.current.signal;
    try {
      await finishGesture();
      await adapter.current.flush();
      const current = adapter.current.snapshot();
      const ids = new Set(selected());
      const scene =
        exportScope === "selection"
          ? {
              ...current.document.scene,
              elements: current.document.scene.elements.filter((element) => ids.has(element.id)),
            }
          : current.document.scene;
      const check = () => {
        if (signal.aborted) throw new DocumentError("cancelled", "The request was cancelled");
        const latest = adapter.current.metadata();
        if (
          latest.target !== current.target ||
          latest.generation !== current.generation ||
          latest.version !== current.version ||
          latest.pending ||
          latest.conflict ||
          latest.blocked
        )
          throw new DocumentError("stale", "The document changed");
      };
      const result = await exportScene(
        scene,
        format,
        current.document.documentId,
        api.current.getAppState(),
        {},
        { signal, check },
      );
      check();
      const ext = format === "atelier" ? "atelier.json" : format;
      await bridge.saveFile({
        name: current.name.replace(/\.atelier\.json$/, "") + "." + ext,
        data: payloadBytes(result),
      });
    } catch (reason) {
      if (!signal.aborted) report(reason);
    }
  };
  const doImport = async () => {
    try {
      const file = await bridge.openFile({ filters: [{ name: tx.importTitle, extensions: ["excalidraw", "json"] }] });
      if (!file) return;
      const imported = importDocument(new TextDecoder().decode(file.data));
      await finishGesture();
      await adapter.current.flush();
      const current = adapter.current.snapshot();
      await adapter.current.commit(
        [
          ...diffScenes(current.document.scene, imported.scene),
          { op: "provenance", provenance: [...current.document.provenance, ...imported.provenance] },
        ],
        {
          base: { generation: current.generation, version: current.version },
          transactionId: `import:${crypto.randomUUID()}`,
        },
      );
      applyScene(imported.scene);
    } catch (reason) {
      report(reason);
    }
  };
  const importLibrary = async () => {
    if (!fontReady.current) return;
    let imported = false;
    setLibraryBusy(true);
    setLibraryError(null);
    try {
      const file = await bridge.openFile({ filters: [{ name: tx.libraryImport, extensions: ["excalidrawlib"] }] });
      if (!file) return;
      const items = parseLibrary(new TextDecoder("utf-8", { fatal: true }).decode(file.data));
      const libraryItems = items.map((item) => ({
        ...item,
        elements: normalizeScene({ elements: item.elements, assets: [] }).elements,
      }));
      await api.current.updateLibrary({ libraryItems, merge: true, prompt: false, openLibraryMenu: true });
      imported = true;
      await library.current.flush();
    } catch {
      if (!imported) setLibraryError(tx.libraryImportError);
    } finally {
      setLibraryBusy(false);
    }
  };
  const exportRecovery = async () => {
    const data = adapter.current?.recoveryText() ?? recoveryOffer?.record.draftText;
    if (data) await bridge.saveFile({ name: "recovered.atelier.json", data }).catch(report);
  };
  const restore = async () => {
    try {
      const committed = await restoreReviewedRecord({
        adapter: adapter.current,
        recovery: recovery.current,
        record: recoveryOffer.record,
        prepareScene,
        normalizeScene,
        resolveRecovery: (base) => bridge.document.resolveRecovery(base),
        onReserved: (reservation) =>
          setRecoveryOffer((offer) => ({ ...offer, record: { ...offer.record, ...reservation } })),
      });
      applyScene(committed.document.scene);
      setRecoveryOffer(null);
    } catch (reason) {
      report(reason);
    }
  };
  const applyProposal = async () => {
    try {
      tools.current.approve(proposal.proposalId);
      await tools.current.request({
        method: "scene_apply",
        documentId: proposal.documentId,
        proposalId: proposal.proposalId,
        base: proposal.base,
        idempotencyKey: `ui:${proposal.proposalId}`,
      });
      setProposal(null);
      setError(null);
    } catch (reason) {
      report(reason);
    }
  };
  const discardRecovery = async () => {
    try {
      const current = adapter.current.snapshot();
      await recovery.current.discard(current, recoveryOffer.record.revision);
      await bridge.document.resolveRecovery({ generation: current.generation, version: current.version });
      adapter.current.setBlocked(false);
      setRecoveryOffer(null);
      setError(null);
    } catch (reason) {
      report(reason);
    }
  };
  const reloadAfterConflict = async () => {
    try {
      const outstanding = await recovery.current.discardOwn(adapter.current.snapshot());
      const current = await adapter.current.discardDraft();
      if (outstanding) {
        adapter.current.setBlocked(true);
        setRecoveryOffer(outstanding);
      } else if (current.recoveryRequired)
        await bridge.document.resolveRecovery({ generation: current.generation, version: current.version });
      setError(null);
    } catch (reason) {
      report(reason);
    }
  };
  const disabled =
    !loaded || !recoveryReady || !fontsReady || !!snapshot?.readOnly || !!snapshot?.frozen || !!snapshot?.blocked;
  return (
    <div className={styles.root} onKeyDown={containUIKeyboardEvent} onKeyUp={containUIKeyboardEvent}>
      <AtelierHeader
        tx={tx}
        name={snapshot?.name}
        status={snapshot?.readOnly ? tx.readOnly : snapshot?.pending || snapshot?.dirty ? tx.pending : tx.ready}
        dirty={snapshot?.pending || snapshot?.dirty}
        readOnly={snapshot?.readOnly}
        disabled={disabled}
        saveDisabled={!loaded || !recoveryReady || snapshot?.readOnly || snapshot?.blocked}
        exportDisabled={!loaded || !fontsReady}
        selectionCount={selectionCount}
        exportScope={exportScope}
        onExportScopeChange={setExportScope}
        onCreate={() => plugin.call("command.create").catch(report)}
        onOpen={() => plugin.call("command.open").catch(report)}
        onImport={doImport}
        onSave={save}
        onUndo={() => adapter.current.history("undo").catch(report)}
        onRedo={() => adapter.current.history("redo").catch(report)}
        onExport={doExport}
      />
      {chromeState?.libraryOpen && (
        <LibraryImportNotice
          tx={tx}
          error={
            libraryError ??
            {
              "library-load": tx.libraryLoadError,
              "library-save": tx.librarySaveError,
              "library-conflict": tx.libraryConflict,
              "library-invalid": tx.libraryInvalid,
            }[libraryState.error] ??
            null
          }
          pending={libraryState.pending}
          busy={libraryState.busy}
          retryLabel={libraryState.ready ? tx.libraryRetry : tx.libraryRetryLoad}
          onRetry={
            libraryState.error && !libraryState.conflict && libraryState.error !== "library-invalid"
              ? () => {
                  setLibraryError(null);
                  void library.current.retry().catch(() => {});
                }
              : undefined
          }
          onReload={
            libraryState.error && (libraryState.ready || libraryState.pending)
              ? () => {
                  setLibraryError(null);
                  void library.current.reloadSaved().catch(() => {});
                }
              : undefined
          }
        />
      )}
      {fontError && (
        <div className={`${styles.banner} ${styles.error}`} role="alert">
          <p>{fontError === "font-load-failed" ? tx.fontLoadFailed : tx.fontLoadError}</p>
          {fontError !== "font-load-failed" && (
            <Button disabled={fontsLoading} onClick={loadFonts}>
              {tx.retryFonts}
            </Button>
          )}
        </div>
      )}
      {error && (
        <div className={`${styles.banner} ${styles.error}`} role="alert">
          <p>{error}</p>
          {error === tx.missingRecovery && (
            <Button
              onClick={async () => {
                const current = adapter.current.snapshot();
                try {
                  await bridge.document.resolveRecovery({ generation: current.generation, version: current.version });
                  adapter.current.setBlocked(false);
                  setError(null);
                } catch (reason) {
                  report(reason);
                }
              }}
            >
              {tx.discardUnavailable}
            </Button>
          )}
          {error === tx.recoveryError && <Button onClick={() => loadRecovery()}>{tx.retryRecovery}</Button>}
          {snapshot?.conflict && (
            <div className={styles.actions}>
              <Button onClick={exportRecovery}>{tx.exportRecovery}</Button>
              <Button onClick={reloadAfterConflict}>{tx.reload}</Button>
            </div>
          )}
        </div>
      )}
      {recoveryOffer && (
        <div className={styles.banner}>
          <p>{tx.recover}</p>
          {!recoveryOffer.baseMatches && <p>{tx.diskChanged}</p>}
          <div className={styles.actions}>
            <Button
              primary
              disabled={
                !loaded ||
                !fontsReady ||
                snapshot?.readOnly ||
                snapshot?.frozen ||
                parseDocument(recoveryOffer.record.draftText).documentId !== snapshot?.document.documentId
              }
              onClick={restore}
            >
              {tx.restore}
            </Button>
            <Button onClick={exportRecovery}>{tx.exportRecovery}</Button>
            <Button onClick={discardRecovery}>{tx.discard}</Button>
          </div>
        </div>
      )}
      {proposal && (
        <section className={styles.banner} aria-label={tx.proposal}>
          <p>
            {tx.proposal} · {tx.affected}: {proposal.affectedIds.length}
          </p>
          {!previewImages && previewProgress !== null && (
            <p role="status" aria-live="polite">
              {tx.previewPreparing} {previewProgress}/2
            </p>
          )}
          {previewImages && (
            <div className={styles.preview}>
              {previewImages.map((src, index) => (
                <figure key={src}>
                  <figcaption>{index ? tx.after : tx.before}</figcaption>
                  <img src={src} alt={index ? tx.after : tx.before} />
                </figure>
              ))}
            </div>
          )}
          <div className={styles.actions}>
            <Button primary disabled={disabled || !previewImages} onClick={applyProposal}>
              {tx.apply}
            </Button>
            <Button
              onClick={() => {
                tools.current.dismiss(proposal.proposalId);
                setProposal(null);
              }}
            >
              {tx.dismiss}
            </Button>
          </div>
        </section>
      )}
      <div
        className={`${styles.canvas} ${engineStyles.engine} ${snapshot?.frozen ? styles.frozen : ""}`}
        onPointerDownCapture={(event) => {
          if (event.target instanceof HTMLInputElement) pointer.current = true;
        }}
      >
        {loaded ? (
          <Excalidraw
            generateIdForFile={() => crypto.randomUUID()}
            aiEnabled={false}
            excalidrawAPI={(value) => {
              api.current = value;
              value.history.clear();
              queueMicrotask(() => {
                for (const direction of ["undo", "redo"])
                  value.registerAction({
                    name: direction,
                    label: `buttons.${direction}`,
                    trackEvent: false,
                    perform: async () => {
                      await adapter.current.history(direction).catch(report);
                      return false;
                    },
                    keyTest: () => false,
                  });
              });
            }}
            initialData={{ ...loaded, appState: { ...loaded.appState, theme } }}
            theme={theme}
            onChange={onChange}
            onLibraryChange={(items) => library.current?.observe(items)}
            onPointerDown={() => {
              pointer.current = true;
            }}
            handleKeyboardGlobally={true}
            autoFocus={true}
            viewModeEnabled={
              snapshot?.readOnly || snapshot?.frozen || snapshot?.blocked || !recoveryReady || !fontsReady
            }
            onLinkOpen={(_element, event) => event.preventDefault()}
            langCode={navigator.language.toLowerCase().startsWith("zh") ? "zh-CN" : "en"}
            UIOptions={ENGINE_UI_OPTIONS}
          >
            {chromeState?.libraryOpen && (
              <LibraryImport
                tx={tx}
                busy={libraryBusy || libraryState.busy}
                disabled={!fontsReady || !libraryState.ready || !!libraryState.error}
                onImport={importLibrary}
              />
            )}
          </Excalidraw>
        ) : (
          <div className={styles.landing}>{error ? tx.invalid : tx.loading}</div>
        )}
        {loaded && !chromeState?.sidebarOpen && (
          <>
            <AtelierToolbar
              tx={tx}
              disabled={disabled}
              activeTool={chromeState?.activeTool}
              properties={chromeState?.properties}
              onToolChange={(type) => selectEngineTool(api.current, type)}
              onPropertyChange={(patch) => updateDrawingProperties(api.current, patch)}
            />
            <AtelierViewport
              tx={tx}
              zoom={chromeState?.zoom}
              disabled={!chromeState || disabled}
              onZoomIn={() => setDrawingZoom(api.current, api.current.getAppState().zoom.value * 1.2)}
              onZoomOut={() => setDrawingZoom(api.current, api.current.getAppState().zoom.value / 1.2)}
              onZoomReset={() => setDrawingZoom(api.current, 1)}
              onFit={() =>
                api.current.scrollToContent(api.current.getSceneElements(), { fitToContent: true, animate: false })
              }
              onLibrary={() => openEngineLibrary(api.current)}
            />
          </>
        )}
      </div>
    </div>
  );
}

const root = createRoot(document.getElementById("root"));
async function main() {
  root.render(
    <div className={styles.root}>
      <div className={styles.landing}>{tx.loading}</div>
    </div>,
  );
  try {
    await readBoundDocument(bridge.document);
    root.render(<Editor />);
  } catch (reason) {
    if (reason.code === "no-document") root.render(<Home bridge={bridge} plugin={plugin} tx={tx} />);
    else
      root.render(
        <div className={styles.root}>
          <div className={styles.landing}>
            <p role="alert">{tx.openFailed}</p>
            <Button onClick={main}>{tx.retryOpen}</Button>
          </div>
        </div>,
      );
  }
}
main();
