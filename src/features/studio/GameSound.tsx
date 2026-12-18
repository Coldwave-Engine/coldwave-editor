/** Sound's distances, alongside the game card's other project tables; edit at its source link. */
import { useTx } from "@/platform/i18n";
import { Says, SectionHead } from "./GameSection";
import { useGame, type GameTables } from "./gameSaid";
import styles from "./Studio.module.css";

export function SoundTable({ sound, at }: { sound: NonNullable<GameTables["sound"]>; at?: number }) {
  const tx = useTx();
  const open = useGame((s) => s.open.sound ?? false);
  const distance = (value: string | null) => (value === null ? tx("as the engine sets it") : `${value} m`);
  return (
    <div role="group" className={styles.part} aria-label={tx("Sound")}>
      <SectionHead name="sound" title={tx("Sound")} sum={tx("Distance fade")} at={at} />
      {open && (
        <div className={styles.partBody}>
          <Says label={tx("Full within")}>{distance(sound.near)}</Says>
          <Says label={tx("Silent past")}>{distance(sound.far)}</Says>
        </div>
      )}
    </div>
  );
}
