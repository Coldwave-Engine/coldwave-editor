import type { AgentEntry, AgentImage, AgentTask } from "@/bindings";
import { executeAction } from "@/platform/actions";
import { tx } from "@/platform/i18n";
import { pngDataUrl } from "@/platform/pngDataUrl";
import {
  Button,
  copyMenuFor,
  EmptyState,
  Icon,
  IconButton,
  selectableText,
  showContextMenu,
  useSelectionBoundary,
  useSelectionVisibility,
} from "@/ui";
import { useEditorShown } from "@/workbench/contributions";
import clsx from "clsx";
import {
  Component,
  startTransition,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { useAgentSettings } from "../agentSettings";
import { ConversationReview } from "../ConversationReview";
import { ConversationShimmer } from "./ConversationShimmer";
import { clampSelectionToRow } from "./clampSelection";
import {
  entriesKey,
  isBusy,
  providerIcon,
  replyTimes,
  replyTurns,
  subagentWorking,
  turnNumbers,
  type SubagentEntry,
} from "../model";
import { selectionIn } from "../selection";
import styles from "../Session.module.css";
import { reviewConversation, useAgents } from "../store";
import { thoughtDurations } from "../timeline";
import {
  conversationRows,
  foldRequestRows,
  foldTurnRows,
  isActivityEntry,
  isProcessEntry,
  splitRowsAt,
  workingTurn,
  type ConversationRow,
  type EntryRow,
} from "./conversationRows";
import { foldedTurns } from "./turnFolds";
import { FindBar } from "./FindBar";
import { noteSteps, stepDoneAt } from "./stepTimes";
import { ToolImages } from "./ToolImages";
import { KeepFoldHeader, OpenFolds } from "./Folds";
import { Entry } from "./messages";
import { ConversationTurnEnd, useChromeFilter } from "@/workbench/chromeFilter";
import { ActivityEntry, ProcessRun, RowRenderer, TurnFold } from "./ProcessRows";
import { type QuestionAnswer } from "./QuestionForm";
import { EarlierFold, RequestFold } from "./RequestFolds";
import { providerName } from "./shared";
import { WorkingRow } from "./WorkingRow";

/**
 * Lets the rows of a long conversation skip rendering while off screen (`data-measured`, see
 * the CSS), so showing the tab again or restyling it costs what is on screen, not the whole
 * history. A row skips only once it was laid out: it keeps its real height, and scrolling up
 * doesn't jump (WebKit has no scroll anchoring). Rows near the view (`data-near`) always render.
 * A new width lays them out again once it settles; Find in Conversation (`enabled` false) needs
 * every row laid out.
 */
function useOffscreenRows(
  ref: RefObject<HTMLElement | null>,
  visible: boolean,
  enabled: boolean,
  fitWindowWidth: boolean,
  fontZoom: number,
) {
  // The container width, column mode and font zoom the marked rows were laid out at.
  const measured = useRef<{ width: number; fitWindowWidth: boolean; fontZoom: number } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const unmark = () => {
      for (const row of el.querySelectorAll(`:scope > .${styles.conversationRow}[data-measured]`)) {
        row.removeAttribute("data-measured");
      }
    };
    if (!enabled) {
      measured.current = null;
      unmark();
      return;
    }
    if (!visible) return;
    if (
      measured.current?.width === el.clientWidth &&
      measured.current.fitWindowWidth === fitWindowWidth &&
      measured.current.fontZoom === fontZoom
    )
      return;
    measured.current = { width: el.clientWidth, fitWindowWidth, fontZoom };
    unmark();
  }, [ref, visible, enabled, fitWindowWidth, fontZoom]);
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled || !visible) return;
    let frame = 0;
    let timer: number | undefined;
    const unmark = () => {
      for (const row of el.querySelectorAll(`:scope > .${styles.conversationRow}[data-measured]`)) {
        row.removeAttribute("data-measured");
      }
    };
    const mark = () => {
      cancelAnimationFrame(frame);
      // The next frame lays the new rows out (and remembers their size); mark them after it.
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          for (const row of el.querySelectorAll(`:scope > .${styles.conversationRow}:not([data-measured])`)) {
            row.setAttribute("data-measured", "");
          }
        });
      });
    };
    const remeasure = () => {
      if (
        measured.current?.width === el.clientWidth &&
        measured.current.fitWindowWidth === fitWindowWidth &&
        measured.current.fontZoom === fontZoom
      )
        return;
      measured.current = { width: el.clientWidth, fitWindowWidth, fontZoom };
      unmark();
    };
    // Rows within a viewport of the view always render. WebKit on macOS can keep a row that
    // scrolled into view skipped after the offset moved without a user scroll (following the end
    // as a reply streams, the composer shrinking after a send): it paints blank, or keeps its
    // remembered height while the reply grows, so the end of the reply can't be scrolled to.
    const near =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver(
            (records) => {
              for (const { target, isIntersecting } of records) {
                if (isIntersecting) target.setAttribute("data-near", "");
                else target.removeAttribute("data-near");
              }
            },
            { root: el, rootMargin: "100% 0px" },
          );
    const watched = new Set<Element>();
    const watch = () => {
      if (!near) return;
      for (const row of watched) {
        if (row.parentNode === el) continue;
        near.unobserve(row);
        watched.delete(row);
      }
      for (const row of el.querySelectorAll(`:scope > .${styles.conversationRow}`)) {
        if (watched.has(row)) continue;
        watched.add(row);
        near.observe(row);
      }
    };
    remeasure();
    watch();
    mark();
    const rows = new MutationObserver(() => {
      watch();
      mark();
    });
    rows.observe(el, { childList: true });
    // Earlier rows load in front of the first one shown, which then loses its author header while
    // it may be off-screen: lay it out again, or it keeps the height it had with the header.
    const authors = new MutationObserver((records) => {
      for (const { target } of records)
        if (target.parentNode === el) (target as Element).removeAttribute("data-measured");
      mark();
    });
    authors.observe(el, { subtree: true, attributes: true, attributeFilter: ["data-author"] });
    const resize = new ResizeObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        remeasure();
        mark();
      }, 200);
    });
    resize.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      rows.disconnect();
      near?.disconnect();
      for (const row of watched) row.removeAttribute("data-near");
      authors.disconnect();
      resize.disconnect();
    };
  }, [ref, visible, enabled, fitWindowWidth, fontZoom]);
  // Keep independent of `visible`: when a kept-alive tab hides, `data-selection` must stay until
  // the selection leaves and WebKit clears off-screen rows' highlights before skipping again.
  useSelectionVisibility(ref, enabled, `.${styles.conversationRow}`);
}

