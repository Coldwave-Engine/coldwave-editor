import { useEffect } from "react";
import { executeAction } from "@/platform/actions";
import { useBrowserSessions } from "./sessions";

export function useHistoryRefresh(active = true) {
  useEffect(() => {
    if (!active) return;
    let observed = useBrowserSessions.getState().historyRevision;
    return useBrowserSessions.subscribe((state) => {
      if (state.historyRevision < observed) observed = state.historyRevision;
      if (state.historyRevision === observed || state.changing) return;
      observed = state.historyRevision;
      void executeAction("browser.refreshHistory");
    });
  }, [active]);
}
