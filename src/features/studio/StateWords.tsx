/** Words that give way to the mark before them where the transport is narrow
 *  (StateWords.module.css): the test's ✓ or ✕, Record's red dot. They stay the text, and the title says them. */
import styles from "./StateWords.module.css";

/** `short`: the word that stands for them where the transport is narrowest (make frame 10's "passes"). */
export function StateWords({ children, short }: { children: string; short?: string }) {
  return (
    <>
      <span className={styles.words}>{children}</span>
      {/* Drawn from its attribute, so the text and the title stay the whole words. */}
      {short && <span className={styles.short} data-short={short} aria-hidden="true" />}
    </>
  );
}
