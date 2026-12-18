/**
 * Where the game goes, at the right end of the title bar: the target ("Desktop" or "Web"),
 * whose menu plays the game in the engine's own window or in the browser, and Export, whose
 * menu exports it for this computer or for the web. Between the bar's other controls and
 * these, a 1 px line on each side, as the frame draws them.
 */
import clsx from "clsx";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { shortcutLabel } from "@/platform/keymap";
import { showContextMenu, T, type MenuItem } from "@/ui";
import { ArrangementButton } from "./ArrangementButton";
import { phoneMenu } from "./PhoneMenu";
import { findPhones } from "./phone";
import { useStudioLayout } from "./layout";
import { Icon } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
import { useShip } from "./ship";
import styles from "./ShipBar.module.css";

/** The web's mark, drawn as the kit draws its own: a 16 box, a 1.4 stroke. */
function WebMark() {
  return (
    <svg className={kit.i + " " + kit.small} viewBox="0 0 16 16" aria-hidden="true" data-icon="web">
      <path d="M8 1.8a6.2 6.2 0 1 0 0 12.4A6.2 6.2 0 0 0 8 1.8zM1.8 8h12.4M8 1.8C6.2 3.6 5.4 5.6 5.4 8s.8 4.4 2.6 6.2c1.8-1.8 2.6-3.8 2.6-6.2S9.8 3.6 8 1.8z" />
    </svg>
  );
}

/** The target and Export, at the right of the title bar while a game is open. */
export function ShipBar() {
  const layout = useStudioLayout((s) => s.layout);
  if (!layout) return null;
  return (
    <div className={styles.bar}>
      <span className={clsx(kit.gap, styles.before)} aria-hidden="true" />
      {/* A layout other than the one at rest says its name first, beside the target (time frame 5). */}
      <ArrangementButton />
      <TargetButton />
      <ExportButton />
      <span className={clsx(kit.gap, styles.after)} aria-hidden="true" />
    </div>
  );
}

function TargetButton() {
  const tx = useTx();
  const target = useShip((s) => s.target);
  const inWindow = useShip((s) => s.window);
  const browser = useShip((s) => s.browser);
  const playing = inWindow ?? browser;
  return (
    <button
      type="button"
      className={clsx(kit.btn, kit.quiet, styles.target)}
      aria-haspopup="menu"
      data-testid="studio-target"
      data-playing={playing ? "" : undefined}
      title={
        browser?.url
          ? tx`The game is served to the browser at ${browser.url}`
          : inWindow
            ? tx("The game is playing in the engine's window")
            : tx("Where the game goes")
      }
      onClick={(e) => {
        const at = e.currentTarget.getBoundingClientRect();
        const items: MenuItem[] = [
          {
            kind: "action",
            action: "studio.target",
            arg: "desktop",
            label: tx("Desktop"),
            checked: target === "desktop",
          },
          { kind: "action", action: "studio.target", arg: "web", label: tx("Web"), checked: target === "web" },
          { kind: "separator" },
          { kind: "action", action: "studio.play.window", label: tx("Play in a window") },
          ...(inWindow
            ? [{ kind: "action" as const, action: "studio.play.windowClose", label: tx("Close the game's window") }]
            : []),
          {
            kind: "action",
            action: "studio.play.browser",
            label: browser?.url ? tx("Open the game in the browser again") : tx("Play in the browser"),
          },
          ...(browser
            ? [
                {
                  kind: "action" as const,
                  action: "studio.play.browserStop",
                  label: tx("Stop serving the game to the browser"),
                },
              ]
            : []),
          // The phones: a row plays the game on one, its screen in place of the game (PhoneMenu.tsx).
          { kind: "separator" },
          ...phoneMenu(tx),
        ];
        showContextMenu({ x: at.left, y: at.bottom + 4 }, items);
        // A device started or plugged in since is in the menu the next time it opens.
        void findPhones();
      }}
    >
      {target === "web" ? <WebMark /> : <Icon name="desk" small />}
      <span data-target-word="">{target === "web" ? <T>Web</T> : <T>Desktop</T>}</span>
      <Icon name="cd" small />
    </button>
  );
}

function ExportButton() {
  const tx = useTx();
  const open = useShip((s) => s.open);
  const any = useShip((s) => Object.keys(s.exports).length > 0);
  const goes = useShip((s) => s.target);
  const key = shortcutLabel("studio.export") ?? undefined;
  return (
    <button
      type="button"
      className={kit.btn}
      aria-haspopup="menu"
      aria-pressed={open}
      data-testid="studio-export"
      onClick={(e) => {
        const at = e.currentTarget.getBoundingClientRect();
        showContextMenu({ x: at.left, y: at.bottom + 4 }, [
          { kind: "header", label: tx("Export for") },
          // One key, one row: the key exports where the game goes now, so that row alone shows it.
          {
            label: tx("This computer"),
            shortcut: goes === "desktop" ? key : undefined,
            run: () => void executeAction("studio.export", "desktop"),
          },
          {
            label: tx("The web"),
            shortcut: goes === "web" ? key : undefined,
            run: () => void executeAction("studio.export", "web"),
          },
          { kind: "separator" },
          { kind: "action", action: "studio.export.elsewhere", label: tx("Export to another folder…") },
          ...(open || any
            ? [
                {
                  kind: "action" as const,
                  action: "studio.export.view",
                  label: open ? tx("Back to the game") : tx("Show the last export"),
                },
              ]
            : []),
        ]);
      }}
    >
      <Icon name="export" small />
      <T>Export</T>
    </button>
  );
}
