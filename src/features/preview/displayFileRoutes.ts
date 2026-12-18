import type { OpenEditorTab } from "@/workbench/contributions";
import { localFilePath } from "./files";

export type DisplayFileStatus = "ready" | "browser" | "pdf-unavailable" | "video-unavailable" | "unavailable";
export interface DisplayFileRow {
  key: string;
  title: string;
  path: string;
  status: DisplayFileStatus;
}
export function displayFileRows(tabs: readonly OpenEditorTab[], registered: ReadonlySet<string>): DisplayFileRow[] {
  const rows: DisplayFileRow[] = [];
  const seen = new Set<string>();
  for (const tab of tabs) {
    const { path, kind, key } = tab.input;
    if (!path || !localFilePath(path) || [...path].some((character) => character.charCodeAt(0) < 32) || seen.has(key))
      continue;
    seen.add(key);
    const extension = path.split(/[\\/]/).at(-1)?.split(".").at(-1)?.toLowerCase() ?? "";
    if (
      !["image", "pluginEditor", "pluginContent"].includes(kind) &&
      ![
        "html",
        "htm",
        "pdf",
        "mp4",
        "webm",
        "mov",
        "m4v",
        "avi",
        "mkv",
        "png",
        "jpg",
        "jpeg",
        "gif",
        "webp",
        "svg",
        "ico",
        "bmp",
        "avif",
        "mmd",
        "mermaid",
        "drawio",
      ].includes(extension) &&
      !path.toLowerCase().endsWith(".atelier.json")
    )
      continue;
    const status: DisplayFileStatus = ["html", "htm"].includes(extension)
      ? "browser"
      : extension === "pdf"
        ? "pdf-unavailable"
        : ["mp4", "webm", "mov", "m4v", "avi", "mkv"].includes(extension)
          ? "video-unavailable"
          : registered.has(kind) && ["image", "pluginEditor", "pluginContent"].includes(kind)
            ? "ready"
            : "unavailable";
    rows.push({ key, title: tab.title, path, status });
    if (rows.length === 40) break;
  }
  return rows;
}
