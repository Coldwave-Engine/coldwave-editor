import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import clsx from "clsx";
import { create } from "zustand";
import { call, commands } from "@/platform/ipc";
import { executeAction } from "@/platform/actions";
import { shortcutLabel } from "@/platform/keymap";
import { useProject } from "@/platform/project";
import {
  beginDrag,
  dragRequiresAlt,
  Icon,
  IconButton,
  lockDragCursor,
  Menu,
  registerDropTarget,
  showContextMenu,
  tooltipAttrs,
  type MenuItem,
} from "@/ui";
import { useChromeIconSize } from "@/ui/density";
import { FOCUSABLE } from "@/ui/popupState";
import { TabStripRegistry } from "@/ui/Tabs";
import {
  ToolWindowShownProvider,
  useContributions,
  type ToolWindowAnchor,
  type ToolWindowContribution,
  type ActivityActionContribution,
} from "../contributions";
import { useDistractionFree } from "../distractionFree";
import { ErrorBoundary } from "../ErrorBoundary";
import {
  hideToolWindow,
  MAX_SPLIT,
  MIN_SPLIT,
  moveToolWindow,
  placed,
  resetToolWindowPlacements,
  hasStripeButton,
  removeFromStripe,
  setToolWindowSize,
  setToolWindowSplit,
  showToolWindow,
  SLOTS,
  slotOf,
  toggleMaximizeToolWindow,
  toggleToolWindow,
  useToolWindowLayout,
  viewModeOf,
  type SlotRecord,
  type SplitKey,
  type ToolWindowSlot,
  type ToolWindowViewMode,
} from "./store";
import { contentTabRegistry } from "./content";
import { useChromeFilter } from "../chromeFilter";
import { resetStripeNames, setStripe, STRIPE_MAX, STRIPE_MIN, useStripes, type StripeSide } from "./stripes";
import { toolWindowTitle } from "./title";
import styles from "./ToolWindows.module.css";
import { tx, useI18n } from "@/platform/i18n";

function byOrder(a: ToolWindowContribution, b: ToolWindowContribution) {
  return (a.order ?? 100) - (b.order ?? 100) || a.title.localeCompare(b.title);
}

/** Registered tool windows available in the current state (project open or not). */
export function useToolWindows(): ToolWindowContribution[] {
  const map = useContributions((s) => s.toolWindows);
  const placements = useToolWindowLayout((s) => s.placements);
  const hasProject = useProject((s) => !!s.project);
  return useMemo(
    () =>
      [...map.values()]
        .filter((t) => hasProject || t.requiresProject === false)
        .map((t) => placed(t, placements))
        .sort(byOrder),
    [map, hasProject, placements],
  );
}

/** Visible window per area, ignoring ids that aren't registered (yet) or don't dock there. */
export function useEffectiveMaximized(windows: ToolWindowContribution[]): ToolWindowAnchor | null {
  const visible = useToolWindowLayout((s) => s.visible);
  const maximized = useToolWindowLayout((s) => s.maximized);
  return useMemo(() => {
    if (!maximized) return null;
    const hasVisible = ([maximized, `${maximized}-split`] as const).some((slot) => {
      const id = visible[slot];
      return !!id && windows.some((w) => w.id === id && slotOf(w) === slot);
    });
    return hasVisible ? maximized : null;
  }, [visible, windows, maximized]);
}

export function useEffectiveVisible(windows: ToolWindowContribution[]): SlotRecord {
  const visible = useToolWindowLayout((s) => s.visible);
  const effectiveMaximized = useEffectiveMaximized(windows);
  return useMemo(() => {
    const out = {} as SlotRecord;
    for (const slot of SLOTS) {
      const id = visible[slot];
      out[slot] =
        id &&
        windows.some(
          (w) => w.id === id && slotOf(w) === slot && (!effectiveMaximized || w.anchor === effectiveMaximized),
        )
          ? id
          : null;
    }
    return out;
  }, [visible, windows, effectiveMaximized]);
}

// ---------------------------------------------------------------------------
// Stripes

/** IDEA's Move To anchors (New UI: no top). */
const MOVE_TARGETS: Array<[ToolWindowSlot, string]> = [
  ["left", "Left Top"],
  ["left-split", "Left Bottom"],
  ["bottom", "Bottom Left"],
  ["bottom-split", "Bottom Right"],
  ["right-split", "Right Bottom"],
  ["right", "Right Top"],
];

/** "Move to" submenu (IDEA: tool window options › Move To). */
export function moveToMenu(tw: ToolWindowContribution): MenuItem {
  const current = slotOf(tw);
  return {
    label: "Move To",
    submenu: [
      ...MOVE_TARGETS.map(([slot, label]): MenuItem => ({
        id: slot,
        label,
        checked: slot === current ? true : undefined,
        disabled: slot === current,
        run: () => moveToolWindow(tw.id, slot),
      })),
      { kind: "separator" },
      { label: "Restore Default Layout", run: resetToolWindowPlacements },
    ],
  };
}

/** IDEA's View Modes that keep the window in the main window (no Float, no Window). */
const VIEW_MODES: ToolWindowViewMode[] = ["dockPinned", "dockUnpinned", "undock"];

/** "View Mode" submenu (IDEA: tool window options › View Mode): the `toolwindow.viewMode.*` actions for this window. */
function viewModeMenu(id: string, current: ToolWindowViewMode): MenuItem {
  return {
    label: "View Mode",
    submenu: VIEW_MODES.map((mode): MenuItem => ({
      kind: "action",
      action: `toolwindow.viewMode.${mode}`,
      arg: id,
      checked: mode === current,
    })),
  };
}

/** Stripe button context menu, as in IDEA: Hide (removes the button), Move to, Show Tool Window Names. */
function stripeButtonMenu(tw: ToolWindowContribution, showNames: boolean): MenuItem[] {
  return [
    { label: "Hide", run: () => removeFromStripe(tw.id) },
    { kind: "separator" },
    moveToMenu(tw),
    { kind: "separator" },
    {
      label: "Show Tool Window Names",
      checked: showNames,
      run: () => {
        resetStripeNames();
        void setShowToolWindowNames(!showNames);
      },
    },
  ];
}

async function setShowToolWindowNames(on: boolean) {
  const settings = await call(commands.settingsSet("global", "appearance.showToolWindowNames", JSON.stringify(on)));
  useProject.setState({ settings });
}

/**
 * Resize handle on a stripe's inner edge. Dragging sets the stripe's button width;
 * narrower than halfway to the named minimum shows icons only.
 */
