import type { AgentEntry, AgentQuestion, AgentStatus, AgentTask } from "@/bindings";
import { tx, useI18n } from "@/platform/i18n";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import type {
  AgentConversationProvider,
  AgentConversationReview,
  AgentConversationReviewRequest,
  AgentConversationSnapshot,
  AgentConversationTarget,
} from "@/workbench/agentConversations";
import { pluginsBackend } from "./backend";
import { isLive, usePlugins } from "./store";

type Row = Record<string, unknown>;
export interface PluginConversationConfig {
  pluginId: string;
  id: string;
  label: string;
  command: string;
  signal: AbortSignal;
}
interface Scope {
  root: string | undefined;
  project: unknown;
  remote: unknown;
}
interface Dependencies {
  scope(): Scope;
  available(pluginId: string): boolean;
  subscribe(listener: () => void): () => void;
  invoke(pluginId: string, command: string, args: Row, signal: AbortSignal): Promise<unknown>;
}
const defaults: Dependencies = {
  scope: () => ({
    root: useProject.getState().project?.root,
    project: useProject.getState().project,
    remote: useRemote.getState().session,
  }),
  available: (id) => usePlugins.getState().plugins.some((p) => p.id === id && p.enabled && isLive(p.status)),
  subscribe: (listener) => {
    const off = [useProject.subscribe(listener), useRemote.subscribe(listener), usePlugins.subscribe(listener)];
    return () => off.forEach((dispose) => dispose());
  },
  invoke: async (pluginId, command, args, signal) => {
    const raw = await pluginsBackend().runCommand(
      pluginId,
      command,
      JSON.stringify(args),
      null,
      [],
      undefined,
      undefined,
      signal,
    );
    if (raw === null || new TextEncoder().encode(raw).length > 512 * 1024) throw invalid();
    return JSON.parse(raw) as unknown;
  },
};
const invalid = () => new Error(tx("The conversation provider returned an invalid response."));
const changed = () => new Error(tx("The conversation changed. Reopen it before continuing."));
const row = (value: unknown): Row => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid();
  return value as Row;
};
function text(value: unknown, max: number, empty = false): string {
  if (typeof value !== "string" || value.length > max || (!empty && !value.trim())) throw invalid();
  return value;
}
function list(value: unknown, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max) throw invalid();
  return value;
}
function integer(value: unknown): number {
  if (!Number.isSafeInteger(value) || Number(value) < 0) throw invalid();
  return Number(value);
}
function boolean(value: unknown): boolean {
  if (typeof value !== "boolean") throw invalid();
  return value;
}
function unique(values: readonly string[]) {
  if (new Set(values).size !== values.length) throw invalid();
}
function question(value: unknown): AgentQuestion {
  const q = row(value);
  return {
    question: text(q.question, 4096),
    ...(q.answerKey !== undefined ? { answerKey: text(q.answerKey, 256) } : {}),
    ...(q.header !== undefined ? { header: text(q.header, 160, true) } : {}),
    ...(q.multiSelect !== undefined ? { multiSelect: boolean(q.multiSelect) } : {}),
    options: list(q.options, 64).map((value) => {
      const option = row(value);
      return {
        label: text(option.label, 4096),
        ...(option.description !== undefined ? { description: text(option.description, 4096, true) } : {}),
      };
    }),
  };
}
function entry(value: unknown): AgentEntry {
  const e = row(value);
  switch (e.type) {
    case "user":
      if (e.attachments !== undefined && list(e.attachments, 0).length) throw invalid();
      return { type: "user", text: text(e.text, 60000, true), attachments: [] };
    case "agent":
      return { type: "agent", text: text(e.text, 60000, true) };
    case "error":
      return { type: "error", message: text(e.message, 4096) };
    case "permission": {
      if (list(e.options, 0).length) throw invalid();
      const questions = list(e.questions, 12).map(question);
      if (!questions.length) throw invalid();
      unique(questions.map((q) => q.answerKey ?? q.question));
      return {
        type: "permission",
        id: integer(e.id),
        title: text(e.title, 256),
        options: [],
        questions,
        chosen: e.chosen === null ? null : text(e.chosen, 128 * 1024),
      };
    }
    default:
      throw invalid();
  }
}
export function parsePluginConversationReview(value: unknown): AgentConversationReview {
  const r = row(value);
  const fields = list(r.fields, 16).map((value) => {
    const field = row(value);
    if (!["text", "multiline", "select", "multiselect"].includes(String(field.kind))) throw invalid();
    const kind = field.kind as "text" | "multiline" | "select" | "multiselect";
    const options =
      field.options === undefined
        ? undefined
        : list(field.options, 100).map((value) => {
            const option = row(value);
            return { value: text(option.value, 2048, true), label: text(option.label, 512) };
          });
    if ((kind === "select" || kind === "multiselect") && !options) throw invalid();
    if (options) unique(options.map((option) => option.value));
    return {
      id: text(field.id, 128),
      label: text(field.label, 256),
      kind,
      value:
        kind === "multiselect" ? list(field.value, 100).map((v) => text(v, 2048)) : text(field.value, 100000, true),
      ...(options ? { options } : {}),
      ...(field.readOnly !== undefined ? { readOnly: boolean(field.readOnly) } : {}),
    };
  });
  const actions = list(r.actions, 12).map((value) => {
    const action = row(value);
    return {
      id: text(action.id, 128),
      label: text(action.label, 256),
      ...(action.primary !== undefined ? { primary: boolean(action.primary) } : {}),
      ...(action.disabled !== undefined ? { disabled: boolean(action.disabled) } : {}),
    };
  });
  unique(fields.map((field) => field.id));
  unique(actions.map((action) => action.id));
  return {
    id: text(r.id, 128),
    revision: integer(r.revision),
    title: text(r.title, 256),
    fields,
    actions,
    ...(r.status != null ? { status: text(r.status, 512, true) } : {}),
    ...(r.error != null ? { error: text(r.error, 4096, true) } : {}),
  };
}
interface WireSnapshot {
  version: 1;
  id: string;
  revision: number;
  title: string;
  status: "idle" | "working" | "waiting" | "completed" | "failed";
  entries: AgentEntry[];
  canSend: boolean;
  review?: AgentConversationReview;
  questionPolicy: NonNullable<AgentConversationSnapshot["questionPolicy"]>;
  error?: string;
}
function snapshot(value: unknown, id: string): WireSnapshot {
  if (new TextEncoder().encode(JSON.stringify(value)).length > 512 * 1024) throw invalid();
  const s = row(value);
  if (
    s.version !== 1 ||
    s.id !== id ||
    !["idle", "working", "waiting", "completed", "failed"].includes(String(s.status))
  )
    throw invalid();
  const entries = list(s.entries, 512).map(entry);
  const permissions = entries.filter((e) => e.type === "permission");
  unique(permissions.map((p) => String(p.id)));
  const policies = s.questionPolicy === undefined ? {} : row(s.questionPolicy);
  if (Object.keys(policies).some((id) => !permissions.some((p) => String(p.id) === id))) throw invalid();
  const questionPolicy: WireSnapshot["questionPolicy"] = {};
  for (const p of permissions) {
    const policy = policies[p.id] === undefined ? undefined : row(policies[p.id]);
    const custom = policy ? list(policy.custom, 12).map(boolean) : p.questions!.map(() => true);
    if (custom.length !== p.questions!.length) throw invalid();
    questionPolicy[p.id] = { custom, dismiss: policy ? boolean(policy.dismiss) : false };
  }
  const review = s.review == null ? undefined : parsePluginConversationReview(s.review);
  const revision = integer(s.revision);
  if (review && review.revision !== revision) throw invalid();
  return {
    version: 1,
    id,
    revision,
    title: text(s.title, 512),
    status: s.status as WireSnapshot["status"],
    entries,
    canSend: boolean(s.canSend),
    questionPolicy,
    ...(review ? { review } : {}),
    ...(s.error != null ? { error: text(s.error, 4096, true) } : {}),
  };
}
function checkReview(request: AgentConversationReviewRequest, current: WireSnapshot) {
  const card = current.review;
  if (!card || card.id !== request.cardId || card.revision !== request.revision) throw changed();
  const values = row(request.values);
  if (Object.keys(values).some((key) => !card.fields.some((field) => field.id === key))) throw invalid();
  for (const field of card.fields) {
    const value = values[field.id];
    if (field.kind === "multiselect") {
      const selected = list(value, 100).map((v) => text(v, 2048));
      unique(selected);
      if (selected.some((v) => !field.options?.some((option) => option.value === v))) throw invalid();
    } else {
      text(value, 100000, true);
      if (field.kind === "select" && !field.options?.some((option) => option.value === value)) throw invalid();
    }
    if (field.readOnly && JSON.stringify(value) !== JSON.stringify(field.value)) throw invalid();
  }
  if (request.action !== null && !card.actions.some((a) => a.id === request.action && !a.disabled)) throw changed();
}

