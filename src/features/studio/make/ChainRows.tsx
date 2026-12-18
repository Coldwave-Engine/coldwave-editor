/** Kept steps in the Inspector's source note, using its existing fact rows. */
import { Fragment } from "react";
import { useTx } from "@/platform/i18n";
import { useSources } from "../notes";
import { chainOf, costWords, type ChainFile } from "./chain";
import studioCss from "../Studio.module.css";
import styles from "./ChainRows.module.css";

export function ChainRows({ path }: { path: string }) {
  const tx = useTx();
  const notes = useSources((s) => s.notes);
  const chain = chainOf(notes, path);
  if (!chain?.steps.length) return null;
  const n = chain.steps.length;
  return (
    <div data-testid="source-chain">
      <div className={studioCss.kv}>
        <span className={studioCss.kvName}>{tx("Chain")}</span>
        <span className={studioCss.kvValue}>{n === 1 ? tx("a chain of 1 step") : tx`a chain of ${n} steps`}</span>
      </div>
      {chain.steps.map((file) => (
        <Fragment key={file.step}>
          <Row file={file} step={file.step} picked={file.path === path} />
          {file.earlier.map((earlier) => (
            <Row key={earlier.path} file={earlier} step={file.step} picked={earlier.path === path} earlier />
          ))}
        </Fragment>
      ))}
    </div>
  );
}

function Row({ file, step, picked, earlier }: { file: ChainFile; step: number; picked: boolean; earlier?: boolean }) {
  const tx = useTx();
  const cost = costWords(file.note);
  return (
    <div className={studioCss.kv} data-path={file.path} aria-current={picked || undefined}>
      <span className={studioCss.kvName}>{tx`step ${step}`}</span>
      <span className={studioCss.kvValue}>
        <span className={styles.file}>{file.path}</span>
        {cost && (
          <span data-source="" data-state="quiet">
            {file.note.cost === undefined ? tx("stub · no cost") : cost}
          </span>
        )}
        {earlier && (
          <span data-source="" data-state="quiet">
            {tx("kept earlier")}
          </span>
        )}
        {picked && <span>{tx("picked")}</span>}
      </span>
    </div>
  );
}
