import type { DisplaySession } from "@/platform/ipc";
import { tx } from "@/platform/i18n";
export function displayHelp(session: DisplaySession | null) {
  if (session?.simulator === "ios") {
    return tx("iOS Simulator live preview is view-only. Interact directly in Xcode Simulator.");
  }
  if (!session?.interactive) return tx("View only: your input stays in Coldwave.");
  if (session.simulator === "android")
    return tx(
      "Tap, scroll, type ASCII text or use navigation keys. Rotate locks screen orientation; restore auto-rotate in the emulator. Escape returns to View.",
    );
  return tx(
    "Use buttons, editable text fields and scrollbars that support accessibility. Text is entered at the field's current selection. Canvas input, dragging and Up/Down keys are unavailable. Escape returns to View only.",
  );
}
