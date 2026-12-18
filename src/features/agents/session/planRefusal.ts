/**
 * A planning agent's steps the engine refused (E0447, "game.seek with step 240 is refused: this
 * hand is planning…"), as agents frame 2 draws a step that did not happen: a red x where the
 * step's kind is, plain words for what was tried ("Could not move the run to step 240"), and the
 * mode that refused it at the right, where a step's place stands; a run of them in a row is one
 * line that counts them, "×3". The engine's sentence names what the command was given (r151);
 * an engine before it names the command alone, and the words then say the act alone.
 */

/** What a refused step tried: the engine's command, and what it was given, as the engine says it. */
export interface Refusal {
  command: string;
  tried: Readonly<Record<string, string>>;
}

/** The parameters the engine names, in the order it names them (its catalogue's TRIED). */
const TRIED = ["step", "steps", "entity", "component", "field", "value", "name", "scene", "slot", "path", "file"];
const KEY = new RegExp(`^(${TRIED.join("|")}) `);
const NEXT = new RegExp(`, (?:${TRIED.join("|")}) `);

/**
 * What a refused step tried, from the engine's sentence; null for any other step. The engine
 * writes a text value as a JSON string (`entity "platform"`), a number or a truth bare; one
 * before that wrote text bare too, read up to the next parameter.
 */
export function planRefusal(output: string | null | undefined): Refusal | null {
  const said = /^E0447: (\S+)( with .*)? is refused: this hand is planning/s.exec(output?.trimStart() ?? "");
  if (!said) return null;
  const tried: Record<string, string> = {};
  let rest = (said[2] ?? "").replace(/^ with /, "");
  while (rest) {
    const key = KEY.exec(rest);
    if (!key) break;
    rest = rest.slice(key[0].length);
    let value: string;
    const quoted = rest.startsWith('"') ? /^"(?:[^"\\]|\\.)*"/.exec(rest) : null;
    if (quoted) {
      value = JSON.parse(quoted[0]) as string;
      rest = rest.slice(quoted[0].length);
    } else {
      const next = NEXT.exec(rest);
      value = next ? rest.slice(0, next.index) : rest;
      rest = next ? rest.slice(next.index) : "";
    }
    tried[key[1]!] = value;
    rest = rest.replace(/^, /, "");
  }
  return { command: said[1]!, tried };
}

/** The file a script's name stands for, as the person knows it ("hero" is hero.luau). */
const scriptFile = (name: string) => (/\.\w+$/.test(name) ? name : `${name}.luau`);

/** What was tried, in the person's words: the act, and what it was done to when the engine says. */
function act(refusal: Refusal, tx: (text: string) => string): string {
  const { command, tried } = refusal;
  if (command === "game.step") return tx("Could not step the game");
  if (command === "game.seek")
    return tried.step !== undefined
      ? tx("Could not move the run to step {step}").replace("{step}", tried.step)
      : tx("Could not move the run");
  if (command === "script.reload")
    return tried.name !== undefined
      ? tx("Could not reload {file}").replace("{file}", scriptFile(tried.name))
      : tx("Could not reload a script");
  if (command.startsWith("world.") && tried.entity !== undefined)
    return tx("Could not change {thing}").replace("{thing}", tried.entity);
  return tx("Could not change the game");
}

/**
 * The line for refused steps in a row: what they tried when it is one thing, else "change the
 * game", and "×N" when more than once, as the timeline counts a thing that came again.
 */
export function refusalWords(refusals: readonly Refusal[], tx: (text: string) => string): string {
  const said = new Set(refusals.map((r) => act(r, tx)));
  const words = said.size === 1 ? [...said][0]! : tx("Could not change the game");
  return refusals.length > 1 ? `${words} ×${refusals.length}` : words;
}

/**
 * For each step of a run, the refusals its line stands for: all of a run of refusals in a row
 * on its first step, none on the steps that run folds away (null for a step not refused).
 */
export function refusalRuns(outputs: readonly (string | null | undefined)[]): (readonly Refusal[] | null)[] {
  const runs: (Refusal[] | null)[] = [];
  let first = -1;
  outputs.forEach((output, i) => {
    const refusal = planRefusal(output);
    if (refusal === null) {
      runs.push(null);
      first = -1;
    } else if (first >= 0) {
      runs[first]!.push(refusal);
      runs.push([]);
    } else {
      first = i;
      runs.push([refusal]);
    }
  });
  return runs;
}
