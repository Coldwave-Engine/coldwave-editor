import { lazyWhen } from "@/ui";
import { useRun } from "./store";

let closedAt = 0;

/** The chooser closed within the last moment (a click on its own anchor should not reopen it). */
export function chooserJustClosed(): boolean {
  return Date.now() - closedAt < 250;
}

export function closeChooser() {
  closedAt = Date.now();
  useRun.setState({ chooserOpen: false });
}

const useChooserOpen = () => useRun((s) => s.chooserOpen);
export const ConfigChooserOverlay = lazyWhen(useChooserOpen, () =>
  import("./ConfigChooser").then((m) => m.ConfigChooserOverlay),
);
