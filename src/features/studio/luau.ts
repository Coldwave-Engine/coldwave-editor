/**
 * Writing a game's scripts: `.luau` files are coloured as Luau, and the editor knows the
 * engine's API and the game's components from the engine's own reference. It suggests
 * what can be written, says what a name is under the pointer with a link to its page of the
 * reference, shows a call's parameters while its arguments are written, and goes to where the
 * game declares a name: in the file, the project file, a scene, a library, or the file a text
 * names (`luauGo.ts`).
 *
 * There is no language server here: none of this knows the types of the author's values.
 */
import { autocompletion, snippet, type Completion, type CompletionSource } from "@codemirror/autocomplete";
import { LanguageDescription, LanguageSupport, StreamLanguage } from "@codemirror/language";
import { EditorState, StateField, type Extension } from "@codemirror/state";
import { EditorView, keymap, showTooltip, type Tooltip } from "@codemirror/view";
import { OWN_TEMPLATES_KEY } from "@/features/templates/editor";
import {
  activeEditor,
  CONTRIBUTED_DEFINITION,
  CONTRIBUTED_HOVER,
  onEditorEvent,
  registerEditorContribution,
  registerLanguageMode,
  type ContributedDefinition,
  type ContributedHover,
} from "@/editor/api";
import { renderMarkup } from "@/editor/lsp/markdown";
import { currentEngineSettings } from "@/platform/engineSettings";
import { call, commands, onIdeEvent } from "@/platform/ipc";
import { emptyApi, readApi, type LuauApi } from "./luauApi";
import { aboutAt, callAt, suggestionsAt, type CallHelp, type Suggestion } from "./luauAssist";
import { goToDeclaration } from "./luauGo";
import { gameNameAt } from "./luauNames";
import { installReferenceLinks, referenceLine, setReferenceText } from "./luauReference";
import { problemLines } from "./codeProblems";
import { forgetEngineCompletes, withEngine } from "./engineComplete";
import { luauMode } from "./luauMode";
import { projectFolder, relativeTo } from "./model";
import { closeCallHelp } from "./callHelpClose";
import { stoppedLine } from "./pauseLine";
import { heldLine } from "./heldLine";
import { stopInCode } from "./PauseInCode";
import { useStudio } from "./store";

/** The `ui-mode` of `languages/luau.toml`. */
const MODE = "Luau";
const LANGUAGE = "luau";
const READ_DELAY_MS = 300;
/**
 * How long after a key the list is asked for. The editor waits a tenth of a second for a
 * language server's sake; this list is read from memory, so it can be there with the letter.
 */
const LIST_DELAY_MS = 10;

let api: LuauApi = emptyApi();
/** The game `api` has the components of; null while it has the engine's part alone. */
let apiOf: string | null = null;
/** The names each scene's file gives its entities. */
let entitiesOf = new Map<string, string[]>();
let asked = 0;

/** What the editor knows of the engine's API and of the game in front, now. */
export function luauApi(): LuauApi {
  return api;
}

/** Reads the reference again. A game that does not load keeps the components it had. */
export async function readReference(): Promise<void> {
  const { project } = useStudio.getState();
  const mine = ++asked;
  // Another engine, or another game: it is asked again whether it answers completions.
  forgetEngineCompletes();
  if (!project) {
    api = emptyApi();
    apiOf = null;
    entitiesOf = new Map();
    return;
  }
  let reference;
  try {
    reference = await call(commands.engineReference(currentEngineSettings().frostPath || null));
  } catch {
    return;
  }
  if (mine !== asked || useStudio.getState().project !== project) return;
  const { actions, sounds, libraries, scenes } = reference.names;
  entitiesOf = new Map(scenes.map((scene) => [scene.file, scene.entities]));
  const names = { actions, sounds, libraries, scenes: scenes.map((scene) => scene.file), entities: [] };
  if (!reference.game && apiOf === project) {
    // A game that does not load keeps the components it had; its names are read from its files.
    api = { ...api, names };
    return;
  }
  setReferenceText(reference.text);
  api = readApi(reference.types, reference.text, names);
  apiOf = reference.game ? project : null;
}

