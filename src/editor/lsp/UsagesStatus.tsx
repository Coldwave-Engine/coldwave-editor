import { useUsagesStatus } from "./usagesStatusStore";
import styles from "./Popups.module.css";

/** Status bar text while ⌘⇧F7 usages are highlighted ("3 usages of 'x' found…"). */
export function UsagesStatus() {
  const text = useUsagesStatus((s) => s.text);
  if (!text) return null;
  return (
    <span className={styles.statusMessage} role="status" title={text}>
      {text}
    </span>
  );
}