/**
 * Scrolls the conversation to `top`, first marking the rows a viewport around it `data-near`
 * (as `useOffscreenRows` would after the move). WebKit doesn't repaint a row that skipped
 * rendering when it turns visible after the offset jumped there: the view stays blank until the
 * next change to the conversation (sending from far up, then waiting for the reply).
 */
function scrollStreamTo(el: HTMLElement, top: number) {
  revealRowsAt(el, top);
  el.scrollTop = top;
}

export function revealRowsAt(el: HTMLElement, top: number) {
  const view = el.clientHeight;
  const target = Math.max(0, Math.min(top, el.scrollHeight - view));
  if (Math.abs(target - el.scrollTop) <= view) return;
  const origin = el.getBoundingClientRect().top - el.scrollTop;
  const rows = el.querySelectorAll(`:scope > .${styles.conversationRow}`);
  for (let i = rows.length - 1; i >= 0; i--) {
    const box = rows[i]!.getBoundingClientRect();
    if (box.top - origin > target + 2 * view) continue;
    if (box.bottom - origin < target - view) break;
    rows[i]!.setAttribute("data-near", "");
  }
}

/** Images remain visible beside the work's folded summary, without duplicating them when it opens. */
function toolImages(row: ConversationRow): AgentImage[] {
  // A request folded to one line stays one line; opened, each of its rows shows its own.
  if (row.kind === "request" || row.kind === "earlier") return [];
  if (row.kind === "turn") return row.rows.flatMap(toolImages);
  const entries = row.kind === "process" ? row.entries.map(({ entry }) => entry) : [row.entry];
  return entries.flatMap((entry) => (entry.type === "tool" ? (entry.images ?? []) : []));
}

/** The rows under a request's line or the earlier requests' line, painted only while it is open. */
function FoldedRows({
  rows,
  offset,
  messages = false,
}: {
  rows: readonly ConversationRow[];
  offset: number;
  /** A request's own rows: its messages are marked, and its tools' images show under their row. */
  messages?: boolean;
}) {
  const renderRow = useContext(RowRenderer);
  return rows.map((inner) => {
    const images = messages ? toolImages(inner) : [];
    return (
      <div
        key={inner.index + offset}
        className={styles.conversationRow}
        data-message={
          (messages && inner.kind === "entry" && (inner.entry.type === "user" || inner.entry.type === "agent")) ||
          undefined
        }
      >
        {renderRow(inner, true)}
        <ToolImages images={images} />
      </div>
    );
  });
}

interface StreamProps {
  task: AgentTask;
  entries: AgentEntry[] | null;
  loadError?: string | null;
  /** The card of the subagent whose conversation this is; `null`: the task's own. */
  subagent: SubagentEntry | null;
  onOpenSubagent: (id: string) => void;
  finding: boolean;
  /** Bumped by Find in Conversation: focus the find field again. */
  findFocus: number;
  fontZoom: number;
  onCloseFind: () => void;
  /** Answers in flight, kept across entry reloads so a refresh doesn't lose what was typed. */
  drafts: RefObject<Map<string, QuestionAnswer[]>>;
}

const NO_ENTRIES: readonly AgentEntry[] = [];
/** Entries rendered at a time when a conversation opens at its end. */
const ENTRY_BATCH = 40;
/** How long a conversation stays behind other tabs before it drops the entries painted above its tail. */
const HIDDEN_TRIM_MS = 30_000;

function scrollsY(el: Element): boolean {
  if (el.scrollHeight - el.clientHeight <= 1) return false;
  const overflow = getComputedStyle(el).overflowY;
  return overflow === "auto" || overflow === "scroll";
}

/** The innermost container under `target` that scrolls vertically: a tool output, a run of calls, or `root`. */
function scrollOwner(target: EventTarget | null, root: HTMLElement): HTMLElement {
  for (let el = target instanceof Element ? target : null; el && el !== root; el = el.parentElement) {
    if (el instanceof HTMLElement && scrollsY(el)) return el;
  }
  return root;
}

/** Whether a container inside `root` under `target` can still scroll up. */
function scrollsUpInside(target: EventTarget | null, root: HTMLElement): boolean {
  for (let el = target instanceof Element ? target : null; el && el !== root; el = el.parentElement) {
    if (el.scrollTop > 0 && scrollsY(el)) return true;
  }
  return false;
}

