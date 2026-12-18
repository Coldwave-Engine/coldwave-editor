/**
 * Sources' side pane: the credits as the export would write them (asked of the host from the
 * engine's own sources and notes), shown before they are written. A picked file's note is the
 * inspector's "Where it came from", its file a press away in Code.
 */
import { useEffect, useState } from "react";
import { call, commands } from "@/platform/ipc";
import { useTx } from "@/platform/i18n";
import styles from "./Sources.module.css";

/** A refusal's words. */
const errorText = (e: unknown) =>
  e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : String(e);

/** The credits as they would be written into the export, shown first; written on Write. */
export function Credits({ onClose }: { onClose: () => void }) {
  const tx = useTx();
  const [text, setText] = useState<string | null>(null);
  const [said, setSaid] = useState<{ ok: boolean; line: string } | null>(null);
  useEffect(() => {
    let current = true;
    void call(commands.engineCredits()).then(
      (got) => current && setText(got),
      (e: unknown) => current && setSaid({ ok: false, line: errorText(e) }),
    );
    return () => {
      current = false;
    };
  }, []);
  const write = async () => {
    if (text === null) return;
    try {
      const where = await call(commands.engineCreditsWrite(text));
      setSaid({ ok: true, line: tx`Written to ${where}` });
    } catch (e) {
      setSaid({ ok: false, line: errorText(e) });
    }
  };
  return (
    <div className={styles.credits} role="region" aria-label={tx("Credits for export")}>
      <div className={styles.noteHead}>
        <b>credits.txt</b>
        <span>{tx("as the export will have it; nothing is written until you press Write")}</span>
        <span className={styles.grow} />
        <button type="button" className={styles.act} disabled={text === null} onClick={() => void write()}>
          {tx("Write")}
        </button>
        <button type="button" className={styles.act} onClick={onClose}>
          {tx("Close")}
        </button>
      </div>
      {said && (
        <p className={styles.note} role="status" data-ok={said.ok}>
          {said.line}
        </p>
      )}
      <pre className={styles.creditsText}>{text ?? ""}</pre>
    </div>
  );
}
