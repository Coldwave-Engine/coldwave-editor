/**
 * r289's two project tables beside the game card's others, as the project file writes them:
 * `[lods]` (the sizes a model drops a level of detail at, the band either side where both are
 * drawn, and how far anything is drawn) and `[poses]` (each model clip's length and whether it
 * goes round). What a table leaves out the engine sets; edit at the source link, as the others.
 */
import { useTx } from "@/platform/i18n";
import { Says, SectionHead } from "./GameSection";
import { useGame, type GameTables } from "./gameSaid";
import styles from "./Studio.module.css";

export function LodsTable({ lods, at }: { lods: NonNullable<GameTables["lods"]>; at?: number }) {
  const tx = useTx();
  const open = useGame((s) => s.open.lods ?? false);
  const engines = tx("as the engine sets it");
  const sizes = lods.sizes?.replace(/^\[\s*|\s*\]$/g, "") ?? null;
  // `far = 0` is no cut, as the reference says it; anything else is metres from the eye.
  const far = lods.far === null ? null : Number(lods.far) === 0 ? tx("no cut") : `${lods.far} m`;
  const sum = [sizes && tx`levels at ${sizes}`, far && tx`drawn to ${far}`].filter(Boolean).join(" · ");
  return (
    <div role="group" className={styles.part} aria-label={tx("Levels of detail")}>
      <SectionHead name="lods" title={tx("Levels of detail")} sum={sum || engines} at={at} />
      {open && (
        <div className={styles.partBody}>
          <Says label={tx("Sizes")}>{sizes ?? engines}</Says>
          <Says label={tx("Band")}>{lods.band ?? engines}</Says>
          <Says label={tx("Drawn to")}>{far ?? engines}</Says>
        </div>
      )}
    </div>
  );
}

export function PosesTable({ poses, at }: { poses: NonNullable<GameTables["poses"]>; at?: number }) {
  const tx = useTx();
  const open = useGame((s) => s.open.poses ?? false);
  const count = poses.length;
  return (
    <div role="group" className={styles.part} aria-label={tx("Model clips")}>
      <SectionHead name="poses" title={tx("Model clips")} sum={String(count)} at={at} />
      {open && (
        <div className={styles.partBody}>
          {poses.map((pose) => (
            <Says key={pose.name} label={pose.name}>
              {[pose.seconds && `${pose.seconds} s`, pose.loop ? tx("goes round") : tx("holds its end")]
                .filter(Boolean)
                .join(" · ")}
            </Says>
          ))}
        </div>
      )}
    </div>
  );
}
