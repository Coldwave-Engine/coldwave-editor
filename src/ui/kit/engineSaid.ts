/**
 * What the engine said, split for a person: its code (`E0413`) and its sentence, so a screen
 * leads with plain words and keeps the engine's own under Details (`Said.tsx`). The plain
 * words are the screen's; when it has none, the sentence stands with its code and the
 * operating system's number (`(os error 2)`) taken off.
 */

export interface EngineSaid {
  /** The engine's code, when the text starts with one. */
  code: string | null;
  /** The engine's sentence, whole, without its code. */
  sentence: string;
}

const CODE = /^\s*(E\d{3,5})\s*[:·-]?\s*/;
const OS_ERROR = /\s*\((?:os error|OS error)\s*\d+\)/g;

/** Splits the engine's text (an error or a message) into its code and its sentence. */
export function engineSaid(text: unknown): EngineSaid {
  const whole = textOf(text).trim();
  const code = CODE.exec(whole);
  return { code: code?.[1] ?? null, sentence: code ? whole.slice(code[0].length) : whole };
}

/** The engine's sentence with no code and no operating system's number: for a screen with no plainer words. */
export function withoutCodes(text: unknown): string {
  return engineSaid(text).sentence.replace(OS_ERROR, "").trim();
}

function textOf(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (e && typeof e === "object" && "message" in e && typeof e.message === "string") return e.message;
  return e == null ? "" : String(e);
}
