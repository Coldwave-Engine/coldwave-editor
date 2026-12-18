import { editorsFor } from "@/editor/api";
import { call, commands } from "@/platform/ipc";
import { tx } from "@/platform/i18n";
import { captureDatabaseScope } from "../scope";
import { openConsoleWith, sourceById, setConsoleSchema } from "../store";
import type { SavedInsight } from "./model";
export const restoredInsights = new Map<string, SavedInsight>();
export async function restoreInsight(saved: SavedInsight, signal?: AbortSignal) {
  const scope = captureDatabaseScope();
  const check = () => {
    if (!scope.current() || signal?.aborted) throw new Error(tx("Insight project changed"));
  };
  try {
    check();
    if (!sourceById(saved.query.sourceId)) throw new Error(tx("The insight data source is no longer available"));
    if (!saved.query.sql.trim()) throw new Error(tx("This result has no saved query definition"));
    const path = await call(commands.dbConsolePath(saved.query.sourceId));
    check();
    await openConsoleWith(saved.query.sourceId, saved.query.sql, signal);
    check();
    const view = editorsFor(path)[0]?.view;
    if (
      !view ||
      view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to) !== saved.query.sql.trimEnd()
    )
      throw new Error(tx("The insight query could not be opened"));
    check();
    if (saved.query.schema) setConsoleSchema(path, saved.query.schema);
    restoredInsights.set(JSON.stringify([saved.query.sourceId, saved.query.sql]), saved);
    return { insight: saved, requiresRun: true, queryExecuted: false };
  } finally {
    scope.dispose();
  }
}