function StripeHandle({
  side,
  names,
  width,
  frameRef,
  onPreview,
  onCommit,
}: {
  side: StripeSide;
  names: boolean;
  width: number;
  frameRef: RefObject<HTMLDivElement | null>;
  onPreview: (names: boolean) => void;
  onCommit: (names: boolean, width: number) => void;
}) {
  const sign = side === "left" ? 1 : -1;
  // The stripe follows the pointer; names show from STRIPE_MIN (truncated), icons only below it.
  const resolve = (raw: number, icons: number) => {
    const px = Math.round(Math.min(STRIPE_MAX, Math.max(icons, raw)));
    return px < STRIPE_MIN ? { names: false, width, px } : { names: true, width: px, px };
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    const stripe = frameRef.current?.querySelector<HTMLElement>(`[data-stripe-side="${side}"]`);
    if (e.button !== 0 || !stripe) return;
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const origin = e.clientX;
    const icons = parseFloat(getComputedStyle(stripe).getPropertyValue("--stripe-icon-button")) || 30;
    const start = names ? width : icons;
    const releaseCursor = lockDragCursor("col-resize");
    let next = { names, width, px: start };
    const move = (ev: globalThis.PointerEvent) => {
      if (!(ev.buttons & 1)) return end();
      const r = resolve(start + sign * (ev.clientX - origin), icons);
      if (r.names !== next.names) onPreview(r.names);
      next = r;
      stripe.style.setProperty("--stripe-drag", `${r.px}px`);
    };
    const end = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", end);
      el.removeEventListener("pointercancel", end);
      releaseCursor();
      stripe.style.removeProperty("--stripe-drag");
      onCommit(next.names, next.width);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const dir = ["ArrowLeft", "ArrowRight"].indexOf(e.key);
    if (dir < 0) return;
    e.preventDefault();
    const step = sign * (dir ? 1 : -1) * 8;
    // One step crosses between icons only and the narrowest named width.
    if (!names) {
      if (step > 0) onCommit(true, STRIPE_MIN);
    } else if (width + step < STRIPE_MIN) onCommit(false, width);
    else onCommit(true, Math.min(STRIPE_MAX, width + step));
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={side === "left" ? "Resize tool window bar" : "Resize right tool window bar"}
      tabIndex={0}
      className={clsx(styles.stripeHandle, side === "right" && styles.stripeHandleRight)}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
    />
  );
}

// Stripe button drag. Pointer events rather than HTML5 drag and drop: with the window's native
// file drop enabled, the webview never sees dragover / drop for drags that start inside it.

type StripeDrop = { slot: ToolWindowSlot; before: string | null };

const useStripeDrag = create<{ id: string | null; drop: StripeDrop | null }>(() => ({ id: null, drop: null }));

/** Movement before a press on a stripe button becomes a drag, px. */
const DRAG_THRESHOLD = 4;
/** Set when a drag ends on its own button, so the click that follows doesn't toggle the window. */
let dragEnded = false;

/**
 * Stripe groups (IDEA New UI): each stripe's upper group holds its side,
 * primary windows then split ones (a separator marks the boundary while dragging); the lower group of the
 * left stripe holds Bottom Left, that of the right stripe Bottom Right.
 */
function lowerSlot(side: StripeSide): ToolWindowSlot {
  return side === "left" ? "bottom" : "bottom-split";
}

const middle = (r: DOMRect) => r.top + r.height / 2;

/** Drop position under the pointer: an area and the button to insert before (null: at the end). */
function stripeDropAt(x: number, y: number): StripeDrop | null {
  const nav = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-stripe-side]");
  const side = nav?.dataset.stripeSide;
  if (!nav || (side !== "left" && side !== "right")) return null;
  const spacer = nav.querySelector<HTMLElement>("[data-stripe-spacer]")?.getBoundingClientRect();
  const separator = nav.querySelector<HTMLElement>("[data-stripe-separator]")?.getBoundingClientRect();
  const slot: ToolWindowSlot =
    spacer && y > middle(spacer) ? lowerSlot(side) : separator && y > middle(separator) ? `${side}-split` : side;
  let before: string | null = null;
  for (const b of nav.querySelectorAll<HTMLElement>(`[data-stripe-slot="${slot}"] [data-stripe-button]`)) {
    if (y < middle(b.getBoundingClientRect())) {
      before = b.dataset.stripeButton!;
      break;
    }
  }
  return { slot, before };
}

function startStripeDrag(e: PointerEvent<HTMLButtonElement>, id: string) {
  if (e.button !== 0 || (dragRequiresAlt() && !e.altKey)) return;
  const button = e.currentTarget;
  const start = { x: e.clientX, y: e.clientY };
  let ghost: HTMLElement | null = null;
  let endDrag: (() => void) | null = null;
  const place = (x: number, y: number) => {
    if (ghost) ghost.style.transform = `translate(${x - start.x}px, ${y - start.y}px)`;
  };
  const onMove = (ev: globalThis.PointerEvent) => {
    if (!ghost) {
      // Reordered macOS tap: no button held, so not a drag (see pointerDrag.ts).
      if (!(ev.buttons & 1)) return finish(false);
      if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < DRAG_THRESHOLD) return;
      const r = button.getBoundingClientRect();
      ghost = button.cloneNode(true) as HTMLElement;
      ghost.removeAttribute("data-stripe-button");
      ghost.className = clsx(button.className, styles.stripeGhost);
      Object.assign(ghost.style, {
        left: `${r.left}px`,
        top: `${r.top}px`,
        width: `${r.width}px`,
        height: `${r.height}px`,
      });
      document.body.appendChild(ghost);
      endDrag = beginDrag();
      useStripeDrag.setState({ id, drop: null });
    }
    if (!(ev.buttons & 1)) return;
    place(ev.clientX, ev.clientY);
    const drop = stripeDropAt(ev.clientX, ev.clientY);
    const cur = useStripeDrag.getState().drop;
    if (drop?.slot !== cur?.slot || drop?.before !== cur?.before) useStripeDrag.setState({ drop });
  };
  const finish = (commit: boolean) => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onCancel);
    window.removeEventListener("keydown", onKey, true);
    if (!ghost) return;
    ghost.remove();
    endDrag?.();
    const { drop } = useStripeDrag.getState();
    useStripeDrag.setState({ id: null, drop: null });
    dragEnded = true;
    setTimeout(() => (dragEnded = false));
    if (commit && drop && drop.before !== id) moveToolWindow(id, drop.slot, drop.before);
  };
  const onUp = () => finish(true);
  const onCancel = () => finish(false);
  const onKey = (ev: globalThis.KeyboardEvent) => {
    if (ev.key !== "Escape" || !ghost) return;
    ev.preventDefault();
    ev.stopPropagation();
    finish(false);
  };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onCancel);
  window.addEventListener("keydown", onKey, true);
}

function StripeBadge({ useBadge }: { useBadge: () => number | string | null }) {
  // Settings › Appearance › Tool Windows › "Show tool window badges".
  const showBadges = useProject((s) => s.settings?.appearance?.showToolWindowBadges) !== false;
  const value = useBadge();
  if (!showBadges || value === null || value === 0 || value === "") return null;
  return <span className={styles.badge}>{typeof value === "number" && value > 99 ? "99+" : value}</span>;
}

