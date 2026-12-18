/**
 * "What to try", under the passes of the Profiler's Frames: the levers the engine ranks for a
 * faster game (`optimize.levers`), the four highest, each with how to pull it and whether it may
 * change a picture. Each is solved either way, equally: by hand (make a copy, change it there,
 * hold it to the game) or by asking the agent. A copy held to the game says its verdict
 * (`optimize.try`): accepted, a quality trade for the owner, or rejected, with why.
 */
import { useEffect, useState } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { ProfilerAsk } from "./profilerAsk";
import { readCopies, useCopies } from "./copies";
import { forgetOptimize, readLevers, useOptimize, type Lever, type Verdict } from "./optimize";
import { useStudio } from "./store";
import own from "./OptimizeLevers.module.css";
import styles from "./Surface.module.css";

/** How many levers are shown: the highest. */
const SHOWN = 4;

export function OptimizeLevers() {
  const tx = useTx();
  const { engine, levers, verdicts } = useOptimize();
  const project = useStudio((s) => s.project);
  // Another game's levers and verdicts are not shown with this one's.
  useEffect(() => forgetOptimize, [project]);
  useEffect(() => {
    void readLevers();
    void readCopies();
  }, [project]);
  const said = Object.values(verdicts);
  if ((engine !== "answers" || !levers.length) && !said.length) return null;
  return (
    <div className={own.levers} data-testid="studio-optimize">
      {levers.length > 0 && <div className={own.head}>{tx("What to try")}</div>}
      {levers.slice(0, SHOWN).map((lever) => (
        <LeverRow key={lever.name} lever={lever} />
      ))}
      {said.map((verdict) =>
        typeof verdict === "string" ? (
          <p key={verdict} className={styles.profilerNote}>
            {verdict}
          </p>
        ) : (
          <VerdictCard key={verdict.copy} verdict={verdict} />
        ),
      )}
    </div>
  );
}

function LeverRow({ lever }: { lever: Lever }) {
  const tx = useTx();
  const [choosing, setChoosing] = useState(false);
  const share = lever.score === null ? null : Math.round(lever.score * 100);
  return (
    <div className={own.lever} data-testid="studio-optimize-lever">
      <b title={lever.how}>{lever.name}</b>
      <span className={styles.profilerQuiet}>
        {lever.why}
        {lever.picture === "trade" ? tx(" · may change the picture") : ""}
      </span>
      <span className={own.tools}>
        {share !== null && <span className={own.share}>{tx`${share}% of a frame`}</span>}
        <button type="button" className={styles.profilerAsk} onClick={() => setChoosing(!choosing)}>
          {tx("Try it in a copy")}
        </button>
        <ProfilerAsk
          label={tx`Ask the agent to try ${lever.name}`}
          ask={() => ({
            about: `Make the game faster by "${lever.name}": ${lever.how}. The engine ranks it for: ${lever.why}.`,
            step: null,
            answers: [{ asked: "optimize.levers lever", answer: lever }],
          })}
        />
      </span>
      {choosing && <Copies lever={lever} />}
    </div>
  );
}

/** The live copies to hold to the game, or one made for the change, by hand. */
function Copies({ lever }: { lever: Lever }) {
  const tx = useTx();
  const copies = useCopies((s) => s.copies) ?? [];
  const trying = useOptimize((s) => s.trying);
  return (
    <span className={own.copies}>
      <span className={styles.profilerQuiet}>{tx("Change a copy as it says, then hold it to the game:")}</span>
      {copies.map(({ copy }) => (
        <button
          key={copy}
          type="button"
          className={styles.profilerAsk}
          disabled={trying !== null}
          onClick={() => void executeAction("studio.profiler.tryCopy", copy)}
        >
          {trying === copy ? tx`Trying ${copy}…` : tx`Hold ${copy} to the game`}
        </button>
      ))}
      <button
        type="button"
        className={styles.profilerAsk}
        onClick={() => void executeAction("studio.profiler.makeCopy", lever.name)}
      >
        {tx("Make a copy")}
      </button>
    </span>
  );
}

function verdictWords(verdict: Verdict, tx: ReturnType<typeof useTx>): string {
  switch (verdict.verdict) {
    case "accepted":
      return tx`${verdict.copy}: accepted`;
    case "trade":
      return tx`${verdict.copy}: a quality trade`;
    case "rejected":
      return tx`${verdict.copy}: rejected`;
  }
}

/** One copy's verdict, as the engine gave it: the word, why, the test, and the time against the game's. */
export function VerdictCard({ verdict }: { verdict: Verdict }) {
  const tx = useTx();
  const percent = verdict.ratio === null ? null : (Math.abs(verdict.ratio - 1) * 100).toFixed(1);
  const timing =
    verdict.timed === "within_noise"
      ? tx("within the noise")
      : percent !== null && verdict.timed === "faster"
        ? tx`${percent} % faster at the median step`
        : percent !== null && verdict.timed === "slower"
          ? tx`${percent} % slower at the median step`
          : null;
  return (
    <div
      className={own.verdict}
      data-verdict={verdict.verdict}
      data-testid="studio-optimize-verdict"
      title={verdict.text}
    >
      <b>{verdictWords(verdict, tx)}</b>
      <span>{verdict.why}</span>
      {verdict.testLine && <span className={styles.profilerQuiet}>{verdict.testLine}</span>}
      {timing !== null && <span className={styles.profilerQuiet}>{timing}</span>}
    </div>
  );
}
