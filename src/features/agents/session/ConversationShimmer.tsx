import clsx from "clsx";
import { tx } from "@/platform/i18n";
import styles from "../Session.module.css";

export function ConversationShimmer({
  title,
  avatarDataUrl,
  label = "Loading conversation…",
}: {
  title?: string;
  avatarDataUrl?: string;
  label?: string;
}) {
  return (
    <div className={styles.loadingShimmer} role="status" aria-live="polite" aria-label="Loading">
      <div className={styles.shimmerGroup}>
        <div className={styles.shimmerHeader}>
          {avatarDataUrl ? (
            <img src={avatarDataUrl} alt="" width={18} height={18} className={styles.authorAvatar} />
          ) : (
            <span className={styles.shimmerAvatar} aria-hidden="true" />
          )}
          <span className={styles.shimmerAuthor}>
            {title || <span className={clsx(styles.shimmerBar, styles.shimmerBarShort)} aria-hidden="true" />}
          </span>
        </div>
        <div className={styles.shimmerLines} aria-hidden="true">
          <span className={clsx(styles.shimmerBar, styles.shimmerBarWide)} />
          <span className={clsx(styles.shimmerBar, styles.shimmerBarMid)} />
        </div>
      </div>

      <div className={clsx(styles.shimmerGroup, styles.shimmerGroupUser)} aria-hidden="true">
        <span className={clsx(styles.shimmerBubble)} />
      </div>

      <div className={styles.shimmerGroup}>
        <div className={styles.shimmerLines} aria-hidden="true">
          <span className={clsx(styles.shimmerBar, styles.shimmerBarFull)} />
          <span className={clsx(styles.shimmerBar, styles.shimmerBarWide)} />
          <span className={clsx(styles.shimmerBar, styles.shimmerBarShort)} />
        </div>
        <div className={styles.shimmerStatusRow}>
          <span className={styles.shimmerPulseDot} aria-hidden="true" />
          <span className={clsx(styles.shimmerStatusText, styles.shimmer)}>{tx(label)}</span>
        </div>
      </div>
    </div>
  );
}
