/**
 * A test that failed, over the bottom of the game's picture, as the frame's T3 draws it: the
 * run differs at a step, the value that differs there now against what the recording has,
 * the line of the script that wrote it, and Go there and Accept. Shown while the last test of
 * the run the editor plays failed at a step the engine named; the engine's words when it
 * named no single value. Both runs drawn on one timeline wait for the engine to serve the
 * accepted run.
 *
 * Beside the code (Code's game column, 340 wide) the card is one row, compact: the run, the
 * step or stretch where it differs, Go there, and More; the rest (the value, the line, how far,
 * the engine's reason, Accept) is behind More, so the card never covers the picture.
 */
import { useState, type ReactNode } from "react";
import { executeAction } from "@/platform/actions";
import { AskAgentButton } from "./AskAgentButton";
import { useTx } from "@/platform/i18n";
import { shortcutLabel } from "@/platform/keymap";
import { Icon } from "@/ui/kit/Icon";
import { acceptedOwn, useAccepted } from "./acceptStep";
import { engineSaid, enginesSaid } from "./engineWords";
import { shownTest, testFinding, useGameTest } from "./gameTest";
import { grouped } from "./time";
import stretched from "./Stretch.module.css";
import two from "./TestCard.module.css";
import styles from "./Surface.module.css";

export function TestCard({ compact = false }: { compact?: boolean }) {
  const tx = useTx();
  // The answer opened beside the code: each new answer comes folded again.
  const [openFor, setOpenFor] = useState<string | null>(null);
  const told = useGameTest((s) => s.result);
  const picked = useGameTest((s) => s.picked);
  // The test on screen: the game's own, or another pressed in the Tests panel, named by its file
  // and not gone to (its recording is not played here).
  const result = shownTest({ result: told, picked });
  const answer = `${told?.said ?? ""}|${picked ?? ""}`;
  const open = openFor === answer;
  const setOpen = (on: boolean) => setOpenFor(on ? answer : null);
  // Just accepted: the test passes again, and the card says what the Accept rewrote.
  // Its kept pictures left as they were: looked at, and taken by a second press.
  const held = told?.accepted?.held;
  if (told?.accepted && held?.length && picked === null) return <HeldCard run={told.accepted.run} held={held} />;
  if (result?.passed && told?.accepted?.run === result.run)
    return <AcceptedCard test={result} shots={told.accepted.shots} />;
  // Accepted while another test still differs: the answer tells of that other one, and the run
  // accepted passes among its rows. The card still says what the Accept rewrote, until a test is pressed.
  const wrote = told?.accepted;
  if (wrote && picked === null && told.run !== wrote.run && told.each?.find((one) => one.run === wrote.run)?.passed) {
    return <AcceptedCard test={{ run: wrote.run, own: acceptedOwn(wrote.run) }} shots={wrote.shots} />;
  }
  if (!result || result.passed || (!result.own && result === told)) return null;
  const name = result.own ? tx("the run") : result.run;
  if (compact && !open) {
    if (result.step === null && !result.stretch) return null;
    const [step, from, to] = [result.step, result.stretch?.from, result.stretch?.to].map((n) => grouped(n ?? 0));
    // The game's own run is the one meant unless named: its row says where only, to stay whole in 340.
    const where = result.own
      ? result.step !== null
        ? tx`Differs at step ${step}`
        : tx`Differs in steps ${from}–${to}`
      : result.step !== null
        ? tx`differs at step ${step}`
        : tx`differs in steps ${from}–${to}`;
    return <CompactCard name={name} where={where} own={result.own} run={result.run} onMore={() => setOpen(true)} />;
  }
  const less = compact && (
    <button type="button" className={styles.testDo} aria-expanded="true" onClick={() => setOpen(false)}>
      {tx("Less")}
    </button>
  );
  if (result.step === null)
    return result.stretch ? (
      <StretchCard
        stretch={result.stretch}
        reason={result.reason ?? null}
        said={result.said}
        name={name}
        own={result.own}
        less={less}
      />
    ) : null;
  const step = grouped(result.step);
  const found = testFinding(result.line);
  const problem = result.problem;
  const place = problem?.file ? `${problem.file.split(/[\\/]/).pop()}:${(problem.line ?? 0) + 1}` : null;
  const value = found ? `${found.thing}.${found.field}` : null;
  // How far it differs, as the engine says it: to the recording's end, to a step, or not said.
  const what = value ?? (result.own ? tx("The run") : result.run);
  const until = result.until;
  const end = typeof until === "number" ? grouped(until) : null;
  const reach =
    until === null
      ? tx`${what} differs from step ${step} to the end.`
      : end !== null
        ? tx`${what} differs from step ${step} to step ${end}.`
        : tx`${what} differs first at step ${step}.`;
  return (
    <div className={`${styles.testCard} ${two.two}`} role="alert" data-testid="studio-test-card">
      <div className={two.first} data-card-row="">
        <svg className={styles.testCardSign} viewBox="0 0 16 16" aria-hidden="true">
          <path d="M8 1.8a6.2 6.2 0 1 0 0 12.4A6.2 6.2 0 0 0 8 1.8zM5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4" />
        </svg>
        <b>{name}</b>
        <span>{differsAt(tx, step)}</span>
        {found ? (
          <>
            <span className={styles.testCardMono}>{value}</span>
            <span>{tx("is")}</span>
            <span className={styles.testCardMono}>
              <b>{found.now}</b>
            </span>
            <span>{tx("where the recording has")}</span>
            <span className={styles.testCardMono}>
              <b>{found.was}</b>
            </span>
          </>
        ) : (
          <span className={styles.testCardSaid} title={result.said}>
            {result.line}
          </span>
        )}
        {place && (
          <>
            <span className={styles.testCardQuiet}>·</span>
            <button
              type="button"
              className={styles.testPlace}
              title={tx("Open the line that last wrote the value that differs")}
              onClick={() => void executeAction("studio.test.openLine")}
            >
              {place}
            </button>
          </>
        )}
        <span className={styles.testCardGrow} />
        {result.own && (
          <button
            type="button"
            className={styles.testCardGo}
            onClick={() => void executeAction("studio.test.goToStep")}
          >
            {tx("Go there")}
          </button>
        )}
        <AcceptButton />
        {less}
      </div>
      {/* The agent's way beside the card's own (Go there, the line, Accept): on the line under them. */}
      <div className={two.foot}>
        <div className={two.reach} data-testid="studio-test-card-reach">
          {reach}
        </div>
        <AskAgentButton
          className={styles.testCardGo}
          about={{
            words: value
              ? tx`The run differs from the recording at step ${step}: ${value} is ${found!.now} where the recording has ${found!.was}. Find why, and fix it or tell me it is meant.`
              : tx`The run differs from the recording at step ${step}. Find why, and fix it or tell me it is meant.`,
            thing: found?.thing,
            step: result.step,
            at: place && problem?.file ? `${problem.file}:${(problem.line ?? 0) + 1}` : undefined,
            said: { label: tx("the test"), text: result.said ?? result.line },
          }}
        />
      </div>
    </div>
  );
}

