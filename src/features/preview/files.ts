import type { OpenEditorTab } from "@/workbench/contributions";

export interface PreviewFile {
  path: string;
  title: string;
  icon: string;
}
export function localFilePath(path: string): boolean {
  return path.startsWith("/") || /^[a-z]:[\\/]/i.test(path) || path.startsWith("\\\\");
}
export function previewFiles(tabs: readonly OpenEditorTab[]): PreviewFile[] {
  const seen = new Set<string>();
  const files: PreviewFile[] = [];
  for (const tab of tabs) {
    const path = tab.input.path;
    if (!path || !localFilePath(path) || seen.has(path)) continue;
    seen.add(path);
    files.push({ path, title: tab.title, icon: tab.icon });
    if (files.length === 40) break;
  }
  return files;
}
