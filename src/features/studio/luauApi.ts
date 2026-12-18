/**
 * What a game's scripts can call, read from the two things the engine tool writes: the
 * Luau type definitions (`frost reference --types GAME.toml`), which have every name and
 * type of the API and of this game's components, and the reference page (`frost reference`),
 * whose tables say what each call and each field does. Nothing here knows the API: an
 * engine that adds a function adds it here too. An engine that writes a `---` comment
 * above a declaration has said what it does there, and that is what is shown; the page
 * is for an engine that does not.
 */

/** One row of the reference page about a call: the call as written, and what it does. */
export interface ApiNote {
  call: string;
  does: string;
}

export interface ApiFunction {
  /** `find`, or `physics.ray` for a member of a table. */
  name: string;
  /** Parameters as the definitions write them: `entity: Entity`, `mask: number?`. */
  params: string[];
  /** The type it returns; empty for nothing. */
  returns: string;
  /** What the definitions say it does, in the comment above it. */
  doc: string | null;
  notes: ApiNote[];
}

/** What a library of the game returns: its functions and the tables that hold them. */
export interface ApiLibrary {
  /** The file as the project names it: `kit.luau`. */
  file: string;
  /** By the path inside the library: `approach`, `ease.linear`. */
  functions: Map<string, ApiFunction>;
  /** The members of the library (``) and of each table in it (`ease`). */
  tables: Map<string, string[]>;
}

/** What the project names, which a script writes as text. */
export interface ProjectNames {
  actions: string[];
  sounds: string[];
  libraries: string[];
  scenes: string[];
  /** The names `find` finds in the scene that is open. */
  entities: string[];
}

export const NO_NAMES: ProjectNames = { actions: [], sounds: [], libraries: [], scenes: [], entities: [] };

export interface ApiField {
  name: string;
  /** The Luau type of the value: `number`, `boolean` or `string`. */
  type: string;
  /** From the reference page, for the engine's components: the type and default in its words. */
  kind: string | null;
  initial: string | null;
  meaning: string | null;
}

export interface ApiComponent {
  name: string;
  fields: ApiField[];
  /** Declared by the game's project file, not by the engine. */
  own: boolean;
  /** What it is, in a sentence: from the definitions, or the page's word on one that has no fields. */
  meaning: string | null;
}

export interface LuauApi {
  /** Global functions and the members of the global tables, by full name. */
  functions: Map<string, ApiFunction>;
  /** The global tables (`input`, `physics` ...) and the names of their members. */
  tables: Map<string, string[]>;
  /** What the definitions say of a global table or value. */
  docs: Map<string, string>;
  /** The game's libraries, by file. */
  libraries: Map<string, ApiLibrary>;
  names: ProjectNames;
  /** Globals that are values (`state`), with their type and notes. */
  values: Map<string, { type: string; notes: ApiNote[] }>;
  components: Map<string, ApiComponent>;
  /** The easings a tween takes. */
  eases: string[];
  /** Functions a script defines for the engine to call (`step`, `on_scene`). */
  hooks: Map<string, ApiNote>;
}

export function emptyApi(): LuauApi {
  return {
    functions: new Map(),
    tables: new Map(),
    docs: new Map(),
    libraries: new Map(),
    names: NO_NAMES,
    values: new Map(),
    components: new Map(),
    eases: [],
    hooks: new Map(),
  };
}

/** Splits at commas that are not inside brackets or quotes. */
export function splitTop(text: string, separator = ","): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = "";
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quote) {
      if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'") quote = ch;
    else if ("([{<".includes(ch)) depth++;
    else if (")]}>".includes(ch) && !(ch === ">" && text[i - 1] === "-")) depth--;
    else if (ch === separator && depth === 0) {
      out.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  const last = text.slice(start).trim();
  if (last) out.push(last);
  return out;
}

/** The index of the bracket that closes the one at `open`. */
function closing(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && --depth === 0) return i;
  }
  return -1;
}

/** `(a: number, b: string?) -> boolean` as its parameters and what it returns. */
function functionType(text: string): { params: string[]; returns: string } | null {
  const open = text.indexOf("(");
  if (open < 0) return null;
  const close = closing(text, open);
  if (close < 0) return null;
  const rest = text.slice(close + 1).trim();
  const returns = rest
    .replace(/^(->|:)\s*/, "")
    .replace(/,$/, "")
    .trim();
  return { params: splitTop(text.slice(open + 1, close)), returns: returns === "()" ? "" : returns };
}

