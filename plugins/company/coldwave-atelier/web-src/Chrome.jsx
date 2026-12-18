import React, { useEffect, useId, useRef, useState } from "react";
import styles from "./Chrome.module.css";

const paths = {
  chevron: "m5 7 3 3 3-3",
  save: "M3 2.5h8l2 2V13H3z M5 2.5V6h5V2.5 M5 13V9h6v4",
  undo: "M5 4 2 7l3 3 M2 7h7a4 4 0 0 1 0 8",
  redo: "m11 4 3 3-3 3 M14 7H7a4 4 0 0 0 0 8",
  new: "M4 2.5h5l3 3V14H4z M9 2.5V6h3 M6 10h4 M8 8v4",
  open: "M2 5V3h4l2 2h6v8H2z M2 7h12",
  import: "M8 2v8 m-3-3 3 3 3-3 M3 10v4h10v-4",
  export: "M8 11V2 m-3 3 3-3 3 3 M3 9v5h10V9",
  selection: "M3 2 13 8l-5 1-2 5z",
  hand: "M5 8V4a1 1 0 0 1 2 0v3-4a1 1 0 0 1 2 0v4-3a1 1 0 0 1 2 0v4-2a1 1 0 0 1 2 0v5c0 3-2 4-4 4H8c-2 0-3-1-4-3L2 8a1 1 0 0 1 2-1z",
  rectangle: "M3 3h10v10H3z",
  diamond: "M8 2 14 8 8 14 2 8z",
  ellipse: "M14 8a6 5 0 1 1-12 0 6 5 0 1 1 12 0",
  arrow: "M2 12 13 3 M7 3h6v6",
  line: "m3 13 10-10",
  freedraw: "M2 12c2-9 4-10 4-5s1 7 3 2 3-7 5-6",
  text: "M3 3h10 M8 3v11 M5 14h6",
  eraser: "m9 2 5 5-6 7H4L1 11z M5 7l5 5 M8 14h6",
  image: "M2 3h12v10H2z m0 8 4-4 3 3 2-2 3 3 M10 5h.01",
  properties: "M2 4h12 M2 12h12 M5 2v4 M11 10v4",
  minus: "M3 8h10",
  plus: "M3 8h10 M8 3v10",
  fit: "M6 2H2v4 M10 2h4v4 M2 10v4h4 M14 10v4h-4 M6 6h4v4H6z",
  library: "M2 3h3v11H2z M7 2h3v12H7z m5 1 2 10",
  check: "m3 8 3 3 7-7",
};
export function Icon({ name, className }) {
  return (
    <svg
      className={className}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}
export function AtelierMark({ className }) {
  return (
    <svg className={className} viewBox="0 0 64 64" fill="currentColor" aria-hidden="true">
      <path
        fillRule="evenodd"
        d="M12 9h17c15 0 25 9 25 23S44 55 29 55H12V9Zm10 9v28h7c9 0 15-5 15-14s-6-14-15-14h-7Z"
      />
    </svg>
  );
}
function IconButton({ label, icon, className = "", ...props }) {
  return (
    <button type="button" className={`${styles.iconButton} ${className}`} aria-label={label} title={label} {...props}>
      <Icon name={icon} />
    </button>
  );
}
const menuItems = (node) => [
  ...(node?.querySelectorAll('[role="menuitem"]:not(:disabled), [role="menuitemradio"]:not(:disabled)') ?? []),
];
export function Dropdown({
  label,
  title = label,
  description,
  trigger,
  children,
  align = "start",
  disabled,
  dialog = false,
  className = "",
  panelClassName = "",
  open: controlledOpen,
  onOpenChange,
}) {
  const [ownOpen, setOwnOpen] = useState(false);
  const open = controlledOpen ?? ownOpen;
  const setOpen = onOpenChange ?? setOwnOpen;
  const root = useRef(null),
    button = useRef(null),
    panel = useRef(null),
    first = useRef(true);
  const id = useId();
  const close = () => setOpen(false);
  useEffect(() => {
    if (!open) return;
    const focusable = dialog
      ? panel.current?.querySelector("input:not(:disabled), select:not(:disabled), button:not(:disabled)")
      : menuItems(panel.current)[first.current ? 0 : menuItems(panel.current).length - 1];
    focusable?.focus();
    const outside = (event) => {
      if (!root.current?.contains(event.target)) setOpen(false);
    };
    const escape = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
      document.removeEventListener("keydown", escape, true);
    };
  }, [open, dialog]);
  return (
    <div className={`${styles.dropdown} ${className}`} ref={root}>
      <button
        type="button"
        ref={button}
        className={styles.trigger}
        aria-label={label}
        aria-description={description}
        title={title}
        aria-haspopup={dialog ? "dialog" : "menu"}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        disabled={disabled}
        onClick={() => {
          first.current = true;
          setOpen(!open);
        }}
        onKeyDown={(event) => {
          if (["ArrowDown", "ArrowUp"].includes(event.key)) {
            event.preventDefault();
            first.current = event.key === "ArrowDown";
            setOpen(true);
          }
        }}
      >
        {trigger}
      </button>
      {open && (
        <div
          id={id}
          ref={panel}
          role={dialog ? "dialog" : "menu"}
          aria-label={label}
          className={`${styles.popup} ${align === "end" ? styles.end : ""} ${panelClassName}`}
          onClickCapture={(event) => {
            if (event.target.closest('[role="menuitem"]')) button.current?.focus();
          }}
          onKeyDown={(event) => {
            if (event.key === "Tab") {
              if (!dialog) {
                button.current?.focus();
                close();
              }
              return;
            }
            if (dialog || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
            event.preventDefault();
            const items = menuItems(panel.current);
            const current = items.indexOf(document.activeElement);
            const next =
              event.key === "Home"
                ? 0
                : event.key === "End"
                  ? items.length - 1
                  : (current + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
            items[next]?.focus();
          }}
        >
          {children(close)}
        </div>
      )}
    </div>
  );
}
function MenuItem({ label, icon, onClick, disabled, checked }) {
  return (
    <button
      type="button"
      role={checked === undefined ? "menuitem" : "menuitemradio"}
      aria-checked={checked}
      className={styles.menuItem}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon name={checked === undefined ? icon : checked ? "check" : undefined} />
      <span>{label}</span>
    </button>
  );
}

export function AtelierHeader({
  tx,
  name,
  status,
  dirty,
  readOnly,
  disabled,
  saveDisabled,
  exportDisabled,
  selectionCount,
  exportScope,
  onExportScopeChange,
  onCreate,
  onOpen,
  onImport,
  onSave,
  onUndo,
  onRedo,
  onExport,
}) {
  const title =
    name
      ?.split(/[\\/]/)
      .at(-1)
      ?.replace(/\.atelier\.json$/, "") || tx.title;
  return (
    <header className={styles.header} aria-label={tx.title}>
      <AtelierMark className={styles.mark} />
      <Dropdown
        label={tx.documentMenu}
        title={name || tx.title}
        className={styles.document}
        trigger={
          <>
            <span className={styles.documentName}>{title}</span>
            <Icon name="chevron" />
          </>
        }
      >
        {(close) => (
          <>
            <MenuItem
              label={tx.create}
              icon="new"
              onClick={() => {
                close();
                onCreate();
              }}
            />
            <MenuItem
              label={tx.open}
              icon="open"
              onClick={() => {
                close();
                onOpen();
              }}
            />
            <div className={styles.separator} role="separator" />
            <MenuItem
              label={tx.import}
              icon="import"
              disabled={disabled}
              onClick={() => {
                close();
                onImport();
              }}
            />
          </>
        )}
      </Dropdown>
      <span
        role="status"
        aria-label={status}
        title={status}
        className={`${styles.status} ${dirty ? styles.dirty : ""}`}
      >
        <span className={styles.statusDot} />
        <span className={styles.statusText}>{status}</span>
      </span>
      <div className={styles.history}>
        <IconButton label={tx.save} icon="save" disabled={saveDisabled ?? disabled} onClick={onSave} />
        <span className={styles.divider} />
        <IconButton label={tx.undo} icon="undo" disabled={disabled || readOnly} onClick={onUndo} />
        <IconButton label={tx.redo} icon="redo" disabled={disabled || readOnly} onClick={onRedo} />
      </div>
      <Dropdown
        label={tx.exportMenu}
        align="end"
        disabled={exportDisabled}
        trigger={
          <>
            <Icon name="export" />
            <span>{tx.exportMenu}</span>
            <Icon name="chevron" />
          </>
        }
      >
        {(close) => (
          <>
            <div className={styles.menuCaption}>{tx.exportScope}</div>
            <MenuItem
              label={tx.all}
              checked={exportScope !== "selection"}
              onClick={() => onExportScopeChange("document")}
            />
            <MenuItem
              label={tx.selection}
              checked={exportScope === "selection"}
              disabled={!selectionCount}
              onClick={() => onExportScopeChange("selection")}
            />
            <div className={styles.separator} role="separator" />
            {[
              ["svg", tx.exportSvg],
              ["png", tx.exportPng],
              ["excalidraw", tx.exportJson],
            ].map(([format, label]) => (
              <MenuItem
                key={format}
                label={label}
                icon="export"
                onClick={() => {
                  close();
                  onExport(format);
                }}
              />
            ))}
          </>
        )}
      </Dropdown>
    </header>
  );
}
const tools = [
  "selection",
  "hand",
  "rectangle",
  "diamond",
  "ellipse",
  "arrow",
  "line",
  "freedraw",
  "text",
  "eraser",
  "image",
];
const shortcuts = ["V", "H", "R", "D", "O", "A", "L", "P", "T", "E", "9"];
const colorInputValue = (color) =>
  /^#[0-9a-f]{6}$/i.test(color ?? "")
    ? color
    : /^#[0-9a-f]{3}$/i.test(color ?? "")
      ? `#${[...color.slice(1)].map((c) => c + c).join("")}`
      : undefined;
function PropertyColor({ label, value, mixed, disabled, tx, onChange }) {
  const mixedId = useId();
  return (
    <label className={styles.propertyRow}>
      <span>{label}</span>
      <span className={`${styles.colorControl} ${mixed ? styles.mixedColor : ""}`}>
        <input
          aria-label={label}
          aria-describedby={mixed ? mixedId : undefined}
          className={styles.color}
          type="color"
          disabled={disabled}
          value={colorInputValue(value)}
          onChange={(event) => onChange(event.target.value)}
        />
        {mixed && (
          <span id={mixedId} className={styles.mixedColorLabel}>
            {tx.mixed}
          </span>
        )}
      </span>
    </label>
  );
}
function Properties({ tx, properties, onChange }) {
  const mixed = properties.mixed ?? {};
  const noFill = !mixed.noFill && properties.backgroundColor === "transparent";
  const noFillInput = useRef(null);
  useEffect(() => {
    if (noFillInput.current) noFillInput.current.indeterminate = !!mixed.noFill;
  }, [mixed.noFill]);
  return (
    <div className={styles.properties}>
      <div className={styles.propertyTitle}>{tx.properties}</div>
      <PropertyColor
        label={tx.stroke}
        value={properties.strokeColor}
        mixed={mixed.strokeColor}
        tx={tx}
        onChange={(strokeColor) => onChange({ strokeColor })}
      />
      <PropertyColor
        label={tx.fill}
        value={properties.backgroundColor === "transparent" ? properties.strokeColor : properties.backgroundColor}
        mixed={mixed.backgroundColor}
        disabled={noFill}
        tx={tx}
        onChange={(backgroundColor) => onChange({ backgroundColor })}
      />
      <label className={styles.checkRow}>
        <input
          ref={noFillInput}
          type="checkbox"
          checked={noFill}
          onChange={(event) =>
            onChange({ backgroundColor: event.target.checked ? "transparent" : properties.strokeColor })
          }
        />
        <span>{tx.noFill}</span>
      </label>
      <label className={styles.propertyRow}>
        <span>{tx.strokeWidth}</span>
        <input
          aria-label={tx.strokeWidth}
          aria-valuetext={mixed.strokeWidth ? tx.mixed : undefined}
          placeholder={mixed.strokeWidth ? tx.mixed : undefined}
          className={`${styles.number} ${mixed.strokeWidth ? styles.mixedNumber : ""}`}
          type="number"
          min="0"
          max="20"
          step="0.5"
          value={mixed.strokeWidth ? "" : (properties.strokeWidth ?? 1)}
          onChange={(event) => {
            const value = event.target.valueAsNumber;
            if (Number.isFinite(value) && value >= 0 && value <= 20) onChange({ strokeWidth: value });
          }}
        />
      </label>
      <label className={styles.propertyRange}>
        <span>
          {tx.opacity}
          <output>{mixed.opacity ? tx.mixed : `${properties.opacity ?? 100}%`}</output>
        </span>
        <input
          aria-label={tx.opacity}
          aria-valuetext={mixed.opacity ? tx.mixed : undefined}
          type="range"
          min="0"
          max="100"
          step="10"
          value={mixed.opacity ? 50 : (properties.opacity ?? 100)}
          onChange={(event) => onChange({ opacity: Number(event.target.value) })}
        />
      </label>
    </div>
  );
}
export function AtelierToolbar({ tx, activeTool = "selection", disabled, onToolChange, properties, onPropertyChange }) {
  return (
    <div className={styles.toolbar} role="toolbar" aria-label={tx.drawingTools}>
      <div
        className={styles.tools}
        onKeyDown={(event) => {
          if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return;
          event.preventDefault();
          const buttons = [...event.currentTarget.querySelectorAll("button:not(:disabled)")];
          const current = buttons.indexOf(document.activeElement);
          const next =
            event.key === "Home"
              ? 0
              : event.key === "End"
                ? buttons.length - 1
                : (current + (event.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
          buttons[next]?.focus();
        }}
      >
        {tools.map((tool, index) => (
          <button
            key={tool}
            type="button"
            className={`${styles.iconButton} ${activeTool === tool ? styles.active : ""}`}
            disabled={disabled}
            aria-label={tx.tools[tool]}
            title={`${tx.tools[tool]} (${shortcuts[index]})`}
            aria-pressed={activeTool === tool}
            aria-keyshortcuts={shortcuts[index]}
            tabIndex={activeTool === tool ? 0 : -1}
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => onToolChange(tool)}
          >
            <Icon name={tool} />
          </button>
        ))}
      </div>
      {properties && onPropertyChange && (
        <>
          <span className={styles.divider} />
          <Dropdown label={tx.properties} dialog align="end" disabled={disabled} trigger={<Icon name="properties" />}>
            {() => <Properties tx={tx} properties={properties} onChange={onPropertyChange} />}
          </Dropdown>
        </>
      )}
    </div>
  );
}
export function AtelierViewport({ tx, zoom = 1, disabled, onZoomIn, onZoomOut, onZoomReset, onFit, onLibrary }) {
  return (
    <div className={styles.viewport}>
      <div className={styles.viewControls} role="group" aria-label={tx.viewportControls}>
        <IconButton label={tx.zoomOut} icon="minus" disabled={disabled || !onZoomOut} onClick={onZoomOut} />
        <button
          type="button"
          className={styles.zoomValue}
          aria-label={tx.resetZoom}
          title={tx.resetZoom}
          disabled={disabled || !onZoomReset}
          onClick={onZoomReset}
        >
          {Math.round(zoom * 100)}%
        </button>
        <IconButton label={tx.zoomIn} icon="plus" disabled={disabled || !onZoomIn} onClick={onZoomIn} />
        {onFit && (
          <>
            <span className={styles.divider} />
            <IconButton label={tx.fitDrawing} icon="fit" disabled={disabled} onClick={onFit} />
          </>
        )}
      </div>
      {onLibrary && (
        <button
          type="button"
          className={styles.library}
          aria-label={tx.library}
          title={tx.library}
          disabled={disabled}
          onClick={onLibrary}
        >
          <Icon name="library" />
          <span>{tx.library}</span>
        </button>
      )}
    </div>
  );
}
