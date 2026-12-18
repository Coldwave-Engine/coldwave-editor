export const en = {
  title: "Atelier",
  loading: "Opening drawing…",
  create: "New drawing",
  open: "Open drawing",
  import: "Import drawing",
  save: "Save",
  undo: "Undo",
  redo: "Redo",
  exportSvg: "Export SVG",
  exportPng: "Export PNG",
  exportJson: "Export Excalidraw",
  welcome: "Draw ideas in your project",
  introduction: "Create a local drawing or open a Atelier file. Your drawing stays in your project.",
  invalid: "This drawing could not be opened. The original file has not been changed.",
  conflict: "The drawing changed in another view. Export your draft before reloading the current file.",
  recover: "An unsaved drawing is available",
  diskChanged: "The file on disk has changed since this recovery copy was saved.",
  restore: "Restore drawing",
  discard: "Discard recovery",
  exportRecovery: "Export recovery copy",
  reload: "Reload current drawing",
  proposal: "Review proposed changes",
  previewPreparing: "Preparing full-scene previews",
  affected: "Affected shapes",
  before: "Before",
  after: "After",
  apply: "Apply proposal",
  dismiss: "Dismiss",
  approved: "Proposal applied",
  readOnly: "Read-only drawing",
  pending: "Unsaved changes",
  ready: "Saved drawing",
  error: "The operation could not be completed.",
  recoveryError: "The recovery copy could not be saved. Export a copy before closing.",
  selection: "Selected shapes",
  all: "Whole drawing",
  exportScope: "Export scope",
  importTitle: "Drawing files",
};
export const zh = {
  title: "Atelier",
  loading: "正在打开绘图…",
  create: "新建绘图",
  open: "打开绘图",
  import: "导入绘图",
  save: "保存",
  undo: "撤销",
  redo: "重做",
  exportSvg: "导出 SVG",
  exportPng: "导出 PNG",
  exportJson: "导出 Excalidraw",
  welcome: "在项目中绘制想法",
  introduction: "新建本地绘图或打开 Atelier 文件。绘图保存在您的项目中。",
  invalid: "无法打开此绘图。原始文件未被修改。",
  conflict: "绘图已在其他视图中更改。请先导出草稿，再重新加载当前文件。",
  recover: "有一个未保存的绘图",
  diskChanged: "保存此恢复副本后，磁盘上的文件已更改。",
  restore: "恢复绘图",
  discard: "丢弃恢复副本",
  exportRecovery: "导出恢复副本",
  reload: "重新加载当前绘图",
  proposal: "查看建议的更改",
  previewPreparing: "正在准备完整场景预览",
  affected: "受影响的图形",
  before: "之前",
  after: "之后",
  apply: "应用建议",
  dismiss: "关闭",
  approved: "建议已应用",
  readOnly: "只读绘图",
  pending: "未保存的更改",
  ready: "绘图已保存",
  error: "无法完成此操作。",
  recoveryError: "无法保存恢复副本。关闭前请导出副本。",
  selection: "选中的图形",
  all: "整个绘图",
  exportScope: "导出范围",
  importTitle: "绘图文件",
};
en.errors = {
  stale: "This drawing changed. Read it again before applying your proposal.",
  conflict: en.conflict,
  "read-only": en.readOnly,
  limit: "This drawing exceeds the 3 MiB document limit. Keep images smaller or export a copy.",
  "proposal-not-approved": "Review and apply the proposal in Atelier first.",
  "recovery-conflict": "Another split has a newer recovery draft. Export your copy before closing.",
  "invalid-asset": "Only embedded PNG, JPEG, WebP and GIF images are supported.",
  "missing-asset": "An image asset is missing from this drawing.",
  "unsupported-schema": "This drawing format version is not supported.",
  "out-of-scope": "The proposal includes shapes outside the selected scope.",
  cancelled: "The operation was cancelled.",
};
zh.errors = {
  stale: "绘图已更改。应用建议前请重新读取。",
  conflict: zh.conflict,
  "read-only": zh.readOnly,
  limit: "绘图超过 3 MiB 文档限制。请缩小图片或导出副本。",
  "proposal-not-approved": "请先在 Atelier 中查看并应用建议。",
  "recovery-conflict": "其他分栏有更新的恢复草稿。关闭前请导出您的副本。",
  "invalid-asset": "仅支持嵌入的 PNG、JPEG、WebP 和 GIF 图片。",
  "missing-asset": "此绘图缺少图片资源。",
  "unsupported-schema": "不支持此绘图格式版本。",
  "out-of-scope": "建议包含所选范围之外的图形。",
  cancelled: "操作已取消。",
};
en.errors["image-pending"] = "The image is still loading. Wait for it to finish before saving.";
zh.errors["image-pending"] = "图片仍在加载。请等待加载完成后再保存。";
en.retryRecovery = "Retry recovery";
en.missingRecovery =
  "The previous editor closed before its pending draft reached recovery storage. The current document is still available.";
