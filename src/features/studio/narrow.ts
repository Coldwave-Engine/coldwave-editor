/**
 * The window fits its own width, as the frame draws it: under 1180 the left column folds to a
 * rail whose panes slide over the picture; under 1040 the inspector and the conversation share
 * one pane. The picture, the transport and the composer never fold. In the Game layout only.
 */
import { create } from "zustand";
import { setContext } from "@/platform/context";
import { toolWindowService } from "@/workbench/contributions";
import { setToolWindowSize, useToolWindowLayout } from "@/workbench/toolwindows/store";
import { useStudioLayout } from "./layout";
import { INSPECTOR_WINDOW, SCENE_WINDOW } from "./model";
import "./Narrow.css";

/** Under this window width the left column is a rail. */
export const RAIL_UNDER = 1180;
/** Under this the inspector and the conversation share one pane. */
export const SHARED_UNDER = 1040;

export type Fly = "things" | "layers" | "assets";

export function narrowFor(width: number): { rail: boolean; shared: boolean } {
  return { rail: width < RAIL_UNDER, shared: width < SHARED_UNDER };
}

/** Under this width of the picture's column its tools fold to the one in hand, and words leave the foot. */
export const TIGHT_UNDER = 700;

interface Narrow {
  rail: boolean;
  shared: boolean;
  /** The picture's column is under 700 wide. */
  tight: boolean;
  /** The left column's view slid over the picture from the rail; null when none is. */
  fly: Fly | null;
  /** In the shared pane: the inspector, or the conversation. */
  tab: "inspector" | "conv";
}

export const useNarrow = create<Narrow>(() => ({ rail: false, shared: false, tight: false, fly: null, tab: "conv" }));

/** The shared pane shows the inspector or the conversation. */
export function sharedTab(tab: "inspector" | "conv") {
  if (!useNarrow.getState().shared) return;
  useNarrow.setState({ tab });
  // The inspector's own window is what the pane shows; the column's style puts it between the
  // conversation's head and its composer (Narrow.css).
  if (tab === "inspector") toolWindowService().show(INSPECTOR_WINDOW, false);
  else toolWindowService().hide(INSPECTOR_WINDOW);
}

/** Show the scene: under 1180 the left column is the rail, and its Things slide out over the picture. */
export function showScene() {
  if (useNarrow.getState().rail) flyOut("things");
  else toolWindowService().show(SCENE_WINDOW, true);
}

/** Show the inspector: under 1040 it is the shared pane's Inspector tab (D10), not a column of its own. */
export function showInspector() {
  if (useNarrow.getState().shared) sharedTab("inspector");
  else toolWindowService().show(INSPECTOR_WINDOW, true);
}

/** True while a view of the left column is slid out over the picture. */
export const FLOWN_CONTEXT = "studio.flown";

/** The root says how the window is folded, for what is drawn outside the game's surface (the bar, the column). */
function mark() {
  const { rail, shared, tight, tab, fly } = useNarrow.getState();
  setContext(FLOWN_CONTEXT, fly !== null);
  const root = document.documentElement;
  root.toggleAttribute("data-studio-rail", rail);
  root.toggleAttribute("data-studio-tight", tight);
  if (shared) root.setAttribute("data-studio-shared", tab);
  else root.removeAttribute("data-studio-shared");
}

/** The column's width while its two panes share one. */
export const SHARED_WIDTH = 300;
/** Under this window width (make frame 10, the frame's own layouts stop at 760) the shared pane is narrower. */
export const SMALL_UNDER = 760;
/** The shared pane's width there: make frame 10's 264 (36 + 400 + 264 = 700). */
export const SMALL_WIDTH = 264;

/** The shared pane's width at a window `width`. */
export const sharedWidth = (width: number) => (width < SMALL_UNDER ? SMALL_WIDTH : SHARED_WIDTH);

/**
 * The rail's width: it stands inside the centre's box, beside the picture's column. 36 and the 1
 * the frame's window has as its edge, so the column folds at the widths the frame's does.
 */
export const RAIL_WIDTH = 37;

/** The picture's column is this wide now (the surface without the rail). */
export function pictureColumn(width: number) {
  const tight = width > 0 && width < TIGHT_UNDER;
  if (useNarrow.getState().tight !== tight) useNarrow.setState({ tight });
}

/** Slides the left column's view over the picture, or puts it away when it is the one out. */
export function flyOut(view: Fly | null) {
  const { rail, fly } = useNarrow.getState();
  if (!rail) return;
  useNarrow.setState({ fly: view === fly ? null : view });
}

/**
 * Watches the window's width in the Game layout: folding to the rail hides the left column's
 * window (and shows it again when the window is wide again, unless it was hidden by hand).
 */
export function installNarrow(): () => void {
  let folded = false;
  // The inspector's window and the column's width, as they were before the pane was shared.
  let sharedFrom: { inspector: boolean; width: number } | null = null;
  // The shared pane's width as last set: it changes as the window crosses 760.
  let sharedAt = 0;
  const apply = () => {
    const studio = useStudioLayout.getState().layout === "studio";
    const { rail, shared } = studio ? narrowFor(window.innerWidth) : { rail: false, shared: false };
    const was = useNarrow.getState();
    if (rail !== was.rail || shared !== was.shared) useNarrow.setState({ rail, shared, fly: rail ? was.fly : null });
    const shown = Object.values(useToolWindowLayout.getState().visible).includes(SCENE_WINDOW);
    if (rail && shown) {
      folded = true;
      toolWindowService().hide(SCENE_WINDOW);
    } else if (!rail && folded) {
      folded = false;
      toolWindowService().show(SCENE_WINDOW, false);
    }
    const layout = useToolWindowLayout.getState();
    if (shared && !sharedFrom) {
      sharedFrom = {
        inspector: Object.values(layout.visible).includes(INSPECTOR_WINDOW),
        width: layout.sizes.right ?? 340,
      };
      if (sharedFrom.inspector) toolWindowService().hide(INSPECTOR_WINDOW);
    } else if (!shared && sharedFrom) {
      const was = sharedFrom;
      sharedFrom = null;
      sharedAt = 0;
      setToolWindowSize("right", was.width);
      if (was.inspector) toolWindowService().show(INSPECTOR_WINDOW, false);
      useNarrow.setState({ tab: "conv" });
    }
    if (shared && sharedAt !== sharedWidth(window.innerWidth)) {
      sharedAt = sharedWidth(window.innerWidth);
      setToolWindowSize("right", sharedAt);
    }
  };
  apply();
  mark();
  const unmark = useNarrow.subscribe(mark);
  window.addEventListener("resize", apply);
  const off = useStudioLayout.subscribe((s, was) => s.layout !== was.layout && apply());
  return () => {
    window.removeEventListener("resize", apply);
    off();
    unmark();
    useNarrow.setState({ rail: false, shared: false, tight: false, fly: null, tab: "conv" });
    mark();
  };
}
