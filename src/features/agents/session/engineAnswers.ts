/**
 * The engine's answers that a game's conversation draws as cards, read from what the tool
 * answered: `change.prove` (a change and its proof: how the run ends before and after, every
 * part it did not say, a verdict and the calls to make next), `profile.summary` (what bounds
 * the frame and the largest costs) and `optimize.try` (the engine's verdict on a faster copy:
 * accepted, a trade, or rejected). Only what the engine answered is shown; nothing is worked
 * out here that the answer does not say.
 */

/** A call the engine says to make next: its MCP tool and arguments, or a step outside the protocol. */
export interface NextCall {
  tool: string | null;
  args: Record<string, unknown> | null;
  why: string;
}

/** One row of how a run ends, where the two runs differ. */
export interface Ending {
  what: string;
  thing: string | null;
  was: string;
  now: string;
}

export interface Proof {
  kind: "prove";
  passes: boolean;
  line: string;
  /** The test's own sentence: the first difference, or that it holds. */
  test: string;
  ending: Ending[];
  /** Parts it differs in that the change did not say, with the step each first differs at. */
  differs: { part: string; first: number | null }[];
  expect: { expect: string; holds: boolean; now: string | null }[];
  /** Both runs were played to their end beside each other; not when nothing differed, or a test failed first. */
  played: boolean;
  whyNoEnding: string | null;
  steps: number | null;
  next: NextCall[];
  /** The copy the change was played from, when the answer names it (a `copy_land` next). */
  copy: string | null;
  /** The engine's signature on the verdict, once verdicts are signed. */
  signed: string | null;
}

export interface Summary {
  kind: "summary";
  text: string;
  bound: string | null;
  frames: number;
  median: number | null;
  p99: number | null;
  top: { name: string; ms: number; share: number; at: string | null }[];
  spikes: number;
  gpuUnavailable: string | null;
}

export interface Verdict {
  kind: "optimize";
  verdict: "accepted" | "trade" | "rejected";
  why: string;
  test: string;
  identical: boolean | null;
  /** The median of the per-step time ratio, copy over game: under 1 is faster. */
  ratio: number | null;
  /** What the engine makes of that ratio: "faster", "slower", "within_noise". */
  timed: string | null;
  work: [number, number] | null;
  copy: string | null;
  signed: string | null;
  /** The answer as the engine gave it, for the Profiler's verdict card. */
  answer: Record<string, unknown>;
}

export type EngineAnswer = Proof | Summary | Verdict;

/** The tools whose answers are cards. */
export const ANSWER_TOOLS = new Set(["change_prove", "profile_summary", "optimize_try"]);

type Json = Record<string, unknown>;
const obj = (v: unknown): Json | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Json) : null;
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
/** A value as the engine wrote it, in one short piece. */
export const shown = (v: unknown): string =>
  v === null || v === undefined ? "none" : typeof v === "string" ? v : JSON.stringify(v);

/** The answer's JSON from the tool's text: as it came, or inside a fence or other words around it. */
export function answerJson(output: string | null): Json | null {
  if (!output) return null;
  const start = output.indexOf("{");
  const end = output.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return obj(JSON.parse(output.slice(start, end + 1)));
  } catch {
    return null;
  }
}

function nextCalls(v: unknown): NextCall[] {
  return arr(v)
    .map(obj)
    .filter((n): n is Json => n !== null)
    .map((n) => ({ tool: str(n.tool), args: obj(n.args), why: str(n.why) ?? "" }));
}

const signature = (a: Json): string | null => str(a.signed) ?? str(a.signature) ?? null;

export function readProof(a: Json): Proof | null {
  if (typeof a.passes !== "boolean" || typeof a.line !== "string") return null;
  const next = nextCalls(a.next);
  const land = next.find((n) => n.tool === "copy_land");
  return {
    kind: "prove",
    passes: a.passes,
    line: a.line,
    test: str(obj(a.test)?.line) ?? "",
    ending: arr(a.outcome)
      .map(obj)
      .filter((r): r is Json => r !== null)
      .map((r) => ({
        what: str(r.what) ?? "",
        thing: str(r.thing) ?? str(r.script),
        was: shown(r.was),
        now: shown(r.now),
      })),
    differs: arr(a.differs_all)
      .map(obj)
      .filter((d): d is Json => d !== null)
      .map((d) => ({ part: str(d.part) ?? shown(d.part), first: num(d.first) })),
    expect: arr(a.expect)
      .map(obj)
      .filter((e): e is Json => e !== null)
      .map((e) => ({ expect: str(e.expect) ?? "", holds: e.holds === true, now: e.now == null ? null : shown(e.now) })),
    played: Array.isArray(a.outcome),
    whyNoEnding: str(a.why_no_outcome),
    steps: num(a.steps),
    next,
    copy: str(land?.args?.copy),
    signed: signature(a),
  };
}

