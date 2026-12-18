/** Creates and initializes a template before opening its default editor. */
import { toBase64 } from "@/platform/base64";
import { tx } from "@/platform/i18n";
import { notifyFileOperation } from "@/platform/fileOps";
import { EditorSelection } from "@codemirror/state";
import { executeAction } from "@/platform/actions";
import { call, commands, isTauri } from "@/platform/ipc";
import { dirname, useProject } from "@/platform/project";
import { currentRoots } from "@/platform/projectRoots";
import { useRemote } from "@/platform/remote";
import { activeEditor, editorsFor, type TextEditorHandle } from "@/editor/api";
import { editorService, maybeEditorService, notifications, resolveFileEditor } from "@/workbench/contributions";
import {
  GO_PACKAGE_RE,
  blockScopedNamespace,
  caretAfterReformat,
  composerPsr4,
  csprojFileScoped,
  csprojRootNamespace,
  inferCsharpNamespace,
  inferGoPackage,
  inferJvmPackage,
  inferPhpNamespace,
  planFile,
  reformatsOnCreate,
  renderFileTemplate,
  withKind,
  type FileTemplate,
  type FileTemplateKind,
} from "./model";
import { BUILTIN_FILE_TEMPLATES } from "./builtins";
import { templateIncludes } from "./store";

async function siblingGoPackage(directory: string): Promise<string | null> {
  if (!isTauri()) return null;
  try {
    const entries = await call(commands.fsReadDir(directory));
    const file =
      entries.find((e) => e.kind === "file" && e.name.endsWith(".go") && !e.name.endsWith("_test.go")) ??
      entries.find((e) => e.kind === "file" && e.name.endsWith(".go"));
    if (!file) return null;
    const text = await call(commands.fsReadText(file.path));
    const pkg = GO_PACKAGE_RE.exec(text)?.[1] ?? null;
    return pkg?.endsWith("_test") ? pkg.slice(0, -5) : pkg;
  } catch {
    return null;
  }
}

// `Gradle` / `<module>/Gradle` marks the source sets a Gradle sync reported (ide-host `with_gradle_roots`).
const JVM_BUILD = /(^|\/)(Gradle|pom\.xml|build\.gradle(\.kts)?|\.classpath)$/;

/** JVM source and test roots (project-relative) that packages are counted from. */
function packageRoots(): string[] {
  return currentRoots()
    .filter((r) => (r.kind === "source" || r.kind === "test") && (!r.detectedFrom || JVM_BUILD.test(r.detectedFrom)))
    .map((r) => r.path);
}

/** The namespace from the nearest composer.json between `directory` and the project root (PSR-4). */
async function composerNamespace(directory: string, root: string | null): Promise<string> {
  if (!isTauri()) return "";
  let dir = directory.replace(/\/+$/, "");
  const top = root?.replace(/\/+$/, "") ?? null;
  for (;;) {
    let text: string | null = null;
    try {
      // oxlint-disable-next-line no-await-in-loop -- nearest composer.json wins; ancestors are read in order and stop at the first
      text = await call(commands.fsReadText(`${dir}/composer.json`));
    } catch {
      /* no composer.json here */
    }
    if (text !== null) return inferPhpNamespace(directory.slice(dir.length), composerPsr4(text));
    if (!top || dir === top || !dir.startsWith(`${top}/`)) return "";
    dir = dirname(dir);
  }
}

