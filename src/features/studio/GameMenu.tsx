/**
 * The game's menu, from the game's name at the left of the bar, drawn as the frame's menu:
 * New game, Open a game…, Open recent; above them, when the game's folder holds more than one
 * project file, those files under "Project files in this folder" with how many at the right,
 * each with what it is on a second line ("2D · 3 scenes"), the one the game opens with checked.
 * Choosing another opens the game with it, here and from the start screen from then on.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { executeAction } from "@/platform/actions";
import { tx, useTx } from "@/platform/i18n";
import { call, commands, type EngineProjectFile, type EngineProjectFiles } from "@/platform/ipc";
import { useProject } from "@/platform/project";
import { Popup } from "@/ui";
import { Icon } from "@/ui/kit/Icon";
import styles from "./GameMenu.module.css";

/** What a project file is, in the engine's words: "2D · 3 scenes", "3D · 1 scene". */
export function projectFileWhat(file: EngineProjectFile): string {
  const space = file.space.toUpperCase();
  const scenes = file.scenes === 1 ? tx("1 scene") : tx`${file.scenes} scenes`;
  return `${space} · ${scenes}`;
}

/** The folder's project files, read when the menu opens; null until they are, or when unreadable. */
function useProjectFiles(open: boolean): { files: EngineProjectFiles | null; read: boolean } {
  const root = useProject((s) => s.project?.root ?? null);
  const [got, setGot] = useState<{ root: string; files: EngineProjectFiles | null } | null>(null);
  useEffect(() => {
    if (!open || !root) return;
    let current = true;
    void call(commands.engineProjectFiles(root))
      .then((files) => current && setGot({ root, files }))
      .catch(() => current && setGot({ root, files: null }));
    return () => {
      current = false;
    };
  }, [open, root]);
  const read = got !== null && got.root === root;
  return { files: read ? got.files : null, read };
}

/** Up and down, Home and End move between the menu's rows, as the frame's menu does. */
export function moveFocus(e: KeyboardEvent<HTMLDivElement>) {
  const rows = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button:not([disabled])")];
  const at = rows.indexOf(document.activeElement as HTMLButtonElement);
  const to =
    e.key === "ArrowDown"
      ? (at + 1) % rows.length
      : e.key === "ArrowUp"
        ? (at - 1 + rows.length) % rows.length
        : e.key === "Home"
          ? 0
          : e.key === "End"
            ? rows.length - 1
            : null;
  if (to === null) return;
  e.preventDefault();
  rows[to]?.focus();
}

export function GameMenu({
  anchor,
  open,
  onClose,
}: {
  anchor: RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
}) {
  const tx = useTx();
  const { files: listed, read } = useProjectFiles(open);
  const list = useRef<HTMLDivElement>(null);
  const files = listed?.files ?? [];
  // The folder is read first, so the menu opens once, whole, never growing under the pointer.
  useEffect(() => {
    if (!open || !read) return;
    const rows = list.current?.querySelectorAll<HTMLButtonElement>("button");
    const checked = list.current?.querySelector<HTMLButtonElement>('button[aria-checked="true"]');
    (checked ?? rows?.[0])?.focus({ preventScroll: true });
  }, [open, read]);
  const choose = (run: () => void) => {
    onClose();
    run();
  };
  return (
    <Popup
      open={open && read}
      onClose={onClose}
      anchor={anchor}
      placement="bottom-start"
      // 13 under the name's button (its foot at 30): the menu's top at the frame's 43.
      offset={13}
      unstyled
      // 3 left of the name's button, as the frame hangs it, with its line and its shadow whole
      // (the popup takes its own overflow off the element each time it measures: a class keeps ours).
      className={styles.holder}
      style={{ marginLeft: -3 }}
    >
      <div ref={list} className={styles.menu} role="menu" aria-label={tx("Game")} onKeyDown={moveFocus}>
        {files.length > 1 && (
          <>
            <div className={styles.sec}>
              {tx("Project files in this folder")}
              <span>{files.length}</span>
            </div>
            {files.map((file) => (
              <button
                key={file.file}
                type="button"
                role="menuitemradio"
                aria-checked={file.file === listed?.open}
                tabIndex={-1}
                onClick={() => choose(() => void executeAction("studio.game.projectFile", file.file))}
              >
                <span className={styles.mark}>{file.file === listed?.open && <Icon name="check" small />}</span>
                <span className={styles.words}>
                  {file.file}
                  <small>{projectFileWhat(file)}</small>
                </span>
              </button>
            ))}
            <div className={styles.rule} role="separator" />
          </>
        )}
        <button
          type="button"
          role="menuitem"
          tabIndex={-1}
          onClick={() => choose(() => void executeAction("start.newGame"))}
        >
          <span className={styles.mark} />
          <span className={styles.words}>{tx("New game")}</span>
        </button>
        <button
          type="button"
          role="menuitem"
          tabIndex={-1}
          onClick={() => choose(() => void executeAction("file.openProject"))}
        >
          <span className={styles.mark} />
          <span className={styles.words}>{tx("Open a game…")}</span>
        </button>
        <button
          type="button"
          role="menuitem"
          tabIndex={-1}
          onClick={() => choose(() => void executeAction("file.openRecent"))}
        >
          <span className={styles.mark} />
          <span className={styles.words}>{tx("Open recent")}</span>
        </button>
      </div>
    </Popup>
  );
}