/** A wheel gesture's events arrive closer together than this; a pause starts a new one. */
const WHEEL_GESTURE_MS = 150;

/** Keeps a double- or triple-click selection within the message it was made in. */
function clampMultiClick(target: EventTarget) {
  const row = target instanceof Element ? target.closest(`.${styles.conversationRow}`) : null;
  if (row) clampSelectionToRow(document.getSelection(), row);
}

/** First entry index painted for a `shown` tail cap, keeping a leading process run intact. */
function historyStart(entries: readonly AgentEntry[], shown: number): number {
  let start = Math.max(0, entries.length - shown);
  // Keep a process run intact so prepending never replaces the anchored row.
  while (start > 0 && isProcessEntry(entries[start]!) && isProcessEntry(entries[start - 1]!)) start--;
  return start;
}

/**
 * Next `shown` cap after one batch. Keeping a process run intact can already paint more than
 * `shown` entries, so step past what is actually painted (`entries.length - start`) rather than
 * `shown`; otherwise a process run longer than `ENTRY_BATCH` leaves `start` unchanged and stalls.
 */
function nextShownBatch(entries: readonly AgentEntry[] | null, shown: number): number {
  if (!entries) return shown + ENTRY_BATCH;
  return Math.max(shown, entries.length - historyStart(entries, shown)) + ENTRY_BATCH;
}