/** C# namespace from the nearest .csproj between `directory` and the project root. */
async function csharpNamespace(directory: string, root: string | null): Promise<{ name: string; fileScoped: boolean }> {
  const none = { name: "", fileScoped: true };
  if (!isTauri()) return none;
  const start = directory.replace(/\/+$/, "");
  const top = root?.replace(/\/+$/, "") ?? null;
  for (let dir = start; ; dir = dirname(dir)) {
    // oxlint-disable-next-line no-await-in-loop -- nearest .csproj wins; ancestors are listed in order and stop at the first
    const csproj = await call(commands.fsReadDir(dir)).then(
      (entries) => entries.find((e) => e.kind === "file" && /\.csproj$/i.test(e.name)),
      () => undefined,
    );
    if (csproj) {
      // oxlint-disable-next-line no-await-in-loop -- the nearest .csproj's text is read before returning its namespace
      const text = await call(commands.fsReadText(csproj.path)).catch(() => "");
      const rootNamespace = csprojRootNamespace(text, csproj.name);
      return { name: inferCsharpNamespace(start.slice(dir.length), rootNamespace), fileScoped: csprojFileScoped(text) };
    }
    if (!top || dir === top || !dir.startsWith(`${top}/`)) return none;
  }
}

export function packageStyleFor(t: FileTemplate): FileTemplate["packageStyle"] {
  const dot = t.fileName?.lastIndexOf(".") ?? -1;
  const extension = t.fileName === undefined ? t.extension : dot > 0 ? t.fileName.slice(dot + 1) : "";
  return (
    t.packageStyle ??
    (t.inferPackage
      ? BUILTIN_FILE_TEMPLATES.find((b) => b.packageStyle && b.extension.toLowerCase() === extension.toLowerCase())
          ?.packageStyle
      : undefined)
  );
}

export async function packageFor(t: FileTemplate, directory: string): Promise<string> {
  const root = useProject.getState().project?.root ?? null;
  const style = packageStyleFor(t);
  if (style === "jvm") return inferJvmPackage(directory, root, packageRoots());
  if (style === "go") return inferGoPackage(directory, root, await siblingGoPackage(directory));
  if (style === "php") return composerNamespace(directory, root);
  if (style === "csharp") return (await csharpNamespace(directory, root)).name;
  return "";
}

function waitForEditor(path: string, current: () => boolean, timeoutMs = 4000): Promise<TextEditorHandle | null> {
  const started = Date.now();
  return new Promise((resolve) => {
    const tick = () => {
      if (!current()) {
        resolve(null);
        return;
      }
      const h = editorsFor(path)[0] ?? (activeEditor()?.ctx.path === path ? activeEditor() : null);
      if (h) resolve(h);
      else if (Date.now() - started > timeoutMs) resolve(null);
      else setTimeout(tick, 30);
    };
    tick();
  });
}

function userName(root: string): string {
  return /^\/(?:Users|home)\/([^/]+)/.exec(root)?.[1] ?? "";
}

/** Default target directory: the active file's folder, else the project root. */
export function defaultDirectory(): string | null {
  const path = maybeEditorService()?.activePath();
  return path ? dirname(path) : (useProject.getState().project?.root ?? null);
}

/** Whether a non-text editor opens `path`; the probe's acquisitions are released. */
async function providedEditor(path: string): Promise<boolean> {
  const resolution = await resolveFileEditor(path).catch(() => null);
  if (!resolution) return false;
  try {
    await resolution.rollback();
  } catch {
    // Released on a best-effort basis; opening resolves the editor again.
  }
  return true;
}

/**
 * Creates `input` (a name, possibly with sub-directories) in `directory`
 * from `kind`, initializes it, then opens its default editor. Text editors
 * place the caret at `$END$`. Throws with a user-facing message on failure.
 */
