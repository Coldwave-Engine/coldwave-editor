import type { AgentTask } from "@/bindings";
import { executeActionOrThrow } from "@/platform/actions";
import { tx } from "@/platform/i18n";
import {
  agentConversationId,
  type AgentConversationProvider,
  type AgentConversationReview,
  type AgentConversationSnapshot,
} from "@/workbench/agentConversations";
import { eventGroup, projectEvents } from "./chatEvents";
import { createChatStream } from "./chatStream";
import {
  CREW_AGENT,
  crewOrigin,
  CrewChatError,
  denied,
  identifier,
  invalid,
  row,
  text,
  type ChatBackend,
  type ChatOperation,
} from "./chatProtocol";
import { questionAnswers, questionEntry, taskQuestions, type TaskQuestion } from "./taskQuestions";
import { uncertainTaskMessage, writeTaskMessage } from "./taskMessage";

const time = (value: unknown) => {
  const result = Date.parse(text(value, 128));
  return Number.isFinite(result) ? result : null;
};
function taskStatus(state: string): AgentTask["status"] {
  if (state === "AWAITING_USER") return "needsInput";
  if (["FAILED", "CANCELLED"].includes(state)) return "failed";
  if (state === "DONE") return "ready";
  if (["QUEUED", "DISPATCHED", "PREPARING", "RUNNING", "DELIVERING"].includes(state)) return "running";
  throw invalid();
}

