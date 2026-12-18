/**
 * The engine's levers for a faster game (`optimize.levers`: ranked by how much of the median
 * frame what each lowers takes, each with how to pull it and whether it can change a picture)
 * and its verdict on one copy's change (`optimize.try {copy}`: the same game, every shot as it
 * was, and faster beyond the noise, or a quality trade, or rejected). The verdict is the only
 * word on a change, whoever made it: the person by hand or the agent. An engine without them
 * answers E0412 and is said older.
 */
import { create } from "zustand";
import { call, commands } from "@/platform/ipc";
import { errorText } from "./model";

export interface Lever {
  name: string;
  /** How to pull it, in the engine's words: what to change in which file. */
  how: string;
  /** Why it ranks here: what of the frame it lowers. */
  why: string;
  /** "same": it cannot change a picture; "trade": it may, a quality trade for the owner. */
  picture: "same" | "trade" | null;
  /** Its share of the median frame, 0 to 1. */
  score: number | null;
}

export type VerdictWord = "accepted" | "trade" | "rejected";

export interface Verdict {
  copy: string;
  verdict: VerdictWord;
  why: string;
  /** The engine's whole sentence. */
  text: string;
  /** The change's test: whether it plays the same game, and the line it says. */
  passes: boolean | null;
  testLine: string | null;
  /** The copy's time against the game's, step for step: the median ratio, and whether the world was the same throughout. */
  ratio: number | null;
  timed: string | null;
  identical: boolean | null;
}

type Said = Record<string, unknown>;
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const rec = (v: unknown): Said => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Said) : {});
const parse = (answer: string): Said => {
  try {
    return rec(JSON.parse(answer));
  } catch {
    return {};
  }
};

/** `optimize.levers`' answer, the highest first, as the engine ranks them. */
export function leversOf(answer: string): Lever[] {
  const said = parse(answer).levers;
  return (Array.isArray(said) ? said.map(rec) : []).flatMap((l) => {
    const name = str(l.name);
    if (!name) return [];
    return [
      {
        name,
        how: str(l.how) ?? "",
        why: str(l.why) ?? "",
        picture: l.picture === "trade" || l.picture === "same" ? l.picture : null,
        score: num(l.score),
      } satisfies Lever,
    ];
  });
}

/** `optimize.try`'s answer for `copy`; null for one with no verdict. */
export function verdictOf(copy: string, answer: string): Verdict | null {
  const said = parse(answer);
  const verdict = str(said.verdict);
  if (verdict !== "accepted" && verdict !== "trade" && verdict !== "rejected") return null;
  const test = rec(said.test);
  const ab = rec(said.ab);
  return {
    copy,
    verdict,
    why: str(said.why) ?? "",
    text: str(said.text) ?? "",
    passes: typeof test.passes === "boolean" ? test.passes : null,
    testLine: str(test.line),
    ratio: num(rec(ab.timed).ratio),
    timed: str(rec(ab.timed).verdict),
    identical: typeof ab.identical === "boolean" ? ab.identical : null,
  };
}

interface OptimizeState {
  engine: "unknown" | "answers" | "older";
  levers: Lever[];
  /** The last verdict on each copy, by its name; a string: the engine's refusal of the try. */
  verdicts: Record<string, Verdict | string>;
  /** The copy being tried now. */
  trying: string | null;
}

export const useOptimize = create<OptimizeState>(() => ({ engine: "unknown", levers: [], verdicts: {}, trying: null }));

const read = (method: string, params: object = {}) => call(commands.engineRead(method, JSON.stringify(params)));

/** Reads the levers again. */
export async function readLevers(): Promise<void> {
  try {
    const levers = leversOf(await read("optimize.levers"));
    useOptimize.setState({ engine: "answers", levers });
  } catch (e) {
    if (/^E0412/.test(errorText(e))) useOptimize.setState({ engine: "older", levers: [] });
  }
}

/** A verdict came, from a try of the person's or the agent's: it is shown on its copy. */
export function noteVerdict(copy: string, answer: string): Verdict | null {
  const verdict = verdictOf(copy, answer);
  if (verdict) useOptimize.setState((s) => ({ verdicts: { ...s.verdicts, [copy]: verdict } }));
  return verdict;
}

/** Holds a copy's change to the game (`optimize.try {copy}`): its verdict, or the engine's refusal, on the copy. */
export async function tryCopy(copy: string): Promise<void> {
  useOptimize.setState({ trying: copy });
  try {
    noteVerdict(copy, await read("optimize.try", { copy }));
  } catch (e) {
    useOptimize.setState((s) => ({ verdicts: { ...s.verdicts, [copy]: errorText(e) } }));
  } finally {
    useOptimize.setState({ trying: null });
  }
}

/** Another game: nothing of the last one's levers or verdicts is shown. */
export function forgetOptimize(): void {
  useOptimize.setState({ engine: "unknown", levers: [], verdicts: {}, trying: null });
}
