/**
 * The exported web page playing in the Export view's picture, and its controls over it, as the
 * frame draws them: Load it again, and Sound. The page plays from another origin, so its sound
 * is the engine's own option: unpressed, the page is opened again with `?mute` (no sound at
 * all); pressed, without it, as the engine wrote it. Sound is offered only when the page the
 * engine wrote reads that option.
 */
import clsx from "clsx";
import { useEffect, useState, type ReactNode } from "react";
import { useTx } from "@/platform/i18n";
import { call, commands } from "@/platform/ipc";
import { Icon } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
import styles from "./ExportView.module.css";

/** The address of the exported page with the engine's `mute` option beside any other. */
function withMute(url: string): string {
  const at = new URL(url);
  at.searchParams.set("mute", "");
  return at.toString().replace(/mute=(&|$)/, "mute$1");
}

/**
 * Whether the exported page in `folder` takes `?mute`: the engine writes the option's reading
 * into the page of a game that has sounds; an older engine's page, or a silent game's, does not.
 */
function usePageMutes(folder: string | null): boolean {
  const [read, setRead] = useState<{ folder: string; mutes: boolean } | null>(null);
  useEffect(() => {
    if (!folder) return;
    let current = true;
    void call(commands.fsReadText(`${folder}/index.html`))
      .then((page) => current && setRead({ folder, mutes: page.includes('options.has("mute")') }))
      .catch(() => current && setRead({ folder, mutes: false }));
    return () => {
      current = false;
    };
  }, [folder]);
  return folder !== null && read?.folder === folder && read.mutes;
}

/**
 * The exported page served at `served` from the export in `folder`: the page itself, and its
 * controls, each placed by the view where the frame has it.
 */
export function useExportedPage(
  served: string | null,
  folder: string | null,
): { page: ReactNode; controls: ReactNode } {
  const tx = useTx();
  const [loads, setLoads] = useState(0);
  const [muted, setMuted] = useState(false);
  const mutable = usePageMutes(folder);
  if (!served) return { page: null, controls: null };
  return {
    page: (
      <iframe
        key={loads}
        className={styles.page}
        src={muted && mutable ? withMute(served) : served}
        title={tx("The exported page, running here")}
      />
    ),
    controls: (
      <div className={clsx(kit.float, styles.stageTools)}>
        <button
          type="button"
          className={kit.ib}
          title={tx("Load it again")}
          aria-label={tx("Load it again")}
          onClick={() => setLoads((n) => n + 1)}
        >
          <Icon name="reset" />
        </button>
        {mutable && (
          <button
            type="button"
            className={kit.ib}
            aria-pressed={!muted}
            title={tx("Sound")}
            aria-label={tx("Sound")}
            onClick={() => setMuted((now) => !now)}
          >
            <Icon name="sound" />
          </button>
        )}
      </div>
    ),
  };
}
