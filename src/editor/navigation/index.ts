import type { EditorView } from "@codemirror/view";
import { activeEditor, editorsFor, lazyEditorExtension } from "@/editor/api";
import { registerActions, type Action } from "@/platform/actions";
import { lazyEditorCommand } from "@/editor/lsp/lazyCommand";
import { registerRelatedProvider } from "@/editor/relatedProviders";
import { call, commands } from "@/platform/ipc";
import { componentFileItems } from "./componentFiles";
import { headerSourceItems } from "./headerSource";
const EDITOR_WHEN = "textEditorActive && (editorFocus || !toolWindowFocus)";
const gotoMethod = lazyEditorCommand(async () => (await import("./commands")).gotoMethod);
const gotoTest = lazyEditorCommand(async () => (await import("./commands")).gotoTest);
const createTest = lazyEditorCommand(async () => (await import("./commands")).createTest);
const superMethod = lazyEditorCommand(async () => (await import("./commands")).superMethod);
const gotoRelated = lazyEditorCommand(async () => (await import("./commands")).gotoRelated);
const gotoStub = lazyEditorCommand(async () => (await import("./commands")).gotoStub);

function editorAction(
  id: string,
  title: string,
  run: (view: EditorView) => unknown,
  extra: Partial<Action> = {},
): Action {
  return {
    id,
    title,
    category: "Navigate",
    when: EDITOR_WHEN,
    run: () => {
      const ed = activeEditor();
      if (ed) void run(ed.view);
    },
    ...extra,
  };
}

const findFilesNamed = async (name: string) => call(commands.findFilesNamed(name));

const listFiles = async (dir: string) => {
  try {
    return (await call(commands.fsReadDir(dir))).filter((e) => e.kind !== "dir").map((e) => e.name);
  } catch {
    return null;
  }
};
export function registerNavigationActions(): () => void {
  const unregisterHeaders = registerRelatedProvider((ctx) => headerSourceItems(ctx.path, findFilesNamed));
  const unregisterComponents = registerRelatedProvider((ctx) => componentFileItems(ctx.path, ctx.text, listFiles));
  const unregisterStubs = registerRelatedProvider(async (ctx) => {
    const ed = editorsFor(ctx.path)[0];
    if (!ed || ctx.language !== "python") return [];
    const { stubRelatedItems } = await import("./pythonStubs");
    return stubRelatedItems(ed.ctx.doc, ctx.path, ed.view.state.doc.lineAt(ctx.offset).number - 1);
  });
  const unregister = registerActions([
    editorAction("navigate.gotoTest", "Test", gotoTest, { keywords: ["go to test", "test subject", "create test"] }),
    editorAction("navigate.createTest", "Create Test…", createTest, {
      keywords: ["new test", "generate test", "pytest"],
    }),
    editorAction("navigate.superMethod", "Super Method", superMethod, {
      keywords: ["go to super", "overridden", "parent"],
    }),
    editorAction("navigate.nextMethod", "Next Method", (v) => gotoMethod(v, 1)),
    editorAction("navigate.previousMethod", "Previous Method", (v) => gotoMethod(v, -1)),
    editorAction("navigate.relatedSymbol", "Related Symbol…", gotoRelated, {
      keywords: [
        "go to related",
        "header",
        "source",
        "switch header source",
        "view",
        "controller",
        "template",
        "styles",
        "stories",
      ],
    }),
    editorAction("navigate.pythonStub", "Stub / Implementation", gotoStub, {
      when: `${EDITOR_WHEN} && editorLangId == python`,
      keywords: ["go to stub", "go to implementation", "pyi", "type stub"],
    }),
  ]);
  return () => {
    unregister();
    unregisterHeaders();
    unregisterComponents();
    unregisterStubs();
  };
}

export const implementationGutter = lazyEditorExtension(
  () => true,
  () => import("./implementationGutter").then((m) => m.implementationGutter),
);
export const pythonStubGutter = lazyEditorExtension(
  () => true,
  () => import("./pythonStubs").then((m) => m.pythonStubGutter),
);