function StripeButton({
  tw,
  active,
  focused,
  side,
  showName,
}: {
  tw: ToolWindowContribution;
  active: boolean;
  focused: boolean;
  side: "left" | "right";
  showName: boolean;
}) {
  const iconSize = useChromeIconSize();
  const shortcut = shortcutLabel(`toolwindow.${tw.id}`);
  const dragged = useStripeDrag((s) => s.id === tw.id);
  // A layout may draw a window's button with its own icon.
  const icon = useChromeFilter((f) => f.filter?.windowIcon?.(tw.id)) ?? tw.icon;
  const ref = useRef<HTMLButtonElement>(null);
  const [dropOver, setDropOver] = useState(false);
  const stripeDrop = tw.onStripeDrop;
  useEffect(() => {
    const el = ref.current;
    if (!el || !stripeDrop) return;
    return registerDropTarget(el, {
      accepts: (type, data) => stripeDrop.accepts(type, data),
      over: () => setDropOver(true),
      leave: () => setDropOver(false),
      drop: (data) => {
        setDropOver(false);
        stripeDrop.drop(data);
      },
    });
  }, [stripeDrop]);
  return (
    <button
      ref={ref}
      type="button"
      className={clsx(
        styles.stripeButton,
        showName && styles.stripeNamed,
        active && styles.stripeActive,
        active && focused && styles.stripeFocused,
        dropOver && styles.stripeDropOver,
        dragged && styles.stripeDragged,
      )}
      aria-label={toolWindowTitle(tw)}
      aria-pressed={active}
      aria-keyshortcuts={shortcut}
      data-stripe-button={tw.id}
      onPointerDown={(e) => startStripeDrag(e, tw.id)}
      onClick={() => {
        if (!dragEnded) toggleToolWindow(tw.id);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        showContextMenu(e, stripeButtonMenu(tw, showName));
      }}
      data-tooltip-stripe={side}
      {...tooltipAttrs(toolWindowTitle(tw), shortcut, true)}
    >
      <span className={styles.stripeIcon}>
        <Icon name={icon} size={iconSize} tone="monochrome" />
        {tw.useBadge && <StripeBadge useBadge={tw.useBadge} />}
      </span>
      {showName && (
        <span className={clsx(styles.stripeLabel, !/\s/.test(tw.title) && styles.stripeLabelWord)} aria-hidden="true">
          {toolWindowTitle(tw)}
        </span>
      )}
    </button>
  );
}

/** Stripe "…": tool windows without a stripe button; opening one adds its button (IDEA). */
function StripeMore({ side, windows }: { side: StripeSide; windows: ToolWindowContribution[] }) {
  const iconSize = useChromeIconSize();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const items = useMemo<MenuItem[]>(
    () =>
      [...windows]
        .sort((a, b) => a.title.localeCompare(b.title))
        .map((w) => ({
          id: w.id,
          label: w.title,
          verbatim: w.verbatim,
          icon: w.icon,
          shortcut: shortcutLabel(`toolwindow.${w.id}`),
          run: () => showToolWindow(w.id, true),
        })),
    [windows],
  );
  return (
    <>
      <button
        ref={ref}
        type="button"
        className={clsx(styles.stripeButton, styles.stripeMore)}
        aria-label={tx("More Tool Windows")}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        onContextMenu={(e) => {
          e.preventDefault();
          setOpen(false);
          showContextMenu(e, [
            {
              kind: "action",
              action: "toolwindow.moveMore",
              label: side === "left" ? "Move to Right" : "Move to Left",
            },
          ]);
        }}
        data-tooltip-stripe={side}
        {...tooltipAttrs("More Tool Windows")}
      >
        <Icon name="more-horizontal" size={iconSize} tone="monochrome" />
      </button>
      <Menu
        open={open}
        onClose={() => setOpen(false)}
        anchor={ref}
        items={items}
        placement={side === "left" ? "right-start" : "left-start"}
        aria-label="Tool windows"
      />
    </>
  );
}

function onStripeKeyDown(e: KeyboardEvent<HTMLElement>) {
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
  const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button")];
  const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
  const next = e.key === "Home" ? 0 : e.key === "End" ? buttons.length - 1 : i + (e.key === "ArrowDown" ? 1 : -1);
  buttons[Math.max(0, Math.min(buttons.length - 1, next))]?.focus();
  e.preventDefault();
}

function ActivityButton({ entry, showName }: { entry: ActivityActionContribution; showName: boolean }) {
  const active = entry.useActive();
  return (
    <button
      type="button"
      aria-label={tx(entry.title)}
      aria-pressed={active}
      className={clsx(styles.stripeButton, showName && styles.stripeNamed, active && styles.stripeActive)}
      {...tooltipAttrs(tx(entry.title), shortcutLabel(entry.action), true)}
      onClick={() => void executeAction(entry.action)}
    >
      <span className={styles.stripeIcon}>
        <Icon name={entry.icon} size={20} />
      </span>
      {showName && (
        <span className={styles.stripeLabel} aria-hidden="true">
          {tx(entry.title)}
        </span>
      )}
    </button>
  );
}

export function ToolWindowStripe({
  side,
  windows,
  visible,
  showNames = false,
  buttonWidth,
}: {
  side: StripeSide;
  windows: ToolWindowContribution[];
  visible: SlotRecord;
  /** Tool window names under the icons (IDEA "Show Tool Window Names"). */
  showNames?: boolean;
  /** Button width with names, px. */
  buttonWidth?: number;
}) {
  const isActive = (w: ToolWindowContribution) => visible[slotOf(w)] === w.id;
  const activities = useContributions((s) => s.activityActions);
  const stripeButtons = useToolWindowLayout((s) => s.stripeButtons);
  const allowed = useChromeFilter((s) => s.filter?.stripeButton);
  const onStripe = windows.filter(
    (w) => (hasStripeButton(w, stripeButtons) && (allowed?.(w.id) ?? true)) || isActive(w),
  );
  const inSlot = (slot: ToolWindowSlot) => onStripe.filter((w) => slotOf(w) === slot);
  const primary = inSlot(side);
  const split = inSlot(`${side}-split`);
  const lower = inSlot(lowerSlot(side));
  const moreSide = useStripes((s) => s.moreSide);
  const moreWindows = windows.filter((w) => !onStripe.includes(w));
  // A layout that decides its own strips has no "more": the rest is in the action search.
  const more = useChromeFilter((s) => s.filter?.moreWindows !== false);
  const focused = useToolWindowLayout((s) => s.focused);
  const drop = useStripeDrag((s) => s.drop);
  // The separator between primary and split windows only shows while a button is dragged, as a drop target.
  const dragging = useStripeDrag((s) => !!s.id);

  const indicator = (slot: ToolWindowSlot, before: string | null) =>
    drop && drop.slot === slot && drop.before === before ? (
      <div className={styles.stripeDrop} aria-hidden="true" />
    ) : null;
  const renderGroup = (slot: ToolWindowSlot, list: ToolWindowContribution[]) => (
    <div className={styles.stripeGroup} data-stripe-slot={slot}>
      {list.map((w) => (
        <div key={w.id} className={styles.stripeSlot}>
          {indicator(slot, w.id)}
          <StripeButton tw={w} active={isActive(w)} focused={focused === w.id} side={side} showName={showNames} />
        </div>
      ))}
      <div className={clsx(styles.stripeSlot, styles.stripeSlotEnd)}>{indicator(slot, null)}</div>
    </div>
  );

  return (
    <nav
      aria-label={side === "left" ? "Tool windows" : "Right tool windows"}
      role="toolbar"
      aria-orientation="vertical"
      data-stripe-side={side}
      style={buttonWidth ? ({ "--stripe-button-w": `${buttonWidth}px` } as CSSProperties) : undefined}
      className={clsx(
        styles.stripe,
        showNames && styles.stripeWithNames,
        side === "right" ? styles.stripeSideRight : styles.stripeSideLeft,
      )}
      onKeyDown={onStripeKeyDown}
    >
      {renderGroup(side, primary)}
      {side === "left" &&
        [...activities.values()]
          .filter((entry) => allowed?.(entry.id) ?? true)
          .map((entry) => <ActivityButton key={entry.id} entry={entry} showName={showNames} />)}
      {dragging && <div className={styles.stripeSeparator} data-stripe-separator="" role="separator" />}
      {(split.length > 0 || dragging) && renderGroup(`${side}-split`, split)}
      {side === moreSide && more && <StripeMore side={side} windows={moreWindows} />}
      <div className={styles.stripeSpacer} data-stripe-spacer="" />
      {renderGroup(lowerSlot(side), lower)}
    </nav>
  );
}