export function Stream({
  loadError,
  task,
  entries,
  subagent,
  onOpenSubagent,
  finding,
  findFocus,
  fontZoom,
  onCloseFind,
  drafts,
}: StreamProps) {
  const ref = useRef<HTMLDivElement>(null);
  // Hidden behind another tab, it has no layout to scroll; shown again, it follows the end again.
  const visible = useEditorShown();
  useSelectionBoundary(ref);
  const [openFolds] = useState(() => new Map<string, boolean>());
  const key = entriesKey(task.id, subagent?.id ?? null);
  const external = useAgents((state) => (subagent ? undefined : state.conversationSnapshots.get(task.id)));
  const presentation = external?.entryPresentation;
  const boundaries = useMemo(
    () =>
      new Set(
        Object.entries(presentation ?? {})
          .filter(([, kind]) => kind === "boundary")
          .map(([index]) => Number(index)),
      ),
    [presentation],
  );
  const memberChat = useAgents((state) => state.conversationTargets.get(task.id)?.kind === "member");
  const authorAvatar = useMemo(() => pngDataUrl(external?.avatarDataUrl), [external?.avatarDataUrl]);
  const { toolCalls, fitWindowWidth } = useAgentSettings();
  const plain = useChromeFilter((state) => !!state.filter?.conversation);
  const requestFolds = useChromeFilter((state) => state.filter?.conversation?.foldRequests === true);
  // The layout may ask for a turn's finished steps to fold while the agent still works on it.
  const stepFolds = useChromeFilter((state) => state.filter?.conversation?.foldSteps === true);
  // A finished turn's work folds to one line only where a layout of ours folds the conversation,
  // and in a conversation a provider presents (its activity folds with the turn); elsewhere
  // upstream's runs of calls are the folds (./turnFolds.ts).
  const foldTurns = stepFolds || requestFolds || !!presentation;
  const positions = useAgents.getState().scrollPositions;
  const position = useRef(positions.get(key) ?? { top: 0, stick: true });
  const restored = useRef(false);
  const previousLength = useRef(entries?.length ?? 0);
  const [history, setHistory] = useState({ entries, prepended: 0, offset: 0 });
  /** Scrolled away from the end: offer one click back to the latest message. */
  const [away, setAway] = useState(false);
  // Opened at the end, the last entries come first and the earlier ones follow in batches:
  // reopening a long conversation paints at once. A kept offset needs them all.
  const [shown, setShown] = useState(() => (positions.get(key)?.stick === false ? Infinity : ENTRY_BATCH));
  if (history.entries !== entries) {
    const prepended = historyPrepend(history.entries, entries);
    setHistory({ entries, prepended, offset: history.offset - prepended });
    if (prepended) setShown((count) => count + prepended);
  }
  let start = finding || !entries ? 0 : Math.max(0, entries.length - shown);
  // Keep a process run intact so prepending never replaces the anchored row.
  while (
    entries &&
    start > 0 &&
    isActivityEntry(entries[start]!, start, presentation) &&
    isActivityEntry(entries[start - 1]!, start - 1, presentation)
  )
    start--;
  if (entries && presentation && foldTurns && !finding) {
    for (let index = start; index >= 0; index--) {
      if (boundaries.has(index)) {
        start = index;
        break;
      }
      const entry = entries[index];
      if (entry?.type === "user" && !entry.steered) {
        start = index;
        break;
      }
    }
  }
  const latest = useRef({ entries, start, visible });
  useLayoutEffect(() => {
    latest.current = { entries, start, visible };
  });
  const dragging = useRef(false);
  // When the user last scrolled the conversation (wheel, touch, keys, the scrollbar, Find):
  // that leaves the end. WebKit also moves the offset back on its own while rows lay out,
  // which comes with a change of the content height, and pulls it back to the end when the view
  // grows taller (the composer shrinks after a send); a scroll without either is meant too (the
  // scrollbar thumb, a jump), whatever moved it.
  const userScrolled = useRef(-Infinity);
  const jumpTarget = useRef<number | null>(null);
  const seenHeight = useRef({ content: 0, view: 0 });
  const markUserScroll = useCallback(() => {
    userScrolled.current = performance.now();
    jumpTarget.current = null;
  }, []);
  const touchY = useRef<number | null>(null);
  const scrollingUp = useRef(false);
  // Release before the browser scrolls: a streamed chunk can arrive before its scroll event.
  const stopFollowing = useCallback(
    (target: EventTarget | null) => {
      const el = ref.current;
      if (!el || el.scrollHeight <= el.clientHeight || scrollsUpInside(target, el)) return;
      scrollingUp.current = true;
      if (!position.current.stick) return;
      position.current = { top: el.scrollTop, stick: false };
      positions.set(key, position.current);
    },
    [key, positions],
  );
  const updateJumpVisibility = useCallback((el: HTMLElement) => {
    // An upward gesture releases following before anything moves. Only offer a jump
    // when there is actual content below the viewport, excluding the fold spacer.
    setAway(
      !position.current.stick &&
        el.scrollHeight - el.clientHeight - el.scrollTop > (parseFloat(getComputedStyle(el).paddingBottom) || 0) + 1,
    );
  }, []);
  // Earlier entries are prepended above the view: remember where the first painted row is
  // so the content stays put and the scrollbar doesn't jump under the pointer.
  const anchor = useRef<{ el: Element; top: number } | null>(null);
  const loadEarlier = useCallback(() => {
    const el = ref.current;
    const { start: currentStart, visible: isVisible } = latest.current;
    if (!isVisible || !el || currentStart <= 0 || dragging.current || anchor.current) return;
    const first = el.firstElementChild;
    if (!position.current.stick && first) anchor.current = { el: first, top: first.getBoundingClientRect().top };
    startTransition(() => setShown((n) => nextShownBatch(latest.current.entries, n)));
  }, []);
  const loadTimer = useRef<number | null>(null);
  /** Load the next batch once the user stops scrolling near the top. */
  const loadWhenStill = useCallback(() => {
    if (loadTimer.current !== null) window.clearTimeout(loadTimer.current);
    loadTimer.current = window.setTimeout(() => {
      loadTimer.current = null;
      loadEarlier();
    }, 120);
  }, [loadEarlier]);
  useEffect(() => {
    const down = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) return;
      dragging.current = true;
      if (loadTimer.current !== null) {
        window.clearTimeout(loadTimer.current);
        loadTimer.current = null;
      }
    };
    const up = () => {
      if (!dragging.current) return;
      dragging.current = false;
      if (
        ref.current &&
        (position.current.stick || ref.current.scrollHeight <= ref.current.clientHeight || ref.current.scrollTop < 120)
      )
        loadWhenStill();
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    window.addEventListener("blur", up);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
      window.removeEventListener("blur", up);
      if (loadTimer.current !== null) {
        window.clearTimeout(loadTimer.current);
        loadTimer.current = null;
      }
    };
  }, [loadWhenStill]);
  useEffect(() => {
    // Following the end, paint the rest in the background. A user who scrolled away
    // gets them only after stopping near the top (`loadWhenStill`), or when folded rows
    // do not yet fill the viewport, so the scrollbar is not resized mid-drag. A hidden
    // tab paints nothing more.
    if (!visible || start <= 0 || dragging.current) return;
    if (position.current.stick) {
      startTransition(() => setShown((n) => nextShownBatch(latest.current.entries, n)));
    } else if (ref.current && (ref.current.scrollHeight <= ref.current.clientHeight || ref.current.scrollTop < 120)) {
      loadWhenStill();
    }
  }, [loadWhenStill, start, visible]);
  useEffect(() => {
    // A conversation read to its end gives back the history painted above its recent entries
    // once it stays behind other tabs: a few kept-alive tabs would otherwise hold every turn
    // as DOM. One scrolled away keeps them, its offset needs the rows above.
    if (visible) return;
    const timer = window.setTimeout(() => {
      const stream = ref.current;
      if (!stream || !position.current.stick) return;
      // A row can still hold an unsent edit or a selection after scrolling to the end.
      if (
        stream.querySelector(`.${styles.editMessage}`) ||
        stream.contains(stream.ownerDocument.activeElement) ||
        selectionIn(stream)
      )
        return;
      setShown(ENTRY_BATCH);
    }, HIDDEN_TRIM_MS);
    return () => window.clearTimeout(timer);
  }, [visible]);
  useOffscreenRows(ref, visible, !finding, fitWindowWidth, fontZoom);
  /**
   * Blank space after the conversation that lets a section folded near the end keep its header
   * in place. It is only ever what the view shows below the content: scrolling up or new rows
   * take it back without moving anything.
   */
  const slack = useRef(0);
  const setSlack = useCallback((px: number) => {
    slack.current = px;
    if (px) ref.current?.style.setProperty("--stream-slack", `${px}px`);
    else ref.current?.style.removeProperty("--stream-slack");
  }, []);
  const trimSlack = useCallback(() => {
    const el = ref.current;
    if (!el || slack.current === 0) return;
    const content = el.scrollHeight - slack.current;
    const next = Math.max(0, Math.min(slack.current, Math.ceil(el.scrollTop + el.clientHeight - content)));
    if (next !== slack.current) setSlack(next);
  }, [setSlack]);
  const followLatest = useCallback(() => {
    const el = ref.current;
    if (!el || !position.current.stick || dragging.current || jumpTarget.current !== null) return;
    scrollStreamTo(el, el.scrollHeight);
    position.current = { top: el.scrollTop, stick: true };
    positions.set(key, position.current);
  }, [key, positions]);
  /** A diagram that drew after the last streamed chunk grows the conversation: keep following. */
  const onDiagramDrawn = useCallback(() => {
    followLatest();
    if (ref.current) updateJumpVisibility(ref.current);
  }, [followLatest, updateJumpVisibility]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || entries === null || !visible) return;
    const truncated = entries.length < previousLength.current;
    // A message the user just sent: back to the end, where it shows, wherever they had scrolled.
    const sent =
      previousLength.current > 0 &&
      entries.slice(previousLength.current + history.prepended).some((e) => e.type === "user");
    previousLength.current = entries.length;
    if (sent && !position.current.stick) {
      scrollingUp.current = false;
      position.current = { top: el.scrollTop, stick: true };
      positions.set(key, position.current);
      setAway(false);
      return;
    }
    if ((truncated || entries.length === 0) && el.scrollHeight - el.scrollTop - el.clientHeight < 40) {
      scrollingUp.current = false;
      position.current = { top: el.scrollTop, stick: true };
      positions.set(key, position.current);
      setAway(false);
    }
  }, [entries, visible, key, positions, history.prepended]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!visible) jumpTarget.current = null;
    if (!el || entries === null || !visible) return;
    trimSlack();
    if (position.current.stick) followLatest();
    else if (!restored.current) scrollStreamTo(el, position.current.top);
    restored.current = true;
    updateJumpVisibility(el);
  });
  const restoreHistoryAnchor = useCallback(
    (from: HistoryAnchor) => {
      const scroller = ref.current;
      if (!scroller || position.current.stick || !from.el.isConnected) return;
      scroller.scrollTop += from.el.getBoundingClientRect().top - from.top;
      position.current = { ...position.current, top: scroller.scrollTop };
      positions.set(key, position.current);
    },
    [key, positions],
  );
  useLayoutEffect(() => {
    // Prepending earlier entries moved the first painted row down: follow it, so the same
    // text stays on screen. Rows appended below leave it in place and shift nothing.
    const scroller = ref.current;
    const from = anchor.current;
    if (!scroller || !from) return;
    anchor.current = null;
    if (position.current.stick || !from.el.isConnected) return;
    scroller.scrollTop += from.el.getBoundingClientRect().top - from.top;
    updateJumpVisibility(scroller);
  });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      trimSlack();
      if (!el.clientHeight || dragging.current) return;
      // A layout clamp can reach the bottom without a downward user scroll.
      if (
        !position.current.stick &&
        el.scrollHeight - el.scrollTop - el.clientHeight <= 1 &&
        (!scrollingUp.current || performance.now() - userScrolled.current >= 500)
      ) {
        scrollingUp.current = false;
        position.current = { top: el.scrollTop, stick: true };
        setAway(false);
      }
      followLatest();
      if (!position.current.stick && el.scrollHeight <= el.clientHeight) loadWhenStill();
      updateJumpVisibility(el);
    });
    observer.observe(el);
    const watched = new Set<Element>();
    const observeRows = () => {
      for (const row of watched) {
        if (row.parentElement === el) continue;
        observer.unobserve(row);
        watched.delete(row);
      }
      for (const row of el.children) {
        if (watched.has(row)) continue;
        watched.add(row);
        observer.observe(row);
      }
    };
    observeRows();
    const children = new MutationObserver(observeRows);
    children.observe(el, { childList: true });
    return () => {
      children.disconnect();
      observer.disconnect();
      if (restored.current) positions.set(key, { ...position.current, top: el.scrollTop });
    };
  }, [key, loadWhenStill, positions, followLatest, trimSlack, updateJumpVisibility]);
  /**
   * The wheel scrolls the innermost container under the pointer, and only that one: a run of
   * calls from its headers, a tool output from its text, the conversation elsewhere. A container
   * at its edge doesn't hand the rest to the conversation; a gesture stays with the container
   * it started in.
   */
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let gesture: { owner: HTMLElement; at: number } | null = null;
    const onWheel = (e: WheelEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey) return;
      if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      const now = performance.now();
      const latched = gesture && now - gesture.at < WHEEL_GESTURE_MS && gesture.owner.isConnected;
      const owner = latched ? gesture!.owner : scrollOwner(e.target, el);
      gesture = { owner, at: now };
      if (owner !== el) {
        const room = e.deltaY < 0 ? owner.scrollTop : owner.scrollHeight - owner.clientHeight - owner.scrollTop;
        if (room <= 1) e.preventDefault();
        return;
      }
      markUserScroll();
      if (e.deltaY < 0) stopFollowing(e.target);
      else if (e.deltaY > 0) scrollingUp.current = false;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [markUserScroll, stopFollowing]);
  /**
   * The reader opened or closed a section: put its header back where it was, in the run or
   * output that scrolls it and then in the conversation. Following stops when that leaves any
   * of the end out of view, so the next chunk doesn't pull the header away.
   */
  const keepFoldHeader = useCallback(
    (header: HTMLElement, top: number) => {
      const el = ref.current;
      if (!el?.contains(header)) return;
      // Opened, the section fills the room left by an earlier fold first.
      trimSlack();
      for (let s = header.parentElement; s; s = s.parentElement) {
        const moved = header.getBoundingClientRect().top - top;
        if (Math.abs(moved) < 1) break;
        if (s === el) {
          const short = Math.ceil(el.scrollTop + moved + el.clientHeight - el.scrollHeight);
          if (short > 0) setSlack(slack.current + short);
          el.scrollTop += moved;
          break;
        }
        if (scrollsY(s)) s.scrollTop += moved;
      }
      if (position.current.stick && el.scrollHeight - el.scrollTop - el.clientHeight >= 1) {
        position.current = { top: el.scrollTop, stick: false };
        positions.set(key, position.current);
      }
      updateJumpVisibility(el);
    },
    [key, positions, setSlack, trimSlack, updateJumpVisibility],
  );
  /** Back to the end of the stream; following resumes from there. */
  const jumpToLatest = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    scrollingUp.current = false;
    position.current = { top: el.scrollTop, stick: true };
    positions.set(key, position.current);
    jumpTarget.current = null;
    revealRowsAt(el, el.scrollHeight);
    if (
      el.scrollHeight - el.clientHeight - el.scrollTop > 1 &&
      typeof el.scrollTo === "function" &&
      !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ) {
      jumpTarget.current = Math.max(0, el.scrollHeight - el.clientHeight);
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    } else followLatest();
    setAway(false);
    el.focus({ preventScroll: true });
  }, [followLatest, key, positions]);
  // Forks and undo apply to the task's own turns, not a subagent's conversation.
  const turns = useMemo(() => (entries && !subagent ? turnNumbers(entries) : null), [entries, subagent]);
  const replyEntries = useMemo(
    () =>
      entries?.map((entry, index): AgentEntry =>
        entry.type === "agent" && (presentation?.[index] === "activity" || presentation?.[index] === "boundary")
          ? { type: "thought", text: entry.text }
          : entry,
      ),
    [entries, presentation],
  );
  const replies = useMemo(
    () => (replyEntries && !subagent ? replyTurns(replyEntries, boundaries) : null),
    [replyEntries, subagent, boundaries],
  );
  const times = useMemo(
    () => (replyEntries && !subagent ? replyTimes(replyEntries, boundaries) : null),
    [replyEntries, subagent, boundaries],
  );
  const thinking = useMemo(() => (entries ? thoughtDurations(entries) : null), [entries]);
  const busy = subagent ? subagentWorking(subagent.status) : isBusy(task.status);
  const lastIndex = entries ? entries.length - 1 : -1;
  // Keep the row stable when earlier history is prepended; its author can move with the work.
  const rows = useMemo(() => {
    if (!entries) return [];
    let failedAttempts = entries.length;
    while (failedAttempts > 0 && entries[failedAttempts - 1]?.type === "error") failedAttempts--;
    const rows = conversationRows(entries, start, toolCalls === "grouped", presentation).filter(
      (row) =>
        !(
          row.index >= failedAttempts &&
          row.kind === "entry" &&
          row.entry.type === "error" &&
          row.entry.message === external?.review?.error
        ),
    );
    if (!foldTurns || finding) return rows;
    const turns = foldedTurns(replyEntries ?? entries, start, busy);
    for (const [user, turn] of turns) {
      if ([...boundaries].some((index) => index > user && index <= turn.reply)) {
        turns.delete(user);
        continue;
      }
      for (let index = user + 1; index <= turn.reply; index++) {
        if (presentation?.[index] !== "result") continue;
        if (index === user + 1) turns.delete(user);
        else turns.set(user, { ...turn, reply: index });
        break;
      }
    }
    // The turn at work folds its finished steps, the step at work and what follows in view.
    if (stepFolds && !subagent) noteSteps(task.id, entries);
    const working =
      stepFolds && busy && !subagent ? workingTurn(entries, start, (call) => stepDoneAt(task.id, call)) : null;
    if (working) turns.set(working.user, working);
    const folded = foldTurnRows(working ? splitRowsAt(rows, working.reply) : rows, turns);
    return requestFolds && !subagent ? foldRequestRows(folded) : folded;
  }, [
    task.id,
    stepFolds,
    requestFolds,
    subagent,
    entries,
    replyEntries,
    start,
    busy,
    foldTurns,
    toolCalls,
    finding,
    presentation,
    boundaries,
    external?.review?.error,
  ]);
  const authorHeaders = useMemo(() => {
    const headers = new Set<number>();
    const byAgent = (row: ConversationRow) =>
      !boundaries.has(row.index) &&
      row.kind !== "request" &&
      row.kind !== "earlier" &&
      (row.kind !== "entry" ||
        (row.entry.type !== "user" &&
          row.entry.type !== "subagent" &&
          !(row.entry.type === "message" && row.entry.incoming)));
    rows.forEach((row, i) => {
      const previous = rows[i - 1];
      if (byAgent(row) && (!previous || !byAgent(previous))) headers.add(row.index);
    });
    return headers;
  }, [rows, boundaries]);
  const renderRow = useCallback(
    (row: EntryRow) => (
      <Entry
        key={row.index + history.offset}
        task={task}
        entry={row.entry}
        turn={turns?.get(row.index) ?? null}
        turnCount={turns?.size ?? 0}
        reply={replies?.get(row.index)}
        time={times?.get(row.index) ?? null}
        thoughtMs={thinking?.get(row.index) ?? null}
        working={row.index === lastIndex && busy}
        drafts={drafts}
        onOpenSubagent={onOpenSubagent}
        onDiagramDrawn={onDiagramDrawn}
      />
    ),
    [task, turns, replies, times, thinking, lastIndex, busy, drafts, onOpenSubagent, onDiagramDrawn, history.offset],
  );
  const entryLabels = external?.entryLabels;
  const entryTimestamps = external?.entryTimestamps;
  const renderConversationRow = useCallback(
    (row: ConversationRow, nested = false): ReactNode =>
      row.kind === "earlier" ? (
        <EarlierFold row={row} offset={history.offset}>
          <FoldedRows rows={row.requests} offset={history.offset} />
        </EarlierFold>
      ) : row.kind === "request" ? (
        <RequestFold row={row} offset={history.offset}>
          <FoldedRows rows={row.rows} offset={history.offset} messages />
        </RequestFold>
      ) : row.kind === "turn" ? (
        <TurnFold row={row} entries={entries ?? NO_ENTRIES} presentation={presentation} offset={history.offset} />
      ) : row.kind === "process" ? (
        <ProcessRun
          row={row}
          offset={history.offset}
          task={task}
          lastIndex={lastIndex}
          busy={busy}
          thinking={thinking}
          onDiagramDrawn={onDiagramDrawn}
          nested={nested}
          labels={entryLabels}
        />
      ) : boundaries.has(row.index) && row.entry.type === "agent" ? (
        <ActivityEntry
          text={row.entry.text}
          label={entryLabels?.[row.index]}
          at={entryTimestamps?.[row.index]}
          task={task}
          onDiagramDrawn={onDiagramDrawn}
        />
      ) : (
        renderRow(row)
      ),
    [
      task,
      entries,
      presentation,
      boundaries,
      entryLabels,
      entryTimestamps,
      history.offset,
      lastIndex,
      busy,
      thinking,
      onDiagramDrawn,
      renderRow,
    ],
  );
  const agentName = memberChat ? task.title : providerName(task.provider);
  // Switching tabs changes visibility without changing the conversation rows.
  const renderedRows = useMemo(
    () =>
      rows.map((row) => {
        const images = toolImages(row);
        return (
          <div
            key={row.index + history.offset}
            className={styles.conversationRow}
            data-message={
              (!boundaries.has(row.index) &&
                row.kind === "entry" &&
                (row.entry.type === "user" || row.entry.type === "agent")) ||
              undefined
            }
            data-fold={row.kind === "request" || row.kind === "earlier" || undefined}
            data-process={
              (row.kind !== "request" &&
                row.kind !== "earlier" &&
                (row.kind !== "entry" || row.entry.type !== "user")) ||
              undefined
            }
            data-author={authorHeaders.has(row.index) || undefined}
          >
            {authorHeaders.has(row.index) && (
              <div className={styles.agentAuthor}>
                <div className={styles.role}>
                  {authorAvatar ? (
                    <img src={authorAvatar} alt="" width={16} height={16} className={styles.authorAvatar} />
                  ) : (
                    <Icon name={providerIcon(task.provider)} size={13} />
                  )}
                  <span>{agentName}</span>
                </div>
              </div>
            )}
            {renderConversationRow(row)}
            <ToolImages images={images} />
          </div>
        );
      }),
    [rows, authorHeaders, authorAvatar, boundaries, history.offset, task.provider, agentName, renderConversationRow],
  );
  return (
    <OpenFolds.Provider value={openFolds}>
      <KeepFoldHeader.Provider value={keepFoldHeader}>
        <div className={styles.streamArea}>
          {finding && <FindBar streamRef={ref} focus={findFocus} onClose={onCloseFind} />}
          <div
            ref={ref}
            // The conversation is read and copied like a document; focusable so ⌘F reaches it.
            className={clsx(styles.stream, selectableText)}
            data-plain={plain || undefined}
            tabIndex={-1}
            onTouchStart={(e) => {
              touchY.current = e.touches.length === 1 ? e.touches[0]!.clientY : null;
            }}
            onTouchMove={(e) => {
              markUserScroll();
              const y = e.touches.length === 1 ? e.touches[0]!.clientY : null;
              if (y !== null && touchY.current !== null && y > touchY.current) stopFollowing(e.target);
              else if (y !== null && touchY.current !== null && y < touchY.current) scrollingUp.current = false;
              touchY.current = y;
            }}
            onKeyDown={(e) => {
              markUserScroll();
              if (e.defaultPrevented || (e.target as Element).closest("input, textarea, [contenteditable]")) return;
              if (e.key === "ArrowUp" || e.key === "PageUp" || e.key === "Home" || (e.key === " " && e.shiftKey))
                stopFollowing(e.target);
              else if (
                e.key === "ArrowDown" ||
                e.key === "PageDown" ||
                e.key === "End" ||
                (e.key === " " && !e.shiftKey)
              )
                scrollingUp.current = false;
            }}
            onPointerDown={() => {
              markUserScroll();
              scrollingUp.current = false;
            }}
            onMouseDown={(e) => {
              // WebKit makes a double- or triple-click selection after this handler.
              if (e.detail >= 2) setTimeout(() => clampMultiClick(e.target));
            }}
            onMouseUp={(e) => {
              if (e.detail >= 2) clampMultiClick(e.target);
            }}
            onScroll={(e) => {
              const el = e.currentTarget;
              trimSlack();
              const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
              const atEnd = distance < 40;
              const finishedJump =
                jumpTarget.current !== null && (el.scrollTop >= jumpTarget.current - 1 || distance <= 1);
              if (finishedJump) jumpTarget.current = null;
              const laidOut =
                el.scrollHeight !== seenHeight.current.content || el.clientHeight !== seenHeight.current.view;
              seenHeight.current = { content: el.scrollHeight, view: el.clientHeight };
              const byUser = dragging.current || performance.now() - userScrolled.current < 500 || !laidOut;
              const movedDown = el.scrollTop > position.current.top;
              const stayedAtEnd = position.current.stick && el.scrollTop === position.current.top;
              const stick =
                finishedJump ||
                jumpTarget.current !== null ||
                (atEnd && !scrollingUp.current && (movedDown || stayedAtEnd || distance <= 1)) ||
                (position.current.stick && !byUser);
              // Still following: back to the end the offset was moved away from.
              if (stick && (!atEnd || finishedJump) && !dragging.current && jumpTarget.current === null)
                scrollStreamTo(el, el.scrollHeight);
              position.current = { top: el.scrollTop, stick };
              positions.set(key, position.current);
              updateJumpVisibility(el);
              // Reached the top of what is painted: fetch the earlier entries, but only
              // once the drag has settled.
              if (loadTimer.current !== null) window.clearTimeout(loadTimer.current);
              if (!position.current.stick && el.scrollTop < 120 && !dragging.current) loadWhenStill();
            }}
            // Copy, plus Quote for a selection: replies to it in the composer.
            onContextMenu={(e) => {
              const text = selectionIn(e.currentTarget);
              const items = copyMenuFor(e.target) ?? [];
              if (text.trim() && task.status !== "archived") {
                items.push({
                  kind: "action",
                  action: "agents.quoteReply",
                  label: "Quote",
                  arg: { task: task.id, text },
                });
              }
              if (!items.length) return;
              e.preventDefault();
              showContextMenu(e, items);
            }}
          >
            {loadError && (
              <div role="alert">
                <EmptyState
                  title={tx`Couldn't load the conversation: ${loadError}`}
                  actions={
                    <Button
                      onClick={() =>
                        void executeAction("agents.retryConversation", {
                          task: task.id,
                          subagent: subagent?.id ?? null,
                        })
                      }
                    >
                      Retry
                    </Button>
                  }
                />
              </div>
            )}
            {entries === null ? (
              !loadError && (
                <ConversationShimmer
                  title={memberChat ? task.title : providerName(task.provider)}
                  avatarDataUrl={authorAvatar ?? undefined}
                />
              )
            ) : entries.length === 0 && external?.historyLoading ? (
              <ConversationShimmer
                title={memberChat ? task.title : providerName(task.provider)}
                avatarDataUrl={authorAvatar ?? undefined}
              />
            ) : entries.length === 0 && !busy && !loadError && !external?.error ? (
              <EmptyState title="No conversation history" />
            ) : (
              <RowRenderer.Provider value={renderConversationRow}>
                <HistoryRows offset={history.offset} scrollRef={ref} restore={restoreHistoryAnchor}>
                  {renderedRows}
                </HistoryRows>
              </RowRenderer.Provider>
            )}
            {external?.review && (
              <ConversationReview
                key={`${task.id}:${external.review.id}`}
                review={external.review}
                conversationId={task.id}
                disabled={task.status === "running" || task.status === "starting"}
                onReview={(request) => reviewConversation(task.id, request)}
              />
            )}
            {/* What came of the latest turn, as the layout draws it (a game's card), under the last row. */}
            {!busy && !subagent && entries?.length ? <ConversationTurnEnd task={task} entries={entries} /> : null}
            <WorkingRow task={task} entries={entries} subagent={subagent} />
          </div>
          {away && !!entries?.length && <JumpToLatest onJump={jumpToLatest} />}
        </div>
      </KeepFoldHeader.Provider>
    </OpenFolds.Provider>
  );
}