export async function createFromTemplate(
  t: FileTemplate,
  kind: FileTemplateKind,
  directory: string,
  input: string,
  /** Called once the file is initialized (e.g. to close the dialog before the editor takes focus). */
  onCreated?: () => void,
  variables?: Readonly<Record<string, string>>,
  cancelled?: () => boolean,
): Promise<string> {
  const plan = planFile(withKind(t, kind), directory, input);
  if (!plan) throw new Error(tx("Invalid file name"));
  const initial = useProject.getState();
  const project = initial.project;
  const session = useRemote.getState().session;
  let current = !initial.opening && initial.openingPath === null;
  const unwatchProject = useProject.subscribe((state) => {
    if (
      state.project !== project ||
      state.lightEdit !== initial.lightEdit ||
      state.opening ||
      state.openingPath !== null
    )
      current = false;
  });
  const unwatchRemote = useRemote.subscribe((state) => {
    if (state.session !== session) current = false;
  });
  try {
    let body = kind.body;
    let packageName: string;
    if (packageStyleFor(withKind(t, kind)) === "csharp") {
      const ns = await csharpNamespace(plan.directory, project?.root ?? null);
      packageName = ns.name;
      if (ns.name && !ns.fileScoped) body = blockScopedNamespace(body);
    } else packageName = await packageFor(withKind(t, kind), plan.directory);
    const { text, caret } = renderFileTemplate(
      body,
      {
        variables,
        name: plan.name,
        fileName: plan.fileName,
        packageName,
        projectName: project?.name,
        user: userName(project?.root ?? ""),
      },
      templateIncludes(),
    );
    if (!current || cancelled?.()) return plan.path;
    const provided = await providedEditor(plan.path);
    if (!current || cancelled?.()) return plan.path;
    if (t.initializeBeforeOpen || provided) {
      await call(commands.fsCreateFileBytes(plan.path, toBase64(new TextEncoder().encode(text))));
      if (!current || cancelled?.()) return plan.path;
      notifyFileOperation({ kind: "created", paths: [plan.path] });
      onCreated?.();
      await new Promise((r) => setTimeout(r, 0));
      if (current) await editorService().openFile(plan.path, { focus: true });
      return plan.path;
    }
    await call(commands.fsCreateFile(plan.path));
    if (!current) return plan.path;
    if (text) {
      const info = await call(commands.docOpen(plan.path));
      try {
        if (!current) return plan.path;
        if (info.readOnly) throw new Error(tx("This document is read-only."));
        if (info.text !== "" || info.dirty)
          throw new Error(tx("The new file changed before its template could be inserted."));
        await call(
          commands.applyWorkspaceEdit({
            files: [
              {
                kind: "edit",
                path: plan.path,
                version: info.version,
                edits: [{ range: { start: { line: 0, col: 0 }, end: { line: 0, col: 0 } }, new_text: text }],
              },
            ],
          }),
        );
      } finally {
        // Doc ids belong to the original route; project teardown releases its references.
        if (current) await call(commands.docClose(info.id));
      }
    }
    if (!current || cancelled?.()) return plan.path;
    notifyFileOperation({ kind: "created", paths: [plan.path] });
    onCreated?.();
    await new Promise((r) => setTimeout(r, 0));
    if (!current) return plan.path;
    await editorService().openFile(plan.path, { focus: true });
    if (!current) return plan.path;
    const activeInput = editorService().activeInput?.();
    if (activeInput?.path === plan.path && activeInput.kind !== "file") return plan.path;
    const handle = await waitForEditor(plan.path, () => current);
    if (!current) return plan.path;
    if (!handle) {
      notifications().notify({
        level: "warning",
        title: `Created ${plan.fileName}`,
        body: "The template content could not be inserted.",
      });
      return plan.path;
    }
    const { view } = handle;
    if (text && view.state.doc.toString() === text) {
      view.dispatch({
        selection: EditorSelection.cursor(Math.min(caret, text.length)),
        scrollIntoView: true,
      });
      view.focus();
      if (reformatsOnCreate(t)) {
        // Keep the caret at `$END$` whatever edits the formatter made.
        const before = view.state.doc.toString();
        const at = view.state.selection.main.head;
        const applied = await editorService().reformat?.(plan.path);
        if (!current) return plan.path;
        const after = view.state.doc.toString();
        if (applied && after !== before)
          view.dispatch({
            selection: EditorSelection.cursor(caretAfterReformat(before, at, after)),
            scrollIntoView: true,
          });
      }
      await executeAction("file.save");
    }
    return plan.path;
  } finally {
    unwatchProject();
    unwatchRemote();
  }
}
