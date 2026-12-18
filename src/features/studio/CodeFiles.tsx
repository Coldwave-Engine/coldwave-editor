/**
 * Code's first column in a game: the game's files by what they are, as the frame's Code draws
 * them (code.html), not a tree of folders. The project file first and alone, then Scenes,
 * Scripts, Libraries, Art, Sounds and Tests, each a kind of the Things tree's (KindTree) with
 * its count. A row's menu (a right press, or the menu key) renames its file, says where the game
 * names it, and removes it from the game; F2 renames. The files are the library's (maker's useLibrary, the one list the Assets views
 * read too); nothing of the engine's own, the exports or the editor's scratches is among them.
 * Its head is the Things column's: the Files and Changed tabs (what is on trial), the count and
 * the + menu; the Find field under it. A file opens in the editor with a double press or Enter.
 * A scene says its things at its right; the tests say how many pass, a count like any other,
 * with a green check after it when all do and a red cross when one does not. The file in front
 * in the editor is the picked row; a file the last check found something in says how many, in
 * the caution's colour (the failure's when one is an error); a file on trial carries the mark
 * of a hand that is not the person's and, at its right, by how many lines it differs from the
 * kept one ("+2 −1", the host's count, in place of what the row says at rest); a picture or a
 * sound on trial has no lines to count. A script an agent's hand loaded again last (the engine
 * lists the hands' changes) names that agent before its lines, in the agent's colour, as the
 * frame's "ball.luau  Claude +2 −1"; of any other file nothing says who changed it.
 */
import { useEffect, useMemo, useState } from "react";
import { create } from "zustand";
import clsx from "clsx";
import { useTx } from "@/platform/i18n";
import { Icon, type IconName } from "@/ui/kit/Icon";
import { useEditorStatus } from "@/editor/core/controller";
import { editorService } from "@/workbench/contributions";
import { useOwnToolWindowHeader } from "@/workbench/toolwindows/ToolWindows";
import kit from "@/ui/kit/Kit.module.css";
import { AddButton } from "./AddButton";
import own from "./CodeFiles.module.css";
import { FileTouches } from "./FileTouches";
import { FindField } from "./FindField";
import { askNewName, fileMenu } from "./FileMenu";
import { useGameTest } from "./gameTest";
import { onFilesStep, useTrial } from "./trial";
import { countsWords } from "./trialDiff";
import { useAgents } from "@/features/agents/store";
import { changeBy } from "./changeBy";
import { useHandWrites } from "./hands";
import { useParty } from "./party";
import { useTrialFiles } from "./trialFiles";
import type { FileKind } from "./gameFiles";
import { KindGroup } from "./KindTree";
import { loadLibrary, useLibrary } from "./library";
import { projectFolder, relativeTo } from "./model";
import { useStudio } from "./store";
import { viewKindOf } from "./viewer";
import { executeAction } from "@/platform/actions";
import studio from "./Studio.module.css";
import styles from "./Surface.module.css";

/** The column's kinds in the frame's order: a kind of the library's, or several under one name. */
const COLUMN: readonly { id: string; label: string; mark: IconName; kinds: readonly FileKind[] }[] = [
  { id: "scenes", label: "Scenes", mark: "scene", kinds: ["scene"] },
  { id: "scripts", label: "Scripts", mark: "script", kinds: ["script"] },
  { id: "libraries", label: "Libraries", mark: "layers", kinds: ["library"] },
  { id: "art", label: "Art", mark: "image", kinds: ["picture", "sheet", "tileset", "font"] },
  { id: "sounds", label: "Sounds", mark: "sound", kinds: ["sound"] },
  { id: "tests", label: "Tests", mark: "okc", kinds: ["test"] },
];
/** The mark of a file by its kind, as its group's; the plain file's for the project file and what fits none. */
const markOf = (kind: FileKind | null | undefined): IconName =>
  (kind && COLUMN.find((one) => one.kinds.includes(kind))?.mark) || "file";

/** Last, what fits no kind: the column hides none of the game's files. */
const OTHER = { id: "other", label: "Other", mark: "more" as IconName, kinds: [] as readonly FileKind[] };

/**
 * Which kinds are open and which file is picked: kept here, not in the column, so the column
 * docked and the narrow window's rail flying it out are one list, and folding loses nothing.
 */
export const useCodeFiles = create<{ open: ReadonlySet<string>; picked: string | null; view: "files" | "changed" }>(
  () => ({ open: new Set(["scenes", "scripts"]), picked: null, view: "files" }),
);

/** A file the editor shows as text at one press: a script, a scene, the project file. */
const isText = (path: string) => /\.(luau|toml|cs)$/.test(path);