en.discardUnavailable = "Discard unavailable draft";
zh.retryRecovery = "重试恢复";
zh.missingRecovery = "上一个编辑器在草稿写入恢复存储前已关闭。当前文档仍可使用。";
zh.discardUnavailable = "丢弃不可用的草稿";
en.openFailed = "The drawing editor is not ready. Your file has not been changed.";
en.retryOpen = "Retry opening";
zh.openFailed = "绘图编辑器尚未就绪。文件未被修改。";
zh.retryOpen = "重试打开";
Object.assign(en, {
  documentMenu: "Document menu",
  exportMenu: "Export",
  drawingTools: "Drawing tools",
  properties: "Shape properties",
  mixed: "Mixed",
  stroke: "Stroke",
  fill: "Fill",
  strokeWidth: "Stroke width",
  opacity: "Opacity",
  noFill: "No fill",
  library: "Library",
  zoomIn: "Zoom in",
  zoomOut: "Zoom out",
  resetZoom: "Reset zoom",
  fitDrawing: "Fit drawing",
  viewportControls: "Canvas view",
  recents: "Recent drawings",
  findDrawing: "Find drawing",
  loadingRecents: "Loading recent drawings…",
  noRecents: "No recent drawings",
  recentHint: "Drawings you open in this project appear here.",
  noMatches: "No matching drawings",
  unavailable: "Unavailable",
  lastSaved: "Saved",
  lastOpened: "Opened",
  recentsError: "Recent drawings could not be loaded. Try again.",
  retry: "Retry",
  retryRecents: "Retry loading recent drawings",
  createError: "Could not create a drawing. Try again.",
  openError: "Could not open a drawing. Try again.",
  recentOpenError: "Could not open this drawing. Try again or use Open drawing.",
  tools: {
    selection: "Select",
    hand: "Hand",
    rectangle: "Rectangle",
    diamond: "Diamond",
    ellipse: "Ellipse",
    arrow: "Arrow",
    line: "Line",
    freedraw: "Draw",
    text: "Text",
    eraser: "Eraser",
    image: "Image",
  },
});
Object.assign(zh, {
  documentMenu: "文档菜单",
  exportMenu: "导出",
  drawingTools: "绘图工具",
  properties: "图形属性",
  mixed: "混合",
  stroke: "描边",
  fill: "填充",
  strokeWidth: "描边宽度",
  opacity: "不透明度",
  noFill: "无填充",
  library: "图库",
  zoomIn: "放大",
  zoomOut: "缩小",
  resetZoom: "重置缩放",
  fitDrawing: "适应绘图",
  viewportControls: "画布视图",
  recents: "最近的绘图",
  findDrawing: "查找绘图",
  loadingRecents: "正在加载最近的绘图…",
  noRecents: "暂无最近的绘图",
  recentHint: "此处显示您在当前项目中打开的绘图。",
  noMatches: "没有匹配的绘图",
  unavailable: "不可用",
  lastSaved: "已保存",
  lastOpened: "已打开",
  recentsError: "无法加载最近的绘图。请重试。",
  retry: "重试",
  retryRecents: "重新加载最近的绘图",
  createError: "无法新建绘图。请重试。",
  openError: "无法打开绘图。请重试。",
  recentOpenError: "无法打开此绘图。请重试或使用“打开绘图”。",
  tools: {
    selection: "选择",
    hand: "手形",
    rectangle: "矩形",
    diamond: "菱形",
    ellipse: "椭圆",
    arrow: "箭头",
    line: "直线",
    freedraw: "绘制",
    text: "文字",
    eraser: "橡皮擦",
    image: "图片",
  },
});
en.libraryImport = "Import library";
en.libraryImportHint =
  "Import a local .excalidrawlib file to use reusable shapes. Online browsing is unavailable here.";
en.libraryImportError =
  "Could not import this library. Choose a valid .excalidrawlib file with vector shapes, up to 3 MiB.";
zh.libraryImport = "导入图库";
zh.libraryImportHint = "导入本地 .excalidrawlib 文件以使用可复用的图形。此处不支持在线浏览。";
zh.libraryImportError = "无法导入此图库。请选择包含矢量图形且不超过 3 MiB 的有效 .excalidrawlib 文件。";

Object.assign(en, {
  libraryLoadError: "Could not load your saved library. Retry before making library changes.",
  librarySaveError: "Your library changes have not been saved. Retry to keep them.",
  libraryConflict: "Your library changed in another view. Reloading replaces your unsaved library changes.",
  libraryInvalid:
    "Only vector shapes within the 3 MiB library limit can be saved. Remove unsupported items or reload your saved library.",
  librarySaving: "Saving library…",
  libraryRetry: "Retry library save",
  libraryRetryLoad: "Retry loading library",
  libraryReload: "Reload saved library",
  libraryUnsaved: "Retry saving or reload the saved library before closing this drawing.",
  fontLoadError: "The local drawing font is still loading. Retry before editing.",
  fontLoadFailed: "The local drawing font failed to load. Close and reopen this drawing to try again.",
  retryFonts: "Retry loading drawing font",
});
Object.assign(zh, {
  libraryLoadError: "无法加载已保存的图库。请重试后再更改图库。",
  librarySaveError: "图库更改尚未保存。请重试以保留这些更改。",
  libraryConflict: "图库已在其他视图中更改。重新加载将替换您尚未保存的图库更改。",
  libraryInvalid: "只能保存不超过 3 MiB 的矢量图形图库。请移除不支持的项目或重新加载已保存的图库。",
  librarySaving: "正在保存图库…",
  libraryRetry: "重试保存图库",
  libraryRetryLoad: "重试加载图库",
  libraryReload: "重新加载已保存的图库",
  libraryUnsaved: "关闭此绘图前，请重试保存或重新加载已保存的图库。",
  fontLoadError: "本地绘图字体仍在加载。请在编辑前重试。",
  fontLoadFailed: "本地绘图字体加载失败。请关闭并重新打开此绘图以重试。",
  retryFonts: "重试加载绘图字体",
});

en.errors["library-unsaved"] = en.libraryUnsaved;
zh.errors["library-unsaved"] = zh.libraryUnsaved;

export function text(locale = navigator.language) {
  return locale.toLowerCase().startsWith("zh") ? zh : en;
}

en.libraryLocalOnly = "Import local .excalidrawlib files. Online libraries are unavailable.";
zh.libraryLocalOnly = "导入本地 .excalidrawlib 文件。此处不支持在线图库。";