// ---------------------------------------------------------------------------
// Panels

const NO_ITEMS: MenuItem[] = [];
const staticMenus = new WeakMap<MenuItem[], (id: string) => MenuItem[]>();
function staticHeaderMenu(items: MenuItem[] | undefined): (id: string) => MenuItem[] {
  if (!items) return () => NO_ITEMS;
  let f = staticMenus.get(items);
  if (!f) staticMenus.set(items, (f = () => items));
  return f;
}

const noTitleMenu = (): { label: string; items: MenuItem[] } | null => null;

/** The tool window around its content, for `ToolWindowHeader` and `useOwnToolWindowHeader`. */
const ToolWindowFrame = createContext<{ tw: ToolWindowContribution; setOwnHeader: (own: boolean) => void } | null>(
  null,
);

/**
 * Takes the header over from the tool window while `own` is true: its content
 * then places `ToolWindowHeader`s itself, as IDEA gives each cell of a split
 * tool window (the Terminal's Split Right / Split Down) its own header.
 */
export function useOwnToolWindowHeader(own: boolean) {
  const setOwnHeader = useContext(ToolWindowFrame)?.setOwnHeader;
  useLayoutEffect(() => {
    if (!setOwnHeader || !own) return;
    setOwnHeader(true);
    return () => setOwnHeader(false);
  }, [setOwnHeader, own]);
  return !!setOwnHeader;
}

export interface ToolWindowHeaderProps {
  /** Shows the window's title (a split's first cell). */
  title?: boolean;
  /** Shows the window's own buttons: header actions, ⋮ options and hide (a split's last cell). */
  actions?: boolean;
  /** Its tab strip is the one Close Tab (⌘W) acts on. */
  closeTarget?: boolean;
  /** Content tabs, after the title. */
  children?: ReactNode;
}

/** A header row of the tool window whose content renders it (see `useOwnToolWindowHeader`). */
export function ToolWindowHeader({
  title = true,
  actions = true,
  closeTarget = false,
  children,
}: ToolWindowHeaderProps) {
  const tw = useContext(ToolWindowFrame)?.tw;
  const registry = useMemo(() => (tw && closeTarget ? contentTabRegistry(tw.id) : null), [tw, closeTarget]);
  if (!tw) return null;
  return (
    <HeaderRow tw={tw} title={title} actions={actions}>
      <TabStripRegistry.Provider value={registry}>{children}</TabStripRegistry.Provider>
    </HeaderRow>
  );
}

/** Makes the tab strips in `children`, rendered in a tool window's content, the ones Close Tab (⌘W) acts on. */
export function ToolWindowContentTabs({ children }: { children: ReactNode }) {
  const tw = useContext(ToolWindowFrame)?.tw;
  const registry = useMemo(() => (tw ? contentTabRegistry(tw.id) : null), [tw]);
  return <TabStripRegistry.Provider value={registry}>{children}</TabStripRegistry.Provider>;
}

/**
 * The Options (`⋮` Move To / Maximize / Hide) and Hide (`—`) buttons of a tool
 * window that uses `useOwnToolWindowHeader` without a full `ToolWindowHeader`.
 */
export function ToolWindowCornerActions({ className, children }: { className?: string; children?: ReactNode }) {
  const tw = useContext(ToolWindowFrame)?.tw;
  if (!tw) return null;
  return (
    <ToolWindowActionsBar tw={tw} className={className}>
      {children}
    </ToolWindowActionsBar>
  );
}

function ToolWindowActionsBar({
  tw,
  className,
  children,
}: {
  tw: ToolWindowContribution;
  className?: string;
  children?: ReactNode;
}) {
  const maximized = useToolWindowLayout((s) => s.maximized === tw.anchor);
  const viewMode = useToolWindowLayout((s) => viewModeOf(tw.id, s.viewModes));
  const panelsOwn = useChromeFilter((s) => s.filter?.hideAllPanels !== false);
  const kept = useChromeFilter((s) => s.filter?.keepInView?.(tw.id) === true);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  const Actions = tw.headerActions;

  const useHeaderMenu = typeof tw.headerMenu === "function" ? tw.headerMenu : staticHeaderMenu(tw.headerMenu);
  const own = useHeaderMenu(tw.id);
  const more: MenuItem[] = [
    ...own,
    ...(own.length ? [{ kind: "separator" } as MenuItem] : []),
    viewModeMenu(tw.id, viewMode),
    moveToMenu(tw),
    ...(panelsOwn
      ? [
          {
            label: maximized ? "Restore Size" : "Maximize",
            icon: maximized ? "minimize" : "maximize",
            run: () => toggleMaximizeToolWindow(tw.id),
          } as MenuItem,
        ]
      : []),
    ...(kept
      ? []
      : [
          { kind: "separator" } as MenuItem,
          {
            label: "Hide",
            icon: "hide",
            shortcut: shortcutLabel("toolwindow.hideActive"),
            run: () => hideToolWindow(tw.id),
          } as MenuItem,
        ]),
  ];

  return (
    <>
      <div className={clsx(styles.headerActions, className)}>
        {Actions && (
          <div className={styles.headerContributedActions}>
            <Actions id={tw.id} />
          </div>
        )}
        {children}
        {/* A window the layout keeps in view has no Options: its view modes and Move to are not its. */}
        {!kept && (
          <IconButton
            ref={moreRef}
            icon="more"
            title="Options"
            size="small"
            iconSize={16}
            aria-haspopup="menu"
            aria-expanded={moreOpen}
            onClick={() => setMoreOpen((v) => !v)}
          />
        )}
        {!kept && (
          <IconButton
            icon="minus"
            title="Hide"
            shortcut={shortcutLabel("toolwindow.hideActive")}
            size="small"
            iconSize={16}
            onClick={() => hideToolWindow(tw.id)}
          />
        )}
      </div>
      <Menu
        open={moreOpen}
        onClose={() => setMoreOpen(false)}
        anchor={moreRef}
        items={more}
        placement="bottom-end"
        aria-label={tx`${toolWindowTitle(tw)} options`}
      />
    </>
  );
}

