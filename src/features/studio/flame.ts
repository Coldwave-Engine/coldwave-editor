/**
 * The flame graph of a stretch of steps, as the engine's profiler gives it (`profile.flame`):
 * two trees a step, `work` (the scripts' stacks by count of work, the same in every run of a
 * recording, so a comparison has no noise) and `time` (the step's spans in milliseconds). With
 * `against`, each node says what the same place took over the other stretch (`was`). Laid out
 * here as an icicle: the roots at the top, each node as wide as its part of the whole, its
 * children under it, the largest first. An engine without it answers E0412 and is said older.
 */
import { create } from "zustand";
import { call, commands } from "@/platform/ipc";
import { errorText } from "./model";

export type FlameTree = "work" | "time";

export interface FlameNode {
  name: string;
  /** The script's line it was at (FILE:LINE), to open; null for a part of the engine. */
  place: string | null;
  own: number;
  total: number;
  /** Over the stretch compared against; null when nothing is compared. */
  was: number | null;
  parent: number | null;
  /** Work by line inside the node's function (the work tree's), the most first. */
  lines: { at: string; own: number }[];
}

export interface Flame {
  from: number;
  to: number;
  steps: number;
  /** The stretch compared against, when one was. */
  against: { from: number; to: number; steps: number } | null;
  work: FlameNode[];
  time: FlameNode[];
  /** The engine's own sentences. */
  text: string;
}

/** A node placed on the icicle: its row, and where it starts and how wide it is, in fractions of the whole. */
export interface Placed {
  index: number;
  node: FlameNode;
  depth: number;
  x: number;
  width: number;
}

/** How a node changed against the other stretch: by more than a tenth either way, or not. */
export type Change = "more" | "less" | "same" | "new" | null;

type Said = Record<string, unknown>;
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const rec = (v: unknown): Said => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Said) : {});
const list = (v: unknown): Said[] => (Array.isArray(v) ? v.map(rec) : []);
/** FILE:LINE, as the engine names a place in a script. */
const PLACE = /^[^\s:][^:]*:\d+$/;

function nodesOf(said: unknown, tree: FlameTree): FlameNode[] {
  return list(said).map((n) => {
    const name = str(n.name) ?? "";
    // A work node is named by its place; a time node says its place in `at`, when it is in a script.
    const at = str(n.at);
    const place = at && PLACE.test(at) ? at : tree === "work" && PLACE.test(name) ? name : null;
    return {
      name,
      place,
      own: num(n.own) ?? 0,
      total: num(n.total) ?? 0,
      was: num(n.was),
      parent: num(n.parent),
      lines: list(n.lines)
        .flatMap((l) => {
          const lineAt = str(l.at);
          const own = num(l.own);
          return lineAt && own !== null ? [{ at: lineAt, own }] : [];
        })
        .sort((a, b) => b.own - a.own),
    };
  });
}

/** `profile.flame`'s answer; null for one that is not. */
export function flameOf(answer: string): Flame | null {
  let said: Said;
  try {
    said = rec(JSON.parse(answer));
  } catch {
    return null;
  }
  if (typeof said.text !== "string") return null;
  const against = rec(said.against);
  const againstFrom = num(against.from);
  const againstTo = num(against.to);
  return {
    from: num(said.from) ?? 0,
    to: num(said.to) ?? 0,
    steps: num(said.steps) ?? 0,
    against:
      againstFrom !== null && againstTo !== null
        ? { from: againstFrom, to: againstTo, steps: num(against.steps) ?? againstTo - againstFrom + 1 }
        : null,
    work: nodesOf(said.work, "work"),
    time: nodesOf(said.time, "time"),
    text: said.text,
  };
}

/**
 * The icicle: every node at its depth, as wide as its total over the whole tree's, its children
 * under it from its left edge, the largest first. Nodes deeper than `deepest` are left out.
 */
export function icicle(nodes: readonly FlameNode[], deepest = 8): Placed[] {
  const children = new Map<number | null, number[]>();
  nodes.forEach((n, i) => {
    // A parent the engine left out of the kept nodes: the node stands as a root.
    const parent = n.parent !== null && n.parent >= 0 && n.parent < nodes.length ? n.parent : null;
    children.set(parent, [...(children.get(parent) ?? []), i]);
  });
  for (const kids of children.values()) kids.sort((a, b) => nodes[b]!.total - nodes[a]!.total);
  const roots = children.get(null) ?? [];
  const whole = roots.reduce((sum, i) => sum + nodes[i]!.total, 0);
  if (whole <= 0) return [];
  const placed: Placed[] = [];
  const lay = (index: number, depth: number, x: number) => {
    const node = nodes[index]!;
    const width = node.total / whole;
    placed.push({ index, node, depth, x, width });
    if (depth + 1 >= deepest) return;
    let at = x;
    for (const kid of children.get(index) ?? []) {
      lay(kid, depth + 1, at);
      at += nodes[kid]!.total / whole;
    }
  };
  let at = 0;
  for (const root of roots) {
    lay(root, 0, at);
    at += nodes[root]!.total / whole;
  }
  return placed;
}

/** How a node changed against the other stretch. */
export function changeOf(node: FlameNode): Change {
  if (node.was === null) return null;
  if (node.was === 0) return node.total > 0 ? "new" : "same";
  const ratio = node.total / node.was;
  return ratio > 1.1 ? "more" : ratio < 1 / 1.1 ? "less" : "same";
}

/** The steps a flame is asked over: the last `span` up to the step on the rail, and as many before it to compare. */
export function stretchesFor(
  step: number,
  span = 300,
): { from: number; to: number; before: { from: number; to: number } | null } {
  const to = Math.max(1, step);
  const from = Math.max(1, to - span + 1);
  const before = from > span ? { from: from - span, to: from - 1 } : from > 1 ? { from: 1, to: from - 1 } : null;
  return { from, to, before };
}

interface FlameState {
  engine: "unknown" | "answers" | "older";
  flame: Flame | null;
  problem: string | null;
  tree: FlameTree;
  /** Compared against the steps before. */
  comparing: boolean;
  /** The node looked at, by its index in the tree shown. */
  picked: number | null;
}

export const useFlame = create<FlameState>(() => ({
  engine: "unknown",
  flame: null,
  problem: null,
  tree: "work",
  comparing: false,
  picked: null,
}));

let generation = 0;

/** Reads the flame of the steps up to `step`, compared with those before when asked. */
export async function readFlame(step: number): Promise<void> {
  const mine = ++generation;
  const { from, to, before } = stretchesFor(step);
  const params: Record<string, unknown> = { from, to };
  if (useFlame.getState().comparing && before) params.against = before;
  try {
    const answer = await call(commands.engineRead("profile.flame", JSON.stringify(params)));
    if (mine !== generation) return;
    useFlame.setState({ engine: "answers", flame: flameOf(answer), problem: null });
  } catch (e) {
    if (mine !== generation) return;
    const said = errorText(e);
    useFlame.setState(/^E0412/.test(said) ? { engine: "older", flame: null, problem: null } : { problem: said });
  }
}

/** Another game: nothing of the last one's flame is shown. */
export function forgetFlame(): void {
  generation++;
  useFlame.setState({ engine: "unknown", flame: null, problem: null, picked: null });
}
