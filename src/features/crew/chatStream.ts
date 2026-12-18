import { tx } from "@/platform/i18n";
import { acceptEvent, parseEvent, type ChatEvent, type EventGroup } from "./chatEvents";
import { invalid, row, text, type ChatOperation } from "./chatProtocol";

const BASE_RECONNECT_MS = 2000;
const MAX_RECONNECT_MS = 30_000;
const REPLAY_POLL_MS = 45;
const LIVE_POLL_MS = 900;

/** One acknowledged SSE subscription, shared by member shifts and standalone tasks. */
export function createChatStream(options: {
  request(operation: ChatOperation): Promise<unknown>;
  stopRequest(subscriptionId: string): void;
  check(): void;
  canReconnect(): boolean;
  changed(): void;
  live(): void;
  event?(event: ChatEvent, live: boolean): void;
  failed(failure: unknown): void;
}) {
  let selected:
    | {
        id: string;
        group: EventGroup;
        ack?: { generation: string; batch: number };
        generation?: string;
        count: number;
        progress: number;
      }
    | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let reconnectAttempt = 0;
  const clearTimer = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };
  const stop = () => {
    clearTimer();
    const previous = selected;
    selected = undefined;
    if (previous) options.stopRequest(previous.id);
  };
  const reconnect = (group: EventGroup) => {
    clearTimer();
    if (!options.canReconnect()) return;
    const delay = Math.min(MAX_RECONNECT_MS, BASE_RECONNECT_MS * 2 ** reconnectAttempt);
    reconnectAttempt = Math.min(reconnectAttempt + 1, 10);
    timer = setTimeout(() => {
      timer = undefined;
      void start(group).catch((failure) => {
        options.failed(failure);
        reconnect(group);
      });
    }, delay);
  };
  const poll = async () => {
    const current = selected;
    if (!current) return;
    try {
      const batch = row(
        await options.request({ kind: "streamPoll", subscriptionId: current.id, ack: current.ack ?? null }),
      );
      if (selected !== current) return;
      if (!current.group.complete && Date.now() - current.progress > 45000)
        throw new Error(tx("Crew history could not finish loading. Try again."));
      const generation = text(batch.generation, 128);
      if (
        !generation ||
        !Number.isSafeInteger(batch.batch) ||
        Number(batch.batch) < 1 ||
        !Array.isArray(batch.events) ||
        batch.events.length > 200
      )
        throw invalid();
      if (current.generation && current.generation !== generation) throw invalid();
      current.generation = generation;
      // IPC may redeliver a retained batch. Applying its deltas twice corrupts the text.
      if (current.ack?.batch !== batch.batch) {
        if (batch.events.length) {
          current.progress = Date.now();
          reconnectAttempt = 0;
        }
        for (const value of batch.events) {
          const event = row(value);
          if (event.type === "error") throw new Error(tx("Reconnecting Crew activity…"));
          if (event.type === "replayed") {
            if (current.count >= 5000) {
              try {
                // oxlint-disable-next-line no-await-in-loop -- the replay restarts once the buffered stream is let go, in order
                await start(current.group);
              } catch (failure) {
                options.failed(failure);
                reconnect(current.group);
              }
              return;
            }
            current.group.complete = true;
            reconnectAttempt = 0;
            options.live();
          } else if (event.type === "event") {
            const parsed = parseEvent(event);
            const accepted = acceptEvent(current.group, parsed);
            if (accepted && !current.group.complete) current.count++;
            if (accepted || parsed.delta) options.event?.(parsed, current.group.complete);
          } else if (event.type !== "opened") throw invalid();
        }
      }
      current.ack = { generation, batch: Number(batch.batch) };
      options.changed();
      clearTimer();
      const nextDelay = !current.group.complete ? (batch.events.length >= 200 ? 0 : REPLAY_POLL_MS) : LIVE_POLL_MS;
      timer = setTimeout(() => {
        timer = undefined;
        void poll();
      }, nextDelay);
    } catch (failure) {
      if (current !== selected) return;
      stop();
      options.failed(failure);
      reconnect(current.group);
    }
  };
  const start = async (group: EventGroup) => {
    options.check();
    stop();
    group.complete = false;
    group.transient.clear();
    const current = { id: crypto.randomUUID(), group, count: 0, progress: Date.now() };
    selected = current;
    try {
      await options.request({ kind: "streamStart", subscriptionId: current.id, taskId: group.id, after: group.cursor });
      if (selected === current) void poll();
    } catch (failure) {
      if (selected === current) {
        stop();
        throw failure;
      }
    }
  };
  return {
    start,
    stop: () => {
      reconnectAttempt = 0;
      stop();
    },
    active: () => !!selected,
  };
}
