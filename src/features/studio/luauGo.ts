/**
 * Going from a name in a script to where the game declares it, to every place the game names
 * it, and renaming it at all of them, as the engine reads the game's files (`graph.uses` for a
 * part, a field, a thing, an event, an input action or a tuning number; `project.refs` for a
 * file). A name the script declares is the script's own, read from its text; a member of a
 * library is found in the library's text. The engine has no query for a script's own names or
 * a library's members, and no rename of a name: those are composed here from what it answers.
 */
import type { EditorView } from "@codemirror/view";
import { editorsFor } from "@/editor/api";
import { openPopup } from "@/editor/lsp/popupStore";
import { executeAction } from "@/platform/actions";
import { tx } from "@/platform/i18n";
import { call, commands, type Location, type WorkspaceEdit } from "@/platform/ipc";
import { askUses, goToPlace } from "./gameFile";
import type { LuauApi } from "./luauApi";
import { gameNameAt, localUses, LUAU_NAME, memberIn, type EngineKind, type GameName } from "./luauNames";
import { projectFolder, relativeTo } from "./model";
import { showReference } from "./luauReference";
import { happened } from "./saying";
import { useStudio } from "./store";

/** One place the engine says names a name: its file from the game's folder, line and UTF-16 column from 1. */
export interface Use {
  file: string;
  line: number;
  column: number;
  how: string;
}

/** Every place the game names `name`, as the engine reads its files. */
export async function engineUses(kind: EngineKind, name: string, part?: string): Promise<Use[]> {
  const asked = part ? { kind, name, part } : { kind, name };
  const said = JSON.parse(await call(commands.engineRead("graph.uses", JSON.stringify(asked)))) as { uses?: Use[] };
  return said.uses ?? [];
}

/** The place that declares the name: the project file's line, a scene's, or where an event is sent. */
export function declaring(kind: EngineKind, uses: readonly Use[], here: { file: string; line: number }): Use | null {
  const elsewhere = (u: Use) => u.file !== here.file || u.line !== here.line;
  if (kind === "thing") return uses.find((u) => u.how === "scene") ?? null;
  if (kind === "event") return uses.find((u) => u.how === "send" && elsewhere(u)) ?? null;
  // A part or a field is declared by the project file; one a scene only uses is the engine's own.
  return uses.find((u) => u.how === "project") ?? null;
}

function gameFile(path: string): string | null {
  const { project } = useStudio.getState();
  return project ? relativeTo(projectFolder(project), path) : null;
}

function absolute(file: string): string {
  const { project } = useStudio.getState();
  return `${projectFolder(project!)}/${file}`;
}

/** A file's text: the open editor's, else as it is on disk. */
async function textOf(path: string): Promise<string | null> {
  const open = editorsFor(path)[0];
  if (open) return open.view.state.doc.toString();
  return call(commands.fsReadText(path)).catch(() => null);
}

const say = (key: string, what: string) => happened({ key: `luau:${key}:${Date.now()}`, what });

/** Goes to where the game declares `name`, from the script at `path`. False when nothing is there to go to. */
export async function goToDeclaration(view: EditorView, path: string, name: GameName): Promise<boolean> {
  const here = { file: gameFile(path) ?? "", line: view.state.doc.lineAt(name.from).number };
  switch (name.kind) {
    case "local":
      view.dispatch({ selection: { anchor: name.at }, scrollIntoView: true, userEvent: "select" });
      return true;
    case "file":
      await goToPlace(name.name, 1, 1);
      return true;
    case "member": {
      const text = await textOf(absolute(name.library));
      const at = text === null ? null : memberIn(text, name.path);
      if (text === null || at === null) return false;
      const before = text.slice(0, at).split("\n");
      await goToPlace(name.library, before.length, before.at(-1)!.length + 1);
      return true;
    }
    default: {
      const uses = await engineUses(name.kind, name.name, name.kind === "field" ? name.part : undefined).catch(
        () => [],
      );
      const place = declaring(name.kind, uses, here);
      if (place) {
        await goToPlace(place.file, place.line, place.column);
        return true;
      }
      // The engine's own part or field: what declares it is the reference.
      const entry = name.kind === "field" ? `${name.part}.${name.name}` : name.name;
      return showReference(view, entry);
    }
  }
}

/** The places of `name`, as locations of the editor's files. */
async function placesOf(view: EditorView, path: string, name: GameName): Promise<Location[]> {
  const at = (file: string, line: number, column: number, length: number): Location => ({
    path: absolute(file),
    range: { start: { line: line - 1, col: column - 1 }, end: { line: line - 1, col: column - 1 + length } },
  });
  const inThis = (from: number, to: number): Location => {
    const line = view.state.doc.lineAt(from);
    return {
      path,
      range: {
        start: { line: line.number - 1, col: from - line.from },
        end: { line: line.number - 1, col: to - line.from },
      },
    };
  };
  switch (name.kind) {
    case "local":
      return localUses(view.state.doc.toString(), name.name, name.at).map((u) => inThis(u.from, u.to));
    case "file": {
      const said = await call(commands.engineProjectRefs(name.name));
      return said.refs.map((r) => at(r.path, r.line, r.column, name.name.length));
    }
    case "member": {
      const source = view.state.doc.toString();
      const mine = [...source.matchAll(new RegExp(`\\.${name.path.replace(/\./g, "\\.")}(?!\\w)`, "g"))].map((m) => {
        const end = m.index + m[0].length;
        return inThis(end - name.name.length, end);
      });
      const text = await textOf(absolute(name.library));
      const declared = text === null ? null : memberIn(text, name.path);
      if (text === null || declared === null) return mine;
      const before = text.slice(0, declared).split("\n");
      return [at(name.library, before.length, before.at(-1)!.length + 1, name.name.length), ...mine];
    }
    default: {
      const uses = await engineUses(name.kind, name.name, name.kind === "field" ? name.part : undefined);
      return uses.map((u) => at(u.file, u.line, u.column, name.name.length));
    }
  }
}

