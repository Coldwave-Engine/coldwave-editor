import { useRef, useState } from "react";
import { executeActionOrThrow } from "@/platform/actions";
import { tx } from "@/platform/i18n";

export function useBrowserLaunch() {
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function launch(action: string, arg?: unknown) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      await executeActionOrThrow(action, arg);
    } catch {
      setError(tx("Could not open preview. Try again."));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return { launch, busy, error };
}