/**
 * The names `find` finds: those of the game that is running, which has what its scripts
 * spawned too, else those the open scene's file gives.
 */
function entityNames(): string[] {
  const { entities, scene } = useStudio.getState();
  const live = entities.flatMap((entity) => entity.name ?? []);
  if (live.length) return [...new Set(live)].sort();
  return (scene && entitiesOf.get(scene)) || [...entitiesOf.values()][0] || [];
}

const KINDS: Record<Suggestion["kind"], string> = {
  function: "function",
  table: "namespace",
  value: "variable",
  component: "class",
  field: "property",
  ease: "constant",
  name: "variable",
  text: "text",
};

/** A list keeps the order the reference has: the game's own first, fields as declared. */
function option(s: Suggestion, index: number): Completion {
  return {
    // Never below what the editor's own snippets have, so `fi` is `find` before a FIXME.
    boost: Math.max(1, 90 - index),
    label: s.label,
    type: KINDS[s.kind],
    detail: s.detail || undefined,
    typeText: s.type || undefined,
    apply: s.insert ? snippet(s.insert.replace("|", "${}")) : undefined,
    info: s.about
      ? () => {
          const dom = document.createElement("div");
          dom.className = "cm-lsp-completion-doc";
          dom.appendChild(renderMarkup({ kind: "markdown", value: s.about }, LANGUAGE));
          return dom;
        }
      : undefined,
  } as Completion;
}

const complete: CompletionSource = (ctx) => {
  api.names = { ...api.names, entities: entityNames() };
  const found = suggestionsAt(api, ctx.state.sliceDoc(0, ctx.pos), ctx.pos);
  if (!found?.options.length) return null;
  if (!ctx.explicit && found.from === ctx.pos && !found.unasked) return null;
  return { from: found.from, options: found.options.map(option), validFor: found.text ? /^[\w./ -]*$/ : /^\w*$/ };
};

/**
 * The list at a place of the script at `path`: the engine's names of the game inside a
 * string or after `tuning.`, the editor's own reading of the reference after them.
 */
const completeIn =
  (path: string): CompletionSource =>
  async (ctx) =>
    withEngine(path, ctx, await complete(ctx));

/** What the reference says of the name under the pointer, and a link to its page. */
const hover: ContributedHover = (state, pos) => {
  const source = state.doc.toString();
  const about = aboutAt(api, source, pos);
  if (!about) return null;
  const named = gameNameAt(api, source, pos);
  const entry =
    named?.kind === "field"
      ? `${named.part}.${named.name}`
      : named?.kind === "part"
        ? named.name
        : source.slice(about.from, about.to);
  const link = referenceLine(entry);
  return link ? { ...about, markdown: `${about.markdown}\n\n${link}` } : about;
};

/** Go to Declaration (⌘B, ⌘-click) in the script at `path`: where the game declares the name. */
const definitionIn = (path: string): ContributedDefinition =>
  Object.assign(
    (view: EditorView, pos: number) => {
      const name = gameNameAt(api, view.state.doc.toString(), pos);
      if (!name || (name.kind === "local" && name.at === name.from)) return false;
      void goToDeclaration(view, path, name);
      return true;
    },
    { canHandle: (state: EditorState, pos: number) => goesSomewhere(state, pos) },
  );

/** A name the game declares somewhere else than where it stands is offered as a link. */
function goesSomewhere(state: EditorState, pos: number): boolean {
  const name = gameNameAt(api, state.doc.toString(), pos);
  return !!name && !(name.kind === "local" && name.at === name.from);
}

function callTooltip(help: CallHelp): Tooltip {
  return {
    pos: help.at,
    above: true,
    strictSide: false,
    create: () => {
      const dom = document.createElement("div");
      dom.className = "cm-lsp-signature";
      const row = document.createElement("div");
      row.className = "cm-lsp-signature-row";
      row.append(`${help.name}(`);
      help.params.forEach((param, i) => {
        if (i) row.append(", ");
        if (i === help.active) {
          const b = document.createElement("b");
          b.textContent = param;
          row.appendChild(b);
        } else row.append(param);
      });
      row.append(help.returns ? `): ${help.returns}` : ")");
      dom.appendChild(row);
      return { dom };
    },
  };
}

