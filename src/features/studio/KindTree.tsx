/**
 * A tree by kind, as the Things tree draws it: a kind's head (its mark, its words, its count,
 * and while shut whose hand is inside it) with what is in it a level under it. The Things tree
 * and Code's list of the game's files both draw their kinds with it; what a press does is
 * theirs.
 */
import type { ReactNode } from "react";
import { Icon, type IconName } from "@/ui/kit/Icon";
import styles from "./Surface.module.css";

export interface Hand {
  agent: string;
  /** The first agent's colour (blue), the second's or the third's. */
  tone: "blu" | "ag2" | "ag3";
}

/**
 * A kind of the tree: its mark, its words and its count, the things in it a level under it.
 * Shut, it says whose hand is inside it when an agent is working on one of its things.
 */
export function KindGroup({
  head,
  open,
  hand = null,
  onToggle,
  children,
}: {
  /** What the head shows: the kind's key, its words (already in the person's language), its mark and its count. */
  head: {
    id: string;
    label: string;
    mark: IconName;
    /** A number, or words such as the tests' "3/3". */
    count: number | string;
    /** A mark after the count, beside it and not its colour: all well (a check) or not (a cross), and its words. */
    verdict?: { ok: boolean; says: string };
  };
  open: boolean;
  hand?: Hand | null;
  /** Opens or shuts it. */
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <>
      <button
        type="button"
        role="option"
        aria-selected={false}
        aria-expanded={open}
        data-kind={head.id}
        className={styles.thing}
        onClick={onToggle}
      >
        <Chevron open={open} />
        <Icon name={head.mark} small className={styles.rowIcon} />
        <span className={styles.groupName}>{head.label}</span>
        {!open && hand && (
          <span className={styles.kindHand} data-tone={hand.tone}>
            {hand.agent}
          </span>
        )}
        <span className={styles.count}>{head.count}</span>
        {head.verdict && (
          <span role="img" aria-label={head.verdict.says} data-verdict={head.verdict.ok ? "ok" : "bad"}>
            <Icon name={head.verdict.ok ? "check" : "x"} small />
          </span>
        )}
      </button>
      {open && children}
    </>
  );
}

/** Whether a group of the tree is open. */
export function Chevron({ open }: { open: boolean }) {
  return <Icon name={open ? "cd" : "cr"} small className={styles.chevron} />;
}
