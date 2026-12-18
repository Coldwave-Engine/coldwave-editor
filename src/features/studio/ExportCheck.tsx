/**
 * One check before the export leaves (ExportView.tsx): its sign, its name, a short value at the
 * right and its words under; and the signs of the export's part of the window.
 */
import type { ReactNode } from "react";
import styles from "./ExportView.module.css";

/** The signs of this part, drawn like the rest of the window's: a 16 box, a 1.4 stroke. */
const SIGNS = {
  desktop: "M2.5 3h11v7.5h-11zM6 13.5h4M8 10.5v3",
  web: "M8 1.8a6.2 6.2 0 1 0 0 12.4A6.2 6.2 0 0 0 8 1.8zM1.8 8h12.4M8 1.8C6.2 3.6 5.4 5.6 5.4 8s.8 4.4 2.6 6.2c1.8-1.8 2.6-3.8 2.6-6.2S9.8 3.6 8 1.8z",
  back: "M9.6 3.6L5.2 8l4.4 4.4M5.6 8h6",
  pass: "M8 1.8a6.2 6.2 0 1 0 0 12.4A6.2 6.2 0 0 0 8 1.8zM5.3 8.2l1.9 1.9 3.6-3.8",
  warn: "M8 2.4l6 10.8H2zM8 6.6v3.2M8 11.6v.2",
  fail: "M8 1.8a6.2 6.2 0 1 0 0 12.4A6.2 6.2 0 0 0 8 1.8zM5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4",
  wait: "M8 1.8a6.2 6.2 0 1 0 0 12.4A6.2 6.2 0 0 0 8 1.8z",
  folder: "M2 4.2v8.4h12V5.6H8L6.6 3.6H2z",
} as const;

export function Sign({ name, small }: { name: keyof typeof SIGNS; small?: boolean }) {
  const px = small ? 14 : 16;
  return (
    <svg className={styles.sign} width={px} height={px} viewBox="0 0 16 16" aria-hidden="true">
      <path d={SIGNS[name]} />
    </svg>
  );
}

export type CheckState = "wait" | "pass" | "warn" | "fail";

/** One check before the export leaves: its sign, its name, a short value at the right, its words under. */
export function Check({
  state,
  title,
  small,
  children,
}: {
  state: CheckState;
  title: string;
  small?: string | null;
  children?: ReactNode;
}) {
  return (
    <div className={styles.check} data-state={state} role="listitem">
      <Sign name={state} small />
      <b>{title}</b>
      {small ? <small>{small}</small> : <span />}
      {children && <div className={styles.checkText}>{children}</div>}
    </div>
  );
}