function HeaderRow({
  tw,
  title,
  actions,
  children,
}: {
  tw: ToolWindowContribution;
  title: boolean;
  actions: boolean;
  children?: ReactNode;
}) {
  const [titleOpen, setTitleOpen] = useState(false);
  const titleRef = useRef<HTMLButtonElement>(null);
  const showTitle = title && !(tw.headerContent && tw.tabsReplaceTitle);
  // A layout may hold a window's actions elsewhere (its title's menu, its strip button).
  const ownActions = useChromeFilter((s) => s.filter?.windowActions?.(tw.id) ?? true);
  // And it may put a control of its own there, or draw the head itself in place of the title.
  const control = useChromeFilter((s) => s.filter?.windowControl?.(tw.id));
  const head = useChromeFilter((s) => (title ? s.filter?.windowHead?.(tw.id) : undefined));
  // A layout that keeps its panels: no maximizing a window, no hiding one it keeps in view.
  const panelsOwn = useChromeFilter((s) => s.filter?.hideAllPanels !== false);
  const kept = useChromeFilter((s) => s.filter?.keepInView?.(tw.id) === true);
  // The title is translated here: show it in a language chosen while the window is open.
  useI18n((s) => s.texts);

  const useHeaderMenu = typeof tw.headerMenu === "function" ? tw.headerMenu : staticHeaderMenu(tw.headerMenu);
  const own = useHeaderMenu(tw.id);
  const useTitleMenu = tw.titleMenu ?? noTitleMenu;
  const titleMenu = useTitleMenu(tw.id);
  const titleItems = titleMenu?.items ?? (tw.plainTitle ? [] : own);
  const windowTitle = toolWindowTitle(tw);
  const titleLabel = titleMenu ? tx(titleMenu.label) : windowTitle;

  return (
    <header
      className={clsx(styles.header, tw.headerContent && styles.headerTabbed)}
      onDoubleClick={(e) => {
        if (panelsOwn && !(e.target as Element).closest('button, a, input, [role="tablist"], [role="separator"]'))
          toggleMaximizeToolWindow(tw.id);
      }}
      onMouseDown={(e) => {
        // A middle click on the header hides the window (like the Hide button).
        // Not a press on the header's tabs or buttons, which close and act
        // themselves: their event would otherwise hide the whole window too.
        if (kept || e.button !== 1 || (e.target as Element).closest('button, a, [role="tablist"], [role="separator"]'))
          return;
        e.preventDefault();
        hideToolWindow(tw.id);
      }}
    >
      {showTitle && !head && tw.headerIcon && <Icon name={tw.headerIcon} size={16} className={styles.titleIcon} />}
      {head ? (
        createElement(head)
      ) : !showTitle ? null : titleItems.length > 0 ? (
        <>
          <button
            ref={titleRef}
            type="button"
            className={styles.titleButton}
            title={titleLabel}
            aria-haspopup="menu"
            aria-expanded={titleOpen}
            onClick={() => setTitleOpen((v) => !v)}
          >
            <span className={styles.title}>{titleLabel}</span>
            <Icon name="chevron-down" size={12} className={styles.titleChevron} />
          </button>
          <Menu
            open={titleOpen}
            onClose={() => setTitleOpen(false)}
            anchor={titleRef}
            items={titleItems}
            aria-label={titleMenu ? tx`${toolWindowTitle(tw)} views` : tx`${toolWindowTitle(tw)} view options`}
          />
        </>
      ) : (
        <span className={clsx(styles.title, styles.titlePlain)} title={windowTitle}>
          {windowTitle}
        </span>
      )}
      {children && <div className={clsx(styles.headerContent, !showTitle && styles.headerContentOnly)}>{children}</div>}
      {actions && control && (
        <>
          <div className={styles.headerSpacer} />
          {createElement(control)}
        </>
      )}
      {actions && ownActions && <ToolWindowActionsBar tw={tw} />}
    </header>
  );
}

/** How long an activated tool window waits for lazily loaded content to focus. */
const LATE_FOCUS_MS = 5000;

