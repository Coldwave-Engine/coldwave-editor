import { tx } from "@/platform/i18n";
import type { TooltipDetails } from "@/ui/Tooltip";
import type { BrowserEntry } from "./store";

/** Only cached display metadata; never exposes URL credentials, query strings or fragments. */
export function browserTabTooltip(entry: BrowserEntry | undefined): TooltipDetails {
  const target = entry?.target;
  let url = "";
  try {
    const parsed = new URL(target?.url ?? entry?.source.url ?? "");
    if (parsed.protocol === "http:" || parsed.protocol === "https:") url = parsed.origin + parsed.pathname;
  } catch {
    // A draft address is not a navigated page.
  }
  const state =
    entry?.unsupported || entry?.error || target?.state === "failed"
      ? tx("Unavailable")
      : target?.state === "closed"
        ? tx("Preview closed")
        : entry?.opening || target?.state === "opening" || target?.state === "loading"
          ? tx("Opening preview…")
          : target?.state === "ready"
            ? tx("Ready")
            : tx("Not opened");
  const mode = target?.profileMode ?? entry?.source.mode;
  return {
    title: target?.title || tx("Browser"),
    badge: mode === "workspace" ? tx("Remembered") : mode === "private" ? tx("Private") : tx("Session"),
    description: [url, state].filter(Boolean).join("\n"),
    previewImage: entry?.previewImage,
    previewLabel: entry?.previewImage ? tx("Last captured preview") : undefined,
  };
}

export function sameBrowserTabPreview(a: BrowserEntry, b: BrowserEntry): boolean {
  return (
    a.target?.title === b.target?.title &&
    a.target?.url === b.target?.url &&
    a.target?.state === b.target?.state &&
    a.target?.profileMode === b.target?.profileMode &&
    a.opening === b.opening &&
    a.unsupported === b.unsupported &&
    !!a.error === !!b.error &&
    a.previewImage === b.previewImage
  );
}