/** Accept: the person's word that the change is meant, whether the engine named a step or a stretch. */
function AcceptButton() {
  const tx = useTx();
  return (
    <button
      type="button"
      className={styles.testDo}
      title={tx(
        "The change is meant: what the game comes to now, and its pictures that changed, are what the test holds it to",
      )}
      onClick={() => void executeAction("studio.test.accept")}
    >
      {tx("Accept")}
    </button>
  );
}

function differsAt(tx: ReturnType<typeof useTx>, step: string): string {
  return tx`differs at step ${step}:`;
}

/**
 * A run the engine could place only in a stretch, between two of its checkpoints (it named no
 * step: the game as accepted could not be played beside it): where, why when the engine says,
 * Go there to the stretch's start, and Accept: what the engine writes on Accept does not depend
 * on its knowing the step (r185 answers a game whose rules changed this way, and the person
 * could only Accept from the actions).
 */
function StretchCard({ stretch, reason, said, name, own, less }: StretchProps) {
  const tx = useTx();
  // A run recorded with another engine can differ with nothing of the game changed: said first.
  const engines = enginesSaid(said);
  const was = engines?.was;
  const now = engines?.now;
  const why = [
    engines ? tx`Recorded with engine ${was}, played here on ${now}.` : null,
    reason ? engineSaid(reason, tx) : null,
  ]
    .filter(Boolean)
    .join(" ");
  const from = grouped(stretch.from);
  const to = grouped(stretch.to);
  return (
    <div className={`${styles.testCard} ${stretched.card}`} role="alert" data-testid="studio-test-card" data-stretch="">
      <svg className={styles.testCardSign} viewBox="0 0 16 16" aria-hidden="true">
        <path d="M8 1.8a6.2 6.2 0 1 0 0 12.4A6.2 6.2 0 0 0 8 1.8zM5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4" />
      </svg>
      <span className={stretched.words}>
        <span>
          <b>{name}</b> {tx`differs somewhere between step ${from} and step ${to}`}
        </span>
        {why && (
          <span className={stretched.reason} title={said}>
            {why}
          </span>
        )}
      </span>
      <span className={styles.testCardGrow} />
      {own && (
        <button type="button" className={styles.testCardGo} onClick={() => void executeAction("studio.test.goToStep")}>
          {tx("Go there")}
        </button>
      )}
      <AcceptButton />
      {less}
    </div>
  );
}