function strings(union: string): string[] {
  return [...union.matchAll(/"([^"]*)"/g)].map((m) => m[1]!);
}

const DOC = /^\s*--- ?(.*)$/;

/** `value: any` is `value`, and `...any` is nothing said: a library's types are not known. */
function untyped(f: { params: string[]; returns: string }): { params: string[]; returns: string } {
  return {
    params: f.params.map((p) => p.replace(/\s*:\s*any$/, "")),
    returns: /^(\.\.\.)?any$/.test(f.returns) ? "" : f.returns,
  };
}

/** The members of a library's type from the line after its `{`; returns the line of its `}`. */
function readLibrary(lines: string[], start: number, path: string, library: ApiLibrary): number {
  const members: string[] = [];
  library.tables.set(path, members);
  let doc: string[] = [];
  let i = start;
  for (; i < lines.length && !/^\s*\},?\s*$/.test(lines[i]!); i++) {
    const said = DOC.exec(lines[i]!);
    if (said) {
      doc.push(said[1]!);
      continue;
    }
    const member = /^\s+(\w+): (.*)$/.exec(lines[i]!);
    if (member) {
      const name = path ? `${path}.${member[1]}` : member[1]!;
      const f = member[2]!.startsWith("(") ? functionType(member[2]!) : null;
      if (f) library.functions.set(name, { name, ...untyped(f), doc: doc.join(" ") || null, notes: [] });
      else if (/^\{\s*$/.test(member[2]!)) i = readLibrary(lines, i + 1, name, library);
      if (f || library.tables.has(name)) members.push(member[1]!);
    }
    doc = [];
  }
  return i;
}

