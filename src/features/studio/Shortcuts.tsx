/**
 * Every key of the place in front (the game), in one list over the picture, with a field to
 * find one: each action as a person reads it (its sentence) and its keys in the keymap in use,
 * a person's own rebinding included, each key in a cap. Only what is offered here and now
 * (an action whose `when` holds in the place in front) and has a sentence, and the picture's
 * switches that have a key, under their setting names; never an id. The rows and the head's
 * count are placeKeys.ts's, the reading Find anything's row of the same name says too.
 */
import { useMemo, useState } from "react";
import { executeAction, useActions } from "@/platform/actions";
import { useContextKeys } from "@/platform/context";
import { useTx } from "@/platform/i18n";
import { formatBinding, useKeymap } from "@/platform/keymap";
import { T } from "@/ui";
import { Icon } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
import { keysCount, keysOfPlace, type Listed } from "./placeKeys";
import styles from "./Shortcuts.module.css";

export function Shortcuts() {
  const tx = useTx();
  const actions = useActions((s) => s.actions);
  const context = useContextKeys();
  const keymap = useKeymap();
  const [find, setFind] = useState("");
  // oxlint-disable-next-line react/exhaustive-deps -- the keys are read from the keymap in use.
  const place = useMemo(() => keysOfPlace(actions.values() as Iterable<Listed>, context), [actions, context, keymap]);
  const all = place.rows;
  const words = find.trim().toLowerCase();
  const rows = words ? all.filter((r) => tx(r.sentence).toLowerCase().includes(words)) : all;
  return (
    <section className={styles.shortcuts} aria-label={tx("Keys of the editor")} data-testid="studio-shortcuts">
      <header className={styles.head}>
        <h2 className={styles.title}>
          <T>Keys of the editor</T>
        </h2>
        <span className={styles.count}>{keysCount(tx, place)}</span>
        <button
          type="button"
          className={kit.ib}
          aria-label={tx("Close")}
          title={tx("Close  Esc")}
          onClick={() => void executeAction("studio.shortcuts")}
        >
          <Icon name="x" small />
        </button>
      </header>
      <input
        className={styles.find}
        type="search"
        aria-label={tx("Find a key")}
        placeholder={tx("Find a key")}
        spellCheck={false}
        value={find}
        // The list is opened to read it or to find one.
        // oxlint-disable-next-line jsx-a11y/no-autofocus
        autoFocus
        onChange={(e) => setFind(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") void executeAction("studio.shortcuts");
        }}
      />
      <table className={styles.table}>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} data-action={row.id}>
              <th scope="row">{tx(row.sentence)}</th>
              <td className={styles.keys}>
                {row.keys.map((key) => (
                  <span key={key} className={kit.kbd}>
                    {formatBinding(key)}
                  </span>
                ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