/** Beside the code: one row, the rest behind More. Opened again closed for each new answer. */
function CompactCard(props: { name: string; where: string; own: boolean; run: string; onMore: () => void }) {
  const tx = useTx();
  const { name, where, own, run, onMore } = props;
  return (
    <div className={styles.testCard} role="alert" data-testid="studio-test-card" data-compact="">
      <svg className={styles.testCardSign} viewBox="0 0 16 16" aria-hidden="true">
        <path d="M8 1.8a6.2 6.2 0 1 0 0 12.4A6.2 6.2 0 0 0 8 1.8zM5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4" />
      </svg>
      <span className={two.compactWords} title={own ? where : `${name} ${where}`} data-run={run}>
        {!own && <b>{name} </b>}
        {where}
      </span>
      <span className={styles.testCardGrow} />
      {own && (
        <button type="button" className={styles.testCardGo} onClick={() => void executeAction("studio.test.goToStep")}>
          {tx("Go there")}
        </button>
      )}
      <button
        type="button"
        className={`${styles.testDo} ${two.more}`}
        aria-expanded="false"
        aria-label={tx("More")}
        title={tx("What differs, and Accept")}
        onClick={onMore}
      >
        <Icon name="more" small />
      </button>
    </div>
  );
}

interface StretchProps {
  stretch: { from: number; to: number };
  reason: string | null;
  /** All the engine said of the run: which engine recorded it, when that was another. */
  said: string;
  /** "the run", or another test's file. */
  name: string;
  /** The game's own run, which can be gone to. */
  own: boolean;
  /** Beside the code, opened: the press that folds it to one row again. */
  less: ReactNode;
}

/** An Accept whose run is written and whose changed pictures the engine left for the person to look at. */
function HeldCard({ run, held }: { run: string; held: string[] }) {
  const tx = useTx();
  const count = held.length;
  return (
    <div className={`${styles.testCard} ${stretched.held}`} role="alert" data-testid="studio-test-card" data-held="">
      <svg className={styles.testCardSign} viewBox="0 0 16 16" aria-hidden="true">
        <path d="M8 1.8a6.2 6.2 0 1 0 0 12.4A6.2 6.2 0 0 0 8 1.8zM8 4.8v4M8 11v.2" />
      </svg>
      <span className={stretched.heldWords} title={held.join("\n")}>
        {tx`${run} rewritten`} <span className={styles.testCardQuiet}>·</span>{" "}
        {count === 1
          ? tx("1 picture looks different; the old one stays until you take the new")
          : tx`${count} pictures look different; the old ones stay until you take the new`}
      </span>
      <span className={stretched.heldDo}>
        <button
          type="button"
          className={styles.testCardGo}
          onClick={() => void executeAction("studio.test.lookAtPictures")}
        >
          {tx("Look")}
        </button>
        <button type="button" className={styles.testDo} onClick={() => void executeAction("studio.test.takePictures")}>
          {count === 1 ? tx("Take the picture") : tx("Take the pictures")}
        </button>
      </span>
    </div>
  );
}

/**
 * After the person's Accept, in the card's place (time frame 3): the run is the test again and
 * passes, and which file and how many of its pictures the Accept rewrote. Gone with the next
 * test of the game.
 */
function AcceptedCard({ test, shots }: { test: { run: string; own: boolean }; shots: number }) {
  const tx = useTx();
  const file = test.run;
  const rewritten =
    shots === 0
      ? tx`${file} rewritten`
      : shots === 1
        ? tx`${file} and its 1 shot rewritten`
        : tx`${file} and its ${shots} shots rewritten`;
  // Undo is offered while the Accept is the step it would take back, and says what it puts back.
  const undoable = useAccepted((a) => a.step !== null && a.run === file);
  const back =
    shots === 0
      ? tx`Puts ${file} back as it was before Accept`
      : shots === 1
        ? tx`Puts ${file} and its 1 shot back as they were before Accept`
        : tx`Puts ${file} and its ${shots} shots back as they were before Accept`;
  const key = shortcutLabel("studio.step.undo");
  return (
    <div className={styles.testCard} role="status" data-testid="studio-test-card" data-accepted="">
      <Icon name="okc" small className={styles.problemOk} />
      <span>
        <b>{test.own ? tx("the run") : file}</b> {tx("is the test again, and it passes")}
      </span>
      <span className={styles.testCardQuiet}>·</span>
      <span>{rewritten}</span>
      {undoable && (
        <>
          <span className={styles.testCardGrow} />
          <button
            type="button"
            className={styles.testDo}
            title={key ? `${back}  ${key}` : back}
            onClick={() => void executeAction("studio.step.undo", { sure: true })}
          >
            {tx("Undo")}
          </button>
        </>
      )}
    </div>
  );
}
