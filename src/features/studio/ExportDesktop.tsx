/**
 * The inspector of the export for this computer, as the frame draws it: The program (its name
 * and where the name comes from, its window), The display (ExportDisplay.tsx), Plays on, The folder with what the export wrote,
 * and the other systems, which are coming.
 */
import { useEffect, useState } from "react";
import { useTx } from "@/platform/i18n";
import { call, commands, type EngineExportGroup } from "@/platform/ipc";
import { T } from "@/ui";
import { DisplaySection } from "./ExportDisplay";
import { Field, Section, under, WindowSizeField } from "./ExportFields";
import { size } from "./ship";
import { useStudio } from "./store";
import styles from "./ExportView.module.css";

/** The project file's own `title`, at its top before any table (a `[web] title` is the page's). */
function topTitle(text: string): string | null {
  const top = text.split(/^\s*\[/m)[0] ?? "";
  return /^title\s*=\s*"([^"]*)"/m.exec(top)?.[1] ?? null;
}

/** The title the project file gives the game, read from it; null when it gives none. */
function useGameTitle(): { title: string | null; read: boolean } {
  const project = useStudio((s) => s.project);
  const [got, setGot] = useState<{ project: string; title: string | null } | null>(null);
  useEffect(() => {
    if (!project) return;
    let current = true;
    void call(commands.fsReadText(project))
      .then((text) => current && setGot({ project, title: topTitle(text) }))
      .catch(() => current && setGot({ project, title: null }));
    return () => {
      current = false;
    };
  }, [project]);
  const read = got !== null && got.project === project;
  return { title: read ? got.title : null, read };
}

/**
 * The player's name as the engine names it: the file it wrote when an export has run, else the
 * project's title, else the folder's name. Null while the project file is read.
 */
export function usePlayerName(player: string | undefined): string | null {
  const folder = useStudio((s) => s.project?.split(/[\\/]/).slice(-2, -1)[0] ?? null);
  const { title, read } = useGameTitle();
  return player ?? (read ? (title ?? folder) : null);
}

export function DesktopSections({ player, desk }: { player: string | undefined; desk: EngineExportGroup | undefined }) {
  const tx = useTx();
  const folder = useStudio((s) => s.project?.split(/[\\/]/).slice(-2, -1)[0] ?? null);
  const { title } = useGameTitle();
  const deskPlayer = desk?.files.find((f) => !f.path.includes("/"));
  const deskGame = under(desk, (p) => p.startsWith("game/"));
  const deskCount = deskGame.files.length;
  // The player is named as the engine names it: the project's title, else the folder's name.
  const name = player ?? title ?? folder;
  const total = desk ? size(desk.bytes) : "";
  const files = desk?.files.length ?? 0;
  const held = !desk ? null : files === 1 ? tx`${total} in 1 file` : tx`${total} in ${files} files`;
  return (
    <>
      <Section title={tx("The program")}>
        <Field name={tx("Name")}>
          {name && <span className={styles.nameValue}>{name}</span>}
          <span className={styles.fieldQuiet}>
            {title !== null ? tx("from the game's title") : tx("from the folder's name")}
          </span>
        </Field>
        <Field name={tx("Window")}>
          <WindowSizeField />
        </Field>
      </Section>
      <DisplaySection />
      <Section title={tx("Plays on")}>
        <Field name={tx("System")} words>
          {tx("computers of the same kind as this one")}
        </Field>
        <Field name={tx("Signed")} words>
          {tx("no: the system asks the first time")}
        </Field>
        <Field name={tx("Installer")} words>
          {tx("none: the folder is the game")}
        </Field>
      </Section>
      <Section title={tx("The folder")} value={held}>
        {desk ? (
          <>
            <Field name={tx("The player")}>{size(deskPlayer?.bytes ?? 0)}</Field>
            <Field name={tx("Your game")}>
              {size(deskGame.bytes)}
              <span className={styles.fieldQuiet}>
                {deskCount === 1 ? tx("in 1 file, as written") : tx`in ${deskCount} files, as written`}
              </span>
            </Field>
          </>
        ) : (
          <p className={styles.costNote}>
            <T>Export for this computer to see what its folder holds.</T>
          </p>
        )}
      </Section>
      <Section title={tx("Other systems")} value={tx("coming")} folded>
        <p className={styles.costNote}>
          <T>Players for the other two desktop systems are coming.</T>
        </p>
      </Section>
    </>
  );
}
