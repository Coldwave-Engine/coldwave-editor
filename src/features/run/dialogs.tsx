/**
 * Run feature dialogs: "Process is running" (rerun confirmation), the External Tools
 * `$Prompt$` input and the SSH password / passphrase of a run target.
 */
import { create } from "zustand";
import { call, commands, isTauri } from "@/platform/ipc";
import { loadSettings } from "@/platform/project";
import { lazyWhen } from "@/ui";
import { confirmChecked } from "@/workbench/messages";
import { tx } from "@/platform/i18n";

interface Pending {
  title: string;
  resolve: (value: string | null) => void;
}

export interface PendingSecret {
  message: string;
  save: boolean;
  resolve: (value: { secret: string; save: boolean } | null) => void;
}

export const useRunDialog = create<{ pending: Pending | null; secret: PendingSecret | null }>(() => ({
  pending: null,
  secret: null,
}));

/**
 * IDEA's "Process 'x' Is Running" dialog, shown when Run starts a configuration
 * that doesn't allow parallel runs. Resolves true for Stop and Rerun.
 */
export async function confirmRerun(name: string, instances = 1): Promise<boolean> {
  const answer = await confirmChecked({
    title: tx`Process '${name}' Is Running`,
    message:
      instances > 1
        ? tx`'${name}' is not allowed to run in parallel.\nWould you like to stop ${instances} running instances?`
        : tx`'${name}' is not allowed to run in parallel.\nWould you like to stop the running one?`,
    ok: "Stop and Rerun",
    checkbox: "Do not ask again",
  });
  if (answer?.checked && isTauri()) {
    try {
      await call(commands.settingsSet("global", "run.confirmRerun", "false"));
      await loadSettings();
    } catch {
      /* keep asking */
    }
  }
  return answer !== null;
}

export { confirmTerminate } from "@/workbench/confirmTerminate";

/** Asks for the value of `$Prompt$`; null when cancelled. */
export function promptValue(title: string): Promise<string | null> {
  return new Promise((resolve) => useRunDialog.setState({ pending: { title, resolve } }));
}

/** Asks for the SSH password or key passphrase of a run target (`message`: the backend's error); null when cancelled. */
export function promptSecret(message: string, save: boolean): Promise<{ secret: string; save: boolean } | null> {
  return new Promise((resolve) => useRunDialog.setState({ secret: { message, save, resolve } }));
}

const useDialogOpen = () => useRunDialog((s) => s.pending !== null || s.secret !== null);
export const RunDialogsOverlay = lazyWhen(useDialogOpen, () => import("./RunDialogs").then((m) => m.RunDialogsOverlay));
