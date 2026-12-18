/** Party's copy hand-over followed by a message to that hand's existing conversation. */
import type { AgentTask, EngineCopy, EngineChangeTested } from "@/bindings";
import { tx } from "@/platform/i18n";
import { giveCopy, useCopies } from "./copies";
import { testWords } from "./copyWords";
import { errorText } from "./model";
import { handConversation, partyConversation, sendHandMessage } from "./party";
import { aloneComparison, comparisonField, comparisonValue, comparisonWriter } from "./twoHandsCompare";
import { currentTwoHands, movedOn, useTwoHands } from "./twoHands";

type Finding = { copies: readonly EngineCopy[]; together: EngineChangeTested | null };

export function fixMessage(result: Finding, who: string): string {
  const finding = result.together ? testWords(result.together) : null;
  const writer = result.together?.differs?.writer;
  return [
    tx`${who}, fix these two changes so they pass together.`,
    ...result.copies.map((c) => `${c.who ?? c.copy}: ${c.about ?? ""}`),
    finding ? `${tx("Together")}: ${finding.short || finding.word}` : "",
    writer ? tx`Last written by ${writer}` : tx("Last writer not known."),
    ...comparisonNotes(result),
  ]
    .filter(Boolean)
    .join("\n");
}

export function fixUnavailable(copy: EngineCopy, task: AgentTask | undefined): string | null {
  const who = copy.who ?? copy.copy;
  if (!task || task.status === "archived") return tx`No conversation for ${who} in this editor.`;
  if (["starting", "running", "needsInput"].includes(task.status)) return tx`${who} is mid-turn.`;
  if (copy.busy) return tx`${who}'s copy is busy.`;
  return null;
}

export async function askTwoHandsFix(id: string): Promise<void> {
  const result = currentTwoHands();
  const copy = result?.copies.find((c) => c.copy === id);
  if (!result || !copy || result.together?.passes !== false || useTwoHands.getState().busy || useCopies.getState().busy)
    return;
  const task = handConversation(copy.hand, copy.who);
  const reason = fixUnavailable(useCopies.getState().copies?.find((c) => c.copy === id) ?? copy, task);
  const errorOf = result.copies.map((c) => c.copy);
  if (reason || !task) {
    useTwoHands.setState({ error: reason, errorOf });
    return;
  }
  useTwoHands.setState({ busy: true, error: null, errorOf });
  try {
    await giveCopy(copy, task.id, copy.who ?? copy.copy);
    const answer = useCopies.getState().said[id];
    if (answer?.what !== "give" || answer.state !== "done") {
      useTwoHands.setState({
        error: answer ? [answer.word, answer.short].filter(Boolean).join(": ") : tx("The copy was not handed over."),
      });
      return;
    }
    const now = useCopies.getState().copies?.find((c) => c.copy === id);
    const unavailable = now ? fixUnavailable(now, partyConversation(task.id)) : tx("The copy was not handed over.");
    if (unavailable) {
      useTwoHands.setState({ error: unavailable });
      return;
    }
    if (currentTwoHands() !== result) {
      useTwoHands.setState({ error: movedOn(), errorOf });
      return;
    }
    await sendHandMessage(task.id, fixMessage(result, copy.who ?? copy.copy));
  } catch (e) {
    useTwoHands.setState({ error: errorText(e) });
  } finally {
    useTwoHands.setState({ busy: false });
  }
}

function comparisonNotes(result: Finding): string[] {
  const comparison = result.together?.differs?.comparison;
  const field = comparisonField(result.together?.differs);
  if (!comparison || !field) return [];
  return [
    ...result.copies.map((copy) => ({
      label: tx`${copy.who ?? copy.copy}'s alone`,
      run: aloneComparison(comparison, copy.copy),
    })),
    { label: tx("Together"), run: comparison.together },
  ].flatMap(({ label, run }) => {
    const value = run ? comparisonValue(run) : tx("Not known");
    const step = comparison.to;
    const writer = comparisonWriter(run?.writer);
    return [
      tx`${label}: ${field} = ${value} at step ${step}`,
      writer ? tx`Last written by ${writer}` : tx("Last writer not known."),
      run?.error ?? "",
    ].filter(Boolean);
  });
}
