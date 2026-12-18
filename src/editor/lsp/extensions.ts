import type { Extension } from "@codemirror/state";
import type { EditorDocContext } from "@/editor/api";
import { serverCodeLenses } from "./serverCodeLens";
import { lspDoc } from "./lsp";
import { hintExtension } from "./hint";
import { completionExtension } from "./completion";
import { inplaceRenameExtension } from "./inplaceRename";
import { historyGroupExtension } from "./historyGroup";
import { hoverExtension } from "./hover";
import { signatureExtension } from "./signature";
import { navigationExtension } from "./navigation";
import { intentionsExtension } from "./intentions";
import { inlayExtension } from "./inlay";
import { inlineCompletionExtension } from "./inlineCompletion";
import { semanticExtension } from "./semantic";
import { usagesLensExtension } from "./codeLens";
import { autoImportExtension } from "./autoImport";
import { jsxAttrValueExtension } from "./jsxAttrValue";
import { importsOnPasteExtension } from "./importsOnPaste";
import { lspTheme } from "./theme";
import { inspectionWidgetExtension } from "./inspectionWidget";
import { unresolvedReferences } from "./fileReferences";
import { syntaxErrorsExtension } from "./syntaxErrors";
import { spellingExtension } from "./spelling";
import { diagnosticsExtension } from "./diagnostics";

export function lspExtensions(ctx: EditorDocContext): Extension[] {
  return [
    lspDoc.of(ctx),
    serverCodeLenses(ctx),
    lspTheme,
    hintExtension(),
    diagnosticsExtension(),
    inspectionWidgetExtension(),
    hoverExtension(),
    signatureExtension(),
    completionExtension(),
    inplaceRenameExtension(),
    historyGroupExtension,
    navigationExtension(),
    intentionsExtension(),
    inlayExtension(),
    inlineCompletionExtension(),
    semanticExtension(),
    usagesLensExtension(),
    autoImportExtension(),
    jsxAttrValueExtension(ctx.language),
    importsOnPasteExtension(),
    unresolvedReferences(),
    syntaxErrorsExtension(),
    spellingExtension(),
  ];
}

/**
 * A notebook code cell: completion, hover / quick docs, parameter info, diagnostics, highlights,
 * ⌘/Ctrl-click navigation and the intentions menu (⌥↵), which is where a language contributes its
 * own entries (Python's "create function") next to the server's code actions. Features that edit
 * other files or need an editor tab (rename, inlay hints, lenses) stay with text editors.
 */
export function cellLspExtensions(ctx: EditorDocContext): Extension[] {
  return [
    lspDoc.of(ctx),
    lspTheme,
    hintExtension(),
    diagnosticsExtension(),
    hoverExtension(),
    signatureExtension(),
    completionExtension(),
    navigationExtension(),
    intentionsExtension(),
  ];
}

/**
 * A diff pane showing a file's open document: hover / quick docs, ⌘/Ctrl-click
 * navigation and semantic highlighting, so colours match the editor while
 * reviewing. Editing features stay with text editors; panes without a document
 * (revisions) get nothing from the semantic extension (`docOf` is null).
 */
export function diffLspExtensions(ctx: EditorDocContext): Extension[] {
  return [lspDoc.of(ctx), lspTheme, hintExtension(), hoverExtension(), navigationExtension(), semanticExtension()];
}
