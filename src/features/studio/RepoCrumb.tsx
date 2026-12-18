/**
 * The repository's door in a game's bar. When the game's folder is a repository, its branch
 * stands quietly after the scene: the branch mark, the name, "↑1" for commits not pushed and
 * "↓2" for commits to bring in (neither when there are none). It opens the frame's menu:
 * Update, Commit the changes…, Push N commits… (off with none), the branches with the one
 * checked out checked, New branch…; each opens the editor's own dialog for it. Not a
 * repository: nothing is drawn.
 *
 * What it says is read from the editor's own source control state (`useVcs`), which the
 * editor keeps current; nothing here watches the folder. The branches are read when the menu
 * opens, by the editor's own loader.
 */
import { useEffect, useRef, useState } from "react";
import clsx from "clsx";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { Popup } from "@/ui";
import { Icon } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
import { checkoutBranch } from "@/features/vcs/branchOps";
import { loadBranches, useVcs } from "@/features/vcs/store";
import { moveFocus } from "./GameMenu";
import menu from "./GameMenu.module.css";
import surface from "./Surface.module.css";
import styles from "./RepoCrumb.module.css";

/** What the crumb and its menu say of the repository; null when the folder is not one. */
export function repositoryNow(vcs: Pick<ReturnType<typeof useVcs.getState>, "available" | "branch">) {
  const branch = vcs.available ? vcs.branch : null;
  if (!branch) return null;
  return {
    // A detached HEAD has no branch: its commit, short, stands for the name.
    name: branch.head ?? branch.headCommit?.slice(0, 7) ?? "",
    onBranch: branch.head !== null,
    toPush: branch.outgoing?.count ?? branch.ahead,
    toBringIn: branch.behind,
  };
}

export function RepoCrumb() {
  const tx = useTx();
  const now = useVcs((s) => repositoryNow(s)?.name ?? null);
  const toPush = useVcs((s) => repositoryNow(s)?.toPush ?? 0);
  const toBringIn = useVcs((s) => repositoryNow(s)?.toBringIn ?? 0);
  const crumb = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  if (now === null) return null;
  const said = [
    tx`The game's folder is a repository: on ${now}`,
    toPush === 1 ? tx("1 commit not pushed") : toPush ? tx`${toPush} commits not pushed` : "",
    toBringIn ? tx`${toBringIn} to bring in` : "",
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <>
      <button
        ref={crumb}
        type="button"
        className={clsx(surface.crumb, surface.crumbQuiet, styles.repo)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={tx("Repository")}
        title={said}
        data-testid="studio-repo"
        onClick={() => setOpen((was) => !was)}
      >
        <svg className={clsx(kit.i, kit.small)} viewBox="0 0 16 16" aria-hidden="true">
          <circle cx="5" cy="3.6" r="1.6" />
          <circle cx="5" cy="12.4" r="1.6" />
          <circle cx="11" cy="5" r="1.6" />
          <path d="M5 5.2v5.6M11 6.6c0 2.6-6 1.8-6 4.2" />
        </svg>
        <span className={styles.name}>{now}</span>
        {(toPush > 0 || toBringIn > 0) && (
          <span className={styles.counts}>
            {[toPush ? `↑${toPush}` : "", toBringIn ? `↓${toBringIn}` : ""].filter(Boolean).join(" ")}
          </span>
        )}
        <Icon name="cd" small />
      </button>
      {open && <RepoMenu anchor={crumb} onClose={() => setOpen(false)} toPush={toPush} toBringIn={toBringIn} />}
    </>
  );
}

function RepoMenu({
  anchor,
  onClose,
  toPush,
  toBringIn,
}: {
  anchor: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  toPush: number;
  toBringIn: number;
}) {
  const tx = useTx();
  const head = useVcs((s) => s.branch?.head ?? null);
  const all = useVcs((s) => s.branches);
  const [read, setRead] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  // Drawn only while open. The branches are read first, so the menu opens once, whole, never
  // growing under the pointer.
  useEffect(() => {
    let current = true;
    void loadBranches()
      .catch(() => [])
      .then(() => current && setRead(true));
    return () => {
      current = false;
    };
  }, []);
  useEffect(() => {
    if (read) list.current?.querySelector<HTMLButtonElement>("button:not([disabled])")?.focus({ preventScroll: true });
  }, [read]);
  const branches = all.filter((b) => !b.remote);
  const choose = (run: () => void) => {
    onClose();
    run();
  };
  const row = (label: string, run: () => void, more?: { second?: string; off?: boolean }) => (
    <button type="button" role="menuitem" tabIndex={-1} disabled={more?.off} onClick={() => choose(run)}>
      <span className={menu.mark} />
      <span className={menu.words}>
        {label}
        {more?.second && <small>{more.second}</small>}
      </span>
    </button>
  );
  const counts = [toPush ? tx`${toPush} to push` : "", toBringIn ? tx`${toBringIn} to bring in` : ""]
    .filter(Boolean)
    .join(" · ");
  return (
    <Popup open={read} onClose={onClose} anchor={anchor} placement="bottom-start" offset={4} unstyled>
      <div
        ref={list}
        className={clsx(menu.menu, styles.menu)}
        role="menu"
        aria-label={tx("Repository")}
        onKeyDown={moveFocus}
      >
        <div className={menu.sec}>
          {tx("Repository")}
          <span>{counts}</span>
        </div>
        {row(tx("Update"), () => void executeAction("vcs.update"), {
          second:
            toBringIn === 1
              ? tx("Bring in 1 commit")
              : toBringIn
                ? tx`Bring in ${toBringIn} commits`
                : tx("Bring in what others pushed"),
        })}
        {row(tx("Commit the changes…"), () => void executeAction("vcs.commit"))}
        {row(
          toPush === 1 ? tx("Push 1 commit…") : toPush ? tx`Push ${toPush} commits…` : tx("Push…"),
          () => void executeAction("vcs.push"),
          { off: toPush === 0 },
        )}
        <div className={menu.sec}>
          {tx("Branches")}
          <span>{branches.length}</span>
        </div>
        {branches.map((branch) => (
          <button
            key={branch.name}
            type="button"
            role="menuitemradio"
            aria-checked={branch.name === head}
            tabIndex={-1}
            onClick={() =>
              choose(() => branch.name !== head && void checkoutBranch({ name: branch.name, remote: false }))
            }
          >
            <span className={menu.mark}>{branch.name === head && <Icon name="check" small />}</span>
            <span className={menu.words}>{branch.name}</span>
          </button>
        ))}
        {row(tx("New branch…"), () => void executeAction("vcs.newBranch"))}
      </div>
    </Popup>
  );
}
