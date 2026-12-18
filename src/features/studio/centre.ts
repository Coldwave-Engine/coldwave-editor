/**
 * How wide the window's centre column is (the picture's, or the code's): the frame shortens
 * what the title bar says by it. Under 700 the search in the title bar is its mark and its key
 * alone (frame.css `.vx-nar`, set when the centre column is under 700).
 */
import { useEffect, useState } from "react";
import tool from "@/workbench/toolwindows/ToolWindows.module.css";
import { RAIL_WIDTH, useNarrow } from "./narrow";

/** Under this many pixels across, the centre column is narrow. */
export const NARROW_CENTRE = 700;

/** Whether the centre column is narrower than NARROW_CENTRE; false while it is not laid out. */
export function useNarrowCentre(): boolean {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    let watched: Element | null = null;
    const measure = () => {
      const centre = document.querySelector(`.${tool.editorIsland}`);
      const across = centre && !(centre as HTMLElement).hidden ? centre.getBoundingClientRect().width : 0;
      // The rail stands inside the centre's box: the column is what is beside it, as the picture's is.
      const width = across - (useNarrow.getState().rail ? RAIL_WIDTH : 0);
      setNarrow(across > 0 && width < NARROW_CENTRE);
      if (centre !== watched && typeof ResizeObserver === "function") {
        sizes.disconnect();
        if (centre) sizes.observe(centre);
        watched = centre;
      }
    };
    const sizes = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null!;
    measure();
    // The window's width moves the centre column too, and the island may be made after the bar.
    window.addEventListener("resize", measure);
    // The rail comes and goes with the window's width, a moment after the window's own resize.
    const unrail = useNarrow.subscribe((now, was) => now.rail !== was.rail && measure());
    const late = setTimeout(measure, 0);
    return () => {
      unrail();
      sizes?.disconnect();
      window.removeEventListener("resize", measure);
      clearTimeout(late);
    };
  }, []);
  return narrow;
}
