/**
 * The left column's Find field, as the frame draws it: a box with the find mark before its
 * words ("Find"), the mark and the hint in the quietest ink. Esc clears what was typed.
 */
import clsx from "clsx";
import { useTx } from "@/platform/i18n";
import { Icon } from "@/ui/kit/Icon";
import styles from "./FindField.module.css";

export function FindField({
  query,
  setQuery,
  docked = true,
  label,
  placeholder,
}: {
  query: string;
  setQuery: (query: string) => void;
  /** In the left column, as the frame's tree has it; the list over the picture is tighter. */
  docked?: boolean;
  /** What it finds, for a reader: the Things tree's things unless said. */
  label?: string;
  /** Its hint, "Find" unless said (the Assets tab names the folder its files share). */
  placeholder?: string;
}) {
  const tx = useTx();
  return (
    <label className={clsx(styles.field, docked && styles.docked)}>
      <Icon name="find" small className={styles.mark} />
      <input
        type="search"
        className={styles.input}
        aria-label={label ?? tx("Find a thing")}
        placeholder={placeholder ?? tx("Find")}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && query) {
            e.stopPropagation();
            setQuery("");
          }
        }}
      />
    </label>
  );
}