export async function openTaskConversation(
  backend: ChatBackend,
  ...[target, id, publish, signal]: Parameters<AgentConversationProvider["open"]>
): ReturnType<AgentConversationProvider["open"]> {
  if (
    target.kind !== "task" ||
    !identifier(target.id) ||
    !target.account ||
    !crewOrigin() ||
    target.origin !== crewOrigin()
  )
    throw denied();
  const scope = { root: target.root, account: target.account },
    owner = backend.owner?.();
  const valid = () => backend.valid(scope) && backend.owner?.() === owner;
  const lifetime = new AbortController(),
    key = agentConversationId(target);
  let group = eventGroup(target.id, "");
  let detail: Record<string, unknown> = {},
    task: Record<string, unknown> = {};
  let closed = false,
    active = false,
    initializing = true,
    writing = false,
    refining = false,
    error = "",
    notice = "";
  let revision = 0,
    refreshing: Promise<void> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const submitted = new Map<string, string>();
  const restoredAnswers = new Set<string>();
  const answerKey = (askId: string) => `${key}:answer:${askId}`;
  let questions = new Map<string, TaskQuestion>();
  let currentReview: AgentConversationReview | undefined;
  const check = () => {
    signal.throwIfAborted();
    lifetime.signal.throwIfAborted();
    if (closed || !valid()) throw denied();
  };
  const request = async (operation: ChatOperation) => {
    check();
    const result = await backend.request(scope, operation, lifetime.signal);
    check();
    return result;
  };
  const canWrite = () => active && detail.is_owner === true && !writing && !backend.attempt(key);
  const review = (): AgentConversationReview | undefined => {
    if (!active) return;
    const pending = backend.attempt(key);
    if (pending)
      return {
        id: "delivery",
        revision,
        title: tx("Check message delivery"),
        status: uncertainTaskMessage(),
        fields: [{ id: "message", label: tx("Message"), kind: "multiline", value: pending.text, readOnly: true }],
        actions: [
          { id: "open", label: tx("Open in Crew") },
          { id: "checked", label: tx("I checked Crew"), disabled: writing },
        ],
      };
    if (detail.can_refine === true)
      return {
        id: "refine",
        revision,
        title: tx("Task completed"),
        status: refining
          ? tx("Your next message will refine this result.")
          : tx("Continue this task by refining its result."),
        fields: [],
        actions: [
          {
            id: refining ? "cancel" : "refine",
            label: refining ? tx("Cancel") : tx("Refine result"),
            disabled: writing,
          },
        ],
      };
  };
  const emit = () => {
    if (closed || signal.aborted) return;
    const pending = backend.attempt(key);
    const events = active ? group.events : [];
    for (const event of events) {
      const askId = row(event.ask).id;
      if (event.kind !== "ask" || !identifier(askId) || restoredAnswers.has(askId)) continue;
      restoredAnswers.add(askId);
      const acknowledged = backend.attempt(answerKey(askId));
      if (acknowledged) submitted.set(askId, acknowledged.text);
    }
    try {
      questions = taskQuestions(events, submitted);
    } catch {
      questions = new Map();
      error = tx("Crew returned an invalid response.");
    }
    const writable = active && detail.is_owner === true && detail.can_answer === true;
    const needsAnswer =
      writable &&
      [...questions.values()].some((question) => question.chosen === null && !question.askId.startsWith("crw_"));
    const projected = projectEvents(active ? [group] : [], scope.account, (event) => {
      const ask = questions.get(String(row(event.ask).id));
      if (ask) return { entry: questionEntry(ask, writable && !ask.askId.startsWith("crw_")), key: `ask:${ask.askId}` };
      if (event.kind === "user" && !event.author && !["resume", "output_followup", "wrap_up"].includes(event.status))
        return { entry: { type: "user", text: event.text, attachments: [] }, key: `user:${event.id}` };
    });
    const prompt = active ? text(task.prompt) : "";
    if (prompt && !events.some((event) => event.kind === "user" && event.text === prompt)) {
      projected.entries.unshift({ type: "user", text: prompt, attachments: [] });
      for (const mapping of [projected.entryLabels, projected.entryPresentation, projected.entryTimestamps]) {
        const copy = { ...mapping };
        for (const index of Object.keys(mapping ?? {})) delete mapping![Number(index)];
        for (const [index, value] of Object.entries(copy))
          (mapping as Record<number, string>)[Number(index) + 1] = value;
      }
    }
    const questionPolicy: AgentConversationSnapshot["questionPolicy"] = {};
    for (const question of questions.values())
      questionPolicy[question.id] = { custom: question.custom, dismiss: question.dismiss };
    currentReview = review();
    const state = text(task.state, 128);
    publish({
      task: {
        id,
        title: text(task.title, 4096) || target.id,
        provider: CREW_AGENT,
        status: error
          ? "failed"
          : writing
            ? "running"
            : needsAnswer
              ? "needsInput"
              : state
                ? taskStatus(state)
                : "ready",
        model: active ? text(task.model, 256) || null : null,
        isolation: "local",
        cwd: target.root,
        projectRoot: target.root,
        branch: null,
        base: null,
        baseCommit: null,
        error: error || null,
        createdMs: active ? time(task.created_at) : null,
        updatedMs: active ? time(task.updated_at) : null,
        config: [],
        commands: [],
        usage: null,
        queue: [],
        capabilities: { images: false, fork: false, rollback: false, steer: false, backgroundTasks: false },
      },
      ...projected,
      questionPolicy,
      canSend: canWrite() && (detail.can_message === true || (refining && detail.can_refine === true)),
      historyLoading: (initializing && !error) || (active && !group.complete),
      statusText: pending
        ? uncertainTaskMessage()
        : notice ||
          text(task.state_detail, 4096) ||
          (initializing || (active && !group.complete) ? tx("Connecting Crew activity…") : state),
      ...(currentReview ? { review: currentReview } : {}),
      ...(error ? { error } : {}),
    });
  };
  const fail = (failure: unknown) => {
    if (closed || lifetime.signal.aborted || signal.aborted) return;
    initializing = false;
    error = failure instanceof Error ? failure.message : tx("Crew returned an invalid response.");
    const cause = failure instanceof Error ? failure.cause : undefined;
    const accessFailure =
      failure instanceof CrewChatError ? failure : cause instanceof CrewChatError ? cause : undefined;
    if (!valid() || (accessFailure && [401, 403, 404].includes(accessFailure.status))) {
      active = false;
      task = {};
      detail = {};
      group = eventGroup(target.id, "");
      questions.clear();
      submitted.clear();
      stream.stop();
    }
    emit();
  };
  const stream = createChatStream({
    request,
    check,
    stopRequest(subscriptionId) {
      void backend.request(scope, { kind: "streamStop", subscriptionId }, new AbortController().signal).catch(() => {});
    },
    canReconnect: () => active && !closed && !signal.aborted && !lifetime.signal.aborted,
    changed: emit,
    live: () => {
      error = "";
    },
    event(event, live) {
      if (live && ["system", "status", "ask", "result"].includes(event.kind)) void refresh().catch(() => {});
    },
    failed: fail,
  });
  const refresh = (): Promise<void> => {
    if (refreshing) return refreshing;
    refreshing = (async () => {
      const next = row(await request({ kind: "task", taskId: target.id })),
        nextTask = row(next.task);
      if (nextTask.id !== target.id) throw denied();
      taskStatus(text(nextTask.state, 128));
      text(nextTask.title, 4096);
      text(nextTask.prompt);
      text(nextTask.model, 256);
      time(nextTask.created_at);
      time(nextTask.updated_at);
      task = nextTask;
      detail = next;
      initializing = false;
      active = true;
      error = "";
      revision++;
      if (detail.can_refine !== true) refining = false;
      if (!stream.active()) await stream.start(group);
      emit();
    })()
      .catch((failure) => {
        fail(failure);
        throw failure;
      })
      .finally(() => {
        refreshing = undefined;
      });
    return refreshing;
  };
  const schedule = () => {
    timer = setTimeout(() => {
      void refresh()
        .catch(() => {})
        .finally(() => {
          if (!closed) schedule();
        });
    }, 30000);
  };
  const unsubscribe = backend.subscribe(() => {
    if (!valid()) fail(denied());
  });
  const close = () => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    stream.stop();
    lifetime.abort();
    unsubscribe();
    signal.removeEventListener("abort", close);
  };
  signal.addEventListener("abort", close, { once: true });
  emit();
  try {
    await refresh();
  } catch (failure) {
    close();
    throw failure;
  }
  schedule();
  const write = async (operation: ChatOperation, description: string) => {
    writing = true;
    error = "";
    notice = "";
    revision++;
    emit();
    try {
      await writeTaskMessage(backend, target, operation, description, lifetime.signal);
      check();
      notice = tx("Accepted by Crew. Follow task activity for updates.");
    } catch (failure) {
      fail(failure);
      throw failure;
    } finally {
      writing = false;
      revision++;
      emit();
    }
  };
  return {
    async send(value) {
      check();
      if (backend.attempt(key)) throw new Error(uncertainTaskMessage());
      if (!canWrite() || !(detail.can_message === true || (refining && detail.can_refine === true))) throw denied();
      await write({ kind: "taskSend", taskId: target.id, text: value, mode: refining ? "rework" : "message" }, value);
      refining = false;
      emit();
      void refresh().catch(() => {});
    },
    async respond(permission, option) {
      check();
      const question = [...questions.values()].find((question) => question.id === permission);
      if (
        !canWrite() ||
        detail.can_answer !== true ||
        !question ||
        question.chosen !== null ||
        question.askId.startsWith("crw_")
      )
        throw denied();
      const answers = questionAnswers(question, option);
      await write({ kind: "taskAnswer", taskId: target.id, askId: question.askId, answers }, JSON.stringify(answers));
      const chosen = answers.length ? answers.map((answer) => answer.join(", ")).join(" · ") : tx("Dismissed");
      // Offline devices may not emit `answered` until later; reopening must not offer the accepted answer again.
      backend.saveAttempt(answerKey(question.askId), { text: chosen, clientId: question.askId });
      submitted.set(question.askId, chosen);
      emit();
      void refresh().catch(() => {});
    },
    async review(request) {
      check();
      if (
        !currentReview ||
        request.cardId !== currentReview.id ||
        request.revision !== currentReview.revision ||
        writing
      )
        throw denied();
      if (!request.action) return;
      if (request.cardId === "delivery" && request.action === "open")
        await executeActionOrThrow("crew.open", `/tasks/${target.id}`);
      else if (request.cardId === "delivery" && request.action === "checked") {
        backend.saveAttempt(key);
        error = "";
        notice = "";
      } else if (
        request.cardId === "refine" &&
        detail.can_refine === true &&
        ["refine", "cancel"].includes(request.action)
      )
        refining = request.action === "refine";
      else throw denied();
      revision++;
      emit();
    },
    reload: refresh,
    close,
  };
}
