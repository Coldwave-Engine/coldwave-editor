import { useRef, useState } from "react";
import { executeActionOrThrow } from "@/platform/actions";
import { tx } from "@/platform/i18n";
import { capturePreviewScope, previewScopeCurrent } from "./store";

export function usePreviewAction() {
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function open(action: string, arg?: unknown) {
    if (pending.current) return;
    let scope: ReturnType<typeof capturePreviewScope> | undefined;
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      scope = capturePreviewScope();
      await executeActionOrThrow(action, arg);
    } catch {
      if (scope && previewScopeCurrent(scope)) setError(tx("Could not complete the Device Preview action. Try again."));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return { open, busy, error };
}
