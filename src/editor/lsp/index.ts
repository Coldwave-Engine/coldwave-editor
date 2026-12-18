/**
 * LSP-backed editor features: completion, diagnostics, hover / quick docs,
 * parameter info, navigation, document highlights, intentions, rename,
 * formatting, inlay hints, inline completion and semantic highlighting. Everything is contributed
 * through `editor/api` as CodeMirror extensions plus actions; editor/core is
 * never imported.
 */
import { registerEditorContribution, lazyEditorExtension } from "@/editor/api";
import {
  registerEditorBanner,
  registerOverlay,
  registerStatusItem,
  registerToolWindow,
} from "@/workbench/contributions";
import { installDiagnosticsEvents } from "./diagnostics";
import { registerInlineCompletionActions } from "./inlineActions";
import { registerImportsOnPasteActions } from "./pasteActions";
import { installConfigurationNavigationEvents } from "./configurationNavigation";
import { installAvailabilityEvents } from "./availability";
import { registerActionsOnSave, registerFormatOnSave, registerLspActions } from "./actions";
import { lazyComponent, lazyWhen } from "@/ui";
import { useLspPopup } from "./popupStore";
import { UsagesStatus } from "./UsagesStatus";
const DocumentationWindow = lazyComponent<{ id: string }>(() => import("./Popups").then((m) => m.DocumentationWindow));
const LspPopups = lazyWhen(
  () => useLspPopup((s) => s.popup !== null),
  () => import("./Popups").then((m) => m.LspPopups),
);
import { useMemberChooser } from "./memberChooser";
const MemberChooserDialog = lazyWhen(
  () => useMemberChooser((s) => s.request !== null),
  () => import("./MemberChooserDialog").then((m) => m.MemberChooserDialog),
);
import { DOCUMENTATION_WINDOW } from "./docs";
import { prefetchMarkdown } from "./markdown";
import { outsideProjectBanner } from "./outsideProject";
import { implementationGutter, pythonStubGutter, registerNavigationActions } from "@/editor/navigation";
import { useHierarchyDialog } from "@/editor/refactor/hierarchyState";
const HierarchyDialog = lazyWhen(
  () => useHierarchyDialog((s) => s.request !== null),
  () => import("@/editor/refactor/HierarchyDialog").then((m) => m.HierarchyDialog),
);

export const lspExtensions = lazyEditorExtension(
  () => true,
  () => import("./extensions").then((m) => m.lspExtensions),
);
export const cellLspExtensions = lazyEditorExtension(
  () => true,
  () => import("./extensions").then((m) => m.cellLspExtensions),
);

export const diffLspExtensions = lazyEditorExtension(
  () => true,
  () => import("./extensions").then((m) => m.diffLspExtensions),
);

const ChangeSignatureDialog = lazyComponent(() =>
  import("@/editor/refactor/ChangeSignatureDialog").then((m) => m.ChangeSignatureDialog),
);
const ExtractInterfaceDialog = lazyComponent(() =>
  import("@/editor/refactor/ExtractInterfaceDialog").then((m) => m.ExtractInterfaceDialog),
);

function registerJavaRefactoring(): () => void {
  let live = true;
  let dispose: (() => void) | undefined;
  void import("./intentions").then(({ registerClientCommand }) => {
    if (live)
      dispose = registerClientCommand("java.action.applyRefactoringCommand", async (view, args) =>
        (await import("@/editor/refactor/javaMove")).runJavaRefactoringCommand(view, args),
      );
  });
  return () => {
    live = false;
    dispose?.();
  };
}

export function activate(): () => void {
  const disposers = [
    installDiagnosticsEvents(),
    installAvailabilityEvents(),
    installConfigurationNavigationEvents(),
    registerEditorContribution({
      id: "lsp",
      order: 50,
      extensions: lspExtensions,
      cellExtensions: cellLspExtensions,
      diffExtensions: diffLspExtensions,
    }),
    // After the run icons (order 55), as their own gutter column.
    registerEditorContribution({ id: "lsp.lineMarkers", order: 56, extensions: implementationGutter }),
    registerEditorContribution({ id: "lsp.pythonStubs", order: 57, extensions: pythonStubGutter }),
    // After the templates (order 90): live template / postfix expansion keeps ⇥ first.
    registerEditorContribution({
      id: "lsp.parameterTab",
      order: 95,
      extensions: lazyEditorExtension(
        () => true,
        () => import("./signature").then((m) => () => m.parameterTabKeys),
      ),
    }),
    registerOverlay({ id: "editor-lsp.popups", component: LspPopups }),
    registerOverlay({ id: "editor-lsp.hierarchyDialog", component: HierarchyDialog }),
    registerOverlay({ id: "editor-lsp.changeSignatureDialog", component: ChangeSignatureDialog }),
    registerOverlay({ id: "editor-lsp.extractInterfaceDialog", component: ExtractInterfaceDialog }),
    registerOverlay({ id: "editor-lsp.memberChooser", component: MemberChooserDialog }),
    registerJavaRefactoring(),
    registerEditorBanner(outsideProjectBanner),
    registerStatusItem({ id: "editor-lsp.usagesStatus", align: "left", priority: 10, component: UsagesStatus }),
    // IDEA's Documentation tool window: right side, listed once F1 moved documentation there.
    registerToolWindow({
      id: DOCUMENTATION_WINDOW,
      title: "Documentation",
      icon: "info",
      anchor: "right",
      secondary: true,
      stripe: "onUse",
      order: 90,
      component: DocumentationWindow,
    }),
    registerLspActions(),
    registerImportsOnPasteActions(),
    registerInlineCompletionActions(),
    registerNavigationActions(),
    registerFormatOnSave(),
    registerActionsOnSave(),
  ];
  prefetchMarkdown();
  return () => disposers.reverse().forEach((d) => d());
}