/** One click back to the stream's end. */
function JumpToLatest({ onJump }: { onJump: () => void }) {
  return (
    <IconButton
      className={styles.jumpToLatest}
      title="Jump to Latest"
      icon="arrow-down"
      action="agents.jumpToLatest"
      actionArg={{ onJump }}
    />
  );
}

function historyPrepend(previous: readonly AgentEntry[] | null, entries: readonly AgentEntry[] | null): number {
  if (!previous?.length || !entries || entries.length <= previous.length) return 0;
  const first = JSON.stringify(previous[0]);
  if (JSON.stringify(entries[0]) === first) return 0;
  for (let offset = 1; offset <= entries.length - previous.length; offset++) {
    if (JSON.stringify(entries[offset]) !== first) continue;
    if (
      previous.every((entry, index) => {
        const next = entries[offset + index]!;
        if (entry === next || JSON.stringify(entry) === JSON.stringify(next)) return true;
        return (
          index === previous.length - 1 &&
          (entry.type === "agent" || entry.type === "thought") &&
          next.type === entry.type &&
          next.text.startsWith(entry.text)
        );
      })
    )
      return offset;
  }
  return 0;
}

type HistoryAnchor = { el: Element; top: number };

type HistoryRowsProps = {
  offset: number;
  scrollRef: RefObject<HTMLElement | null>;
  restore: (anchor: HistoryAnchor) => void;
  children: ReactNode;
};

class HistoryRows extends Component<HistoryRowsProps> {
  getSnapshotBeforeUpdate(previous: HistoryRowsProps): HistoryAnchor | null {
    if (previous.offset === this.props.offset) return null;
    const first = this.props.scrollRef.current?.firstElementChild;
    return first ? { el: first, top: first.getBoundingClientRect().top } : null;
  }

  componentDidUpdate(_previous: HistoryRowsProps, _state: unknown, anchor: HistoryAnchor | null) {
    if (anchor) this.props.restore(anchor);
  }

  render() {
    return this.props.children;
  }
}
