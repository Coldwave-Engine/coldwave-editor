/**
 * Which marks on the rail are written out. Every change keeps its mark; a label is words,
 * and words side by side run into each other. So one label shows, that of the mark
 * nearest the moment on screen; the others show when pointed at. Marks too close to tell
 * apart are one cluster: its latest mark speaks for it and says how many more it stands for.
 */

export interface RailMark {
  key: string;
  step: number;
  label: string;
}

export interface MarkPlan {
  /** The latest mark of its cluster: the one that is pointed at and labelled. */
  lead: boolean;
  /** How many other marks its cluster holds (on the lead only). */
  more: number;
  /** The labels of the whole cluster, oldest first (on the lead only). */
  all: string[];
  /** The one label written out without being pointed at. */
  near: boolean;
  /** Where the label hangs so it stays on the rail. */
  hang: "start" | "middle" | "end";
}

/** Marks closer than this share of the rail are one cluster: about six pixels of a wide rail. */
export const CLUSTER_SHARE = 0.006;
/** A label this close to an end of the rail hangs inwards. */
const EDGE_SHARE = 0.12;

/** `marks` in the order they happened; `end` is the rail's length in steps, `now` the moment on screen. */
export function planMarks(marks: readonly RailMark[], end: number, now: number): Map<string, MarkPlan> {
  const plan = new Map<string, MarkPlan>();
  const sorted = marks
    .map((mark, order) => ({ mark, order }))
    .sort((a, b) => a.mark.step - b.mark.step || a.order - b.order);
  const reach = Math.max(1, end) * CLUSTER_SHARE;
  const clusters: (typeof sorted)[] = [];
  for (const entry of sorted) {
    const last = clusters.at(-1);
    // Against the cluster's first mark, so a long run of close marks does not become one.
    if (last && entry.mark.step - last[0]!.mark.step <= reach) last.push(entry);
    else clusters.push([entry]);
  }
  let nearest: { key: string; far: number; step: number } | null = null;
  for (const cluster of clusters) {
    const lead = cluster.reduce((a, b) => (b.order > a.order ? b : a));
    const share = lead.mark.step / Math.max(1, end);
    for (const { mark } of cluster) {
      const leads = mark === lead.mark;
      plan.set(mark.key, {
        lead: leads,
        more: leads ? cluster.length - 1 : 0,
        all: leads ? [...cluster].sort((a, b) => a.order - b.order).map((entry) => entry.mark.label) : [],
        near: false,
        hang: share < EDGE_SHARE ? "start" : share > 1 - EDGE_SHARE ? "end" : "middle",
      });
    }
    const far = Math.abs(lead.mark.step - now);
    // Of two as near, the later one: what was just done is at the moment on screen.
    if (!nearest || far < nearest.far || (far === nearest.far && lead.mark.step >= nearest.step)) {
      nearest = { key: lead.mark.key, far, step: lead.mark.step };
    }
  }
  if (nearest) plan.get(nearest.key)!.near = true;
  return plan;
}
