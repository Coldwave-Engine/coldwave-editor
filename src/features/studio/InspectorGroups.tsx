/**
 * The docked Inspector's parts in the person's words, as its frame names them: Sprite,
 * Animation, Body, Script and Tags, never the engine's part names alone. How a thing moves and
 * collides is one Body, the engine's `Body`, `Collider` and `Mover` under it; a part with no
 * fields is a tag (the game's own `Hero`, the engine's `Screen`), all of them one Tags line.
 */
import clsx from "clsx";
import type { ReactNode } from "react";
import { tx as say, useTx } from "@/platform/i18n";
import type { EngineComponentValues } from "@/platform/ipc";
import { Icon as KitIcon } from "@/ui/kit/Icon";
import { plainName } from "./groups";
import { RemovePart } from "./PartControls";
import { showPart, usePartFolds } from "./parts";
import look from "./PartLook.module.css";
import styles from "./Studio.module.css";

/** The engine's parts that are one Body, in the order they are shown under it. */
export const BODY_PARTS: readonly string[] = ["Body", "Collider", "Mover"];

/** A part's name as the frame says it; the engine's name in plain words for any other. */
export function partWord(component: string): string {
  switch (component) {
    case "Clip":
      return say("Animation");
    case "Body":
      return say("Motion");
    case "Collider":
      return say("Shape");
    case "Mover":
      return say("Walking");
    default:
      return plainName(component);
  }
}

/** A part a thing carries only to be found by it: it has no fields. */
export const isTag = (values: EngineComponentValues) => values.fields.length === 0;

/** A section of the docked Inspector that folds on its head and says itself in brief when shut. */
export function Folding({
  name,
  title,
  sum,
  openAtRest,
  children,
  label = title,
  nested = false,
}: {
  name: string;
  title: string;
  sum: ReactNode;
  openAtRest: boolean;
  children: ReactNode;
  /** What a screen reader calls it, where the title would be another region's name too. */
  label?: string;
  /** Its body is other parts, a step in from its head (Body). */
  nested?: boolean;
}) {
  const open = usePartFolds((s) => s.chosen[name] ?? openAtRest);
  return (
    <section className={clsx(styles.part, look.endOf)} aria-label={label} data-group={name}>
      <div className={styles.partHead}>
        <button
          type="button"
          className={clsx(styles.partFold, look.fold)}
          aria-expanded={open}
          onClick={() => showPart(name, !open)}
        >
          <KitIcon name={open ? "cd" : "cr"} className={styles.partChevron} />
          {title}
        </button>
        {!open && <span className={styles.partSum}>{sum}</span>}
      </div>
      {open && <div className={clsx(styles.partBody, nested && look.groupBody)}>{children}</div>}
    </section>
  );
}

/** How the thing moves and collides: one Body, each of the engine's parts of it under it. */
export function BodyGroup({ parts, sum, children }: { parts: readonly string[]; sum: string; children: ReactNode }) {
  const tx = useTx();
  if (parts.length === 0) return null;
  return (
    <Folding
      name="group:body"
      title={tx("Body")}
      label={tx("Body: how it moves and collides")}
      sum={sum}
      openAtRest={false}
      nested
    >
      {children}
    </Folding>
  );
}

/** The thing's tags: the parts it has with no fields, each taken off by its name. */
export function Tags({ tags }: { tags: readonly string[] }) {
  const tx = useTx();
  const words = tags.map((t) => plainName(t).toLowerCase());
  return (
    <Folding name="group:tags" title={tx("Tags")} sum={words.join(", ") || tx("none")} openAtRest={false}>
      {tags.length === 0 ? (
        <p className={styles.partEmpty}>{tx("No tags")}</p>
      ) : (
        tags.map((tag, i) => (
          <div key={tag} className={styles.kv} data-tag={tag}>
            <span className={styles.kvName}>{words[i]}</span>
            <span className={styles.kvValue} />
            <RemovePart component={tag} />
          </div>
        ))
      )}
    </Folding>
  );
}
