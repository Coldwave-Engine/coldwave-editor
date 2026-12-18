/** The Coldwave engine's settings: where `frost` is, and how the Display runs the game. */
import { activateSettingsPages } from "./settingsPages";
import { watchSplashStatus } from "@/platform/splashStatus";

export { ENGINE_SETTINGS_PAGE } from "./settingsPages";

export function activate(): () => void {
  const pages = activateSettingsPages();
  const splash = watchSplashStatus();
  return () => {
    pages();
    splash();
  };
}
