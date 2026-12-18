/**
 * What the editor says about a place in a game script from the engine's own reference
 * (`luauApi`): what can be written there, what the name under the pointer is, which
 * parameter of a call is being written, and where a name of the file was declared. It
 * reads the text, not the types: it knows the engine's API and the game's components,
 * and nothing about the types of the author's own values.
 */
import { tx } from "@/platform/i18n";
import {
  signature,
  type ApiComponent,
  type ApiField,
  type ApiFunction,
  type ApiLibrary,
  type LuauApi,
  type ProjectNames,
} from "./luauApi";

/** An open bracket the place is inside. */
export interface Frame {
  kind: "call" | "table" | "other";
  /** A call: what is called, `physics.ray`. */
  callee: string;
  /** A table: the key it is the value of (`Sprite` in `Sprite = {`), or empty. */
  key: string;
  /** Where the bracket is. */
  at: number;
  /** How many commas came before the place: the argument or element being written. */
  index: number;
  /** The arguments so far that are one text each, by their index. */
  texts: (string | null)[];
  /** A table: the key of the element being written, once its `=` is there. */
  assigned: string | null;
  /** The bracket holds a function's parameters. */
  params: boolean;
}

export interface Place {
  frames: Frame[];
  /** The text the place is inside, from after its quote. */
  text: { from: number; value: string } | null;
  /** The place is inside a comment. */
  comment: boolean;
  /** The name being written, with its dots: `physics.ra`. */
  word: { from: number; value: string } | null;
  /** The word before the name being written, when there is one: `function`, `local`. */
  after: string;
  /** The name being written is a new one: a local, a parameter. */
  naming: boolean;
  /** The names the place can see, each where the block it is in, or one around it, declares it. */
  names: Map<string, Declared>;
  /** The locals that hold a library: `local kit = library("kit.luau")`. */
  libraries: Map<string, string>;
}

interface Declared {
  at: number;
  kind: "function" | "variable";
}

/** A block: a function's body, a loop's, a branch's. What it declares ends with it. */
interface Scope {
  names: Map<string, Declared>;
  /** A `for` opened it before its `do`. */
  awaitsDo: boolean;
}

const HOLDS_LIBRARY = /^[ \t]*local\s+(\w+)\s*=\s*library\(\s*["']([^"'\n]+)["']\s*\)/gm;
/** A token after which a value is written, so an `if` there is a value too and has no `end`. */
const VALUE_NEXT = new Set("= ( , { [ + - * / % ^ . < > ~ #".split(" "));
const VALUE_WORD = /^(return|and|or|not)$/;

const NAME = /[A-Za-z_][A-Za-z0-9_]*/y;
const NOT_CALLED = /^(function|if|elseif|while|and|or|not|return|in|until|then|do|else|local|end)$/;

