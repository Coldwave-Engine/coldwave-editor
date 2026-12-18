import { tx } from "@/platform/i18n";
import { useChromeFilter } from "@/workbench/chromeFilter";
import type { ToolWindowContribution } from "@/workbench/contributions";

/** The window's title in the UI language; a plugin's stays as written. */
export function toolWindowTitle(tw: Pick<ToolWindowContribution, "title" | "verbatim"> & { id?: string }): string {
  const worded = tw.id === undefined ? undefined : useChromeFilter.getState().filter?.windowTitle?.(tw.id);
  return worded ?? (tw.verbatim ? tw.title : tx(tw.title));
}