/** A packaged recipient supplies data and commands; the existing native chat owns all UI. */
export function createPluginConversationProvider(
  config: PluginConversationConfig,
  deps: Dependencies = defaults,
): AgentConversationProvider {
  return {
    id: config.id,
    agentProviderId: config.pluginId,
    label: config.label,
    async open(target: AgentConversationTarget, id, publish, signal) {
      if (target.providerId !== config.id || target.kind !== "task" || target.origin || target.account) throw changed();
      text(target.id, 256);
      const owner = deps.scope();
      const lifetime = new AbortController();
      let closed = false;
      let current: WireSnapshot | undefined;
      let pending = 0;
      let chain: Promise<unknown> = Promise.resolve();
      const attempts = new Map<string, { requestId: string; baseRevision?: number; locale: string }>();
      const inFlight = new Map<string, Promise<void>>();
      const currentScope = () => {
        const next = deps.scope();
        return (
          next.project === owner.project &&
          next.root === target.root &&
          next.remote === owner.remote &&
          deps.available(config.pluginId)
        );
      };
      const abort = () => lifetime.abort();
      signal.addEventListener("abort", abort);
      config.signal.addEventListener("abort", abort);
      const off = deps.subscribe(() => {
        if (!currentScope()) abort();
      });
      const check = () => {
        if (closed || signal.aborted || config.signal.aborted || lifetime.signal.aborted || !currentScope())
          throw changed();
      };
      const publishCurrent = () => {
        check();
        if (!current) return;
        const statuses: Record<WireSnapshot["status"], AgentStatus> = {
          idle: "ready",
          working: "running",
          waiting: "needsInput",
          completed: "ready",
          failed: "failed",
        };
        const task: AgentTask = {
          id,
          title: current.title,
          provider: config.pluginId,
          model: null,
          status: pending ? "running" : statuses[current.status],
          isolation: "local",
          cwd: target.root,
          projectRoot: target.root,
          branch: null,
          base: null,
          baseCommit: null,
          error: current.error || null,
          createdMs: null,
          updatedMs: null,
          config: [],
          commands: [],
          usage: null,
          queue: [],
          capabilities: { images: false, fork: false, rollback: false, steer: false, backgroundTasks: false },
        };
        publish({
          task,
          entries: current.entries,
          canSend: !pending && current.canSend,
          review: current.review,
          questionPolicy: current.questionPolicy,
          statusText: current.review?.status || config.label,
          error: current.error,
        });
      };
      const call = async (
        operation: string,
        data: Row,
        requestId: string,
        baseRevision = current?.revision,
        locale = useI18n.getState().locale as string,
      ) => {
        check();
        const args = {
          root: target.root,
          operation,
          conversationId: target.id,
          requestId,
          locale,
          ...(baseRevision !== undefined && operation !== "open" && operation !== "reload" ? { baseRevision } : {}),
          ...data,
        };
        if (new TextEncoder().encode(JSON.stringify(args)).length > 128 * 1024) throw invalid();
        const value = await deps.invoke(config.pluginId, config.command, args, lifetime.signal);
        check();
        const result = row(value);
        if (result.version === undefined && result.error) {
          const error = row(result.error);
          throw new Error(text(error.message, 4096));
        }
        const next = snapshot(value, target.id);
        if (current && next.revision < current.revision) throw changed();
        current = next;
      };
      const enqueue = (operation: string, data: Row, validate?: () => void): Promise<void> => {
        const key = JSON.stringify([operation, data]);
        const existing = inFlight.get(key);
        if (existing) return existing;
        const work = chain
          .catch(() => {})
          .then(async () => {
            check();
            validate?.();
            const attempt = attempts.get(key) ?? {
              requestId: crypto.randomUUID(),
              baseRevision: current?.revision,
              locale: useI18n.getState().locale,
            };
            if (attempts.size >= 64 && !attempts.has(key)) throw changed();
            attempts.set(key, attempt);
            pending++;
            publishCurrent();
            try {
              await call(operation, data, attempt.requestId, attempt.baseRevision, attempt.locale);
              attempts.delete(key);
            } finally {
              pending--;
              if (!closed && !lifetime.signal.aborted && currentScope()) publishCurrent();
            }
          })
          .finally(() => inFlight.delete(key));
        chain = work;
        inFlight.set(key, work);
        return work;
      };
      const close = () => {
        if (closed) return;
        closed = true;
        abort();
        off();
        signal.removeEventListener("abort", abort);
        config.signal.removeEventListener("abort", abort);
      };
      try {
        check();
        await call("open", {}, crypto.randomUUID());
        publishCurrent();
      } catch (error) {
        close();
        throw error;
      }
      return {
        send: (value) =>
          enqueue("send", { text: text(value, 60000) }, () => {
            if (!current?.canSend) throw changed();
          }),
        respond: (permission, option) =>
          enqueue("respond", { permission, option }, () => {
            if (!current?.entries.some((e) => e.type === "permission" && e.id === permission && e.chosen === null))
              throw changed();
            if (option !== null) text(option, 60000);
          }),
        review: (request) => {
          const review = {
            ...request,
            values: Object.fromEntries(
              Object.entries(request.values).map(([key, value]) => [key, Array.isArray(value) ? [...value] : value]),
            ),
          };
          return enqueue("review", { review, ...(review.action !== null ? { confirmed: true } : {}) }, () =>
            checkReview(review, current!),
          );
        },
        reload: () => enqueue("reload", {}),
        close,
      };
    },
  };
}
