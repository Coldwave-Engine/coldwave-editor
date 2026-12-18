/**
 * A layout a feature owns may show less chrome than the workbench registers: the main
 * toolbar leaves out the widgets it rejects, and the stripes leave out the buttons of the
 * tool windows it rejects (they stay under "…" and open from their actions as before).
 * One filter at a time; none shows everything.
 */
import { createElement, type ComponentType } from "react";
import { create } from "zustand";
import type { AgentEntry, AgentTask } from "@/bindings";

export interface ChromeFilter {
  /** Whether the main toolbar shows the widget or action entry `id`. */
  titleItem?(id: string): boolean;
  /** `false`: no settings gear at the right of the main toolbar; Settings stays in the menus and the action search. */
  gear?: boolean;
  /** Whether the status bar shows the item `id`. */
  statusItem?(id: string): boolean;
  /** `true`: the status bar is the editors' own line under them, not a bar across the window. */
  statusUnderEditors?: boolean;
  /** What stands under the editors in the status bar's place there: a layout's own line (its dock). */
  editorFoot?: ComponentType;
  /** Whether the tool window `id` keeps its stripe button. */
  stripeButton?(id: string): boolean;
  /** `false`: the frame and the project badge are plain, not in the project's own colour. */
  projectColors?: boolean;
  /**
   * The layout shows only what its frame draws, at the frame's sizes. What the workbench
   * offers beyond that elsewhere is not drawn: the Skills entry under the composer's plus and
   * its slash command, the count of compressions under the composer, Open in New Window on a
   * conversation's menu, and the Project row of an empty editor. Settings › Appearance ›
   * Compact mode is not applied either: the frame has one size for each thing.
   */
  framed?: boolean;
  /**
   * `false`: no stripes at the sides, no status bar, no navigation bar and no window tabs.
   * Tool windows still open from their actions and dock where they belong.
   */
  bars?: boolean;
  /** Shown in place of the editor area: a layout that is one surface, not a set of tabs. */
  surface?: ComponentType;
  /** A tool window's title as the layout words it (already in the UI language); "" for none. */
  windowTitle?(id: string): string | undefined;
  /** The icon of tool window `id`'s strip button, when the layout draws it with its own. */
  windowIcon?(id: string): string | undefined;
  /**
   * `false`: no hiding every panel at once (Hide All Tool Windows, an editor tab's double-click):
   * the layout's panels leave view only by its own controls.
   */
  hideAllPanels?: false;
  /**
   * Whether tool window `id` opens (by its action, its key, a click that shows it, anything):
   * `false` and it does not, because the layout has shown what it stands for in a place of
   * its own (the game's dock) or has no place for it. Upstream's windows open as ever when
   * no layout says.
   */
  openWindow?(id: string): boolean;
  /**
   * The windows a layout keeps in view: no Hide on their header or in its menu, no hiding them
   * by Hide Active, Close Content, a middle click or a drag of their side to nothing.
   */
  keepInView?(id: string): boolean;
  /** `false`: tool window `id`'s header has no row of action icons. */
  windowActions?(id: string): boolean;
  /** A control of the layout's at the end of tool window `id`'s header, before its own actions. */
  windowControl?(id: string): ComponentType | undefined;
  /** Tool window `id`'s head as the layout draws it, in place of its title and the title's menu. */
  windowHead?(id: string): ComponentType | undefined;
  /** `false`: the strip has no "More Tool Windows" button. */
  moreWindows?: boolean;
  /**
   * `false`: no strip at the right. The right side's windows open from their actions and the
   * layout's own controls; the left strip stays as `bars` has it.
   */
  rightStripe?: boolean;
  /** `false`: no strip at the left; its windows open from their actions and the layout's controls. */
  leftStripe?: boolean;
  /**
   * `true`: the editor and the tool windows meet edge to edge with a line between them, not
   * as rounded islands with gaps; the lines are still the handles that resize them.
   */
  flat?: boolean;
  /**
   * In a window at least this wide (px), the right side's two windows stand side by side as
   * two columns, each as wide as the side, instead of one over the other.
   */
  columnsFrom?: number;
  /**
   * As two columns, the second's width (px): the first keeps the side's own width, the second
   * is this wide. Left out, the two share twice the side's width by the dragged ratio.
   */
  columnsSecond?: number;
  /** The conversation with an agent as the layout words it. */
  conversation?: {
    /** The name of the page a new conversation starts from; "" for none. */
    newTitle: string;
    /** The sentence shown while nothing has been said yet. */
    prompt: string;
    /**
     * The window's title becomes a menu named after the open conversation, holding a new
     * one and the earlier ones; this is its name while none is open.
     */
    titleMenu?: string;
    /**
     * What the layout knows of the work, in plain words, for an agent that carries a
     * conversation on from another; with it, an open conversation's agent is a control
     * that offers to continue with another one.
     */
    context?(): string;
    /** Said, in the UI language, before a conversation is carried on: what stays as it is (a change on trial). */
    carryNote?(): string | undefined;
    /** What an empty composer says, in the UI language; left out, the composer's own words. */
    placeholder?: string;
    /** `false`: no pickers for the machine and the project (the layout has one of each). */
    scope: boolean;
    /** Finished requests fold to one line each, and the older ones to one line together. */
    foldRequests?: boolean;
    /**
     * A turn's work is counted in steps and the turn's time ("4 steps · 0:42"), and while the
     * agent works its finished steps fold into that line, the step at work staying in view.
     */
    foldSteps?: boolean;
    /**
     * An agent's ask is the layout's card (session/AskCard.tsx): who asks, its words quoted, the
     * answers as buttons; a question with several answers to pick, or several questions, keeps
     * the full form.
     */
    askCards?: boolean;
    /**
     * What came of the request sent at `sentMs` (the next one at `untilMs`, null for none
     * yet), said after its line; `open` runs when the line is clicked.
     */
    requestNote?(
      sentMs: number | null,
      untilMs: number | null,
    ): { text: string; kept: boolean; files?: string[]; open?(): void } | undefined;
    /**
     * Drawn under the conversation's last row once its agent is not at work: what came of the
     * latest turn (the layout's card), or nothing.
     */
    turnEnd?: ComponentType<{ task: AgentTask; entries: readonly AgentEntry[] }>;
  };
}

