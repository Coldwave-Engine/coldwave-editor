/**
 * What Find anything says of a line it found, and draws it with: the thing a scene's line is
 * written for (the table it is under), and a line's words in the inks the frame gives them.
 * A script's line names no thing: the engine runs a game's scripts for the whole game and says
 * of none which things it is for. Nothing here knows the page or the engine.
 */

/** The name of the thing a scene's line is written for: the table over it; null over none. */
export function thingAtLine(scene: string, line: number): string | null {
  const lines = scene.split("\n");
  for (let i = Math.min(line, lines.length) - 1; i >= 0; i--) {
    const head = lines[i]!.trim().match(/^\[([^\].]+)(?:\.[^\]]*)?\]$/);
    if (head) return head[1]!;
  }
  return null;
}

/** A piece of a line: its ink (a word of the language, a name, a number, a comment, a string, a type) and whether the query is there. */
export type Ink = "k" | "a" | "n" | "c" | "s" | "p" | null;
export type Inked = { text: string; ink: Ink; hit: boolean };

const WORDS = new Set(
  "and break continue do else elseif end false for function if in local nil not or repeat return then true type until while".split(
    " ",
  ),
);
const ENGINE = new Set(
  "find get set has each spawn despawn send events tween print input sound music physics save ui frame tuning scene state library math table string".split(
    " ",
  ),
);

/** A line of a script or a scene in pieces, each with its ink; the first place the query is, marked. */
export function inked(line: string, lang: "luau" | "toml", query: string): Inked[] {
  const re =
    lang === "toml"
      ? /(#.*$)|("(?:[^"\\]|\\.)*")|(\d+(?:\.\d+)?)|(^\[[^\]]*\])|([A-Za-z_]\w*)|(\s+)|(.)/g
      : /(--.*$)|("(?:[^"\\]|\\.)*")|(\d+(?:\.\d+)?)|(\0)|([A-Za-z_]\w*)|(\s+)|(.)/g;
  const q = query.trim().toLowerCase();
  const from = q ? line.toLowerCase().indexOf(q) : -1;
  const to = from < 0 ? -1 : from + q.length;
  const out: Inked[] = [];
  const push = (text: string, ink: Ink, hit: boolean) => {
    const last = out.at(-1);
    if (last && last.ink === ink && last.hit === hit) last.text += text;
    else if (text) out.push({ text, ink, hit });
  };
  let prev = "";
  for (let m = re.exec(line); m; m = re.exec(line)) {
    const word = m[0];
    let ink: Ink = null;
    if (m[1]) ink = "c";
    else if (m[2]) ink = "s";
    else if (m[3]) ink = "n";
    else if (m[4]) ink = "k";
    else if (m[5]) {
      if (lang === "toml") ink = word === "true" || word === "false" ? "k" : m.index === 0 ? "a" : null;
      else
        ink = WORDS.has(word)
          ? "k"
          : prev === ":"
            ? "p"
            : (prev !== "." && ENGINE.has(word)) || prev === "function"
              ? "a"
              : null;
    }
    if (!m[6]) prev = word;
    // Cut where the query starts and ends inside this piece.
    const a = m.index;
    const cuts = [0, ...[from - a, to - a].filter((c) => c > 0 && c < word.length), word.length];
    for (let i = 0; i + 1 < cuts.length; i++) {
      const at = a + cuts[i]!;
      push(word.slice(cuts[i], cuts[i + 1]), ink, at >= from && at < to);
    }
  }
  return out;
}
