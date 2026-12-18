import type { AgentEntry } from "@/bindings";
import type { AgentConversationSnapshot } from "@/workbench/agentConversations";
import { tx } from "@/platform/i18n";
import { invalid, row, text } from "./chatProtocol";

export interface ChatEvent {
  id: number;
  kind: string;
  key: string;
  text: string;
  status: string;
  delta: boolean;
  at: string;
  author: string;
  ask?: unknown;
  tool?: { id: string; title: string; name: string; output: string };
}
export function parseEvent(value: unknown): ChatEvent {
  const frame = row(value),
    event = row(frame.event),
    tool = row(event.tool);
  if (!Number.isSafeInteger(frame.id) || Number(frame.id) < (event.delta === true ? 0 : 1)) throw invalid();
  const kind = text(event.kind, 100);
  if (!kind) throw invalid();
  const parent = text(event.parent),
    part = text(event.part_id) || text(event.msg_id);
  const toolId = text(tool.call_id);
  return {
    id: Number(frame.id),
    kind,
    key: toolId ? `tool:${parent}:${toolId}` : `${kind}:${parent}:${part || `unkeyed:${frame.id}`}`,
    text: text(event.text) || text(row(event.ask).title),
    status: text(tool.status ?? event.status, 256),
    delta: event.delta === true,
    at: text(event.at, 128),
    author: text(row(event.meta).by ?? row(event.meta).from, 256),
    ...(event.ask ? { ask: event.ask } : {}),
    ...(event.tool
      ? { tool: { id: toolId, title: text(tool.title, 4096), name: text(tool.name, 256), output: text(tool.output) } }
      : {}),
  };
}
export type EventGroup = {
  id: string;
  title: string;
  events: ChatEvent[];
  transient: Map<string, ChatEvent>;
  cursor: number;
  complete: boolean;
};
export const eventGroup = (id: string, title: string): EventGroup => ({
  id,
  title,
  events: [],
  transient: new Map(),
  cursor: 0,
  complete: false,
});
export function acceptEvent(group: EventGroup, event: ChatEvent): boolean {
  if (event.delta) {
    if (event.key.includes(":unkeyed:")) return false;
    if (group.events.some((saved) => saved.id > event.id && saved.key === event.key)) return false;
    const previous = group.transient.get(event.key);
    const combined = (previous?.text ?? "") + event.text;
    if (combined.length > 262144 || (!previous && group.transient.size >= 100)) throw invalid();
    group.transient.set(event.key, { ...event, text: combined });
    return false;
  }
  if (event.id <= group.cursor) return false;
  if (group.events.length >= 100000) throw new Error(tx("Crew activity exceeded the supported event size."));
  group.cursor = event.id;
  group.transient.delete(event.key);
  group.events.push(event);
  return true;
}
export function projectEvents(
  groups: EventGroup[],
  account: string,
  transform?: (event: ChatEvent) => { entry: AgentEntry; key: string } | undefined,
): Pick<AgentConversationSnapshot, "entries" | "entryLabels" | "entryPresentation" | "entryTimestamps"> {
  const entries: AgentEntry[] = [],
    entryLabels: Record<number, string> = {},
    entryPresentation: NonNullable<AgentConversationSnapshot["entryPresentation"]> = {},
    entryTimestamps: Record<number, string> = {};
  for (const group of groups) {
    if (groups.length > 1) {
      entryPresentation[entries.length] = "boundary";
      entries.push({ type: "agent", text: group.title || group.id });
    }
    const indexes = new Map<string, number>();
    for (const event of [...group.events, ...group.transient.values()]) {
      let entry: AgentEntry | undefined;
      const transformed = transform?.(event);
      let presentation: "activity" | "response" | "result" | "boundary" = "activity";
      if (transformed) entry = transformed.entry;
      else if (event.tool) {
        entry = {
          type: "tool",
          id: `${group.id}:${event.tool.id}`,
          title: event.tool.title || event.tool.name,
          kind: event.tool.name,
          status: ["error", "failed"].includes(event.status)
            ? "failed"
            : ["done", "completed"].includes(event.status)
              ? "completed"
              : "running",
          locations: [],
          output: event.tool.output || null,
          diffs: [],
        };
      } else if (event.kind === "reasoning") entry = { type: "thought", text: event.text };
      else if (
        event.kind === "user" &&
        event.author === account &&
        !["resume", "output_followup", "wrap_up"].includes(event.status)
      )
        entry = { type: "user", text: event.text, attachments: [] };
      else if (
        event.kind === "text" ||
        event.kind === "result" ||
        (event.kind === "system" && event.status === "result")
      ) {
        entry = { type: "agent", text: event.text };
        presentation = event.kind === "text" ? "response" : "result";
      } else if (event.text || event.status) {
        entry = { type: "agent", text: event.text || event.status };
        if (event.kind === "system" && ["wake", "shift", "paused"].includes(event.status)) presentation = "boundary";
      }
      if (!entry) continue;
      const keyed = transformed || event.tool || event.kind === "text" || event.kind === "reasoning";
      const key = transformed?.key ?? event.key;
      const previous = keyed ? indexes.get(key) : undefined;
      const index = previous ?? entries.length;
      if (previous === undefined) entries.push(entry);
      else entries[index] = entry;
      if (keyed) indexes.set(key, index);
      entryPresentation[index] = presentation;
      if (event.author && event.author !== account) entryLabels[index] = event.author;
      if (event.at) entryTimestamps[index] = event.at;
    }
  }
  return { entries, entryLabels, entryPresentation, entryTimestamps };
}
