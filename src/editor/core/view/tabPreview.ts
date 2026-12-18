import { tx } from "@/platform/i18n";
import type { TooltipDetails } from "@/ui/Tooltip";
import type { DocMeta } from "../model/document";

/** Metadata already loaded for the tab; no document acquisition or editor rendering. */
export function fileTabTooltip(
  name: string,
  path: string | undefined,
  meta: DocMeta | undefined,
  showPath: boolean,
): TooltipDetails {
  return {
    title: name,
    description: [showPath ? path : undefined, meta?.language, meta?.encoding].filter(Boolean).join("\n"),
    badge:
      [meta?.dirty ? tx("Modified") : undefined, meta?.readOnly ? tx("Read-only") : undefined]
        .filter(Boolean)
        .join(" · ") || undefined,
  };
}
