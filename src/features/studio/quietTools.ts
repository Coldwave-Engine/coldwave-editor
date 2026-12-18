/**
 * In a game's window, upstream's offer to install a missing language server or formatter
 * ("Taplo (TOML) is not installed · Install", sticky) does not stand over the composer: its
 * balloon goes (the Notifications window still lists it), and the dock says once, quietly,
 * what is missing and where it can be installed. Said once for good: a tool already told of
 * is not told again, in this window or the next. Nothing is installed but by the person.
 */
import { tx } from "@/platform/i18n";
import { expireNotification, useNotifications } from "@/workbench/notificationStore";
import { useStudioLayout } from "./layout";
import { happened } from "./saying";

const KEYS = ["lsp-missing-", "lsp-warning-"];
const TOLD = "coldwave.studio.toldTools";

function told(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(TOLD) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}

function remember(keys: Set<string>): void {
  try {
    localStorage.setItem(TOLD, JSON.stringify([...keys]));
  } catch {
    // Not kept: it is said again in the next window, once.
  }
}

function look(): void {
  if (useStudioLayout.getState().layout === null) return;
  const offers = useNotifications
    .getState()
    .items.filter((n) => n.balloon && n.key && KEYS.some((k) => n.key!.startsWith(k)) && n.level !== "error");
  if (offers.length === 0) return;
  const known = told();
  for (const { key, title } of offers) {
    expireNotification(key!);
    if (known.has(key!)) continue;
    known.add(key!);
    happened({
      key: `tool:${key}`,
      what: tx`${title} · the text shows without its help; Settings › Language Servers installs it`,
    });
  }
  remember(known);
}

/** Keeps install offers of tools from standing over a game's window. Returns the way to stop. */
export function installQuietTools(): () => void {
  const off = [useNotifications.subscribe(look), useStudioLayout.subscribe(look)];
  look();
  return () => off.forEach((stop) => stop());
}
