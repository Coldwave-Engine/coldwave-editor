/**
 * The menu of a file of the game, in Code's list and among the assets: rename it, see where
 * the game names it, remove it from the game. Each row runs its action, which opens the card.
 */
import { executeAction } from "@/platform/actions";
import { tx } from "@/platform/i18n";
import { showContextMenu, type MenuItem } from "@/ui/Menu";
import { projectFileName } from "./gameFile";

/** What can be done with a file of the game, where the pointer is. */
export function fileMenu(at: { clientX: number; clientY: number; preventDefault(): void }, path: string): void {
  at.preventDefault();
  const arg = { path };
  // The project file is what the game is read by: the engine neither renames nor removes it.
  const whole = path !== projectFileName();
  const items: MenuItem[] = [
    ...(whole
      ? [{ kind: "action" as const, action: "studio.file.rename", arg, label: tx("Rename…"), icon: null }]
      : []),
    { kind: "action", action: "studio.file.named", arg, label: tx("Where it is named"), icon: null },
    ...(whole
      ? [
          { kind: "separator" as const },
          { kind: "action" as const, action: "studio.file.remove", arg, label: tx("Remove from the game"), icon: null },
        ]
      : []),
  ];
  showContextMenu(at, items);
}

/** F2 on a file's row: its new name is asked for. */
export function askNewName(path: string): void {
  if (path !== projectFileName()) void executeAction("studio.file.rename", { path });
}