export function readSummary(a: Json): Summary | null {
  if (typeof a.text !== "string" || !("bound" in a)) return null;
  const frame = obj(a.frame);
  return {
    kind: "summary",
    text: a.text,
    bound: str(a.bound),
    frames: num(a.frames) ?? 0,
    median: num(frame?.median_ms),
    p99: num(frame?.p99_ms),
    top: arr(a.top)
      .map(obj)
      .filter((t): t is Json => t !== null)
      .map((t) => ({ name: str(t.name) ?? "", ms: num(t.ms) ?? 0, share: num(t.share) ?? 0, at: str(t.at) })),
    spikes: num(a.spikes) ?? 0,
    gpuUnavailable: str(a.gpu_unavailable),
  };
}

export function readVerdict(a: Json): Verdict | null {
  const verdict = a.verdict;
  if (verdict !== "accepted" && verdict !== "trade" && verdict !== "rejected") return null;
  const ab = obj(a.ab);
  const work = arr(ab?.work);
  const text = str(a.text) ?? "";
  return {
    kind: "optimize",
    verdict,
    why: str(a.why) ?? "",
    test: str(obj(a.test)?.line) ?? "",
    identical: typeof ab?.identical === "boolean" ? ab.identical : null,
    ratio: num(obj(ab?.timed)?.ratio),
    timed: str(obj(ab?.timed)?.verdict),
    work:
      work.length === 2 && num(work[0]) !== null && num(work[1]) !== null
        ? [work[0] as number, work[1] as number]
        : null,
    // The time's sentence names the copy it played: "copy NAME is faster".
    copy: /\bcopy (\S+) is\b/.exec(text)?.[1] ?? null,
    signed: signature(a),
    answer: a,
  };
}

/** The card for a call of the engine's `tool` that answered `output`; null when it is not one. */
export function engineAnswer(tool: string, output: string | null): EngineAnswer | null {
  if (!ANSWER_TOOLS.has(tool)) return null;
  const a = answerJson(output);
  if (!a) return null;
  if (tool === "change_prove") return readProof(a);
  if (tool === "profile_summary") return readSummary(a);
  return readVerdict(a);
}

/** A next call as a person reads it on its button. */
export function nextLabel(n: NextCall, tx: (text: string) => string): string {
  switch (n.tool) {
    case "change_prove":
      return tx("Prove it again, every part said");
    case "blame_value":
      return tx("Who wrote the first difference");
    case "copy_land":
      return tx("Land");
    case "game_try":
      return tx("Play it until the goal");
    case "input_history":
      return tx("Keep the input as the recording");
    case "change_test":
      return tx("Test it again");
    default:
      return n.tool ?? "";
  }
}

/** A next call as the person's ask: words, and the thing and the moment it is about as tags. */
export interface NextAsk {
  words: string;
  thing?: string;
  step?: number;
}

/**
 * What a next call asks the agent, in a person's words (the engine's call stays the agent's to
 * make: it reads the same answer): "Find who wrote walker.Transform.y at step 212", with the
 * thing and the moment as tags.
 */
export function nextAsk(n: NextCall, tx: (strings: TemplateStringsArray, ...values: unknown[]) => string): NextAsk {
  const a = n.args ?? {};
  const step = typeof a.step === "number" ? a.step : undefined;
  if (n.tool === "blame_value") {
    const thing = str(a.entity) ?? undefined;
    const field = [a.entity, a.component, a.field].filter((p) => typeof p === "string").join(".");
    return {
      words: step === undefined ? tx`Find who wrote ${field}` : tx`Find who wrote ${field} at step ${step}`,
      thing,
      step,
    };
  }
  if (n.tool === "change_prove") {
    const says = arr(a.says).filter((x): x is string => typeof x === "string");
    const expect = arr(a.expect)
      .map(obj)
      .filter((e): e is Json => e !== null)
      .map((e) => `${shown(e.field ?? e.state)} ${shown(e.value)}`);
    const parts = says.length
      ? tx`Prove it again, saying every part it changes: ${says.join(", ")}`
      : tx`Prove it again`;
    return { words: expect.length ? `${parts}. ${tx`It must still end with ${expect.join(", ")}`}.` : `${parts}.` };
  }
  if (n.tool === "game_try") return { words: tx`Play it until the goal, as the engine says: ${n.why}`, step };
  if (n.tool === "input_history") return { words: tx`Keep the input that reached it as the recording`, step };
  if (n.tool === "change_test") return { words: tx`Test it again` };
  return { words: tx`Next, as the engine says: ${n.why}`, step };
}