/**
 * The parameters of the engine call being written, above it: shown from the first
 * character typed among its arguments until the caret leaves the call or Escape.
 */
const callHelp = StateField.define<CallHelp | null>({
  create: () => null,
  update(value, tr) {
    if (tr.effects.some((e) => e.is(closeCallHelp))) return null;
    if (!tr.docChanged && !(value && tr.selection)) return value;
    const { main } = tr.state.selection;
    const next = main.empty ? callAt(api, tr.state.sliceDoc(0, main.head), main.head) : null;
    if (!next || (!tr.docChanged && next.name !== value?.name)) return null;
    return value && next.at === value.at && next.active === value.active && next.name === value.name ? value : next;
  },
  provide: (f) => showTooltip.from(f, (help) => (help ? callTooltip(help) : null)),
});

const callHelpKeys = keymap.of([
  {
    key: "Escape",
    run: (view) => {
      if (!view.state.field(callHelp, false)) return false;
      view.dispatch({ effects: closeCallHelp.of(null) });
      return true;
    },
  },
]);

/**
 * What the editor draws for every language and a script file has no use for: the row of
 * buttons under a hover's text (a hover here is two lines with nothing to go back to, open
 * or edit), and the line under the list that names its keys and offers to sort it (the
 * list is short and already in the order that helps).
 */
const plain = EditorView.theme({
  ".cm-lsp-hover [data-lsp-doc='hover'] > div:last-child:not(:first-child)": { display: "none" },
  ".cm-tooltip-autocomplete > .cm-lsp-completion-footer": { display: "none" },
});

function extensions(path: string): Extension {
  const completion = completeIn(path);
  const definition = definitionIn(path);
  return [
    EditorState.languageData.of(() => [
      { openideaCompletion: completion, [CONTRIBUTED_HOVER]: hover, [OWN_TEMPLATES_KEY]: true },
    ]),
    plain,
    EditorState.languageData.of((state, pos) =>
      goesSomewhere(state, pos) ? [{ [CONTRIBUTED_DEFINITION]: definition }] : [],
    ),
    callHelp,
    callHelpKeys,
    autocompletion({ activateOnTypingDelay: LIST_DELAY_MS }),
  ];
}

export function installLuau(): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const soon = () => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void readReference();
    }, READ_DELAY_MS);
  };
  // Components are declared in the project file; a scene or a script declares none.
  const changed = (paths: readonly string[]) => {
    const { project } = useStudio.getState();
    if (!project) return;
    const folder = projectFolder(project);
    const waiting = apiOf !== project;
    if (paths.some((path) => path === project || (waiting && relativeTo(folder, path) !== null))) soon();
  };
  const dispose = [
    registerLanguageMode(
      LanguageDescription.of({
        name: MODE,
        extensions: [LANGUAGE],
        load: () => Promise.resolve(new LanguageSupport(StreamLanguage.define(luauMode))),
      }),
    ),
    registerEditorContribution({
      id: "studio.luau",
      extensions: (ctx) =>
        ctx.language === LANGUAGE && !ctx.virtual && !ctx.readOnly
          ? [extensions(ctx.path), stoppedLine(ctx.path), heldLine(ctx.path), stopInCode, problemLines(ctx.path)]
          : [],
    }),
    onEditorEvent((e) => {
      if (e.type === "docSaved") changed([e.path]);
    }),
    onIdeEvent("fsChanged", (e) => changed([...e.created, ...e.modified, ...e.removed])),
    useStudio.subscribe((s, prev) => {
      if (s.project !== prev.project) void readReference();
    }),
    installReferenceLinks(() => activeEditor()?.view ?? null),
  ];
  void readReference();
  return () => {
    for (const d of dispose) d();
    if (timer !== null) clearTimeout(timer);
    asked++;
  };
}
