/** What is open on the surface besides the game: nothing, until a person asks. */
import { create } from "zustand";

interface SurfaceState {
  /** The list of the game's things, over the picture at the right. */
  list: boolean;
  /** Groups of the list that show their members. */
  expanded: ReadonlySet<string>;
  /** The list of what the game view can do, with its keys. */
  shortcuts: boolean;
}

export const useSurface = create<SurfaceState>(() => ({ list: false, expanded: new Set(), shortcuts: false }));

export function toggleList(open?: boolean) {
  useSurface.setState((s) => ({ list: open ?? !s.list }));
}

export function toggleGroup(key: string, open?: boolean) {
  useSurface.setState((s) => {
    const expanded = new Set(s.expanded);
    if (open ?? !expanded.has(key)) expanded.add(key);
    else expanded.delete(key);
    return { expanded };
  });
}

export function toggleShortcuts(open?: boolean) {
  useSurface.setState((s) => ({ shortcuts: open ?? !s.shortcuts }));
}