function readTypes(types: string, api: LuauApi) {
  const lines = types.split("\n");
  const shapes = new Map<string, string>();
  const libraryTypes = new Map<string, ApiLibrary>();
  /** The comment above each one-line type. */
  const sentences = new Map<string, string>();
  let names: string[] = [];
  let doc: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const said = DOC.exec(line);
    if (said) {
      doc.push(said[1]!);
      continue;
    }
    const above = doc.join(" ") || null;
    doc = [];
    let m: RegExpExecArray | null;
    if ((m = /^declare function (\w+)(\(.*)$/.exec(line))) {
      const f = functionType(m[2]!);
      if (f) api.functions.set(m[1]!, { name: m[1]!, ...f, doc: above, notes: [] });
    } else if ((m = /^declare (\w+): \{\s*$/.exec(line))) {
      const members: string[] = [];
      let inner: string[] = [];
      for (i++; i < lines.length && !lines[i]!.startsWith("}"); i++) {
        const about = DOC.exec(lines[i]!);
        if (about) {
          inner.push(about[1]!);
          continue;
        }
        const member = /^\s+(\w+): (\(.*)$/.exec(lines[i]!);
        const f = member && functionType(member[2]!);
        if (member && f) {
          const name = `${m[1]}.${member[1]}`;
          members.push(member[1]!);
          api.functions.set(name, { name, ...f, doc: inner.join(" ") || null, notes: [] });
        }
        inner = [];
      }
      api.tables.set(m[1]!, members);
      if (above) api.docs.set(m[1]!, above);
    } else if ((m = /^declare (\w+): \((\(.*)\)\s*$/.exec(line))) {
      // A function with one signature a component, or a library: each on its own line
      // after an `&`. The one to show is the one that takes any name.
      const ways = [m[2]!];
      for (let more; (more = /^\s+& \((\(.*)\)\s*$/.exec(lines[i + 1] ?? "")); i++) ways.push(more[1]!);
      const read = ways.flatMap((way) => functionType(way) ?? []);
      const plain = read.find((f) => !f.params.some((p) => p.includes('"'))) ?? read[0];
      if (plain) api.functions.set(m[1]!, { name: m[1]!, ...plain, doc: above, notes: [] });
      for (const f of read) {
        const file = /^\w+: "([^"]+)"$/.exec(f.params[0] ?? "")?.[1];
        const library = file && f.params.length === 1 ? libraryTypes.get(f.returns) : undefined;
        if (library) api.libraries.set(file!, { ...library, file: file! });
      }
    } else if ((m = /^declare (\w+): (.+)$/.exec(line))) {
      api.values.set(m[1]!, { type: m[2]!.trim(), notes: [] });
      if (above) api.docs.set(m[1]!, above);
    } else if ((m = /^export type ComponentName = (.+)$/.exec(line))) names = strings(m[1]!);
    else if ((m = /^export type Ease = (.+)$/.exec(line))) api.eases = strings(m[1]!);
    else if ((m = /^export type (\w+) = \{(.*)\}\s*$/.exec(line))) {
      shapes.set(m[1]!, m[2]!);
      if (above) sentences.set(m[1]!, above);
    } else if ((m = /^export type (\w+) = \{\s*$/.exec(line))) {
      const library: ApiLibrary = { file: "", functions: new Map(), tables: new Map() };
      i = readLibrary(lines, i + 1, "", library);
      libraryTypes.set(m[1]!, library);
    }
  }
  // A comment that is the same for every component but for its name says what a
  // component is, not what this one is: only one written for it is its meaning.
  const shape = (name: string) => sentences.get(name)?.split(name).join("");
  const times = new Map<string, number>();
  for (const name of names) {
    const s = shape(name);
    if (s !== undefined) times.set(s, (times.get(s) ?? 0) + 1);
  }
  for (const name of names) {
    const own = times.get(shape(name) ?? "") === 1 && names.length > 1 ? sentences.get(name)! : null;
    const fields = splitTop(shapes.get(name) ?? "").flatMap((part): ApiField[] => {
      const field = /^(\w+): (.+?)\??$/.exec(part);
      return field ? [{ name: field[1]!, type: field[2]!, kind: null, initial: null, meaning: null }] : [];
    });
    api.components.set(name, { name, fields, own: true, meaning: own });
  }
}

/** The cells of one table row of the page; a `\|` is a bar inside a cell. */
function cells(line: string): string[] {
  const inner = line.replace(/^\|/, "").replace(/\|\s*$/, "");
  const out: string[] = [];
  let cell = "";
  for (let i = 0; i < inner.length; i++) {
    if (inner[i] === "\\" && inner[i + 1] === "|") cell += inner[++i];
    else if (inner[i] === "|") {
      out.push(cell.trim());
      cell = "";
    } else cell += inner[i];
  }
  out.push(cell.trim());
  return out;
}

const unquoted = (cell: string) => cell.replace(/^`(.*)`$/, "$1");

function readPage(page: string, api: LuauApi) {
  let header: string[] = [];
  for (const line of page.split("\n")) {
    if (!line.startsWith("|")) {
      header = [];
      continue;
    }
    const row = cells(line);
    if (!header.length) {
      header = row;
      continue;
    }
    if (row.every((cell) => /^-+$/.test(cell))) continue;
    if (header.length === 2 && header[1] === "Does") readCall(row[0] ?? "", row[1] ?? "", api);
    else if (header[0] === "Component" && row.length >= 5) {
      const component = api.components.get(unquoted(row[0]!));
      if (!component) continue;
      component.own = false;
      const field = component.fields.find((f) => f.name === unquoted(row[1]!));
      if (field) Object.assign(field, { kind: row[2] || null, initial: row[3] || null, meaning: row[4] || null });
      else if (!row[1]) component.meaning = row[4] || null;
    }
  }
}

/** A row about calls: every call written in its first cell gets the row as a note. */
function readCall(first: string, does: string, api: LuauApi) {
  const seen = new Set<string>();
  for (const [, call] of first.matchAll(/`([^`]+)`/g)) {
    const hook = /^function (\w+)\(/.exec(call!);
    const name = hook?.[1] ?? /^[\w.]+/.exec(call!)?.[0];
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const note = { call: call!, does };
    if (hook) api.hooks.set(name, note);
    else if (api.functions.has(name)) api.functions.get(name)!.notes.push(note);
    else if (api.values.has(name)) api.values.get(name)!.notes.push(note);
  }
}

export function readApi(types: string, page: string, names: ProjectNames = NO_NAMES): LuauApi {
  const api = emptyApi();
  api.names = names;
  readTypes(types, api);
  readPage(page, api);
  return api;
}

/** `find(name: string): Entity?` */
export function signature(f: ApiFunction): string {
  return `${f.name}(${f.params.join(", ")})${f.returns ? `: ${f.returns}` : ""}`;
}