/** The name at the caret of a script in front, when there is one. */
function nameAtCaret(api: LuauApi, view: EditorView): GameName | null {
  const head = view.state.selection.main.head;
  const source = view.state.doc.toString();
  return gameNameAt(api, source, head) ?? (head > 0 ? gameNameAt(api, source, head - 1) : null);
}

/**
 * ⌥F7 in a script: every place the game names what the caret is on, on the card that lists where
 * a file is named, each row going to its line. A file's own places are the engine's card as it is.
 */
export async function findGameUses(api: LuauApi, view: EditorView, path: string): Promise<boolean> {
  const name = nameAtCaret(api, view);
  if (!name) {
    say(
      "noName",
      tx(
        "The caret is on no name of the game: a part, a field, a thing, an action, a tuning number, a file or a name of the script",
      ),
    );
    return false;
  }
  if (name.kind === "file") {
    await executeAction("studio.file.named", { path: name.name });
    return true;
  }
  let locations: Location[];
  try {
    locations = await placesOf(view, path, name);
  } catch (e) {
    say("refused", e instanceof Error ? e.message : String(e));
    return false;
  }
  const texts = new Map<string, string[]>();
  // oxlint-disable-next-line no-await-in-loop -- one file read at a time, in order; the loop stops or skips by what each read finds
  for (const at of new Set(locations.map((l) => l.path))) texts.set(at, ((await textOf(at)) ?? "").split("\n"));
  const refs = locations.map((l) => ({
    path: gameFile(l.path) ?? l.path,
    line: l.range.start.line + 1,
    column: l.range.start.col + 1,
    text: (texts.get(l.path)?.[l.range.start.line] ?? "").trim(),
    followed: true,
  }));
  askUses(name.kind === "field" ? `${name.part}.${name.name}` : name.name, refs);
  return true;
}

/** The edits that write `now` over the name at each of `places`, where the text there is the name. */
async function renameEdit(places: readonly Location[], was: string, now: string): Promise<WorkspaceEdit> {
  const byPath = new Map<string, Location[]>();
  for (const place of places) byPath.set(place.path, [...(byPath.get(place.path) ?? []), place]);
  const files: WorkspaceEdit["files"] = [];
  for (const [path, here] of byPath) {
    // oxlint-disable-next-line no-await-in-loop -- one file read at a time, in order; the loop stops or skips by what each read finds
    const lines = (await textOf(path))?.split("\n") ?? [];
    const edits = here
      .filter((p) => lines[p.range.start.line]?.slice(p.range.start.col, p.range.start.col + was.length) === was)
      .map((p) => ({
        range: { start: p.range.start, end: { line: p.range.start.line, col: p.range.start.col + was.length } },
        new_text: now,
      }));
    if (edits.length) files.push({ kind: "edit", path, edits });
  }
  return { files };
}

/** ⇧F6 in a script: renames what the caret is on everywhere the game names it, once the new name is given. */
export async function renameGameName(api: LuauApi, view: EditorView, path: string): Promise<boolean> {
  const name = nameAtCaret(api, view);
  if (!name) {
    say("noName", tx("The caret is on no name of the game to rename"));
    return false;
  }
  // A file is renamed by the engine, which moves it and writes its new path everywhere.
  if (name.kind === "file") {
    await executeAction("studio.file.rename", { path: name.name });
    return true;
  }
  if (name.kind === "part" || name.kind === "field") {
    if (!api.components.get(name.kind === "part" ? name.name : name.part!)?.own) {
      say("engine", tx`${name.name} is the engine's own: only a part the project declares can be renamed`);
      return false;
    }
  }
  const places = await placesOf(view, path, name).catch(() => [] as Location[]);
  const files = new Set(places.map((p) => p.path)).size;
  openPopup({
    kind: "symbolRename",
    title: tx`Rename ${name.name}`,
    initial: name.name,
    note: tx`${places.length} places in ${files} files of the game name it.`,
    themeClasses: view.themeClasses,
    onSubmit: (now) => void renameTo(name, places, now),
  });
  return true;
}

async function renameTo(name: GameName, places: readonly Location[], now: string): Promise<void> {
  if (now === name.name) return;
  // A thing's name is any text; every other name is one a script writes as a name.
  if (name.kind !== "thing" && !LUAU_NAME.test(now)) {
    say("badName", tx`${now} is not a name a script can write: letters, digits and _, not first a digit`);
    return;
  }
  const edit = await renameEdit(places, name.name, now);
  if (!edit.files.length) return;
  await call(commands.applyWorkspaceEdit(edit));
  // Saved together, so the game loads with every file renamed and none half way.
  await executeAction("file.save");
  const count = edit.files.reduce((n, f) => n + (f.kind === "edit" ? f.edits.length : 0), 0);
  say("renamed", tx`${name.name} is ${now} in ${count} places`);
}