/** How many things a scene's text writes: its tables, `[name]`, not a thing's parts `[name.Part]`. */
export function thingsIn(text: string): number {
  return [...text.matchAll(/^\s*\[([^\].]+)\]\s*$/gm)].length;
}

export function CodeFiles() {
  const tx = useTx();
  useOwnToolWindowHeader(true);
  const project = useStudio((s) => s.project);
  const phase = useStudio((s) => s.phase);
  const scene = useStudio((s) => s.scene);
  const files = useLibrary((s) => s.files);
  const kinds = useLibrary((s) => s.codeKinds);
  const texts = useLibrary((s) => s.texts);
  const changes = useTrial((s) => s.changes);
  const counts = useTrialFiles((s) => s.counts);
  const hands = useParty((s) => s.hands);
  const writes = useHandWrites((s) => s.writes);
  const talks = useAgents((s) => s.entries);
  const check = useStudio((s) => s.check);
  const front = useEditorStatus((s) => s.status?.path ?? null);
  const tested = useGameTest((s) => s.result);
  const open = useCodeFiles((s) => s.open);
  const picked = useCodeFiles((s) => s.picked);
  const view = useCodeFiles((s) => s.view);
  const [query, setQuery] = useState("");
  // What the engine says the game's scenes and scripts are: when it changes (a script or a scene
  // added, taken back by undo, added again), the folder has changed with it.
  const named = useStudio((s) => (s.info ? [...s.info.scripts, "", ...(s.info.scenes ?? [])].join("\n") : null));
  // The folder is read when the column comes up (it may have changed while it was away), and
  // again whenever the game's own lists change.
  useEffect(() => {
    if (project) void loadLibrary();
  }, [project, named]);
  // A file removed and put back by undo: the folder is read again.
  useEffect(() => onFilesStep(() => void loadLibrary()), []);
  const words = query.trim().toLowerCase();
  const shown = useMemo(
    () => (files ?? []).filter((f) => !words || f.path.toLowerCase().includes(words)),
    [files, words],
  );
  if (!project || !files) return null;
  const root = projectFolder(project);
  // The file in front in the editor is the row picked; with none, the last row pressed.
  const inFront = front === null ? null : relativeTo(root, front);
  const chosen = inFront !== null && files.some((f) => f.path === inFront) ? inFront : picked;
  const found = (path: string) => check.filter((p) => p.file === `${root}/${path}`);
  const onTrial = (path: string) => changes.find((c) => c.path === path);
  // A file that is not text opens in the viewer, with the files of the list for its arrows; never as its bytes.
  const viewable = shown.map((f) => f.path).filter((p) => viewKindOf(p) !== null);
  const openFile = (path: string, quick = false) =>
    viewKindOf(path)
      ? void executeAction("studio.assets.open", { path, list: viewable, quick })
      : void editorService().openFile(`${root}/${path}`, { focus: true });
  const setPicked = (path: string) => useCodeFiles.setState({ picked: path });
  const toggle = (id: string) => {
    const next = new Set(useCodeFiles.getState().open);
    if (!next.delete(id)) next.add(id);
    useCodeFiles.setState({ open: next });
  };
  const row = (path: string, label: string, mark: IconName, deep: boolean, right?: string) => {
    const problems = found(path);
    const errors = problems.filter((p) => p.error).length;
    const trial = onTrial(path);
    const count = errors > 0 ? errors : problems.length;
    // On trial, the row's right says how the file differs: its lines, or that it is new or gone.
    // (Among the changed files the row's right is that it is new or gone, and the lines follow it.)
    const lines = trial && counts[path] ? countsWords(counts[path]) : null;
    const by = trial ? changeBy(path, `${root}/${path}`, hands, writes, talks) : null;
    const says = lines && view === "changed" && right ? `${right} · ${lines}` : (lines ?? right);
    const said =
      problems.length === 0
        ? null
        : errors > 0
          ? errors === 1
            ? tx("1 error")
            : tx`${count} errors`
          : problems.length === 1
            ? tx("1 warning")
            : tx`${count} warnings`;
    return (
      <button
        key={path}
        type="button"
        role="option"
        aria-selected={path === chosen}
        data-file={path}
        title={path}
        className={clsx(styles.thing, own.file, deep && own.deep, path === chosen && styles.thingPicked)}
        onClick={() => {
          setPicked(path);
          if (isText(path) || viewKindOf(path)) openFile(path);
        }}
        onDoubleClick={() => openFile(path)}
        onContextMenu={(e) => {
          setPicked(path);
          fileMenu(e, path);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") openFile(path);
          if (e.key === " " && viewKindOf(path)) {
            e.preventDefault();
            openFile(path, true);
          }
          if (e.key === "F2") askNewName(path);
        }}
      >
        <span className={styles.chevronSpace} data-opener-room="" />
        <Icon name={mark} small className={styles.rowIcon} />
        <span className={styles.groupName}>{label}</span>
        {by && (
          <span className={own.who} data-tone={by.tone} data-who="">
            {by.who}
          </span>
        )}
        {says && (
          <span className={own.right} data-lines={lines ? "" : undefined}>
            {says}
          </span>
        )}
        {trial && !by && <span className={own.trial} role="img" aria-label={tx("on trial")} data-trial={trial.kind} />}
        {said && (
          <span className={own.found} role="img" aria-label={said} data-found={errors > 0 ? "error" : "warning"}>
            <Icon name="warn" small />
            {count}
          </span>
        )}
      </button>
    );
  };
  const tab = (id: "files" | "changed", name: string, n?: number) => (
    <button
      type="button"
      role="tab"
      aria-selected={view === id}
      className={view === id ? kit.title : studio.otherTab}
      onClick={() => useCodeFiles.setState({ view: id })}
    >
      {name}
      {n ? <span className={own.n}> {n}</span> : null}
    </button>
  );
  const projectFile = shown.find((f) => kinds[f.path] === "project");
  const known = (path: string) => kinds[path] && COLUMN.some((one) => one.kinds.includes(kinds[path]!));
  const changed = changes.length;
  const runs = tested?.runs ?? 0;
  const failed = tested?.failed ?? 0;
  const passing = runs - failed;
  return (
    <div className={own.column} role="region" aria-label={tx("Files")}>
      <div className={kit.head}>
        <span role="tablist" aria-label={tx("Files")} className={studio.tabs}>
          {tab("files", tx("Files"))}
          {tab("changed", tx("Changed"), changed)}
        </span>
        <span className={kit.grow} />
        <span className={kit.count}>{view === "files" ? files.length : changes.length}</span>
        <AddButton view="things" ready={phase === "ready"} scene={scene} />
      </div>
      <FindField query={query} setQuery={setQuery} label={tx("Find a file")} />
      <div
        className={clsx(styles.listDocked, own.list)}
        role="listbox"
        aria-label={view === "files" ? tx("The game's files") : tx("Changed files")}
        data-testid="studio-code-files"
      >
        {view === "changed" ? (
          changes.length === 0 ? (
            <p className={own.none}>{tx("Nothing is on trial: every file is as it was last kept.")}</p>
          ) : (
            changes
              .filter((c) => !words || c.path.toLowerCase().includes(words))
              .map((c) =>
                row(
                  c.path,
                  c.path,
                  markOf(kinds[c.path]),
                  false,
                  c.kind === "added" ? tx("added") : c.kind === "removed" ? tx("removed") : undefined,
                ),
              )
          )
        ) : (
          <>
            {projectFile && row(projectFile.path, projectFile.name, "file", false)}
            {[...COLUMN, OTHER].map((kind) => {
              const here = shown.filter((f) =>
                kind === OTHER ? !known(f.path) && kinds[f.path] !== "project" : kind.kinds.includes(kinds[f.path]!),
              );
              if (kind === OTHER && here.length === 0) return null;
              const tests = kind.id === "tests" && tested;
              return (
                <KindGroup
                  key={kind.id}
                  head={{
                    id: kind.id,
                    label: tx(kind.label),
                    mark: kind.mark,
                    count: tests ? `${passing}/${runs}` : here.length,
                    verdict: tests
                      ? passing === runs
                        ? { ok: true, says: tx`${runs} of ${runs} tests pass` }
                        : { ok: false, says: tx`${failed} of ${runs} tests fails` }
                      : undefined,
                  }}
                  open={words ? here.length > 0 : open.has(kind.id)}
                  onToggle={() => toggle(kind.id)}
                >
                  {here.map((f) => {
                    const things =
                      kind.id === "scenes" && texts[f.path] !== undefined ? thingsIn(texts[f.path]!) : null;
                    // Among the tests, a file that is a recorded run (the keys of a game played) says so.
                    const run = kind.id === "tests" && /^\s*recording\s*=\s*\[/m.test(texts[f.path] ?? "");
                    const right = run
                      ? tx("recorded run")
                      : things === null
                        ? undefined
                        : things === 1
                          ? tx("1 thing")
                          : tx`${things} things`;
                    return row(f.path, f.path.includes("/") ? f.path : f.name, kind.mark, true, right);
                  })}
                </KindGroup>
              );
            })}
          </>
        )}
      </div>
      <FileTouches />
    </div>
  );
}
