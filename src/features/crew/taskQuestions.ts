import type { AgentEntry, AgentQuestion } from "@/bindings";
import { tx } from "@/platform/i18n";
import type { ChatEvent } from "./chatEvents";
import { identifier, invalid, row, text } from "./chatProtocol";

export interface TaskQuestion {
  id: number;
  askId: string;
  title: string;
  questions: AgentQuestion[];
  custom: boolean[];
  dismiss: boolean;
  chosen: string | null;
}
function list(value: unknown, limit: number): unknown[] {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > limit) throw invalid();
  return value;
}
function parseQuestion(value: unknown, index: number): AgentQuestion {
  const q = row(value);
  const question = text(q.question, 4096);
  if (!question) throw invalid();
  const options = list(q.options, 64).map((value) => {
    const option = row(value),
      label = text(option.label, 4096);
    if (!label) throw invalid();
    return { label, description: text(option.description, 4096) };
  });
  if (new Set(options.map((option) => option.label)).size !== options.length) throw invalid();
  return { answerKey: String(index), question, header: text(q.header, 256), options, multiSelect: q.multiple === true };
}
export function taskQuestions(events: ChatEvent[], submitted: ReadonlyMap<string, string>): Map<string, TaskQuestion> {
  const questions = new Map<string, TaskQuestion>();
  for (const event of events) {
    if (event.kind !== "ask" || !event.ask) continue;
    const ask = row(event.ask);
    if (!identifier(ask.id)) throw invalid();
    const previous = questions.get(ask.id);
    if (event.status === "answered") {
      if (previous) previous.chosen = event.text || tx("Answered");
      continue;
    }
    if (!["permission", "question"].includes(String(ask.type))) throw invalid();
    const title = text(ask.title, 4096);
    const qs = list(ask.questions, 32);
    const fallback = {
      question: title,
      options: list(ask.options, 64).map((label) => ({ label: text(label, 4096) })),
      custom: ask.type !== "permission",
    };
    const values = qs.length ? qs : [fallback];
    questions.set(ask.id, {
      id: previous?.id ?? event.id,
      askId: ask.id,
      title,
      questions: values.map(parseQuestion),
      custom: values.map((value) => row(value).custom === true),
      dismiss: ask.type !== "permission",
      chosen: previous?.chosen ?? submitted.get(ask.id) ?? null,
    });
  }
  return questions;
}
export function questionEntry(question: TaskQuestion, writable: boolean): AgentEntry {
  if (!writable && question.chosen === null)
    return { type: "agent", text: question.questions.map((q) => q.question).join("\n\n") };
  return {
    type: "permission",
    id: question.id,
    title: question.title,
    options: [],
    questions: question.questions,
    chosen: question.chosen,
  };
}
export function questionAnswers(question: TaskQuestion, option: string | null): string[][] {
  if (option === null || option === "reject") {
    if (!question.dismiss) throw invalid();
    return [];
  }
  let decoded: unknown;
  try {
    decoded = JSON.parse(option);
  } catch {
    throw invalid();
  }
  const answers = row(decoded);
  if (Object.keys(answers).length !== question.questions.length) throw invalid();
  return question.questions.map((q, index) => {
    const values = list(answers[String(index)], 32).map((value) => text(value, 4000));
    if (!values.length || values.some((value) => !value.trim()) || (!q.multiSelect && values.length !== 1))
      throw invalid();
    if (values.some((value) => new TextEncoder().encode(value).length > 4000)) throw invalid();
    if (!question.custom[index] && values.some((value) => !q.options.some((option) => option.label === value)))
      throw invalid();
    if (new Set(values).size !== values.length) throw invalid();
    return values;
  });
}
