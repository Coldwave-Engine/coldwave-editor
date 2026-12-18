/**
 * Send back's form (agents frame 9), where it was opened: on a copy's card in Party, or under the
 * change on trial. The common reasons as chips, and chips of the thing, the moment and the place
 * you are looking at, each one press to take off; Send back and Cancel. Your own words are
 * written in the hand's composer, the one place words to an agent are written, which Send back
 * opens with the chips in it. After it, one line says what happened.
 */
import { useTrial } from "./trial";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { REASONS, toggleChip, toggleReason, useSendBack } from "./sendBackModel";
import { Icon } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
import clsx from "clsx";
import styles from "./SendBack.module.css";

/** Above the change on trial: Send back's form while it is open there, then what was said. */
export function SendBackAbove() {
  const open = useSendBack((s) => s.open?.key === "trial");
  const said = useSendBack((s) => s.said.trial);
  const onTrial = useTrial((s) => s.changes.length > 0);
  return open || (said && !onTrial) ? <SendBackForm target="trial" /> : null;
}

/** The form for `target` ("copy:NAME" or "trial") while it is open there, else the last send's line. */
export function SendBackForm({ target }: { target: string }) {
  const tx = useTx();
  const open = useSendBack((s) => (s.open?.key === target ? s.open : null));
  const { reasons, chips, off, busy } = useSendBack();
  const said = useSendBack((s) => s.said[target]);
  if (!open && said?.sent && target === "trial")
    // Sent back with the person's words: one line, and the way back (agents frame 9's .vxa-bk).
    return (
      <div className={styles.back} role="status" data-testid="send-back-said" data-sent="">
        <Icon name="reset" small />
        <span>{said.line}</span>
        <span className={kit.grow} />
        <button
          type="button"
          className={clsx(kit.btn, kit.quiet)}
          onClick={() => void executeAction("studio.step.undo", { sure: true })}
        >
          {tx("Back on trial")}
        </button>
      </div>
    );
  if (!open)
    return said ? (
      <p
        className={styles.said}
        role="status"
        data-where={target === "trial" ? "trial" : "copy"}
        data-sent={said.sent || undefined}
        data-testid="send-back-said"
      >
        {said.line}
      </p>
    ) : null;
  const who = open.who;
  return (
    <div
      className={styles.form}
      role="group"
      aria-label={tx`Send back to ${who}`}
      data-where={target === "trial" ? "trial" : "copy"}
      data-testid="send-back"
    >
      <div className={styles.chips} role="group" aria-label={tx("Reasons")}>
        {REASONS.map((r) => (
          <button
            key={r}
            type="button"
            title={tx(r)}
            className={styles.chip}
            aria-pressed={reasons.includes(r)}
            onClick={() => toggleReason(r)}
          >
            {tx(r)}
          </button>
        ))}
      </div>
      <div className={styles.chips} role="group" aria-label={tx("What you are looking at")}>
        {chips.map((c) => (
          <button
            key={c.kind}
            type="button"
            className={styles.chip}
            data-kind={c.kind}
            aria-pressed={!off.includes(c.kind)}
            title={tx("Press to leave it out")}
            onClick={() => toggleChip(c.kind)}
          >
            <span className={styles.kind}>
              {c.kind === "thing" ? tx("thing") : c.kind === "moment" ? tx("moment") : tx("place")}
            </span>{" "}
            {c.text}
          </button>
        ))}
      </div>
      <div className={styles.go}>
        <span className={styles.quiet}>
          {open.key === "trial"
            ? tx("Off trial; its composer opens with these for your words.")
            : tx("Nothing lands; its composer opens with these for your words.")}
        </span>
        <button type="button" onClick={() => void executeAction("studio.sendBack.close")}>
          {tx("Cancel")}
        </button>
        {open.key === "trial" && (
          <button
            type="button"
            onClick={() => {
              void executeAction("studio.sendBack.close");
              void executeAction("studio.trial.discard");
            }}
          >
            {tx("Not this one")}
          </button>
        )}
        <button
          type="button"
          data-primary=""
          disabled={busy}
          onClick={() => void executeAction("studio.sendBack.send")}
        >
          {busy ? tx("Sending…") : tx("Send back")}
        </button>
      </div>
    </div>
  );
}