export const useChromeFilter = create<{ filter: ChromeFilter | null }>(() => ({ filter: null }));

/** What came of a conversation's latest turn, as the layout draws it (`conversation.turnEnd`); nothing without one. */
export function ConversationTurnEnd(props: { task: AgentTask; entries: readonly AgentEntry[] }) {
  const turnEnd = useChromeFilter((s) => s.filter?.conversation?.turnEnd);
  return turnEnd ? createElement(turnEnd, props) : null;
}

/** Installs `filter`; the returned function removes it (unless another replaced it). */
export function setChromeFilter(filter: ChromeFilter): () => void {
  useChromeFilter.setState({ filter });
  return () => {
    if (useChromeFilter.getState().filter === filter) useChromeFilter.setState({ filter: null });
  };
}

/**
 * What a folder with no tool window layout saved starts from, in the shape the layout store
 * saves one, when a feature of ours gives it; null, and with no feature always, it starts from
 * the workbench's default.
 */
type FirstLayout = (scope: string) => Record<string, unknown> | null;
let firstLayoutFrom: FirstLayout | null = null;
export const firstLayout: FirstLayout = (scope) => firstLayoutFrom?.(scope) ?? null;
/** Gives folders their first layout; the returned function takes the giving back. */
export function provideFirstLayout(give: FirstLayout): () => void {
  firstLayoutFrom = give;
  return () => {
    if (firstLayoutFrom === give) firstLayoutFrom = null;
  };
}

/**
 * Compact mode as the setting has it, unless the layout is framed. `apply` is kept and runs
 * again when a framed layout comes or goes, so the setting is back in a plain window.
 */
let compactWanted = false;
let applyCompact: ((on: boolean) => void) | null = null;
export function compactUnlessFramed(wanted: boolean, apply: (on: boolean) => void): void {
  compactWanted = wanted;
  applyCompact = apply;
  apply(wanted && useChromeFilter.getState().filter?.framed !== true);
}
useChromeFilter.subscribe((now, before) => {
  const framed = now.filter?.framed === true;
  if (framed !== (before.filter?.framed === true)) applyCompact?.(compactWanted && !framed);
});

/**
 * Whether a first launch opens the workbench's setup wizard (its choice of bundled plugins
 * and its check of command-line tools) before anything else. Coldwave's first launch lands
 * on the start screen instead; the wizard stays reachable where the workbench offers it.
 */
export const FIRST_RUN_SETUP = false;
