/**
 * Why the game is behind (rest frame 10): the steps of the last seconds as the engine measured
 * them (`profile.steps` over the counted window, with where each one's time went), cut into
 * the parts a person can act on: each script, physics, and the rest of the step. The median
 * step against the 16.7 ms a step has, the median of each part, the worst steps and each
 * script's share. Every number is the engine's; the editor only takes medians and sums.
 */
import { create } from "zustand";
import { call, commands } from "@/platform/ipc";
import { errorText } from "./model";
import type { StepDetail, StepSpan } from "./stepCost";
import { useStudio } from "./store";

/** One part of a step: a script ("flicker.luau"), physics, or the rest of the step. */
export interface BehindPart {
  name: string;
  kind: "script" | "physics" | "rest";
  /** Its median over the steps read, in ms. */
  ms: number;
}

export interface BehindStep {
  step: number;
  ms: number;
  /** The part most of its time went to, as its row says it. */
  most: string;
}

export interface Behind {
  /** The steps read: the counted window's, as far back as the engine keeps where their time went. */
  from: number;
  to: number;
  count: number;
  /** The median step, in ms. */
  median: number;
  /** The parts, the scripts first by their median, then physics, then the rest. */
  parts: BehindPart[];
  worst: BehindStep[];
  /** Each script's share of the steps' whole time over the window, the largest first. */
  shares: { script: string; share: number }[];
  /** The median time of drawing a step's picture: after the step, and no part of its time. */
  drawing: number;
}

/** The name the rest of a step goes by, as the frame's row says it. */
export const REST = "the rest";
const WORST = 5;
const DRAWS = /^(render|gpu|draw)/;

const median = (values: number[]) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1]!;
};

/** One step cut into its parts: each script's time wherever it ran, physics, and the rest. */
function partsOfStep(ms: number, spans: readonly StepSpan[]): Map<string, { kind: BehindPart["kind"]; ms: number }> {
  const out = new Map<string, { kind: BehindPart["kind"]; ms: number }>();
  let counted = 0;
  for (const span of spans) {
    if (span.name.startsWith("script ")) {
      const script = span.name.slice("script ".length);
      const was = out.get(script)?.ms ?? 0;
      out.set(script, { kind: "script", ms: was + span.ms });
      counted += span.ms;
    } else if (span.name === "physics") {
      out.set("physics", { kind: "physics", ms: (out.get("physics")?.ms ?? 0) + span.ms });
      counted += span.ms;
    }
  }
  out.set(REST, { kind: "rest", ms: Math.max(0, ms - counted) });
  return out;
}

/** The window's steps read as the panel shows them; null when none says where its time went. */
export function behindOf(records: readonly StepDetail[]): Behind | null {
  const measured = records.filter((r) => Array.isArray(r.spans) && !r.replayed);
  if (!measured.length) return null;
  const cut = measured.map((r) => ({ step: r.step, ms: r.ms, parts: partsOfStep(r.ms, r.spans!) }));
  const names = new Map<string, BehindPart["kind"]>();
  for (const s of cut) for (const [name, part] of s.parts) names.set(name, part.kind);
  const order = { script: 0, physics: 1, rest: 2 } as const;
  const parts = [...names]
    .map(([name, kind]) => ({ name, kind, ms: median(cut.map((s) => s.parts.get(name)?.ms ?? 0)) }))
    .sort((a, b) => order[a.kind] - order[b.kind] || b.ms - a.ms || a.name.localeCompare(b.name));
  const worst = [...cut]
    .sort((a, b) => b.ms - a.ms || a.step - b.step)
    .slice(0, WORST)
    .map((s) => ({
      step: s.step,
      ms: s.ms,
      most: [...s.parts].reduce((most, part) => (part[1].ms > most[1].ms ? part : most))[0],
    }));
  const whole = cut.reduce((sum, s) => sum + s.ms, 0);
  const byScript = new Map<string, number>();
  for (const s of cut)
    for (const [name, part] of s.parts)
      if (part.kind === "script") byScript.set(name, (byScript.get(name) ?? 0) + part.ms);
  const shares = [...byScript]
    .map(([script, ms]) => ({ script, share: whole > 0 ? ms / whole : 0 }))
    .sort((a, b) => b.share - a.share || a.script.localeCompare(b.script));
  // The picture is drawn after the step, beside it at the top of the spans (the engine's render
  // and GPU work): no part of the step's time, said apart.
  const drawing = median(
    measured.map((r) =>
      r.spans!.filter((s) => (s.parent ?? null) === null && DRAWS.test(s.name)).reduce((t, s) => t + s.ms, 0),
    ),
  );
  return {
    drawing,
    from: measured[0]!.step,
    to: measured.at(-1)!.step,
    count: measured.length,
    median: median(measured.map((r) => r.ms)),
    parts,
    worst,
    shares,
  };
}

export const useBehind = create<{ behind: Behind | null; problem: string | null }>(() => ({
  behind: null,
  problem: null,
}));

/** The most steps the engine gives the spans of at once (E0413 past it). */
export const SPANS_AT_ONCE = 120;

/** The stretches the steps from `from` to `to` are asked in, none longer than the engine gives at once. */
export function stretches(from: number, to: number, most = SPANS_AT_ONCE): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  for (let start = from; start <= to; start += most) out.push({ from: start, to: Math.min(to, start + most - 1) });
  return out;
}

/** The steps of the last `steps` made, up to where the game stands, read with where their time went. */
export async function readBehind(steps: number): Promise<void> {
  const at = useStudio.getState().step;
  const from = Math.max(1, at - Math.max(1, Math.round(steps)) + 1);
  try {
    // Asked a stretch at a time: the engine gives the spans of so many steps at once.
    const said = await Promise.all(
      stretches(from, at).map(async (part) => {
        const params = { ...part, spans: true, worst: 0 };
        const answer = await call(commands.engineRead("profile.steps", JSON.stringify(params)));
        return (JSON.parse(answer) as { steps: StepDetail[] | null }).steps ?? [];
      }),
    );
    useBehind.setState({ behind: behindOf(said.flat()), problem: null });
  } catch (e) {
    useBehind.setState({ behind: null, problem: errorText(e) });
  }
}