function ToolWindowView({ tw, hidden }: { tw: ToolWindowContribution; hidden: boolean }) {
  const ref = useRef<HTMLElement>(null);
  const focusRequest = useToolWindowLayout((s) => s.focusRequest);
  const [ownHeader, setOwnHeader] = useState(false);
  const frame = useMemo(() => ({ tw, setOwnHeader }), [tw]);
  const tabRegistry = useMemo(() => contentTabRegistry(tw.id), [tw.id]);
  const Content = tw.component;
  const content = useMemo(() => <Content id={tw.id} />, [Content, tw.id]);
  const Tabs = tw.headerContent;

  useEffect(() => {
    if (!focusRequest || focusRequest.id !== tw.id || hidden) return;
    let observer: MutationObserver | null = null;
    let timer = 0;
    const stop = () => {
      observer?.disconnect();
      observer = null;
      window.clearTimeout(timer);
    };
    const raf = requestAnimationFrame(() => {
      const root = ref.current;
      if (!root) return;
      const body = root.querySelector<HTMLElement>("[data-toolwindow-body]");
      // Like IDEA, activation focuses visible content (a field, list or tree), never a button,
      // link, or hidden / inert target: a scripted focus on a button draws its focus ring, and
      // focusing a hidden element (e.g. a file input or inactive tab panel) is a silent no-op
      // that leaves focus stranded in the previous window.
      const isVisibleTarget = (el: HTMLElement) => {
        if (el.matches('input[type="hidden"]') || el.closest("[hidden], [inert]")) return false;
        for (let cur: HTMLElement | null = el; cur && cur !== body; cur = cur.parentElement) {
          const style = getComputedStyle(cur);
          if (style.display === "none" || style.visibility === "hidden") return false;
        }
        return true;
      };
      // A mounted view may already have focused its requested field. One that names its preferred
      // field (data-autofocus) gets it on every activation, as upstream gives it.
      if (
        body &&
        ![...body.querySelectorAll<HTMLElement>("[data-autofocus]")].some(isVisibleTarget) &&
        document.activeElement !== body &&
        body.contains(document.activeElement)
      )
        return;
      const contentTarget = () =>
        [...(body?.querySelectorAll<HTMLElement>("[data-autofocus]") ?? [])].find(isVisibleTarget) ??
        [...(body?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].find(
          (el) => !el.matches('button, a[href], [role="button"], [role="link"]') && isVisibleTarget(el),
        );
      const target = contentTarget();
      if (target || !body) {
        (target ?? root).focus({ preventScroll: true });
        if (root.contains(document.activeElement)) return;
      }
      if (!body) return;
      if (!body.hasAttribute("tabindex")) body.tabIndex = -1;
      body.focus({ preventScroll: true });
      // Lazily loaded views (the Terminal) render their field after this: focus it when it
      // appears, unless focus has moved on meanwhile.
      observer = new MutationObserver(() => {
        if (document.activeElement !== body) return stop();
        const late = contentTarget();
        if (!late) return;
        stop();
        late.focus({ preventScroll: true });
      });
      observer.observe(body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-autofocus"] });
      timer = window.setTimeout(stop, LATE_FOCUS_MS);
    });
    return () => {
      cancelAnimationFrame(raf);
      stop();
    };
  }, [focusRequest, tw.id, hidden]);

  return (
    <section
      ref={ref}
      className={styles.window}
      data-toolwindow={tw.id}
      data-focus-scope=""
      aria-label={toolWindowTitle(tw)}
      hidden={hidden}
      tabIndex={-1}
      // WebKit doesn't focus a clicked button. A menu opened from this window would then hand
      // focus back to the editor on close, hiding an unpinned or undocked window.
      onClickCapture={(e) => {
        const button = (e.target as Element).closest<HTMLElement>("button[aria-haspopup]");
        if (button && e.currentTarget.contains(button)) button.focus({ preventScroll: true });
      }}
    >
      {!ownHeader && (
        <HeaderRow tw={tw} title actions>
          {Tabs && (
            <ErrorBoundary name={`tool window header ${tw.id}`} resetKey={tw.id}>
              <TabStripRegistry.Provider value={tabRegistry}>
                <Tabs id={tw.id} />
              </TabStripRegistry.Provider>
            </ErrorBoundary>
          )}
        </HeaderRow>
      )}
      <div className={styles.body} data-toolwindow-body="">
        <ToolWindowFrame.Provider value={frame}>
          <ToolWindowShownProvider value={!hidden}>
            <ErrorBoundary name={`tool window ${tw.id}`} resetKey={tw.id} recoverable>
              {content}
            </ErrorBoundary>
          </ToolWindowShownProvider>
        </ToolWindowFrame.Provider>
      </div>
    </section>
  );
}

const MIN: Record<ToolWindowAnchor, number> = { left: 140, right: 160, bottom: 90 };
/** The editor keeps at least this much room when a tool window is resized (see the grid template). */
const EDITOR_MIN = { width: 200, height: 60 };
/** Smallest area when a side is split: stacked (left / right) and side by side (bottom). */
const SPLIT_MIN = { stacked: 60, sideBySide: 120 };
const KEY_STEP = 10;

/**
 * Splitter between the primary and split areas of a side: horizontal on the
 * left and right (areas stacked), vertical at the bottom and between the right
 * side's two columns (side by side). Moves the areas' flex-grow while dragging;
 * the ratio is stored on release, the columns' apart from the stacked one.
 */
function SplitHandle({ anchor, hidden, columns }: { anchor: ToolWindowAnchor; hidden: boolean; columns: boolean }) {
  const stacked = anchor !== "bottom" && !columns;
  const key: SplitKey = columns ? "columns" : anchor;
  const measure = (el: HTMLElement) => {
    const first = el.previousElementSibling as HTMLElement | null;
    const second = el.nextElementSibling as HTMLElement | null;
    if (!first || !second) return null;
    const size = (e: HTMLElement) => (stacked ? e.offsetHeight : e.offsetWidth);
    const total = size(first) + size(second);
    if (total <= 0) return null;
    const min = Math.min(stacked ? SPLIT_MIN.stacked : SPLIT_MIN.sideBySide, total / 2);
    return {
      areas: [first, second] as const,
      first: size(first),
      total,
      clamp: (px: number) => Math.min(total - min, Math.max(min, px)),
    };
  };
  const apply = ([first, second]: readonly [HTMLElement, HTMLElement], ratio: number) => {
    first.style.flexGrow = String(ratio);
    second.style.flexGrow = String(1 - ratio);
  };
  const ratioOf = (px: number, total: number) => Math.min(MAX_SPLIT, Math.max(MIN_SPLIT, px / total));

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const m = measure(el);
    if (e.button !== 0 || !m) return;
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    const origin = stacked ? e.clientY : e.clientX;
    const releaseCursor = lockDragCursor(stacked ? "row-resize" : "col-resize");
    let ratio: number | null = null;
    const move = (ev: globalThis.PointerEvent) => {
      if (!(ev.buttons & 1)) return end();
      ratio = ratioOf(m.clamp(m.first + (stacked ? ev.clientY : ev.clientX) - origin), m.total);
      apply(m.areas, ratio);
    };
    const end = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", end);
      el.removeEventListener("pointercancel", end);
      releaseCursor();
      if (ratio !== null) setToolWindowSplit(key, ratio);
      // Back to the store's value (unchanged when the ratio was clamped to it).
      apply(m.areas, useToolWindowLayout.getState().splits[key]);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const dir = (stacked ? ["ArrowUp", "ArrowDown"] : ["ArrowLeft", "ArrowRight"]).indexOf(e.key);
    const m = measure(e.currentTarget);
    if (dir < 0 || !m) return;
    e.preventDefault();
    setToolWindowSplit(key, ratioOf(m.clamp(m.first + (dir ? 1 : -1) * KEY_STEP), m.total));
  };

  return (
    <div
      role="separator"
      aria-orientation={stacked ? "horizontal" : "vertical"}
      aria-label={`Resize ${anchor} tool window split`}
      tabIndex={0}
      hidden={hidden}
      className={clsx(styles.gap, styles.splitGap)}
      data-split-handle={anchor}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
    />
  );
}

/**
 * Inner edge of an undocked window: resizes it over the editor. Moves only the
 * area's size variable while dragging; the side's size is stored on release.
 */
function UndockEdge({ anchor }: { anchor: ToolWindowAnchor }) {
  const vertical = anchor !== "bottom";
  const sign = anchor === "left" ? 1 : -1;
  const measure = (el: HTMLElement) => {
    const area = el.parentElement;
    // The grid: undocked areas are positioned against it.
    const grid = area?.offsetParent as HTMLElement | null;
    if (!area || !grid) return null;
    const room = vertical ? grid.clientWidth - EDITOR_MIN.width : grid.clientHeight - EDITOR_MIN.height;
    return { area, size: vertical ? area.offsetWidth : area.offsetHeight, max: Math.max(MIN[anchor], room) };
  };
  const clamp = (raw: number, max: number) => Math.min(max, Math.max(MIN[anchor], Math.round(raw)));
  const commit = (area: HTMLElement, px: number) => {
    setToolWindowSize(anchor, px);
    // Back to the store's value when it did not change (a clamped or too small size).
    area.style.setProperty("--undock-size", `${useToolWindowLayout.getState().sizes[anchor]}px`);
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const m = measure(el);
    if (e.button !== 0 || !m) return;
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    const origin = vertical ? e.clientX : e.clientY;
    const releaseCursor = lockDragCursor(vertical ? "col-resize" : "row-resize");
    let next = m.size;
    const move = (ev: globalThis.PointerEvent) => {
      if (!(ev.buttons & 1)) return end();
      next = clamp(m.size + sign * ((vertical ? ev.clientX : ev.clientY) - origin), m.max);
      m.area.style.setProperty("--undock-size", `${next}px`);
    };
    const end = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", end);
      el.removeEventListener("pointercancel", end);
      releaseCursor();
      commit(m.area, next);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const dir = (vertical ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"]).indexOf(e.key);
    const m = measure(e.currentTarget);
    if (dir < 0 || !m) return;
    e.preventDefault();
    commit(m.area, clamp(m.size + sign * (dir ? 1 : -1) * KEY_STEP, m.max));
  };

  return (
    <div
      role="separator"
      aria-orientation={vertical ? "vertical" : "horizontal"}
      aria-label={`Resize undocked ${anchor} tool window`}
      tabIndex={0}
      className={styles.undockEdge}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
    />
  );
}

/** Whether the window shown in `slot` is undocked (shows over the editor). */
function undockedIn(
  visible: SlotRecord,
  slot: ToolWindowSlot,
  viewModes: Readonly<Record<string, ToolWindowViewMode>>,
) {
  const id = visible[slot];
  return !!id && viewModeOf(id, viewModes) === "undock";
}

/**
 * One side's tool windows: the primary area and the split area, each an
 * island; with both showing they share the side at the stored ratio. An area
 * showing an undocked window leaves the grid track and lies over the editor at
 * the side's edge (the same element, so its window keeps focus and state).
 */
function SidePanel({
  anchor,
  windows,
  visible,
  columns = false,
  second,
}: {
  anchor: ToolWindowAnchor;
  windows: ToolWindowContribution[];
  visible: SlotRecord;
  /** The right side's two areas stand side by side (see `ChromeFilter.columnsFrom`). */
  columns?: boolean;
  /** As two columns, the second's width: the first keeps the side's (`ChromeFilter.columnsSecond`). */
  second?: number;
}) {
  const mounted = useToolWindowLayout((s) => s.mounted);
  const viewModes = useToolWindowLayout((s) => s.viewModes);
  const size = useToolWindowLayout((s) => s.sizes[anchor]);
  const maximized = useEffectiveMaximized(windows) === anchor;
  const undocked = (slot: ToolWindowSlot) => undockedIn(visible, slot, viewModes);
  const docked = (slot: ToolWindowSlot) => !!visible[slot] && !undocked(slot);
  const split = docked(anchor) && docked(`${anchor}-split`);
  // Two undocked areas share the side's length like docked ones.
  const bothUndocked = undocked(anchor) && undocked(`${anchor}-split`);
  // A lone area takes the whole side: flex-grow below 1 would leave the rest empty.
  const ratio = useToolWindowLayout((s) => s.splits[columns ? "columns" : anchor]);
  const area = (slot: ToolWindowSlot, grow: number, fixed?: number) => {
    const visibleId = visible[slot];
    const list = windows.filter((w) => slotOf(w) === slot && (mounted.has(w.id) || w.id === visibleId));
    if (!list.length) return null;
    const over = undocked(slot);
    const share = bothUndocked ? (slot === anchor ? ratio : 1 - ratio) : 1;
    return (
      <div
        className={clsx(styles.island, styles.anchor, over && styles.undocked)}
        // Docked: the stored ratio, which SplitHandle moves directly while dragging.
        style={
          over
            ? ({
                "--undock-size": `${size}px`,
                "--undock-share": share,
                "--undock-gap": bothUndocked ? "calc(var(--island-gap) / 2)" : "0px",
              } as CSSProperties)
            : fixed !== undefined
              ? { flex: `0 0 ${fixed}px` }
              : { flexGrow: grow }
        }
        data-slot={slot}
        hidden={!visibleId}
      >
        {list.map((w) => (
          <ToolWindowView key={w.id} tw={w} hidden={w.id !== visibleId} />
        ))}
        {over && !maximized && <UndockEdge anchor={anchor} />}
      </div>
    );
  };
  return (
    <div
      className={clsx(styles.side, (anchor === "bottom" || columns) && styles.sideRow)}
      data-anchor={anchor}
      data-columns={columns || undefined}
      hidden={!sideVisible(visible, anchor)}
    >
      {/* Two columns of given widths: the first the side's own, the second the rest. */}
      {area(anchor, split ? ratio : 1, columns && split && second !== undefined ? size : undefined)}
      <SplitHandle anchor={anchor} hidden={!split} columns={columns} />
      {area(`${anchor}-split`, split ? 1 - ratio : 1, columns && split && second !== undefined ? second : undefined)}
    </div>
  );
}

/** Windows shown on side `a`, primary area first. */
function visibleOn(visible: SlotRecord, a: ToolWindowAnchor): string[] {
  return [visible[a], visible[`${a}-split`]].filter((id): id is string => !!id);
}

const sideVisible = (visible: SlotRecord, a: ToolWindowAnchor) => !!(visible[a] || visible[`${a}-split`]);

/**
 * Writes the grid's track variables from the store; the grid itself squeezes tracks when the
 * window is small. As two columns the right side is two of its width and a gap between them.
 */
function syncTracks(grid: HTMLElement, visible: SlotRecord, columns: boolean, second?: number) {
  const s = useToolWindowLayout.getState();
  for (const a of ["left", "right", "bottom"] as const) {
    const shown = sideVisible(visible, a);
    const size = !shown
      ? "0px"
      : a === "right" && columns
        ? `calc(${s.sizes[a] + (second ?? s.sizes[a])}px + var(--island-gap))`
        : `${s.sizes[a]}px`;
    grid.style.setProperty(`--tw-${a}`, size);
    grid.style.setProperty(`--gap-${a}`, shown ? "var(--island-gap)" : "0px");
  }
}

/**
 * Resize handle in the gap next to a side's islands. Moves only a CSS variable
 * while dragging; the remembered size is stored on release.
 */
function GapHandle({
  anchor,
  visibleIds,
  maximized,
  gridRef,
  editorRef,
  sync,
  columns = false,
}: {
  anchor: ToolWindowAnchor;
  /** Windows shown on this side (primary and split area). */
  visibleIds: string[];
  maximized: ToolWindowAnchor | null;
  gridRef: RefObject<HTMLDivElement | null>;
  editorRef: RefObject<HTMLDivElement | null>;
  sync: () => void;
  /** The side is two columns: its edge sizes both, and the side's size is one column's. */
  columns?: boolean;
}) {
  const vertical = anchor !== "bottom";
  const sign = anchor === "left" ? 1 : -1;
  const measure = () => {
    const island = gridRef.current?.querySelector<HTMLElement>(`[data-anchor="${anchor}"]`);
    const editor = editorRef.current;
    if (!island || !editor) return null;
    const size = vertical ? island.offsetWidth : island.offsetHeight;
    const spare = vertical ? editor.offsetWidth - EDITOR_MIN.width : editor.offsetHeight - EDITOR_MIN.height;
    // As two columns: the gap between them, which is not either column's.
    const between = columns ? (island.querySelector<HTMLElement>(":scope > [data-split-handle]")?.offsetWidth ?? 0) : 0;
    return { size, max: size + Math.max(0, spare), between };
  };
  const least = (between: number) => (columns ? 2 * MIN[anchor] + between : MIN[anchor]);
  const clamp = (raw: number, max: number, between: number) => Math.min(max, Math.max(least(between), raw));
  const commit = (px: number, between: number) => {
    const s = useToolWindowLayout.getState();
    if (visibleIds[0] && s.maximized === anchor) toggleMaximizeToolWindow(visibleIds[0]);
    setToolWindowSize(anchor, columns ? Math.round((px - between) / 2) : px);
    sync();
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    const grid = gridRef.current;
    const m = measure();
    if (e.button !== 0 || !grid || !m || !visibleIds.length) return;
    // No focus (and so no focus ring) or text selection from a mouse drag.
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const origin = vertical ? e.clientX : e.clientY;
    const releaseCursor = lockDragCursor(vertical ? "col-resize" : "row-resize");
    let next = m.size;
    const move = (ev: globalThis.PointerEvent) => {
      if (!(ev.buttons & 1)) return end();
      const raw = m.size + sign * ((vertical ? ev.clientX : ev.clientY) - origin);
      // Dragged past half the minimum: collapse, as IDEA does.
      next = raw < least(m.between) / 2 ? 0 : clamp(raw, m.max, m.between);
      grid.style.setProperty(`--tw-${anchor}`, `${next}px`);
    };
    const end = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", end);
      el.removeEventListener("pointercancel", end);
      releaseCursor();
      // A side dragged to nothing hides its windows, unless the layout keeps one of them in view.
      const keep = useChromeFilter.getState().filter?.keepInView;
      if (next === 0 && visibleIds.some((id) => keep?.(id))) sync();
      else if (next === 0) visibleIds.forEach(hideToolWindow);
      else if (next !== m.size) commit(next, m.between);
      else sync();
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const keys = vertical ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"];
    const dir = keys.indexOf(e.key);
    const m = measure();
    if (dir < 0 || !m) return;
    e.preventDefault();
    commit(clamp(m.size + sign * (dir ? 1 : -1) * KEY_STEP, m.max, m.between), m.between);
  };

  return (
    <div
      role="separator"
      aria-orientation={vertical ? "vertical" : "horizontal"}
      aria-label={`Resize ${anchor} tool window`}
      tabIndex={0}
      hidden={!visibleIds.length || !!maximized}
      className={styles.gap}
      data-gap={anchor}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
    />
  );
}

/** Whether the window is at least `px` wide; false with no width to reach. */
function useWindowAtLeast(px: number | undefined): boolean {
  const query = useMemo(
    () =>
      px && typeof window !== "undefined" && typeof window.matchMedia === "function"
        ? window.matchMedia(`(min-width: ${px}px)`)
        : null,
    [px],
  );
  const subscribe = useCallback(
    (changed: () => void) => {
      query?.addEventListener("change", changed);
      return () => query?.removeEventListener("change", changed);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => query?.matches ?? false);
}

/** Settings › Appearance › Tool Windows (raw settings: the workbench does not depend on the settings feature). */
function useToolWindowAppearance() {
  const a = useProject((s) => s.settings?.appearance);
  const distractionFree = useDistractionFree((s) => s.active);
  return {
    bars: a?.showToolWindowBars !== false && !distractionFree,
    names: a?.showToolWindowNames === true,
    widescreen: a?.widescreenToolWindows === true,
  };
}

/**
 * The Islands frame below the title bar: stripes on the window background,
 * side tool windows and the editor as rounded islands in one row, bottom
 * tool windows as a full-width island underneath (or, with "Widescreen tool
 * window layout", between the side windows). Resize handles sit in the gaps
 * between islands. A CSS grid does the layout, so a window resize costs no script.
 */
export function ToolWindowLayout({ editor }: { editor: ReactNode }) {
  const windows = useToolWindows();
  const visible = useEffectiveVisible(windows);
  const maximized = useEffectiveMaximized(windows);
  const appearance = useToolWindowAppearance();
  // A layout that is one surface has no stripes; its windows open from their actions.
  const bars = useChromeFilter((s) => s.filter?.bars !== false) && appearance.bars;
  const flat = useChromeFilter((s) => s.filter?.flat === true);
  const { widescreen } = appearance;
  const stripes = useStripes();
  const names = (side: StripeSide) => stripes[side].names ?? appearance.names;
  // A change of the setting (here or in Settings) overrides what stripe drags chose.
  const namesSetting = useProject((s) => s.settings?.appearance?.showToolWindowNames);
  const seenNamesSetting = useRef(namesSetting);
  useEffect(() => {
    const seen = seenNamesSetting.current;
    seenNamesSetting.current = namesSetting;
    if (seen !== undefined && seen !== namesSetting) resetStripeNames();
  }, [namesSetting]);
  const frameRef = useRef<HTMLDivElement>(null);
  const stripeHandle = (side: StripeSide) => (
    <StripeHandle
      side={side}
      names={names(side)}
      width={stripes[side].width}
      frameRef={frameRef}
      onPreview={(on) => useStripes.setState({ [side]: { ...stripes[side], names: on } })}
      onCommit={(on, width) => setStripe(side, { width, names: on === appearance.names ? undefined : on })}
    />
  );
  const stripe = (side: StripeSide) => (
    <ToolWindowStripe
      side={side}
      windows={windows}
      visible={visible}
      showNames={names(side)}
      buttonWidth={stripes[side].width}
    />
  );
  const sizes = useToolWindowLayout((s) => s.sizes);
  const stripeButtons = useToolWindowLayout((s) => s.stripeButtons);
  const allowed = useChromeFilter((s) => s.filter?.stripeButton);
  // A layout that decides its own strips has no "more" to keep reachable.
  const more = useChromeFilter((s) => s.filter?.moreWindows !== false);
  // Keep the overflow button reachable and show empty stripes as drop targets while dragging.
  const dragging = useStripeDrag((s) => !!s.id);
  // A layout may keep a side's windows behind its own controls, with no strip there.
  const rightAllowed = useChromeFilter((s) => s.filter?.rightStripe !== false);
  const leftAllowed = useChromeFilter((s) => s.filter?.leftStripe !== false);
  const showStripe = (side: StripeSide) =>
    bars &&
    ((more && stripes.moreSide === side) ||
      dragging ||
      windows.some((w) => {
        const slot = slotOf(w);
        return (
          (w.anchor === side || slot === lowerSlot(side)) &&
          ((hasStripeButton(w, stripeButtons) && (allowed?.(w.id) ?? true)) || visible[slot] === w.id)
        );
      }));
  const leftStripe = leftAllowed && showStripe("left");
  const rightStripe = rightAllowed && showStripe("right");
  const gridRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  // Undocked windows take no track: the editor keeps its size under them.
  const viewModes = useToolWindowLayout((s) => s.viewModes);
  const docked = useMemo(() => {
    const out = { ...visible };
    for (const slot of SLOTS) if (undockedIn(visible, slot, viewModes)) out[slot] = null;
    return out;
  }, [visible, viewModes]);
  // A wide window may stand the right side's two windows side by side, when both are docked.
  const wide = useWindowAtLeast(useChromeFilter((s) => s.filter?.columnsFrom));
  const columns = wide && !!docked.right && !!docked["right-split"];
  // As two columns, the second's own width, when the layout gives one.
  const second = useChromeFilter((s) => (columns ? s.filter?.columnsSecond : undefined));
  const sync = () => {
    if (gridRef.current) syncTracks(gridRef.current, docked, columns, second);
  };
  useLayoutEffect(sync, [docked, sizes, maximized, columns, second]);
  useLayoutEffect(() => {
    if (!maximized || !editorRef.current?.contains(document.activeElement)) return;
    const id = visibleOn(visible, maximized)[0];
    if (id) gridRef.current?.querySelector<HTMLElement>(`[data-toolwindow="${id}"]`)?.focus({ preventScroll: true });
  }, [maximized, visible]);

  const gap = (anchor: ToolWindowAnchor) => (
    <GapHandle
      anchor={anchor}
      visibleIds={visibleOn(docked, anchor)}
      maximized={maximized}
      gridRef={gridRef}
      editorRef={editorRef}
      sync={sync}
      columns={anchor === "right" && columns}
    />
  );
  return (
    <div
      ref={frameRef}
      className={clsx(
        styles.frame,
        !rightStripe && styles.frameNoRight,
        !leftStripe && styles.frameNoLeft,
        flat && styles.flat,
      )}
    >
      {leftStripe && stripe("left")}
      {leftStripe && stripeHandle("left")}
      <div
        ref={gridRef}
        className={clsx(styles.grid, widescreen && styles.widescreen)}
        data-maximized={maximized ?? undefined}
      >
        <SidePanel anchor="left" windows={windows} visible={visible} />
        {gap("left")}
        <div ref={editorRef} className={clsx(styles.island, styles.editorIsland)} hidden={!!maximized}>
          {editor}
        </div>
        {gap("right")}
        <SidePanel anchor="right" windows={windows} visible={visible} columns={columns} second={second} />
        {gap("bottom")}
        <SidePanel anchor="bottom" windows={windows} visible={visible} />
      </div>
      {rightStripe && stripeHandle("right")}
      {rightStripe && stripe("right")}
    </div>
  );
}
