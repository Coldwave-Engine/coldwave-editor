/**
 * Keeps, for the next start's splash (public/coldwave-boot.js), whether the editor follows the
 * system's light or dark mode: the splash is drawn before settings can be read.
 */
import { useProject } from "@/platform/project";

export const FOLLOWS_KEY = "coldwave.themeFollowsOs";

type Appearance = { syncWithOs?: boolean; theme?: string } | undefined;

/** "Sync with OS", or upstream's older way of saying it (`theme = "system"`). */
const followsTheOs = (a: Appearance) => !!(a?.syncWithOs || a?.theme === "system");

export function rememberThemeFollowsOs(): () => void {
  let kept: boolean | undefined;
  const keep = () => {
    const a = useProject.getState().settings?.appearance;
    if (!a || followsTheOs(a) === kept) return;
    kept = followsTheOs(a);
    try {
      localStorage.setItem(FOLLOWS_KEY, String(kept));
    } catch {
      /* storage unavailable */
    }
  };
  keep();
  return useProject.subscribe(keep);
}
