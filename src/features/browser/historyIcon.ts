export function historyPageIcon(url: string): "file-html" | "browser-preview" {
  try {
    return /\.html?$/i.test(new URL(url).pathname) ? "file-html" : "browser-preview";
  } catch {
    return "browser-preview";
  }
}
