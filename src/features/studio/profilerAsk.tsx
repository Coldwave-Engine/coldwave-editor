/**
 * "Ask the agent" from the Profiler: whatever the person can solve by hand there (a spike, a
 * slow step, a hot node of the flame graph, a lever the engine ranks), the agent can be asked
 * to solve the same way. The conversation opens with the words of the question, the step it is
 * about and the engine's own answers attached, and how its fix is held: made in a copy and
 * tried with optimize.try, whose verdict is the only one that counts (OptimizeLevers.tsx shows
 * it). The question goes by the editor's one way to ask the agent (`studio.agent.ask`: the
 * words in the composer, the step, the line and the engine's answers as tags), and by the
 * conversation's own task where that way is not there.
 */
import { executeAction, getAction } from "@/platform/actions";
import { tx, useTx } from "@/platform/i18n";
import { composerInHand, tellAgent } from "./actions";
import own from "./profilerAsk.module.css";
import styles from "./Surface.module.css";

/** What the agent is asked about, with the engine's answers it rests on. */
export interface Ask {
  /** The question, in the person's words: "Why is step 763's frame 556 ms?" */
  about: string;
  /** The step it is about, to go to first; null when it is about a stretch. */
  step: number | null;
  /** The line of a script it is at (FILE:LINE), when it is in one. */
  at?: string | null;
  /** Each engine answer attached: the command asked and what it answered. */
  answers: { asked: string; answer: unknown }[];
}

/** An attached answer is cut at this many characters: the agent can ask the engine again for the whole. */
const ANSWER_MOST = 4000;

function attached(answer: unknown): string {
  const text = typeof answer === "string" ? answer : JSON.stringify(answer, null, 1);
  return text.length > ANSWER_MOST
    ? `${text.slice(0, ANSWER_MOST)}\n… (cut; ask the engine again for the whole)`
    : text;
}

/** How a change is held, said with every ask. */
const HELD =
  "Make the change in a copy (copy.make) and hold it with optimize.try {copy}: only its verdict counts. Say the verdict when you have it.";

/** The message the conversation opens with. In the engine's terms, for the agent, not the person's catalog. */
export function askText(ask: Ask): string {
  const parts = [ask.about];
  if (ask.step !== null) parts.push(`It is about step ${ask.step}: every step plays again exactly (game.seek).`);
  for (const { asked, answer } of ask.answers)
    parts.push(`The engine's ${asked}:\n\`\`\`json\n${attached(answer)}\n\`\`\``);
  parts.push(HELD);
  return parts.join("\n\n");
}

/** The editor's one way to ask the agent, and what it is given: the words, the step, the line, the engine's answers. */
export const AGENT_ASK = "studio.agent.ask";

/** The ask as `studio.agent.ask` takes it: the engine's answers together as one thing it said. */
export function sharedAsk(ask: Ask): {
  words: string;
  step?: number;
  at?: string;
  said?: { label: string; text: string };
} {
  const said = ask.answers.map(({ asked, answer }) => `${asked}:\n${attached(answer)}`).join("\n\n");
  return {
    words: `${ask.about} ${HELD}`,
    ...(ask.step !== null ? { step: ask.step } : {}),
    ...(ask.at ? { at: ask.at } : {}),
    ...(said ? { said: { label: tx("The engine's answers"), text: said } } : {}),
  };
}

/** Puts the question in the conversation, by the editor's one way to ask the agent where it is there. */
export async function askTheAgent(ask: Ask): Promise<void> {
  if (getAction(AGENT_ASK)) {
    await executeAction(AGENT_ASK, sharedAsk(ask));
    return;
  }
  if (await tellAgent(askText(ask))) composerInHand();
}

/** "Ask the agent", beside every manual tool of the Profiler: it runs `studio.profiler.askAgent` with `ask`. */
export function ProfilerAsk({ ask, label, compact = false }: { ask: () => Ask; label?: string; compact?: boolean }) {
  const tx = useTx();
  return (
    <button
      type="button"
      className={compact ? own.compact : styles.profilerAsk}
      aria-label={label}
      title={compact ? label : undefined}
      onClick={(e) => {
        e.stopPropagation();
        void executeAction("studio.profiler.askAgent", ask());
      }}
    >
      {compact ? (
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3 3.5h10a1 1 0 0 1 1 1v5.5a1 1 0 0 1-1 1H7l-3 2.5V11H3a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1z" />
        </svg>
      ) : (
        tx("Ask the agent")
      )}
    </button>
  );
}
