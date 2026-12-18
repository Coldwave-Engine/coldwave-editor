import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import clsx from "clsx";
import { executeAction } from "@/platform/actions";
import { useContextKeys } from "@/platform/context";
import { tx } from "@/platform/i18n";
import { Button, IconButton, Input } from "@/ui";
import { useEditorShown, type EditorInput } from "@/workbench/contributions";
import { surfaceBounds, viewportDimension } from "./geometry";
import { useBrowsers, registerBrowserView, layoutBrowserView, browserEntry, refreshBrowserPolling } from "./store";
import type { BrowserInputData } from "./types";
import { RunControls } from "./RunControls";
import { SessionPanel } from "./SessionPanel";
import { BrowserTools } from "./BrowserTools";
import { RecentPages } from "./RecentPages";
import { PageElements } from "./PageElements";
import { AgentControlIndicator } from "./AgentControlIndicator";
import { useBrowserSessions } from "./sessions";
import { browserErrorText } from "./errors";
import styles from "./Browser.module.css";

const run = (name: string, key: string, extra: Record<string, unknown> = {}) =>
  void executeAction(name, { key, ...extra });

export function BrowserEditor({ input }: { input: EditorInput }) {
  const source = useMemo(() => (input.data ?? {}) as BrowserInputData, [input.data]);
  const entry = useBrowsers((s) => s.entries[input.key]);
  const persistentProfiles = useBrowserSessions((s) => s.persistentProfiles);
  const shown = useEditorShown();
  const popupOpen = useContextKeys((s) => !!(s.popupOpen || s.overlayOpen));
  const viewId = useId();
  const slot = useRef<HTMLDivElement>(null);
  const address = useRef<HTMLInputElement>(null);
  const [editingAddress, setEditingAddress] = useState(false);
  const [addressDraft, setAddressDraft] = useState(source.url ?? "");
  const owner = entry?.surfaceOwner === viewId;
  const visible = shown && !popupOpen;

  useEffect(() => registerBrowserView(input.key, viewId, source), [input.key, viewId, source]);
  useEffect(() => {
    run("browser.loadSessions", input.key);
  }, [input.key]);
  useEffect(() => {
    const element = slot.current;
    if (!element) return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const current = browserEntry(input.key);
        if (current)
          void layoutBrowserView(
            input.key,
            viewId,
            surfaceBounds(element.getBoundingClientRect(), current.viewport, visible && !document.hidden),
            shown,
          );
      });
    };
    const resize = new ResizeObserver(measure);
    resize.observe(element);
    const visibility = () => {
      refreshBrowserPolling(input.key);
      measure();
    };
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    measure();
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [input.key, viewId, shown, visible, entry?.viewport, entry?.inspector, entry?.sessions]);

  const target = entry?.target;
  const loading = entry?.opening || target?.state === "loading" || target?.state === "opening";
  const closed = target?.state === "closed";
  const navigationDisabled = !target || closed || !!entry?.busy || loading;
  const mode =
    target?.profileMode ??
    entry?.source.mode ??
    (persistentProfiles === null ? null : persistentProfiles ? "workspace" : "private");
  const url = editingAddress ? addressDraft : (target?.url ?? entry?.source.url ?? "");
  const selected = entry?.snapshot?.nodes.find((node) => node.elementRef === entry.selectedRef);

  function navigate(event: FormEvent) {
    event.preventDefault();
    setEditingAddress(false);
    run("browser.navigate", input.key, { url: address.current?.value ?? "" });
  }

  return (
    <section
      className={styles.browser}
      aria-label={tx("Browser")}
      onFocusCapture={() => {
        if (!owner) run("browser.showHere", input.key, { viewId });
      }}
    >
      <div className={styles.chrome}>
        <div className={styles.navigation}>
          <IconButton
            icon="arrow-left"
            title="Back"
            action="browser.back"
            actionArg={{ key: input.key }}
            disabled={navigationDisabled || !target?.canGoBack}
          />
          <IconButton
            icon="arrow-right"
            title="Forward"
            action="browser.forward"
            actionArg={{ key: input.key }}
            disabled={navigationDisabled || !target?.canGoForward}
          />
          <IconButton
            icon="refresh"
            title="Reload preview"
            action="browser.reload"
            actionArg={{ key: input.key }}
            disabled={!target || closed || !!entry?.busy}
            className={loading ? styles.loading : undefined}
          />
        </div>
        <form className={styles.address} onSubmit={navigate}>
          <button
            type="button"
            className={styles.modeBadge}
            title={tx("Sessions and history")}
            aria-label={tx("Sessions and history")}
            onClick={() => run("browser.sessions", input.key)}
          >
            {mode === "workspace" ? tx("Remembered") : mode === "private" ? tx("Private") : tx("Session")}
          </button>
          <Input
            ref={address}
            variant="bare"
            aria-label="Preview address"
            placeholder="Enter a localhost URL"
            value={url}
            onFocus={() => {
              setAddressDraft(target?.url ?? entry?.source.url ?? "");
              setEditingAddress(true);
            }}
            onChange={(event) => {
              setAddressDraft(event.target.value);
              setEditingAddress(true);
            }}
            onBlur={() => setEditingAddress(false)}
          />
        </form>
        <IconButton
          icon="eyedropper"
          title="Inspect and annotate"
          action="browser.inspect"
          actionArg={{ key: input.key }}
          pressed={entry?.inspector}
          disabled={navigationDisabled}
        />
        <IconButton
          icon="layout"
          title="Responsive viewport"
          action="browser.device"
          actionArg={{ key: input.key }}
          pressed={entry?.viewport.enabled}
        />
        <IconButton
          icon="image"
          title="Capture preview"
          action="browser.capture"
          actionArg={{ key: input.key }}
          disabled={navigationDisabled}
        />
        <IconButton
          icon="more-horizontal"
          title="Preview details"
          pressed={entry?.details}
          action="browser.details"
          actionArg={{ key: input.key }}
        />
      </div>

      {entry?.viewport.enabled && (
        <form
          className={styles.deviceBar}
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            run("browser.resize", input.key, {
              width: viewportDimension(String(data.get("width")), entry.viewport.width),
              height: viewportDimension(String(data.get("height")), entry.viewport.height),
            });
          }}
        >
          <span>{tx("Responsive")}</span>
          <Input
            key={"w" + entry.viewport.width}
            name="width"
            aria-label="Viewport width"
            type="number"
            min={160}
            max={4096}
            defaultValue={entry.viewport.width}
          />
          <span aria-hidden="true">×</span>
          <Input
            key={"h" + entry.viewport.height}
            name="height"
            aria-label="Viewport height"
            type="number"
            min={160}
            max={4096}
            defaultValue={entry.viewport.height}
          />
          <Button size="small" variant="ghost" type="submit">
            {tx("Apply")}
          </Button>
          <IconButton icon="refresh" title="Rotate viewport" action="browser.rotate" actionArg={{ key: input.key }} />
          <select
            aria-label={tx("Page zoom")}
            value={target?.zoom ?? 1}
            disabled={!target}
            onChange={(event) => run("browser.zoom", input.key, { zoom: Number(event.target.value) })}
          >
            {[0.5, 0.75, 1, 1.25, 1.5, 2].map((zoom) => (
              <option key={zoom} value={zoom}>
                {Math.round(zoom * 100)}%
              </option>
            ))}
          </select>
          {target && (target.bounds.width < entry.viewport.width || target.bounds.height < entry.viewport.height) && (
            <span className={styles.viewportNotice} title={tx("Viewport limited to the available editor space.")}>
              {tx("Visible")}: {target.bounds.width} × {target.bounds.height}
            </span>
          )}
          <IconButton
            icon="close"
            title="Close responsive viewport"
            action="browser.device"
            actionArg={{ key: input.key }}
          />
        </form>
      )}
      {entry?.details && (
        <div className={styles.details}>
          <Button size="small" variant="ghost" icon="history" onClick={() => run("browser.sessions", input.key)}>
            {tx("Sessions and history")}
          </Button>
          <span>{mode === "workspace" ? tx("Remembered for this workspace") : tx("Private preview")}</span>
          {target && <span>{target.engine}</span>}
          <Button size="small" variant="ghost" icon="copy" onClick={() => run("browser.copyUrl", input.key)}>
            {tx("Copy URL")}
          </Button>
          <span>{tx("Closing this preview leaves its server running.")}</span>
        </div>
      )}
      {entry?.details && <RunControls browserKey={input.key} />}
      {(entry?.error || target?.error) && (
        <div role="alert" className={styles.error}>
          {entry?.error || browserErrorText(target?.error)}
        </div>
      )}
      {target && !closed && (
        <AgentControlIndicator
          agent={target.control === "agent"}
          onResume={() => run("browser.resume", input.key)}
          loading={target.state === "loading" || target.state === "opening"}
          onTakeControl={() => run("browser.takeover", input.key)}
        />
      )}

      <div className={styles.content}>
        <div ref={slot} className={styles.surfaceSlot} data-browser-surface={input.key}>
          {(!target || closed) && (
            <div className={clsx(styles.empty, styles.startPage)}>
              <p>
                {closed
                  ? tx("This preview was closed. Open a new preview to continue.")
                  : entry?.unsupported
                    ? (entry.error ?? tx("Browser Preview is unavailable on this platform."))
                    : tx("Enter a localhost URL to open an isolated preview.")}
              </p>
              {loading && <p role="status">{tx("Opening preview…")}</p>}
              <BrowserTools browserKey={input.key} disabled={!!entry?.unsupported || loading} />
              <RecentPages mode={mode} active={shown && !entry?.sessions && !entry?.unsupported && !loading} />
            </div>
          )}
          {target && !closed && !owner && (
            <div className={styles.empty}>
              <p>{tx("This preview is shown in another split.")}</p>
              <Button onClick={() => run("browser.showHere", input.key, { viewId })}>{tx("Show preview here")}</Button>
            </div>
          )}
        </div>
        {entry?.sessions && <SessionPanel browserKey={input.key} mode={mode} active={shown} />}
        {entry?.inspector && (
          <aside className={styles.inspector} aria-label={tx("Preview inspector")}>
            <header>
              <strong>{tx("Inspect and annotate")}</strong>
              <IconButton
                icon="refresh"
                title="Refresh inspection"
                action="browser.refreshInspection"
                actionArg={{ key: input.key }}
                disabled={navigationDisabled}
              />
              <IconButton
                icon="close"
                title="Close inspector"
                action="browser.closeInspector"
                actionArg={{ key: input.key }}
              />
            </header>
            <div className={styles.inspectorBody}>
              {entry.capture && (
                <figure className={styles.capture}>
                  <img
                    src={`data:${entry.capture.artifact.mimeType};base64,${entry.capture.base64}`}
                    alt={tx("Captured preview")}
                  />
                  <figcaption>
                    {entry.capture.artifact.width} × {entry.capture.artifact.height}
                  </figcaption>
                </figure>
              )}
              <PageElements
                nodes={entry.snapshot?.nodes ?? []}
                selectedRef={entry.selectedRef}
                onSelect={(elementRef) => run("browser.selectNode", input.key, { elementRef })}
              />
              {entry.snapshot?.truncated && (
                <p className={styles.muted}>{tx("Page context was truncated to its safety limit.")}</p>
              )}
              {!entry.snapshot && <p className={styles.muted}>{tx("Refresh inspection to read the current page.")}</p>}
              {selected && (
                <div className={styles.annotation}>
                  <label htmlFor={viewId + "-note"}>{tx("Annotation")}</label>
                  <textarea
                    id={viewId + "-note"}
                    value={entry.note}
                    onFocus={(event) => event.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" })}
                    maxLength={2000}
                    rows={3}
                    placeholder={tx("Describe what should change")}
                    onChange={(event) => run("browser.note", input.key, { note: event.target.value })}
                  />
                  <Button size="small" onClick={() => run("browser.annotate", input.key)} disabled={entry.busy}>
                    {tx("Highlight element")}
                  </Button>
                </div>
              )}
              {!!entry.snapshot?.console.length && (
                <details className={styles.console}>
                  <summary>{tx("Console excerpt")}</summary>
                  <pre>{entry.snapshot.console.map((line) => `[${line.level}] ${line.text}`).join("\n")}</pre>
                </details>
              )}
            </div>
            <footer>
              <Button
                icon="paperclip"
                size="small"
                onClick={() => run("browser.attach", input.key)}
                disabled={!entry.snapshot || entry.busy}
              >
                {entry.attached ? tx("Added to draft") : tx("Attach to draft")}
              </Button>
              <span>{tx("Your message stays unsent.")}</span>
            </footer>
          </aside>
        )}
      </div>
    </section>
  );
}