/** A long bracket (`[[`, `[==[`) at `i`: where its text ends, -1 when that is not before `end`. */
function longBracket(text: string, i: number, end: number): number | null {
  const open = /\[(=*)\[/y;
  open.lastIndex = i;
  const m = open.exec(text);
  if (!m) return null;
  const close = text.indexOf(`]${m[1]}]`, i + m[0].length);
  return close < 0 || close + m[0].length > end ? -1 : close + m[0].length;
}

/** The name at `i` with its dots (`physics.ray`); a colon joins too, where it is a method's. */
function wordEnd(source: string, i: number, methods: boolean): number {
  NAME.lastIndex = i;
  let end = i + NAME.exec(source)![0].length;
  for (;;) {
    const joint = source[end];
    if (joint !== "." && !(joint === ":" && methods)) return end;
    NAME.lastIndex = end + 1;
    const next = NAME.exec(source);
    if (!next) return joint === "." ? end + 1 : end;
    end += 1 + next[0].length;
  }
}

/** Reads `source` up to `pos` and says where that is. */
export function placeAt(source: string, pos: number): Place {
  const frames: Frame[] = [];
  const scopes: Scope[] = [{ names: new Map(), awaitsDo: false }];
  const place: Place = {
    frames,
    text: null,
    comment: false,
    word: null,
    after: "",
    naming: false,
    names: new Map(),
    libraries: new Map(),
  };
  /** The `if`s that are values and not yet at their `else`: the block depth of each, and whether its `then` came. */
  const values: { depth: number; then: boolean }[] = [];
  const declare = (name: string, at: number, kind: Declared["kind"]) =>
    scopes[scopes.length - 1]!.names.set(name, { at, kind });
  const open = (awaitsDo = false) => scopes.push({ names: new Map(), awaitsDo });
  const close = () => {
    if (scopes.length > 1) scopes.pop();
  };
  const done = () => {
    for (const scope of scopes) for (const [name, declared] of scope.names) place.names.set(name, declared);
    for (const [, name, file] of source.slice(0, pos).matchAll(HOLDS_LIBRARY))
      if (place.names.has(name!)) place.libraries.set(name!, file!);
    return place;
  };
  /** The token before: a name, a text, or the character. */
  let last = "";
  let lastName = "";
  /** What the names that come now are: new locals, a function's name, or nothing new. */
  let declaring: "names" | "function" | null = null;
  /** Inside a type written after a colon, where names are types. */
  let typing = false;
  const top = () => frames[frames.length - 1];
  const spoil = () => {
    const frame = top();
    if (frame) frame.texts[frame.index] = null;
  };
  let i = 0;
  while (i < pos) {
    const ch = source[i]!;
    if (ch === "-" && source[i + 1] === "-") {
      const long = source[i + 2] === "[" ? longBracket(source, i + 2, pos) : null;
      const eol = source.indexOf("\n", i);
      const end = long === null ? (eol < 0 || eol >= pos ? -1 : eol) : long;
      if (end < 0) {
        place.comment = true;
        return done();
      }
      i = end;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      let j = i + 1;
      while (j < pos && source[j] !== ch && source[j] !== "\n") j += source[j] === "\\" ? 2 : 1;
      if (j >= pos) {
        place.text = { from: i + 1, value: source.slice(i + 1, pos) };
        return done();
      }
      const frame = top();
      if (frame) frame.texts[frame.index] = frame.texts[frame.index] === undefined ? source.slice(i + 1, j) : null;
      last = "text";
      i = j + 1;
      continue;
    }
    const long = ch === "[" ? longBracket(source, i, pos) : null;
    if (long !== null) {
      if (long < 0) {
        place.text = { from: pos, value: "" };
        return done();
      }
      spoil();
      last = "text";
      i = long;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const inParams = top()?.params === true;
      const end = wordEnd(source, i, !declaring && !inParams && !typing);
      const word = source.slice(i, end);
      if (end >= pos) {
        place.word = { from: i, value: source.slice(i, pos) };
        place.after = last === "name" ? lastName : "";
        place.naming = !typing && (declaring !== null || inParams);
        return done();
      }
      const value = values.at(-1)?.depth === scopes.length ? values.at(-1) : undefined;
      if (word === "local") declaring = "names";
      else if (word === "for") {
        open(true);
        declaring = "names";
      } else if (word === "function") declaring = "function";
      else if (word === "in") declaring = null;
      else if (word === "do") {
        declaring = null;
        const scope = scopes[scopes.length - 1]!;
        if (scope.awaitsDo) scope.awaitsDo = false;
        else open();
      } else if (word === "repeat") open();
      else if (word === "if") {
        const before = last === "name" ? lastName : last;
        const after = last === "name" ? VALUE_WORD.test(lastName) : VALUE_NEXT.has(last);
        if (after || (value && /^(then|else)$/.test(before))) values.push({ depth: scopes.length, then: false });
      } else if (word === "then") {
        if (value && !value.then) value.then = true;
        else open();
      } else if (word === "elseif") {
        if (value) value.then = false;
        else close();
      } else if (word === "else") {
        if (value) values.pop();
        else {
          close();
          open();
        }
      } else if (word === "end" || word === "until") {
        while (values.length && values.at(-1)!.depth >= scopes.length) values.pop();
        close();
      } else if (typing) {
        // A type's name declares nothing.
      } else if (declaring === "function") {
        if (!/[.:]/.test(word)) declare(word, i, "function");
      } else if (declaring === "names" || inParams) declare(word, i, "variable");
      spoil();
      lastName = word;
      last = "name";
      i = end;
      continue;
    }
    if (ch === "(" || ch === "{" || ch === "[") {
      const parent = top();
      const params = ch === "(" && declaring === "function";
      const call = ch === "(" && !params && last === "name" && !NOT_CALLED.test(lastName);
      // A function's parameters are its body's.
      if (params) open();
      spoil();
      frames.push({
        kind: call ? "call" : ch === "{" ? "table" : "other",
        callee: call ? lastName : "",
        key: (ch === "{" && parent?.kind === "table" && parent.assigned) || "",
        at: i,
        index: 0,
        texts: [],
        assigned: null,
        params,
      });
      declaring = null;
      typing = false;
    } else if (ch === ")" || ch === "}" || ch === "]") {
      frames.pop();
      typing = false;
    } else if (ch === "," || (ch === ";" && top()?.kind === "table")) {
      const frame = top();
      if (frame) {
        frame.index++;
        frame.assigned = null;
      }
      typing = false;
    } else if (ch === "=" && source[i + 1] !== "=" && !"<>~=".includes(source[i - 1] ?? "")) {
      const frame = top();
      if (frame?.kind === "table" && last === "name") frame.assigned = lastName;
      else spoil();
      declaring = null;
      typing = false;
    } else if (ch === ":" && (declaring === "names" || top()?.params)) typing = true;
    else if (ch === "\n") {
      if (declaring === "names") declaring = null;
      if (!top()?.params) typing = false;
    } else if (!/\s/.test(ch)) spoil();
    if (!/\s/.test(ch)) last = ch;
    i++;
  }
  place.after = last === "name" ? lastName : "";
  place.naming = !typing && (declaring !== null || top()?.params === true);
  return done();
}

/** The library a name with dots starts in (`kit.ease.linear`), and the path inside it (`ease.linear`). */
export function inLibrary(api: LuauApi, place: Place, name: string): { library: ApiLibrary; path: string } | null {
  const dot = name.indexOf(".");
  const file = place.libraries.get(dot < 0 ? name : name.slice(0, dot));
  const library = file === undefined ? undefined : api.libraries.get(file);
  return library ? { library, path: dot < 0 ? "" : name.slice(dot + 1) } : null;
}

/** What `name` calls at this place: the engine's function, or one of a library the file holds. */
export function called(api: LuauApi, place: Place, name: string): ApiFunction | null {
  const held = inLibrary(api, place, name);
  if (held) {
    const f = held.library.functions.get(held.path);
    return f ? { ...f, name } : null;
  }
  return place.names.has(name.split(".")[0]!) ? null : (api.functions.get(name) ?? null);
}

/**
 * The arguments that are a name of the project: the call, then the parameter. The
 * definitions type them all as `string`, so this is the one list here that knows the API.
 */
const NAMED = new Map<string, keyof ProjectNames>([
  ["input.get action", "actions"],
  ["input.held action", "actions"],
  ["sound.play name", "sounds"],
  ["music.play name", "sounds"],
  ["scene.load name", "scenes"],
  ["library name", "libraries"],
  ["find name", "entities"],
]);

/** The parameter a call's argument `index` fills: the last one when it takes any number. */
export function parameter(f: ApiFunction, index: number): { name: string; type: string } | null {
  const text = f.params[index] ?? (f.params.at(-1)?.startsWith("...") ? f.params.at(-1) : undefined);
  const m = text ? /^([\w.]+)\s*:\s*(.+)$/.exec(text) : null;
  return m ? { name: m[1]!, type: m[2]! } : null;
}

/** The component an argument of `frame` names: the one given for the parameter called `component`. */
function namedComponent(api: LuauApi, f: ApiFunction, frame: Frame): ApiComponent | null {
  const at = f.params.findIndex((p) => /^component\s*:/.test(p));
  const name = at < 0 ? null : frame.texts[at];
  return (name && api.components.get(name)) || null;
}

/** What a text at this place names: components, a component's fields, easings. */
export type Wanted =
  | { kind: "components"; given: string[] }
  | { kind: "fields"; component: ApiComponent; numbers: boolean }
  | { kind: "eases" }
  | { kind: "names"; names: string[]; list: keyof ProjectNames }
  | null;

export function wantedText(api: LuauApi, place: Place): Wanted {
  const frame = place.frames.at(-1);
  if (!frame) return null;
  if (frame.kind === "table") return frame.assigned === "ease" ? { kind: "eases" } : null;
  const f = called(api, place, frame.callee);
  const param = f && parameter(f, frame.index);
  if (!f || !param) return null;
  const named = NAMED.get(`${f.name} ${param.name}`);
  if (named) return { kind: "names", names: api.names[named], list: named };
  if (param.name === "component" || /\bComponentName\b/.test(param.type))
    return { kind: "components", given: frame.texts.filter((t): t is string => typeof t === "string") };
  if (param.name === "field") {
    const component = namedComponent(api, f, frame);
    // A tween moves a number.
    return component ? { kind: "fields", component, numbers: f.params.some((p) => /^to\s*:\s*number/.test(p)) } : null;
  }
  return null;
}

/** Whether the innermost table is what `spawn` takes: its keys are components. */
function partsTable(
  api: LuauApi,
  place: Place,
): { depth: "parts" | "component"; component: ApiComponent | null } | null {
  const frames = place.frames;
  const table = frames.at(-1);
  if (table?.kind !== "table") return null;
  const takesParts = (call: Frame | undefined) => {
    const f = call?.kind === "call" ? called(api, place, call.callee) : null;
    return !!f && /\bParts\b/.test(parameter(f, call!.index)?.type ?? "");
  };
  if (takesParts(frames.at(-2))) return { depth: "parts", component: null };
  const outer = frames.at(-2);
  if (outer?.kind === "table" && takesParts(frames.at(-3)) && api.components.has(table.key))
    return { depth: "component", component: api.components.get(table.key)! };
  return null;
}

export interface Suggestion {
  label: string;
  kind: "function" | "table" | "value" | "component" | "field" | "ease" | "name" | "text";
  /** Written after the name in the list: a function's parameters. */
  detail: string;
  /** Written at the right of the row: what it is or gives. */
  type: string;
  /** What the reference page says, as Markdown. */
  about: string;
  /** What is typed in when it is chosen, `|` where the caret goes; the label when left out. */
  insert?: string;
}

export interface Suggestions {
  from: number;
  options: Suggestion[];
  /** The list is worth showing before a letter is typed: after a quote or a dot. */
  unasked: boolean;
  /** The options are texts, which a `/` or a `.` is part of. */
  text: boolean;
}

function fieldType(field: ApiField): string {
  return field.kind ?? field.type;
}

function aboutField(component: ApiComponent, field: ApiField): string {
  const head = `\`${component.name}.${field.name}\`: ${fieldType(field)}${field.initial ? ` = ${field.initial}` : ""}`;
  return field.meaning ? `${head}\n\n${field.meaning}` : head;
}

/**
 * Two lines at most: what it is, then its fields by name. A field says the rest itself.
 * Where neither the engine nor the game says what it is, its name stands in.
 */
function aboutComponent(component: ApiComponent): string {
  const fields = component.fields.map((f) => `\`${f.name}\``).join(", ");
  const said = component.meaning ? brief(component.meaning) : component.own ? tx("A component of this game") : null;
  return [said ?? `\`${component.name}\``, fields].filter(Boolean).join("\n\n");
}

/** About two lines of what a comment says: its first sentence, and those after it that still fit. */
const BRIEF = 200;
function brief(doc: string): string {
  const sentences = doc.match(/.+?[.:!?](?=\s|$)\s*|.+$/g) ?? [doc];
  let said = "";
  for (const sentence of sentences) {
    if (said && said.length + sentence.length > BRIEF) break;
    said += sentence;
  }
  return said.trim();
}

/** The parameters, and the reference's sentence for the plain call: other ways to call it are on the page. */
function aboutFunction(f: ApiFunction): string {
  return [`\`\`\`luau\n${signature(f)}\n\`\`\``, f.doc ? brief(f.doc) : f.notes[0]?.does].filter(Boolean).join("\n\n");
}

function functionOption(f: ApiFunction, label: string): Suggestion {
  return {
    label,
    kind: "function",
    detail: `(${f.params.join(", ")})`,
    type: f.returns,
    about: aboutFunction(f),
    insert: f.params.length ? `${label}(|)` : `${label}()`,
  };
}

/** The game's own components, then the engine's. */
function components(api: LuauApi): ApiComponent[] {
  const all = [...api.components.values()];
  return [...all.filter((c) => c.own), ...all.filter((c) => !c.own)];
}

function componentOption(component: ApiComponent): Suggestion {
  return {
    label: component.name,
    kind: "component",
    detail: "",
    type: component.own ? tx("this game") : "",
    about: aboutComponent(component),
  };
}

function fieldOption(component: ApiComponent, field: ApiField): Suggestion {
  return { label: field.name, kind: "field", detail: "", type: fieldType(field), about: aboutField(component, field) };
}

/** The one key of what `spawn` takes that is no component: the entity's name. */
const ENTITY_NAME: ApiField = { name: "name", type: "string", kind: null, initial: null, meaning: null };

/** What can be written at `pos`; null where the reference has nothing to say. */
export function suggestionsAt(api: LuauApi, source: string, pos: number): Suggestions | null {
  const place = placeAt(source, pos);
  if (place.comment) return null;
  if (place.text) {
    const wanted = wantedText(api, place);
    if (!wanted || !(wanted.kind === "names" ? /^[\w./ -]*$/ : /^\w*$/).test(place.text.value)) return null;
    const from = place.text.from;
    const texts = { from, unasked: true, text: true };
    if (wanted.kind === "names") {
      if (!wanted.names.length) return null;
      const options = wanted.names.map((label): Suggestion => ({
        label,
        kind: "text",
        detail: "",
        type: "",
        about: "",
      }));
      return { ...texts, options };
    }
    if (wanted.kind === "components") {
      const options = components(api)
        .filter((c) => !wanted.given.includes(c.name))
        .map(componentOption);
      return { ...texts, options };
    }
    if (wanted.kind === "eases") {
      const options = api.eases.map((label): Suggestion => ({ label, kind: "ease", detail: "", type: "", about: "" }));
      return { ...texts, options };
    }
    const fields = wanted.component.fields.filter((f) => !wanted.numbers || f.type === "number");
    return { ...texts, options: fields.map((f) => fieldOption(wanted.component, f)) };
  }
  const word = place.word ?? { from: pos, value: "" };
  if (word.value.includes(":")) return null;
  const dot = word.value.lastIndexOf(".");
  if (dot >= 0) {
    const table = word.value.slice(0, dot);
    const from = word.from + dot + 1;
    const held = inLibrary(api, place, table);
    if (held) {
      const origin = tx`from ${held.library.file}`;
      const options = (held.library.tables.get(held.path) ?? []).map((m): Suggestion => {
        const f = held.library.functions.get(held.path ? `${held.path}.${m}` : m);
        // Where it is from is said once, beside the list, not on every row.
        if (!f) return { label: m, kind: "table", detail: "", type: "", about: origin };
        const option = functionOption(f, m);
        return { ...option, about: `${option.about}\n\n${origin}` };
      });
      return { from, options, unasked: true, text: false };
    }
    const members = place.names.has(table) ? undefined : api.tables.get(table);
    if (!members) return null;
    return {
      from,
      options: members.map((m) => functionOption(api.functions.get(`${table}.${m}`)!, m)),
      unasked: true,
      text: false,
    };
  }
  const parts = partsTable(api, place);
  if (parts && !place.frames.at(-1)!.assigned) {
    if (parts.depth === "component")
      return {
        from: word.from,
        options: parts.component!.fields.map((f) => ({ ...fieldOption(parts.component!, f), insert: `${f.name} = ` })),
        unasked: false,
        text: false,
      };
    const name: Suggestion = {
      label: ENTITY_NAME.name,
      kind: "field",
      detail: "",
      type: ENTITY_NAME.type,
      about: "",
      insert: `${ENTITY_NAME.name} = "|"`,
    };
    const keys = components(api).map((c) => ({
      ...componentOption(c),
      insert: c.fields.length ? `${c.name} = { | }` : `${c.name} = {}`,
    }));
    return { from: word.from, options: [name, ...keys], unasked: false, text: false };
  }
  if (place.after === "function") {
    const hooks = [...api.hooks].filter(([name]) => !place.names.has(name));
    return hooks.length
      ? {
          from: word.from,
          unasked: false,
          text: false,
          options: hooks.map(([name, note]) => ({
            label: name,
            kind: "function",
            detail: note.call.slice(note.call.indexOf("(")),
            type: "",
            about: note.does,
            insert: `${note.call.replace(/^function /, "")}\n\t|\nend`,
          })),
        }
      : null;
  }
  if (place.naming || !word.value) return null;
  const options: Suggestion[] = [];
  for (const [name, at] of place.names)
    options.push({ label: name, kind: at.kind === "function" ? "function" : "name", detail: "", type: "", about: "" });
  for (const f of api.functions.values())
    if (!f.name.includes(".") && !place.names.has(f.name)) options.push(functionOption(f, f.name));
  for (const [name, members] of api.tables)
    if (!place.names.has(name))
      options.push({ label: name, kind: "table", detail: "", type: "", about: aboutTable(api, name, members) });
  for (const [name, value] of api.values)
    if (!place.names.has(name))
      options.push({
        label: name,
        kind: "value",
        detail: "",
        type: "",
        about: aboutValue(api, name, value.notes),
      });
  return { from: word.from, options, unasked: false, text: false };
}

/** What it is for, when the definitions say, then what it has. */
function aboutTable(api: LuauApi, name: string, members: readonly string[]): string {
  const has = members.map((m) => `\`${name}.${m}\``).join(", ");
  return [api.docs.get(name), has].filter(Boolean).join("\n\n");
}

function aboutValue(api: LuauApi, name: string, notes: readonly { does: string }[]): string {
  return api.docs.get(name) ?? notes.map((n) => n.does).join("\n\n");
}

export interface About {
  from: number;
  to: number;
  markdown: string;
}

/** What the reference says about the name or the text at `pos`. */
export function aboutAt(api: LuauApi, source: string, pos: number): About | null {
  const wordAt = /[\w.]*$/.exec(source.slice(Math.max(0, pos - 80), pos))![0].length;
  let from = pos - wordAt;
  let to = pos;
  while (to < source.length && /\w/.test(source[to]!)) to++;
  if (from === to) return null;
  // The whole word, to the end of the part the pointer is on.
  const place = placeAt(source, from);
  if (place.comment) return null;
  if (place.text) {
    from = Math.max(from, place.text.from);
    const value = source.slice(from, to);
    const wanted = wantedText(api, { ...place, text: { from, value: "" } });
    if (wanted?.kind === "components") {
      const component = api.components.get(value);
      return component ? { from, to, markdown: aboutComponent(component) } : null;
    }
    if (wanted?.kind === "fields") {
      const field = wanted.component.fields.find((f) => f.name === value);
      return field ? { from, to, markdown: aboutField(wanted.component, field) } : null;
    }
    return null;
  }
  if (/[.:]\s*$/.test(source.slice(Math.max(0, from - 8), from))) return null;
  const word = source.slice(from, to);
  const f = called(api, place, word);
  if (f) return { from, to, markdown: aboutFunction(f) };
  const held = inLibrary(api, place, word);
  const inside = held?.path ? held.library.tables.get(held.path) : undefined;
  if (inside) return { from, to, markdown: inside.map((m) => `\`${word}.${m}\``).join(", ") };
  if (place.names.has(word.split(".")[0]!)) return null;
  const members = api.tables.get(word);
  if (members) return { from, to, markdown: aboutTable(api, word, members) };
  const value = api.values.get(word);
  const said = value ? aboutValue(api, word, value.notes) : "";
  if (said) return { from, to, markdown: said };
  const hook = api.hooks.get(word);
  if (hook) return { from, to, markdown: `\`\`\`luau\n${hook.call}\n\`\`\`\n\n${hook.does}` };
  const parts = partsTable(api, place);
  if (parts?.depth === "parts" && api.components.has(word))
    return { from, to, markdown: aboutComponent(api.components.get(word)!) };
  const field = parts?.component?.fields.find((x) => x.name === word);
  return field ? { from, to, markdown: aboutField(parts!.component!, field) } : null;
}

export interface CallHelp {
  /** Where the call's bracket is. */
  at: number;
  name: string;
  params: string[];
  returns: string;
  /** The parameter being written; -1 past the last. */
  active: number;
}

/** The engine call whose arguments `pos` is in, and which one. */
export function callAt(api: LuauApi, source: string, pos: number): CallHelp | null {
  const place = placeAt(source, pos);
  if (place.comment) return null;
  for (let i = place.frames.length - 1; i >= 0; i--) {
    const frame = place.frames[i]!;
    if (frame.kind !== "call") continue;
    const f = called(api, place, frame.callee);
    if (!f) return null;
    const rest = f.params.at(-1)?.startsWith("...") ?? false;
    const active = frame.index < f.params.length ? frame.index : rest ? f.params.length - 1 : -1;
    return { at: frame.at, name: f.name, params: f.params, returns: f.returns, active };
  }
  return null;
}

/** Where the name at `pos` was declared in this file, when it was. */
export function declarationAt(source: string, pos: number): number | null {
  let to = pos;
  while (to < source.length && /\w/.test(source[to]!)) to++;
  let from = pos;
  while (from > 0 && /\w/.test(source[from - 1]!)) from--;
  if (from === to || /[.:]\s*$/.test(source.slice(Math.max(0, from - 8), from))) return null;
  const place = placeAt(source, from);
  if (place.comment || place.text) return null;
  const found = place.names.get(source.slice(from, to));
  return found && found.at !== from ? found.at : null;
}
