/** Agent tasks of the open project, mirrored from `ide-agent` through `agentSubscribe`. */
import type {
  AgentAcceptOutcome,
  AgentChange,
  AgentChanges,
  AgentChangesView,
  AgentCommand,
  AgentConfigOption,
  AgentEntry,
  AgentEvent,
  AgentImage,
  AgentLimit,
  AgentModelCatalog,
  AgentPrompt,
  AgentProvider,
  AgentSkillMode,
  AgentTask,
  ExternalSession,
  ExternalSessionDiscoveryError,
  Isolation,
  RequestId,
} from "@/bindings";
import { auxiliaryWindow, windowLabel } from "@/platform/auxWindow";
import { tx } from "@/platform/i18n";
import { useSkillsCatalog, useSkillsCatalogSync } from "./skillsModel";
import { call, commands, isTauri, nextRequestId } from "@/platform/ipc";
import { localMachineLabel } from "@/platform/platformInfo";
import { basename, useProject } from "@/platform/project";
import { projectLocation, useRemote } from "@/platform/remote";
import {
  agentAcceptsLocalAttachments,
  agentContextProviderAvailable,
  agentConversationRoute,
  agentExecutionRouteAvailable,
  agentSupportsLocalChanges,
  MAX_AGENT_CONTEXT_IMAGE_TOTAL_BYTES,
  MAX_AGENT_CONTEXT_IMAGES,
  resolveAgentContext,
  resolveAgentContextWithArtifacts,
  useAgentContext,
  validAgentContextReference,
  type AgentContextReference,
  type AgentExecutionRoute,
} from "@/workbench/agentContext";
import {
  agentConversationId,
  isAgentConversationTarget,
  useAgentConversations,
  type AgentConversationSession,
  type AgentConversationSnapshot,
  type AgentConversationTarget,
} from "@/workbench/agentConversations";
import { noteAgentTask } from "@/workbench/agentTurns";
import { getAgentSessionAccessProvider, requireAgentSessionAccess } from "@/workbench/agentSessionAccess";
import { editorService, notifications, notifyTabTitlesChanged, toolWindowService } from "@/workbench/contributions";
import { confirm, showError } from "@/workbench/messages";
import { Channel } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { create } from "zustand";
import { useChangesOptions } from "./changesOptions";
import { routeToWindow, taskWindowDraft, taskWindowFocused, updateTaskWindowDraft } from "./taskWindowRouting";
import {
  approvalDefaults,
  canSend,
  contextMentioned,
  shellCommand,
  cursorModelDefaults,
  emptyDraft,
  hasMention,
  isMentioned,
  isPerModelOption,
  mentionOf,
  referenceOf,
  toPrompt,
  withIdeContext,
  type ComposerDraft,
  type FileRef,
  type IdeContext,
} from "./composerModel";
import { readComposerDrafts, writeComposerDrafts } from "./composerPersistence";
import { withQuote } from "./conversation";
import { flushConversationReview } from "./conversationReviewDrafts";
import { clearAgentTaskFontZoom, resetAllAgentFontZoom } from "./fontZoom";
import { composerEngaged, disengageComposer, engageComposer } from "./engagement";
import { readPreviousDraftSettings, writePreviousDraftSettings } from "./homeDraftRecovery";
import {
  appendEntry,
  CHANGES_KIND,
  entriesKey,
  HOME_KEY,
  HOME_KIND,
  isBusy,
  SESSION_KIND,
  sessionKey,
  TOOL_WINDOW,
  upsertEntry,
} from "./model";
import {
  EMPTY_ORGANIZE,
  PINNED_SECTION,
  compactOrder,
  customSection,
  loadOrganize,
  pruneOrganize,
  removeFromOrder,
  reorderGroupsInOrganize,
  reorderTaskInOrganize,
  saveOrganize,
  type OrganizeGroup,
  type TaskOrganize,
} from "./organize";
import { defaultTaskProject } from "./project";
import { companyProviders, isCrewCoordinatorProvider, preferredCompanyProvider } from "./providerPolicy";
import { clearDismissedAssets } from "./sessionAssetsModel";

/** New Task page settings (its text lives in the `HOME` composer). */
export interface Draft {
  projectRoot?: string | null;
  routeId?: string | null;
  localProvider?: string;
  provider: string;
  /** Settings chosen for the next task, by option id (reset when the agent changes). */
  config: Record<string, string>;
  optionsContext?: string;
  /** Thinking-level choices by model value for this provider. */
  thoughtLevels?: Record<string, Record<string, string>>;
  isolation: Isolation;
  /** The user picked `isolation`: otherwise a task runs in the local checkout. */
  isolationChosen?: boolean;
  /** `null`: the current branch. */
  base: string | null;
  /** Per-session MCP server enable/disable overrides (`server_name` -> `enabled`) for the next task. */
  mcpOverrides?: Record<string, boolean>;
  /** Per-session skill modes (`skill name` -> mode) for the next task. */
  skillOverrides?: Record<string, AgentSkillMode>;
}

/** Composer key of the New Task page; sessions use their task id. */
export const HOME = "home";
const PREVIOUS_HOME = "home:previous";

export type SessionLocation = "editor" | "toolWindow";

interface AgentsState {
  conversationTargets: Map<string, AgentConversationTarget>;
  conversationSnapshots: Map<string, AgentConversationSnapshot>;
  loaded: boolean;
  /** Tasks running a `!` command from their composer. */
  shellRunning: Set<string>;
  /** Why the tasks could not be loaded. */
  error: string | null;
  tasks: Map<string, AgentTask>;
  /** Tasks with unseen replies or status changes in this project. */
  unread: Set<string>;
  /** Entries of the tasks (and subagents) opened in this window, by `entriesKey`. */
  entries: Map<string, AgentEntry[]>;
  entryLoads: Map<string, { error: string | null }>;
  changes: Map<string, AgentChange[]>;
  /** The task's uncommitted changes and commits, when the Changes pane groups by commit. */
  groupedChanges: Map<string, AgentChanges>;
  /** What the task's last turn changed, when the Changes pane shows that. */
  turnChanges: Map<string, AgentChange[]>;
  /** Scroll position and follow-output preference by conversation, shared by both hosts. */
  scrollPositions: Map<string, { top: number; stick: boolean }>;
  providers: AgentProvider[];
  modelCatalogs: Map<string, AgentModelCatalog>;
  modelRequests: Set<string>;
  /** Last New Task discovery target, so another model never inherits its error/cooldown. */
  modelRequestTargets: Map<string, string | null>;
  /** The usage limits each agent last reported for its account, by provider. */
  limits: Map<string, AgentLimit[]>;
  draft: Draft;
  previousDraft: Draft | null;
  composers: Map<string, ComposerDraft>;
  /** The composer typed in last: where "Send to Agent" adds references. */
  lastComposer: string;
  /** First messages of past tasks, newest first (New Task page ↑). */
  history: string[];
  /** The user's groups and pins of the tool window's list. */
  organize: TaskOrganize;
  /** Project the organize state belongs to (its storage key); null until the tasks load. */
  organizeRoot: string | null;
  /** Sessions on this machine that no task holds yet (#312). */
  external: ExternalSession[];
  /** Why the external sessions could not be listed. */
  externalError: string | null;
  externalProviderErrors: ExternalSessionDiscoveryError[];
  /** The Import Sessions dialog is open. */
  importOpen: boolean;
  /** External sessions being imported (`provider:sessionId`), so none is imported twice. */
  importing: ReadonlySet<string>;
  /** The composer asked to take focus (`seq` tells repeated requests apart). */
  focus: { key: string; seq: number } | null;
  /** Task shown inside the Agents tool window instead of an editor tab. */
  docked: string | null;
  sessionLocation: SessionLocation;
  lastTask: string | null;
  homeOpen: boolean;
  pinnedModels: string[];
  /** Whether messages carry the editor's current file and selection. */
  ideContext: boolean;
}

const DRAFT_KEY = "openidea.agents.draft.v2";
const HISTORY_KEY = "openidea.agents.history.v1";
const HISTORY_SIZE = 50;
const SESSION_LOCATION_KEY = "openidea.agents.sessionLocation.v1";
const PINNED_MODELS_KEY = "openidea.agents.pinnedModels.v1";
const IDE_CONTEXT_KEY = "openidea.agents.ideContext.v1";

function load<T>(key: string, fallback: T): T {
  try {
    const saved = JSON.parse(globalThis.localStorage?.getItem(key) ?? "null") as T | null;
    return saved ?? fallback;
  } catch {
    return fallback;
  }
}

function save(key: string, value: unknown) {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable */
  }
}

const fallbackDraft: Draft = {
  provider: "codex",
  config: {},
  isolation: "local",
  base: null,
};

/**
 * The saved New Task settings. A worktree is used only when the user picked it: drafts
 * saved before that choice was recorded carried the old default (`worktree`) instead.
 */
export function savedDraft(saved: Partial<Draft>): Draft {
  const draft = { ...fallbackDraft, ...saved };
  return draft.isolationChosen ? draft : { ...draft, isolation: "local" };
}

export const useAgents = create<AgentsState>(() => ({
  conversationTargets: new Map(),
  conversationSnapshots: new Map(),
  loaded: false,
  shellRunning: new Set(),
  error: null,
  tasks: new Map(),
  unread: new Set(),
  entries: new Map(),
  entryLoads: new Map(),
  changes: new Map(),
  groupedChanges: new Map(),
  turnChanges: new Map(),
  providers: [],
  limits: new Map(),
  modelCatalogs: new Map(),
  modelRequests: new Set(),
  modelRequestTargets: new Map(),
  draft: savedDraft(load<Partial<Draft>>(DRAFT_KEY, {})),
  previousDraft: null,
  composers: new Map(),
  lastComposer: HOME,
  history: load<string[]>(HISTORY_KEY, []),
  organize: EMPTY_ORGANIZE,
  organizeRoot: null,
  external: [],
  externalError: null,
  externalProviderErrors: [],
  importOpen: false,
  importing: new Set(),
  focus: null,
  docked: null,
  sessionLocation: load<unknown>(SESSION_LOCATION_KEY, null) === "toolWindow" ? "toolWindow" : "editor",
  lastTask: null,
  homeOpen: false,
  pinnedModels: load<string[]>(PINNED_MODELS_KEY, []),
  ideContext: load<boolean>(IDE_CONTEXT_KEY, true),
  scrollPositions: new Map(),
}));

interface ConversationRun {
  controller: AbortController;
  session?: Promise<AgentConversationSession>;
  count: number;
}
const conversationRuns = new Map<string, ConversationRun>();
const routeStarts = new Map<string, { controller: AbortController; promise: Promise<void> }>();

export const isConversation = (id: string) => id.startsWith("conversation:");

export function openConversation(value: unknown): void {
  if (typeof value === "string") {
    if (new TextEncoder().encode(value).length > 128 * 1024) return;
    try {
      value = JSON.parse(value) as unknown;
    } catch {
      return;
    }
  }
  let draft = "";
  const isHandoff = !!value && typeof value === "object" && "target" in value;
  if (isHandoff) {
    const handoff = value as { target: unknown; draft?: unknown };
    if (
      handoff.draft !== undefined &&
      (typeof handoff.draft !== "string" || new TextEncoder().encode(handoff.draft).length > 16000)
    )
      throw new Error(tx("Agent draft is unavailable"));
    draft = typeof handoff.draft === "string" ? handoff.draft : "";
    value = handoff.target;
  }
  if (!isAgentConversationTarget(value) || value.root !== useProject.getState().project?.root) {
    if (isHandoff) throw new Error(tx("Agent draft is unavailable"));
    return;
  }
  const id = agentConversationId(value);
  if (draft) {
    restoreComposerScope();
    const existing = composerDraft(id).text;
    if (existing !== draft && !existing.endsWith("\n\n" + draft))
      updateComposer(id, { text: existing ? existing + "\n\n" + draft : draft });
  }
  useAgents.setState((s) => ({ conversationTargets: new Map(s.conversationTargets).set(id, value) }));
  openTask(id);
  focusComposer(id);
  if (draft) {
    // A handoff caller may consume its source only after the copied revision is durable.
    const saved = composerScope ? readComposerDrafts(composerScope).get(id) : undefined;
    const current = composerDraft(id);
    if (!saved || saved.text !== current.text || saved.requestId !== current.requestId)
      throw new Error(tx("Agent draft is unavailable"));
  }
}

/** One provider subscription feeds the existing task store and native chat components. */
export function retainConversation(target: AgentConversationTarget): () => void {
  const id = agentConversationId(target);
  const existing = conversationRuns.get(id);
  if (existing && !existing.controller.signal.aborted) {
    existing.count++;
    return () => releaseConversation(id, existing);
  }
  const provider = useAgentConversations.getState().providers.get(target.providerId);
  if (!provider || target.root !== useProject.getState().project?.root) return () => {};
  restoreComposerScope();
  const controller = new AbortController();
  const run: ConversationRun = { controller, count: 1 };
  const scope = currentSessionScope();
  const current = () => scope() && conversationRuns.get(id) === run;
  let opened: AgentConversationSession | undefined;
  let closed = false;
  const close = () => {
    if (closed || !opened) return;
    closed = true;
    opened.close();
  };
  const timer = setTimeout(() => {
    const error = new Error(tx("Loading the conversation timed out. Try again."));
    if (current()) useAgents.setState((s) => ({ entryLoads: new Map(s.entryLoads).set(id, { error: error.message }) }));
    controller.abort(error);
  }, 35_000);
  const aborted = new Promise<never>((_, reject) => {
    controller.signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        close();
        reject(controller.signal.reason ?? new DOMException("Aborted", "AbortError"));
      },
      { once: true },
    );
  });
  conversationRuns.set(id, run);
  useAgents.setState((s) => ({
    conversationTargets: new Map(s.conversationTargets).set(id, target),
    entryLoads: new Map(s.entryLoads).set(id, { error: null }),
  }));
  const opening = provider
    .open(
      target,
      id,
      (snapshot) => {
        if (controller.signal.aborted || !current() || useProject.getState().project?.root !== target.root) return;
        clearTimeout(timer);
        const previous = useAgents.getState().tasks.get(id);
        const previousSnapshot = useAgents.getState().conversationSnapshots.get(id);
        useAgents.setState((s) => {
          const entryLoads = new Map(s.entryLoads);
          entryLoads.delete(id);
          return {
            tasks: new Map(s.tasks).set(id, snapshot.task),
            entries: new Map(s.entries).set(id, snapshot.entries),
            entryLoads,
            conversationSnapshots: new Map(s.conversationSnapshots).set(id, snapshot),
          };
        });
        if (
          previous?.title !== snapshot.task.title ||
          previous.status !== snapshot.task.status ||
          previousSnapshot?.avatarDataUrl !== snapshot.avatarDataUrl ||
          previousSnapshot?.subtitle !== snapshot.subtitle
        )
          notifyTabTitlesChanged();
        if (
          previous &&
          previous.status !== snapshot.task.status &&
          (snapshot.task.status === "needsInput" ||
            (isBusy(previous.status) && ["ready", "failed", "limited"].includes(snapshot.task.status)))
        )
          markUnread(id);
      },
      controller.signal,
    )
    .then((session) => {
      opened = session;
      if (controller.signal.aborted) close();
      return session;
    });
  run.session = Promise.race([opening, aborted]);
  void run.session.catch((error) => {
    clearTimeout(timer);
    if (!controller.signal.aborted && current()) {
      useAgents.setState((s) => ({
        entryLoads: new Map(s.entryLoads).set(id, { error: String(error) }),
      }));
      controller.abort(error);
    }
  });
  return () => releaseConversation(id, run);
}

function releaseConversation(id: string, run: ConversationRun) {
  if (--run.count > 0) return;
  run.controller.abort();
  if (conversationRuns.get(id) !== run) return;
  conversationRuns.delete(id);
  useAgents.setState((s) => {
    const conversationSnapshots = new Map(s.conversationSnapshots);
    conversationSnapshots.delete(id);
    return { conversationSnapshots };
  });
  notifyTabTitlesChanged();
}

async function conversationSession(id: string): Promise<AgentConversationSession> {
  const run = conversationRuns.get(id);
  if (!run?.session || run.controller.signal.aborted)
    throw new Error(tx("Connect your account before opening or sending in this chat."));
  const session = await run.session;
  if (conversationRuns.get(id) !== run || run.controller.signal.aborted)
    throw new Error(tx("Connect your account before opening or sending in this chat."));
  return session;
}

export function togglePinnedModel(modelValue: string) {
  const current = useAgents.getState().pinnedModels;
  const next = current.includes(modelValue) ? current.filter((m) => m !== modelValue) : [...current, modelValue];
  useAgents.setState({ pinnedModels: next });
  save(PINNED_MODELS_KEY, next);
}

export function updateDraft(patch: Partial<Draft>) {
  const current = useAgents.getState().draft;
  if (patch.provider && patch.provider !== current.provider) draftGeneration++;
  const draft = {
    ...current,
    ...(patch.provider && patch.provider !== current.provider ? { thoughtLevels: {} } : {}),
    ...patch,
  };
  useAgents.setState({ draft });
  save(DRAFT_KEY, draft);
}

/** What Settings › Agents says new tasks of `provider` start with, by option id. */
export const providerDefaults = (provider: string | undefined): Record<string, string> =>
  (provider && useProject.getState().settings?.agents?.defaults?.[provider]) || {};

/**
 * New Task settings use the authoritative catalog, retaining an explicitly selected
 * model even if it disappears so the user must choose its replacement.
 */
export function draftConfig(
  provider: AgentProvider | undefined,
  draft: Draft,
  defaults: Record<string, string> = providerDefaults(provider?.id),
  newTaskApprovals: "bypass" | "ask" = useProject.getState().settings?.agents?.newTaskApprovals ?? "bypass",
): AgentConfigOption[] {
  const catalog = !draft.routeId && provider ? useAgents.getState().modelCatalogs.get(provider.id) : undefined;
  const offered = catalog?.config ?? provider?.config ?? [];
  const priorModel = provider?.config.find((o) => o.category === "model");
  const source =
    priorModel && draft.config[priorModel.id] !== undefined && !offered.some((o) => o.category === "model")
      ? [...offered, { ...priorModel, values: [] }]
      : offered;
  const base = source.filter((o) => !isPerModelOption(o));
  const approvals = approvalDefaults(base, newTaskApprovals);
  const config = base.map((o) => {
    const explicit = draft.config[o.id];
    const choice = explicit ?? defaults[o.id] ?? approvals[o.id];
    return {
      ...o,
      defaultValue: o.defaultValue ?? o.current,
      current:
        o.category === "model" && explicit !== undefined
          ? explicit
          : choice !== undefined && o.values.some((v) => v.value === choice)
            ? choice
            : o.current,
    };
  });
  const model = config.find((o) => o.category === "model")?.current;
  if (model) {
    config.push(
      ...(draftModelSettings(
        (catalog ?? provider)?.thoughtLevels?.[model],
        draft.thoughtLevels?.[model],
        defaults,
        provider?.id,
      ) ?? []),
    );
  }
  return config;
}

export function draftModelSettings(
  options: AgentConfigOption[] | undefined,
  choices: Record<string, string> | undefined,
  defaults: Record<string, string>,
  providerId?: string,
) {
  if (!options) return undefined;
  const modelDefaults = cursorModelDefaults(providerId, options);
  return options.map((o) => {
    const choice = choices?.[o.id] ?? defaults[o.id] ?? modelDefaults[o.id];
    return {
      ...o,
      defaultValue: o.defaultValue ?? o.current,
      current: choice !== undefined && o.values.some((v) => v.value === choice) ? choice : o.current,
    };
  });
}

export function setDraftOption(id: string, value: string) {
  const { draft, providers } = useAgents.getState();
  const config = draftConfig(
    providers.find((p) => p.id === draft.provider),
    draft,
  );
  const model = config.find((o) => o.category === "model")?.current;
  const target = config.find((o) => o.id === id);
  if (model && target && isPerModelOption(target)) {
    updateDraft({
      thoughtLevels: {
        ...draft.thoughtLevels,
        [model]: { ...draft.thoughtLevels?.[model], [id]: value },
      },
    });
  } else {
    updateDraft({ config: { ...draft.config, [id]: value } });
  }
}

export const composerDraft = (key: string) =>
  taskWindowDraft(key) ?? useAgents.getState().composers.get(key) ?? emptyDraft();

let composerScope: string | null = null;
const previousDraftImages = new Map<string, { requestId?: string; signature: string; images: AgentImage[] }>();
const draftSignature = (draft: ComposerDraft) =>
  JSON.stringify([draft.text, draft.files, draft.references ?? [], draft.routeId]);
const hasDraftContent = (draft: ComposerDraft) =>
  !!(draft.text || draft.files.length || draft.images.length || draft.references?.length);

export function restoreComposerScope() {
  const root = useProject.getState().project?.root;
  const scope = root ? JSON.stringify([useRemote.getState().session?.target ?? "local", root]) : null;
  if (scope === composerScope) return;
  composerScope = scope;
  const composers = scope ? readComposerDrafts(scope) : new Map<string, ComposerDraft>();
  const previous = composers.get(PREVIOUS_HOME);
  const images = scope ? previousDraftImages.get(scope) : undefined;
  if (previous && images?.signature === draftSignature(previous)) {
    previous.images = images.images;
    previous.requestId = images.requestId;
  }
  useAgents.setState({ composers, previousDraft: scope && previous ? readPreviousDraftSettings(scope) : null });
}

export function updateComposer(key: string, patch: Partial<ComposerDraft>, rememberDestination = true) {
  // A conversation shown in a window of its own keeps its draft there.
  if (updateTaskWindowDraft(key, patch)) {
    if (rememberDestination) useAgents.setState({ lastComposer: key });
    return;
  }
  restoreComposerScope();
  useAgents.setState((s) => {
    const before = s.composers.get(key) ?? emptyDraft();
    const next = { ...before, ...patch };
    next.references = (next.references ?? []).filter((r) => contextMentioned(next.text, r.token));
    const unchanged =
      next.text === before.text &&
      next.routeId === before.routeId &&
      next.files === before.files &&
      next.images === before.images &&
      next.references.length === (before.references?.length ?? 0) &&
      next.references.every((r, index) => r === before.references?.[index]);
    next.requestId = before.requestId && unchanged ? before.requestId : crypto.randomUUID();
    return {
      composers: new Map(s.composers).set(key, next),
      lastComposer: rememberDestination ? key : s.lastComposer,
    };
  });
  if (composerScope) writeComposerDrafts(composerScope, useAgents.getState().composers);
}

export function composerExecutionRoute(key: string): string | undefined {
  const state = useAgents.getState();
  return key === HOME
    ? (state.draft.routeId ?? undefined)
    : state.conversationTargets.has(key)
      ? agentConversationRoute(state.conversationTargets.get(key))
      : composerDraft(key).routeId;
}

function requireRecipientRoute(composer: ComposerDraft, routeId?: string) {
  for (const reference of composer.references ?? []) {
    if (reference.kind !== "recipient") continue;
    const provider = useAgentContext.getState().providers.get(reference.providerId);
    if (!provider || provider.available === false) throw new Error(tx("Context provider is unavailable"));
    if (!agentContextProviderAvailable(provider, routeId))
      throw new Error(tx("Choose the recipient again for this execution route."));
  }
}

function requireConversationRecipients(key: string, composer: ComposerDraft) {
  const state = useAgents.getState();
  const target = state.conversationTargets.get(key);
  const routeId = composerExecutionRoute(key);
  for (const reference of composer.references ?? []) {
    if (reference.kind !== "recipient") continue;
    const provider = useAgentContext.getState().providers.get(reference.providerId);
    if (!provider?.executionRouteId) continue;
    const route = useAgentContext.getState().routes.get(provider.executionRouteId);
    if (
      !target ||
      !route ||
      route.id !== routeId ||
      !agentExecutionRouteAvailable(route, state.providers) ||
      route.matchesConversationRecipient?.(reference, target) !== true
    )
      throw new Error(tx("Changing destination opens a new task; this chat stays here."));
  }
}

export function addComposerReference(key: string, reference: AgentContextReference, text: string) {
  requireRecipientRoute({ ...composerDraft(key), references: [reference] }, composerExecutionRoute(key));
  const current = composerDraft(key);
  const references = (current.references ?? []).filter(
    (r) =>
      !(r.providerId === reference.providerId && r.id === reference.id) &&
      !(reference.kind === "recipient" && r.kind === "recipient"),
  );
  if (references.length >= 16) throw new Error(tx("Too many context references"));
  updateComposer(key, { text, references: [...references, reference] });
}

function requireSupportedAttachments(draft: ComposerDraft, providerId: string, routeId?: string) {
  if (
    !agentAcceptsLocalAttachments(providerId, routeId) &&
    (draft.images.length > 0 || toPrompt(draft).files.length > 0)
  ) {
    throw new Error(tx("This route does not accept local files or images. Remove the attachments to continue."));
  }
}

function checkedPrompt(draft: ComposerDraft, root: string) {
  if ((draft.references?.length ?? 0) > 16 || (draft.references?.filter((r) => r.kind === "recipient").length ?? 0) > 1)
    throw new Error(tx("Invalid context reference"));
  for (const reference of draft.references ?? []) {
    if (!validAgentContextReference(reference)) throw new Error(tx("Invalid context reference"));
    if (reference.root !== root) throw new Error(tx("Context belongs to another project"));
    if (
      !useAgentContext.getState().providers.has(reference.providerId) ||
      useAgentContext.getState().providers.get(reference.providerId)?.available === false
    )
      throw new Error(tx("Context provider is unavailable"));
  }
  return toPrompt(draft);
}

/** An acknowledgement consumes only the submitted revision, in the same project connection. */
function clearSubmittedComposer(key: string, submitted: ComposerDraft, started: number) {
  const current = useAgents.getState().composers.get(key);
  const sameRevision = submitted.requestId ? current?.requestId === submitted.requestId : current === submitted;
  if (generation === started && sameRevision) updateComposer(key, emptyDraft(), false);
}

/** Session tabs on screen; a task can be shown in more than one split. */
const visible = new Map<string, number>();
const windowFocused = () => document.visibilityState !== "hidden" && document.hasFocus();
const viewing = (task: string) => (visible.has(task) && windowFocused()) || taskWindowFocused(task);

function setUnread(task: string, value: boolean) {
  const s = useAgents.getState();
  if (s.unread.has(task) === value) return;
  const unread = new Set(s.unread);
  if (value) unread.add(task);
  else unread.delete(task);
  useAgents.setState({ unread });
}

/** Marks tasks read or unread from the list's menu. */
export function setTasksUnread(tasks: readonly string[], value: boolean) {
  for (const task of tasks) setUnread(task, value);
}

function markUnread(task: string) {
  const current = useAgents.getState().tasks.get(task);
  if (current && current.status !== "archived" && !viewing(task) && !quietTasks.has(task)) setUnread(task, true);
}

/** Tasks the IDE runs on its own account (a generated commit message): no notifications, no unread mark. */
const quietTasks = new Set<string>();

export function runQuietly(task: string): () => void {
  quietTasks.add(task);
  setUnread(task, false);
  return () => void quietTasks.delete(task);
}

export function markVisible(task: string): () => void {
  visible.set(task, (visible.get(task) ?? 0) + 1);
  const read = () => {
    if (viewing(task)) setUnread(task, false);
  };
  read();
  window.addEventListener("focus", read);
  document.addEventListener("visibilitychange", read);
  return () => {
    const count = (visible.get(task) ?? 1) - 1;
    if (count) visible.set(task, count);
    else visible.delete(task);
    window.removeEventListener("focus", read);
    document.removeEventListener("visibilitychange", read);
  };
}

let generation = 0;
let draftGeneration = 0;
const modelFlights = new Map<string, { launch: string; generation: number; draftGeneration: number | null }>();

const selectedProvider = () => {
  const { providers, draft } = useAgents.getState();
  return providers.find((p) => p.id === draft.provider) ?? providers[0];
};

const launchKey = (provider: AgentProvider) =>
  JSON.stringify([provider.program, provider.args, provider.env, provider.installed]);

function applyModelCatalog(catalog: AgentModelCatalog) {
  useAgents.setState((s) => {
    const previous = s.modelCatalogs.get(catalog.provider);
    const model = (previous?.config ?? s.providers.find((p) => p.id === catalog.provider)?.config)?.find(
      (o) => o.category === "model",
    );
    const config =
      model && !catalog.config.some((o) => o.category === "model")
        ? [...catalog.config, { ...model, current: null, values: [] }]
        : catalog.config;
    return { modelCatalogs: new Map(s.modelCatalogs).set(catalog.provider, { ...catalog, config }) };
  });
}

/** Refresh the New Task agent, including settings for the draft's selected model. */
export async function refreshModels(
  provider = selectedProvider()?.id,
  force = true,
  model?: string | null,
): Promise<void> {
  const selected = selectedProvider();
  if (!provider || !selected?.installed || selected.id !== provider || useProject.getState().project?.trusted === false)
    return;
  // Listing starts the agent's program: only once the person acts, or asks for it (`force`).
  if (!force && !composerEngaged()) return;
  model ??= draftConfig(selected, useAgents.getState().draft).find((o) => o.category === "model")?.current ?? null;
  await refreshProviderModels(selected, force, model, draftGeneration);
}

/** Discover switch candidates without using or updating the session's settings. */
export async function refreshTaskModels(id: string, force = true, model: string | null = null): Promise<void> {
  const { tasks, providers } = useAgents.getState();
  const task = tasks.get(id);
  if (!task || task.status === "archived" || (!task.model && !task.config.some((o) => o.category === "model"))) return;
  const provider = providers.find((p) => p.id === task.provider);
  if (!provider?.installed || useProject.getState().project?.trusted === false) return;
  await refreshProviderModels(provider, force, model, null);
}

async function refreshProviderModels(
  selected: AgentProvider,
  force: boolean,
  model: string | null,
  draftGen: number | null,
): Promise<void> {
  const provider = selected.id;
  const state = useAgents.getState();
  const catalog = state.modelCatalogs.get(provider);
  const missingModelSettings =
    model !== null && !Object.hasOwn(catalog?.thoughtLevels ?? selected.thoughtLevels ?? {}, model);
  const requestTarget = state.modelRequestTargets.get(provider);
  const launch = launchKey(selected);
  const pending = modelFlights.get(provider);
  if (
    pending?.launch === launch &&
    pending.generation === generation &&
    (draftGen === null || pending.draftGeneration === null || pending.draftGeneration === draftGen)
  ) {
    // A chat joining a draft lookup still needs its result if the draft switches providers.
    if (draftGen === null) pending.draftGeneration = null;
    return;
  }
  if (
    catalog?.refreshing ||
    (force &&
      (draftGen === null ||
        requestTarget === undefined ||
        requestTarget === model ||
        (!missingModelSettings && !catalog?.error)) &&
      catalog?.retryAtMs != null &&
      catalog.retryAtMs > Date.now())
  )
    return;
  const gen = generation;
  const root = useProject.getState().project?.root;
  const flight = { launch, generation: gen, draftGeneration: draftGen };
  modelFlights.set(provider, flight);
  useAgents.setState((s) => ({
    modelRequests: new Set(s.modelRequests).add(provider),
    modelRequestTargets: new Map(s.modelRequestTargets).set(provider, model),
  }));
  const current = () => {
    const activeProvider = useAgents.getState().providers.find((p) => p.id === provider);
    return (
      gen === generation &&
      root === useProject.getState().project?.root &&
      (flight.draftGeneration === null ||
        (flight.draftGeneration === draftGeneration && selectedProvider()?.id === provider)) &&
      activeProvider !== undefined &&
      launchKey(activeProvider) === launch
    );
  };
  try {
    const result = await call(commands.agentRefreshModels(provider, force, model));
    // A streamed status/completion is newer than the snapshot returned by the command.
    if (current() && useAgents.getState().modelCatalogs.get(provider) === catalog) applyModelCatalog(result);
  } catch (e) {
    if (current() && useAgents.getState().modelCatalogs.get(provider) === catalog)
      applyModelCatalog({
        provider,
        config: catalog?.config ?? selected.config,
        thoughtLevels: catalog?.thoughtLevels ?? selected.thoughtLevels ?? {},
        refreshedAtMs: catalog?.refreshedAtMs ?? null,
        retryAtMs: catalog?.retryAtMs ?? null,
        refreshing: false,
        error: e instanceof Error ? e.message : String(e),
      });
  } finally {
    if (modelFlights.get(provider) === flight) {
      modelFlights.delete(provider);
      useAgents.setState((s) => {
        const modelRequests = new Set(s.modelRequests);
        modelRequests.delete(provider);
        return { modelRequests };
      });
    }
  }
}

/** Subscribes this window to the project's agents (again after the project changed). */
export async function connect(): Promise<void> {
  restoreComposerScope();
  if (!isTauri()) return;
  const gen = ++generation;
  clearChangeRefreshes();
  const channel = new Channel<AgentEvent>();
  channel.onmessage = (e) => {
    if (gen === generation) onEvent(e);
  };
  let tasks: AgentTask[], providers: AgentProvider[];
  try {
    [tasks, providers] = await Promise.all([
      call(commands.agentSubscribe(channel, windowLabel())),
      useProject.getState().project?.trusted === false
        ? Promise.resolve([] as AgentProvider[])
        : call(commands.agentProviders()),
    ]);
  } catch (e) {
    if (gen === generation)
      useAgents.setState({
        loaded: true,
        error: e instanceof Error ? e.message : String(e),
      });
    return;
  }
  if (gen !== generation) return;
  const organizeRoot = projectLocation(useProject.getState().project?.root);
  useAgents.setState({
    loaded: true,
    error: null,
    tasks: new Map(
      [...useAgents.getState().tasks].filter(([id]) => isConversation(id)).concat(tasks.map((t) => [t.id, t])),
    ),
    entries: new Map([...useAgents.getState().entries].filter(([id]) => isConversation(id))),
    entryLoads: new Map(),
    changes: new Map(),
    groupedChanges: new Map(),
    turnChanges: new Map(),
    providers: [],
    organizeRoot,
    organize: pruneOrganize(loadOrganize(organizeRoot), tasks),
  });
  applyProviderCatalog(providers);
  notifyTabTitlesChanged();
  // Restored tabs of tasks deleted meanwhile close, like editors of deleted files.
  const editors = editorService();
  for (const t of editors.openTabs?.() ?? []) {
    const task = (t.input.data as { task?: string } | undefined)?.task;
    if (
      (t.input.kind === SESSION_KIND || t.input.kind === CHANGES_KIND) &&
      task &&
      !isConversation(task) &&
      !useAgents.getState().tasks.has(task)
    )
      // oxlint-disable-next-line no-await-in-loop -- closeInput takes a tabs-state snapshot and may await guarded/busy closes; parallel closes could stack prompts/evictions
      await editors.closeInput?.(t.input.key);
  }
}

type EntryEvent = Extract<AgentEvent, { type: "entry" | "append" | "toolOutput" }>;

/** Entry events that arrived while their conversation loaded, applied on top of the copy it loads. */
const arrivedWhileLoading = new Map<string, EntryEvent[]>();
/** Whether the message each task streams now is the agent's reply, known without its conversation. */
const streamingReply = new Map<string, { index: number; reply: boolean }>();

/** `entries` with the event applied; `null` when the copy can't take it. */
function applyEntryEvent(entries: AgentEntry[], e: EntryEvent): AgentEntry[] | null {
  if (e.type === "append" || e.type === "toolOutput") return appendEntry(entries, e.index, e.from, e.text);
  const have = entries[e.index];
  // Sent before the loaded copy was read: that copy already holds more of the message.
  if (
    have &&
    (have.type === "agent" || have.type === "thought") &&
    e.entry.type === have.type &&
    have.text.length > e.entry.text.length &&
    have.text.startsWith(e.entry.text)
  )
    return entries;
  return upsertEntry(entries, e.index, e.entry);
}

function onEntryEvent(s: AgentsState, e: EntryEvent) {
  const key = entriesKey(e.task, e.subagent);
  if (s.entryLoads.get(key)?.error === null) {
    arrivedWhileLoading.set(key, [...(arrivedWhileLoading.get(key) ?? []), e]);
    return;
  }
  const current = s.entries.get(key);
  if (!current) return;
  const next = applyEntryEvent(current, e);
  if (!next) void loadEntries(e.task, e.subagent);
  else if (next !== current) useAgents.setState({ entries: new Map(s.entries).set(key, next) });
}

const CACHED_CLOSED_TASKS = 5;

/** Recent closed-task ids kept in memory so reopening a just-closed tab avoids refetching. */
const closedTaskMru: string[] = [];

function isTaskKey(key: string, taskId: string): boolean {
  return key === taskId || key.startsWith(`${taskId}/`);
}

function forgetClosed(taskId: string) {
  const idx = closedTaskMru.indexOf(taskId);
  if (idx >= 0) closedTaskMru.splice(idx, 1);
}

function clearTaskMaps(taskId: string, clearStreaming = false) {
  forgetClosed(taskId);
  for (const key of [...arrivedWhileLoading.keys()]) {
    if (isTaskKey(key, taskId)) arrivedWhileLoading.delete(key);
  }
  // Mounted streams write into this map directly, so it is pruned in place rather than replaced.
  const positions = useAgents.getState().scrollPositions;
  for (const key of [...positions.keys()]) {
    if (isTaskKey(key, taskId)) positions.delete(key);
  }
  if (clearStreaming) streamingReply.delete(taskId);
  cancelScheduledChanges(taskId);
  const last = changeRefreshes.get(taskId);
  if (last) last.cache.dropped = true;
}

function withoutTaskCache(s: AgentsState, taskId: string): Partial<AgentsState> | null {
  let entries: Map<string, AgentEntry[]> | undefined;
  for (const key of s.entries.keys()) {
    if (isTaskKey(key, taskId)) (entries ??= new Map(s.entries)).delete(key);
  }
  let entryLoads: Map<string, { error: string | null }> | undefined;
  for (const key of s.entryLoads.keys()) {
    if (isTaskKey(key, taskId)) (entryLoads ??= new Map(s.entryLoads)).delete(key);
  }
  let changes: Map<string, AgentChange[]> | undefined;
  if (s.changes.has(taskId)) {
    changes = new Map(s.changes);
    changes.delete(taskId);
  }
  let groupedChanges: Map<string, AgentChanges> | undefined;
  if (s.groupedChanges.has(taskId)) {
    groupedChanges = new Map(s.groupedChanges);
    groupedChanges.delete(taskId);
  }
  let turnChanges: Map<string, AgentChange[]> | undefined;
  if (s.turnChanges.has(taskId)) {
    turnChanges = new Map(s.turnChanges);
    turnChanges.delete(taskId);
  }
  if (!entries && !entryLoads && !changes && !groupedChanges && !turnChanges) return null;
  return {
    ...(entries ? { entries } : {}),
    ...(entryLoads ? { entryLoads } : {}),
    ...(changes ? { changes } : {}),
    ...(groupedChanges ? { groupedChanges } : {}),
    ...(turnChanges ? { turnChanges } : {}),
  };
}

function dropTaskCache(taskId: string) {
  clearTaskMaps(taskId);
  useAgents.setState((s) => withoutTaskCache(s, taskId) ?? s);
}

function isTaskOpenInUi(taskId: string): boolean {
  if (useAgents.getState().docked === taskId) return true;
  return (editorService().openTabs?.() ?? []).some(
    (t) =>
      (t.input.kind === SESSION_KIND || t.input.kind === CHANGES_KIND) &&
      (t.input.data as { task?: string } | undefined)?.task === taskId,
  );
}

/** Whether a background trigger should reload a task's changes: only while they are shown or still cached. */
function wantsChanges(taskId: string): boolean {
  const s = useAgents.getState();
  return s.changes.has(taskId) || s.groupedChanges.has(taskId) || s.turnChanges.has(taskId) || isTaskOpenInUi(taskId);
}

/**
 * Releases cached conversation data for a closed or un-docked session once more than
 * `CACHED_CLOSED_TASKS` closed tasks have been retained. Archived and deleted tasks are
 * dropped immediately; other tasks stay in a small MRU cache so reopening is instant.
 */
export function releaseClosedTaskCache(taskId: string) {
  if (!taskId || isTaskOpenInUi(taskId)) return;
  const task = useAgents.getState().tasks.get(taskId);
  if (!task || task.status === "archived") {
    dropTaskCache(taskId);
    return;
  }
  forgetClosed(taskId);
  closedTaskMru.push(taskId);
  while (closedTaskMru.length > CACHED_CLOSED_TASKS) {
    const oldest = closedTaskMru.shift()!;
    if (!isTaskOpenInUi(oldest)) dropTaskCache(oldest);
  }
}

export function disconnect() {
  homeContextRequest?.abort();
  for (const run of routeStarts.values()) run.controller.abort();
  for (const [id, run] of conversationRuns) {
    run.count = 1;
    releaseConversation(id, run);
  }
  generation++;
  disengageComposer();
  externalRefresh++;
  arrivedWhileLoading.clear();
  streamingReply.clear();
  modelFlights.clear();
  closedTaskMru.length = 0;
  clearChangeRefreshes();
  resetAllAgentFontZoom();
  useAgents.setState({
    loaded: false,
    error: null,
    tasks: new Map(),
    unread: new Set(),
    entries: new Map(),
    entryLoads: new Map(),
    changes: new Map(),
    conversationTargets: new Map(),
    conversationSnapshots: new Map(),
    groupedChanges: new Map(),
    turnChanges: new Map(),
    modelCatalogs: new Map(),
    modelRequests: new Set(),
    modelRequestTargets: new Map(),
    organize: EMPTY_ORGANIZE,
    organizeRoot: null,
    docked: null,
    lastTask: null,
    homeOpen: false,
    external: [],
    externalError: null,
    importOpen: false,
    importing: new Set(),
    scrollPositions: new Map(),
    externalProviderErrors: [],
  });
}

function onEvent(e: AgentEvent) {
  const s = useAgents.getState();
  switch (e.type) {
    case "task": {
      const prev = s.tasks.get(e.task.id);
      useAgents.setState({ tasks: new Map(s.tasks).set(e.task.id, e.task) });
      noteAgentTask(e.task.id, isBusy(e.task.status));
      if (prev && (prev.title !== e.task.title || prev.status !== e.task.status)) notifyTabTitlesChanged();
      if (e.task.status === "archived") {
        setUnread(e.task.id, false);
        if (prev?.status !== "archived" && !isTaskOpenInUi(e.task.id)) dropTaskCache(e.task.id);
      }
      if (prev?.status !== e.task.status && !isBusy(e.task.status) && e.task.status !== "archived") {
        if (wantsChanges(e.task.id)) void refreshChanges(e.task.id);
        void refreshProviders();
      }
      break;
    }
    case "attention": {
      markUnread(e.task);
      notifyAttention(e.task, e.reason);
      break;
    }
    case "removed": {
      clearTaskMaps(e.id, true);
      const tasks = new Map(s.tasks);
      tasks.delete(e.id);
      const composers = new Map(s.composers);
      composers.delete(e.id);
      const unread = new Set(s.unread);
      unread.delete(e.id);
      // A deleted task leaves its group and the pinned area.
      const organize = pruneOrganize(s.organize, tasks.values());
      // The project window saves it: a lightweight window's copy may be older.
      if (organize !== s.organize && !auxiliaryWindow()) saveOrganize(s.organizeRoot, organize);
      useAgents.setState({
        tasks,
        composers,
        unread,
        ...withoutTaskCache(s, e.id),
        organize,
        ...(s.docked === e.id ? { docked: null } : {}),
      });
      clearAgentTaskFontZoom(sessionKey(e.id));
      clearDismissedAssets(e.id);
      void editorService().closeInput?.(sessionKey(e.id));
      break;
    }
    case "truncated": {
      const current = s.entries.get(e.task);
      if (current)
        useAgents.setState({
          entries: new Map(s.entries).set(e.task, current.slice(0, e.length)),
        });
      scheduleChanges(e.task);
      break;
    }
    case "modelCatalog": {
      if (s.providers.some((p) => p.id === e.catalog.provider)) applyModelCatalog(e.catalog);
      break;
    }
    case "providers": {
      void refreshProviders();
      break;
    }
    case "limits": {
      useAgents.setState({
        limits: new Map(s.limits).set(e.provider, e.limits),
      });
      break;
    }
    case "entry": {
      if (
        !e.subagent &&
        ((e.entry.type === "agent" && e.entry.text.trim()) ||
          e.entry.type === "error" ||
          (e.entry.type === "permission" && e.entry.chosen === null))
      ) {
        markUnread(e.task);
      }
      if (!e.subagent) streamingReply.set(e.task, { index: e.index, reply: e.entry.type === "agent" });
      onEntryEvent(s, e);
      if (e.entry.type === "tool" && e.entry.status === "completed" && e.entry.diffs.length) {
        scheduleChanges(e.task);
      }
      break;
    }
    case "append": {
      if (!e.subagent && e.text.trim()) {
        const shown = s.entries.get(entriesKey(e.task, null))?.[e.index];
        const streaming = streamingReply.get(e.task);
        if (shown ? shown.type === "agent" : streaming?.index === e.index && streaming.reply) markUnread(e.task);
      }
      onEntryEvent(s, e);
      break;
    }
    case "toolOutput": {
      onEntryEvent(s, e);
      break;
    }
  }
}

/** In-app balloon for an Attention event; OS delivery goes through the general balloon path. */
function notifyAttention(taskId: string, reason: "finished" | "input" | "failed") {
  // The project window remains responsible for task notifications.
  if (auxiliaryWindow()) return;
  if (viewing(taskId) || quietTasks.has(taskId)) return;
  const task = useAgents.getState().tasks.get(taskId);
  const title = task?.title ?? "Agent";
  const body =
    reason === "input"
      ? "Waiting for your answer"
      : reason === "failed"
        ? (task?.error ?? "The agent stopped")
        : "Finished";
  notifications().notify({
    level: reason === "failed" ? "error" : "info",
    title,
    body,
    key: `agent:${taskId}`,
    group: "tools",
    sticky: reason !== "finished",
    actions: [
      {
        label: reason === "finished" ? "Review" : "Open",
        run: () => openTask(taskId),
      },
    ],
  });
}

export async function loadEarlierConversation(task: string): Promise<void> {
  await requireTaskAccess(task);
  await (await conversationSession(task)).loadEarlier?.();
}

/** Loads the entries of the task's conversation, or of its subagent `subagent`'s. */
export async function loadEntries(task: string, subagent: string | null = null): Promise<void> {
  if (isConversation(task)) {
    await requireTaskAccess(task);
    return (await conversationSession(task)).reload();
  }
  const key = entriesKey(task, subagent);
  if (useAgents.getState().entryLoads.get(key)?.error === null) return;
  const load = { error: null };
  useAgents.setState((s) => ({
    entryLoads: new Map(s.entryLoads).set(key, load),
  }));
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const entries = await Promise.race([
      call(commands.agentEntries(task, subagent)),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(tx("Loading the conversation timed out. Try again."))), 35_000);
      }),
    ]);
    if (useAgents.getState().entryLoads.get(key) !== load) return;
    let loaded = entries;
    for (const event of arrivedWhileLoading.get(key) ?? []) loaded = applyEntryEvent(loaded, event) ?? loaded;
    arrivedWhileLoading.delete(key);
    useAgents.setState((s) => {
      const entryLoads = new Map(s.entryLoads);
      entryLoads.delete(key);
      return { entries: new Map(s.entries).set(key, loaded), entryLoads };
    });
  } catch (e) {
    if (useAgents.getState().entryLoads.get(key) !== load) return;
    arrivedWhileLoading.delete(key);
    const error = (e instanceof Error ? e.message : String(e)).trim() || tx("Unknown error");
    useAgents.setState((s) => ({
      entryLoads: new Map(s.entryLoads).set(key, { error }),
    }));
  } finally {
    clearTimeout(timer);
  }
}

export function taskSupportsLocalChanges(id: string): boolean {
  if (isConversation(id)) return false;
  const task = useAgents.getState().tasks.get(id);
  return !task || agentSupportsLocalChanges(task.provider, composerDraft(id).routeId);
}

const pendingChanges = new Map<string, ReturnType<typeof setTimeout>>();
/** Last pass for each task. The active and trailing pass share a cache lifetime until eviction. */
const changeRefreshes = new Map<string, { done: Promise<void>; started: boolean; cache: { dropped: boolean } }>();

function cancelScheduledChanges(task: string) {
  clearTimeout(pendingChanges.get(task));
  pendingChanges.delete(task);
}

function clearChangeRefreshes() {
  for (const timer of pendingChanges.values()) clearTimeout(timer);
  pendingChanges.clear();
  changeRefreshes.clear();
}

/** Waits for the first read that starts after this request, not for the queue to go idle. */
export function refreshChanges(task: string): Promise<void> {
  if (!useAgents.getState().tasks.has(task)) return Promise.resolve();
  if (!taskSupportsLocalChanges(task)) {
    useAgents.setState((s) => ({ changes: new Map(s.changes).set(task, []) }));
    return Promise.resolve();
  }
  const last = changeRefreshes.get(task);
  const current = last && !last.cache.dropped ? last : undefined;
  if (current && !current.started) return current.done;

  const gen = generation;
  const pass = { done: Promise.resolve(), started: false, cache: current?.cache ?? { dropped: false } };
  const stillWanted = () => gen === generation && !pass.cache.dropped && useAgents.getState().tasks.has(task);
  const read = async () => {
    pass.started = true;
    try {
      if (!stillWanted()) return;
      cancelScheduledChanges(task); // This read covers notifications still waiting on the timer.
      // The session summary needs the whole task even when the pane shows just its last turn.
      await Promise.all([
        refreshTaskChanges(task, stillWanted),
        useChangesOptions.getState().scope === "turn" && refreshTurnChanges(task, stillWanted),
      ]);
    } finally {
      if (changeRefreshes.get(task) === pass) changeRefreshes.delete(task);
    }
  };
  changeRefreshes.set(task, pass);
  // A reopened tab can't cancel the obsolete IPC either; wait for it before starting a fresh read.
  pass.done = last ? last.done.then(read, read) : read();
  return pass.done;
}

async function refreshTurnChanges(task: string, stillWanted: () => boolean): Promise<void> {
  const changes = await call(commands.agentChanges(task, "lastTurn")).catch(() => []);
  if (!stillWanted()) return;
  useAgents.setState((s) => ({ turnChanges: new Map(s.turnChanges).set(task, changes) }));
}

async function refreshTaskChanges(task: string, stillWanted: () => boolean): Promise<void> {
  // Local tasks have no commits of their own to group: the flat list is their only view.
  const grouped =
    useChangesOptions.getState().groupByCommit && useAgents.getState().tasks.get(task)?.isolation === "worktree";
  if (grouped) {
    try {
      const review = await call(commands.agentGroupedChanges(task));
      if (!stillWanted()) return;
      useAgents.setState((s) => ({
        groupedChanges: new Map(s.groupedChanges).set(task, review),
      }));
    } catch {
      if (!stillWanted()) return;
      // The worktree is gone or not a repository: nothing to list.
      useAgents.setState((s) => ({
        groupedChanges: new Map(s.groupedChanges).set(task, { uncommitted: [], commits: [] }),
      }));
    }
    return;
  }
  try {
    const changes = await call(commands.agentChanges(task, null));
    if (!stillWanted()) return;
    useAgents.setState((s) => ({
      changes: new Map(s.changes).set(task, changes),
    }));
  } catch {
    if (!stillWanted()) return;
    // The worktree is gone or not a repository: nothing to list.
    useAgents.setState((s) => ({ changes: new Map(s.changes).set(task, []) }));
  }
}

/** Rollback: the task's changed files `relPaths` (all with `null`) back as `view` compares them. */
export async function rollbackChanges(
  task: string,
  relPaths: string[] | null,
  view: AgentChangesView = "sinceStart",
): Promise<void> {
  if (!taskSupportsLocalChanges(task)) throw new Error(tx("This execution route does not track local changes"));
  try {
    await call(commands.agentRollbackChanges(task, relPaths, view));
  } finally {
    await refreshChanges(task);
  }
}

/** Copies a worktree task's changed files into the local checkout, uncommitted. */
export async function acceptChanges(task: string, relPaths: string[] | null): Promise<AgentAcceptOutcome> {
  if (!taskSupportsLocalChanges(task)) throw new Error(tx("This execution route does not track local changes"));
  try {
    return await call(commands.agentAcceptChanges(task, relPaths));
  } finally {
    await refreshChanges(task);
  }
}

/** Reloads the task's changes after a short pause (tool diffs, commits landing). */
export function scheduleChanges(task: string) {
  if (pendingChanges.has(task)) return;
  pendingChanges.set(
    task,
    setTimeout(() => {
      pendingChanges.delete(task);
      if (wantsChanges(task)) void refreshChanges(task);
    }, 500),
  );
}

function applyProviderCatalog(all: AgentProvider[]) {
  const providers = companyProviders(all, true);
  useAgents.setState({ providers });
  const draft = useAgents.getState().draft;
  if (draft.routeId) return;
  const provider = preferredCompanyProvider(companyProviders(providers), draft.provider);
  if (provider !== draft.provider) updateDraft({ provider, config: {}, localProvider: provider });
}

/** Reloads the company agent catalog (custom and registry agents are re-read). */
export async function refreshProviders() {
  const gen = generation;
  const root = useProject.getState().project?.root;
  const providers = await call(commands.agentProviders()).catch(() => null);
  if (!providers || gen !== generation || root !== useProject.getState().project?.root) return;
  useAgents.setState((s) => {
    const modelCatalogs = new Map(s.modelCatalogs);
    const modelRequestTargets = new Map(s.modelRequestTargets);
    for (const [id] of modelCatalogs) {
      const previous = s.providers.find((p) => p.id === id);
      const provider = providers.find((p) => p.id === id);
      if (!provider || (previous && launchKey(previous) !== launchKey(provider))) {
        modelCatalogs.delete(id);
        modelRequestTargets.delete(id);
      }
    }
    return { modelCatalogs, modelRequestTargets };
  });
  applyProviderCatalog(providers);
}

export const NO_COMMANDS: readonly AgentCommand[] = [];

/**
 * Slash commands to complete: what the agent offered (`offered`; fetched again when it
 * changes) plus, for Claude Code, the skills and custom commands on disk. Without `task`,
 * those of the project.
 */
export function useAgentCommands(
  provider: string | undefined,
  task: string | null,
  offered: readonly AgentCommand[],
): readonly AgentCommand[] {
  const skillOverrides = useAgents((s) => (task ? s.tasks.get(task)?.skillOverrides : s.draft.skillOverrides));
  // The server's draft commands omit skills that only this draft has enabled.
  useSkillsCatalogSync(task === null && Object.values(skillOverrides ?? {}).some((mode) => mode !== "off"));
  const catalogSkills = useSkillsCatalog((s) => s.skills);
  const [found, setFound] = useState<{
    for: unknown[];
    list: readonly AgentCommand[];
  } | null>(null);
  useEffect(() => {
    if (!provider || !isTauri() || (task && isConversation(task))) return;
    let alive = true;
    call(commands.agentCommands(provider, task))
      .then((list) => alive && setFound({ for: [provider, task, offered, skillOverrides, catalogSkills], list }))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [provider, task, offered, skillOverrides, catalogSkills]);
  // Until the list for these arguments arrives, what the agent offered.
  const current =
    found &&
    found.for[0] === provider &&
    found.for[1] === task &&
    found.for[2] === offered &&
    found.for[3] === skillOverrides &&
    found.for[4] === catalogSkills;
  const base = current ? found.list : offered;
  if (task !== null || !skillOverrides || Object.keys(skillOverrides).length === 0) return base;
  const off = new Set(
    Object.entries(skillOverrides)
      .filter(([, mode]) => mode === "off")
      .map(([name]) => name.toLowerCase()),
  );
  const filtered = base.filter((c) => !off.has(c.name.replace(/^\$/, "").toLowerCase()));
  const extra: AgentCommand[] = [];
  for (const [name, mode] of Object.entries(skillOverrides)) {
    if (mode === "off") continue;
    const lower = name.toLowerCase();
    if (filtered.some((c) => c.name.replace(/^\$/, "").toLowerCase() === lower)) continue;
    const match = catalogSkills.find((s) => s.skill.name.toLowerCase() === lower && s.origin !== "trust");
    if (match && match.skill.userInvocable !== false) {
      extra.push({
        name: match.skill.name,
        description: match.skill.description,
        hint: match.skill.hint ?? null,
        source: "skill",
      });
    }
  }
  return extra.length > 0 ? [...filtered, ...extra] : filtered;
}

export function openTask(task: string) {
  if (routeToWindow(task)) return;
  forgetClosed(task);
  if (useAgents.getState().sessionLocation === "toolWindow") {
    showDockedTask(task);
    return;
  }
  useAgents.setState({ lastTask: task, homeOpen: false, lastComposer: task });
  openTaskInEditor(task);
}

function openTaskInEditor(task: string) {
  // The title rides along so a restored tab has it before the tasks load.
  const title = useAgents.getState().tasks.get(task)?.title;
  void editorService().openInput(
    {
      kind: SESSION_KIND,
      key: sessionKey(task),
      data: { task, title, conversation: useAgents.getState().conversationTargets.get(task) },
    },
    { focus: true },
  );
}

function showDockedTask(task: string) {
  const previousDocked = useAgents.getState().docked;
  useAgents.setState({
    docked: task,
    lastTask: task,
    homeOpen: false,
    lastComposer: task,
  });
  if (previousDocked && previousDocked !== task) releaseClosedTaskCache(previousDocked);
  toolWindowService().show(TOOL_WINDOW, true);
  void editorService().closeInput?.(sessionKey(task));
}

function saveSessionLocation(location: SessionLocation) {
  useAgents.setState({ sessionLocation: location });
  save(SESSION_LOCATION_KEY, location);
  if (location === "toolWindow") {
    for (const { input } of editorService().openTabs?.() ?? []) {
      if (input.kind === SESSION_KIND || input.kind === HOME_KIND) void editorService().closeInput?.(input.key);
    }
  }
}

/** Conversation placement is an Agents-wide preference, shared by every task. */
export function setSessionLocation(location: SessionLocation) {
  const s = useAgents.getState();
  if (s.sessionLocation === location) return;
  const active = editorService().activeInput?.();
  const activeTask = active?.kind === SESSION_KIND ? (active.data as { task: string }).task : null;
  const home = s.homeOpen || active?.kind === HOME_KIND;
  const task =
    s.docked ??
    activeTask ??
    (s.lastTask && s.tasks.has(s.lastTask) ? s.lastTask : null) ??
    [...s.tasks.values()]
      .filter((t) => t.status !== "archived")
      .sort((a, b) => (b.updatedMs ?? b.createdMs ?? 0) - (a.updatedMs ?? a.createdMs ?? 0))[0]?.id;
  const previousDocked = s.docked;
  saveSessionLocation(location);
  useAgents.setState({ docked: null, homeOpen: false });
  // The docked task itself reopens in the new location unless the New Task page takes its place.
  if (previousDocked && (home || previousDocked !== task)) releaseClosedTaskCache(previousDocked);
  if (home) {
    openHome();
  } else if (task) {
    openTask(task);
  } else if (location === "toolWindow") {
    openHome();
  }
}

/** Dragging a session into the tool window selects the same placement for other tasks. */
export function dockTask(task: string) {
  saveSessionLocation("toolWindow");
  showDockedTask(task);
}

export function undockTask() {
  setSessionLocation("editor");
}

/** An explicit editor drop also updates where subsequent sessions open. */
export function openTaskInEditorLocation(task: string) {
  const previousDocked = useAgents.getState().docked;
  saveSessionLocation("editor");
  useAgents.setState({ docked: null, homeOpen: false });
  if (previousDocked && previousDocked !== task) releaseClosedTaskCache(previousDocked);
  openTask(task);
}

/**
 * Closes the agent task tab that is active in the editor; the task keeps running and stays in the
 * Agents tool window. `null` when the active tab isn't an agent task, `false` when closing was cancelled.
 */
export function closeActiveTask(): Promise<boolean> | null {
  const active = editorService().activeInput?.();
  if (active?.kind !== SESSION_KIND) return null;
  return editorService().closeInput?.(active.key) ?? Promise.resolve(false);
}

/** Close Agent Task, then the New Task page, unless closing was cancelled. */
export async function closeAndNewTask() {
  if ((await closeActiveTask()) === false) return;
  openNewTask();
}

/** An explicit New Task starts a clean draft; opening the page alone restores it. */
export function openNewTask(prompt = "") {
  homeContextRevision++;
  homeContextRequest?.abort();
  updateComposer(HOME, { ...emptyDraft(), text: prompt, references: [], routeId: undefined, contextPending: false });
  openHome();
}

/** Exchanges the visible draft with its preserved predecessor; neither is dispatched. */
export function restorePreviousHomeDraft() {
  homeContextRevision++;
  homeContextRequest?.abort();
  restoreComposerScope();
  const state = useAgents.getState();
  const previous = state.composers.get(PREVIOUS_HOME);
  if (!composerScope || !state.previousDraft || !previous) return;
  const current = composerDraft(HOME);
  const composers = new Map(state.composers);
  composers.set(HOME, { ...previous, contextPending: false });
  composers.set(PREVIOUS_HOME, { ...current, contextPending: false });
  previousDraftImages.set(composerScope, {
    requestId: current.requestId,
    signature: draftSignature(current),
    images: current.images,
  });
  useAgents.setState({ composers, draft: state.previousDraft, previousDraft: state.draft, lastComposer: HOME });
  save(DRAFT_KEY, state.previousDraft);
  writePreviousDraftSettings(composerScope, state.draft);
  writeComposerDrafts(composerScope, composers);
  openHome();
}

function preserveHomeDraft() {
  restoreComposerScope();
  const state = useAgents.getState();
  const current = composerDraft(HOME);
  if (state.previousDraft && hasDraftContent(composerDraft(PREVIOUS_HOME)))
    throw new Error(tx("Finish or clear the current draft before opening another assignment."));
  const previous = { ...current, contextPending: false, requestId: current.requestId ?? crypto.randomUUID() };
  useAgents.setState({
    previousDraft: state.draft,
    composers: new Map(state.composers).set(PREVIOUS_HOME, previous),
  });
  if (composerScope) {
    previousDraftImages.set(composerScope, {
      requestId: previous.requestId,
      signature: draftSignature(previous),
      images: previous.images,
    });
    writePreviousDraftSettings(composerScope, state.draft);
  }
}

/** Opens the New Task page; `prompt` pre-fills it. */
export function openHome(prompt?: string) {
  if (routeToWindow(null, prompt)) return;
  const project = useProject.getState().project;
  useAgents.setState({ lastComposer: HOME });
  if (project?.workspace) {
    const previous = useAgents.getState().draft.projectRoot;
    const projectRoot = defaultTaskProject(project, editorService().activePath(), previous);
    updateDraft({
      projectRoot,
      ...(projectRoot !== previous ? { base: null } : {}),
    });
  }
  if (prompt !== undefined) updateComposer(HOME, { text: prompt, references: [], routeId: undefined });
  if (useAgents.getState().sessionLocation === "toolWindow") {
    const previousDocked = useAgents.getState().docked;
    useAgents.setState({ docked: null, homeOpen: true });
    if (previousDocked) releaseClosedTaskCache(previousDocked);
    toolWindowService().show(TOOL_WINDOW, true);
    void editorService().closeInput?.(HOME_KEY);
    return;
  }
  void editorService().openInput({ kind: HOME_KIND, key: HOME_KEY, data: {} }, { focus: true });
}

const reviewSubmissions = new Map<string, { promise: Promise<void>; signal: AbortSignal }>();

async function submitRecipientReview(key: string, root: string): Promise<boolean> {
  let composer = composerDraft(key);
  const recipient = composer.references?.find(
    (r) => r.kind === "recipient" && contextMentioned(composer.text, r.token),
  );
  const provider = recipient && useAgentContext.getState().providers.get(recipient.providerId);
  if (!recipient || !provider?.submit) return false;
  if (composerExecutionRoute(key) && !provider.executionRouteId) {
    const destination = localMachineLabel();
    throw new Error(tx`This recipient uses the current project. Choose ${destination} to continue.`);
  }
  checkedPrompt(composer, recipient.root);
  const project = useProject.getState().project;
  if (
    !project ||
    (project.root !== root && !project.workspace?.projects.includes(root)) ||
    (recipient.root !== root && recipient.root !== project.root)
  )
    throw new Error(tx("Context belongs to another project"));
  // Review views belong to the host project; a resumed task can run in a workspace member or worktree.
  const reviewRoot = project.root;
  if (composer.images.length || toPrompt(composer).files.length)
    throw new Error(tx("This route does not accept local files or images. Remove the attachments to continue."));
  if (!composer.requestId) {
    updateComposer(key, {});
    composer = composerDraft(key);
  }
  const requestId = composer.requestId!;
  const submissionKey = JSON.stringify([reviewRoot, provider.id, requestId]);
  const existing = reviewSubmissions.get(submissionKey);
  if (existing && !existing.signal.aborted) {
    await existing.promise;
    return true;
  }
  const remote = useRemote.getState().session;
  const controller = new AbortController();
  const current = () =>
    useProject.getState().project === project &&
    useRemote.getState().session === remote &&
    useAgentContext.getState().providers.get(provider.id) === provider;
  const cancelStale = () => {
    if (!current()) controller.abort();
  };
  const dispose = [
    useProject.subscribe(cancelStale),
    useRemote.subscribe(cancelStale),
    useAgentContext.subscribe(cancelStale),
  ];
  const promise = (async () => {
    const resolved = await resolveAgentContext(recipient, { root: reviewRoot, signal: controller.signal });
    if (resolved.kind !== "recipient" || resolved.token !== recipient.token)
      throw new Error(tx("Invalid context reference"));
    controller.signal.throwIfAborted();
    await provider.submit!({
      id: resolved.id,
      root: reviewRoot,
      text: composer.text,
      requestId,
      signal: controller.signal,
    });
    controller.signal.throwIfAborted();
    if (!current()) throw new Error(tx("Context belongs to another project"));
    remember(composer.text.trim());
    if (composerDraft(key).requestId === requestId) updateComposer(key, emptyDraft(), false);
  })().finally(() => {
    dispose.forEach((off) => off());
    if (reviewSubmissions.get(submissionKey)?.promise === promise) reviewSubmissions.delete(submissionKey);
  });
  reviewSubmissions.set(submissionKey, { promise, signal: controller.signal });
  await promise;
  return true;
}

/** `isolation` overrides the draft's (a project without git can only use the local checkout). */
async function requireTaskAccess(task: string) {
  const provider = useAgents.getState().tasks.get(task)?.provider;
  if (provider) await requireAgentSessionAccess(provider);
}

function startConversationRoute(route: AgentExecutionRoute, composer: ComposerDraft): Promise<void> {
  const project = useProject.getState().project;
  const remote = useRemote.getState().session;
  if (!project || !route.start) return Promise.reject(new Error(tx("Execution route is unavailable")));
  if (!composer.requestId) {
    updateComposer(HOME, {});
    composer = composerDraft(HOME);
  }
  const requestId = composer.requestId!;
  const { config: options, optionsContext } = useAgents.getState().draft;
  const key = JSON.stringify([project.root, route.id, requestId]);
  const pending = routeStarts.get(key);
  if (pending) return pending.promise;
  const controller = new AbortController();
  const current = () =>
    useProject.getState().project === project &&
    useRemote.getState().session === remote &&
    useAgentContext.getState().routes.get(route.id) === route &&
    useAgents.getState().draft.routeId === route.id &&
    useAgents.getState().draft.provider === route.providerId;
  const cancelStale = () => {
    if (!current()) controller.abort();
  };
  const dispose = [
    useProject.subscribe(cancelStale),
    useRemote.subscribe(cancelStale),
    useAgentContext.subscribe(cancelStale),
    useAgents.subscribe(cancelStale),
  ];
  const promise = (async () => {
    await requireAgentSessionAccess(route.providerId);
    controller.signal.throwIfAborted();
    if (!current() || !agentExecutionRouteAvailable(route, useAgents.getState().providers))
      throw new Error(tx("Execution route is unavailable"));
    if (composer.images.length || toPrompt(composer).files.length)
      throw new Error(tx("This route does not accept local files or images. Remove the attachments to continue."));
    checkedPrompt(composer, project.root);
    const accessIdentity = getAgentSessionAccessProvider(route.providerId)?.getSnapshot().identity;
    const references = await Promise.all(
      (composer.references ?? []).map((reference) =>
        resolveAgentContext(
          { providerId: reference.providerId, id: reference.id },
          { root: project.root, routeId: route.id, signal: controller.signal },
        ),
      ),
    );
    await requireAgentSessionAccess(route.providerId);
    controller.signal.throwIfAborted();
    if (!current() || getAgentSessionAccessProvider(route.providerId)?.getSnapshot().identity !== accessIdentity)
      throw new Error(tx("Context provider is unavailable"));
    requireRecipientRoute({ ...composer, references }, route.id);
    const validateTarget = (target: AgentConversationTarget) => {
      controller.signal.throwIfAborted();
      if (!current()) throw new DOMException("Context request cancelled", "AbortError");
      if (
        !isAgentConversationTarget(target) ||
        target.root !== project.root ||
        useAgentConversations.getState().providers.get(target.providerId)?.agentProviderId !== route.providerId
      )
        throw new Error(tx("Conversation provider unavailable"));
    };
    let pendingTarget: AgentConversationTarget | undefined;
    let pendingComposer: ComposerDraft | undefined;
    let clearedHome: ComposerDraft | undefined;
    const showConversation = async (target: AgentConversationTarget, pending = false) => {
      validateTarget(target);
      if (composerDraft(HOME).requestId !== requestId) return;
      if (!pending) updateComposer(HOME, emptyDraft(), false);
      if ((await editorService().closeInput?.(HOME_KEY)) === false) {
        if (pending) throw new DOMException("Context request cancelled", "AbortError");
        return;
      }
      validateTarget(target);
      if (pending && composerDraft(HOME).requestId === requestId) {
        updateComposer(HOME, emptyDraft(), false);
        clearedHome = composerDraft(HOME);
      }
      pendingTarget = target;
      pendingComposer = useAgents.getState().composers.get(agentConversationId(target));
      toolWindowService().show(TOOL_WINDOW, false);
      openConversation(target);
    };
    let target: AgentConversationTarget;
    try {
      target = await route.start!({
        root: project.root,
        text: composer.text.trim(),
        references,
        requestId,
        options: { ...options },
        optionsContext,
        signal: controller.signal,
        onPending: (target) => showConversation(target, true),
      });
    } catch (error) {
      if (pendingTarget && current()) {
        const id = agentConversationId(pendingTarget);
        const currentDraft = useAgents.getState().composers.get(id);
        const unchanged = pendingComposer?.requestId
          ? currentDraft?.requestId === pendingComposer.requestId
          : currentDraft === pendingComposer;
        const recovery =
          unchanged && !hasDraftContent(pendingComposer ?? emptyDraft())
            ? id
            : clearedHome && composerDraft(HOME).requestId === clearedHome.requestId
              ? HOME
              : undefined;
        if (recovery) {
          // Restore the immutable submission, including the identity embedded in its retry payload.
          const composers = new Map(useAgents.getState().composers).set(recovery, composer);
          useAgents.setState({ composers });
          if (composerScope) writeComposerDrafts(composerScope, composers);
        }
      }
      throw error;
    }
    validateTarget(target);
    if (pendingTarget && agentConversationId(pendingTarget) !== agentConversationId(target))
      throw new Error(tx("Conversation provider unavailable"));
    remember(composer.text.trim());
    if (!pendingTarget) await showConversation(target);
  })().finally(() => {
    dispose.forEach((off) => off());
    if (routeStarts.get(key)?.controller === controller) routeStarts.delete(key);
  });
  routeStarts.set(key, { controller, promise });
  return promise;
}

export async function startTask(
  isolation: Isolation = useAgents.getState().draft.isolation,
  projectRoot: string | null = null,
): Promise<void> {
  engageComposer();
  const { draft, providers } = useAgents.getState();
  const current = currentSessionScope();
  let composer = composerDraft(HOME);
  if (!canSend(composer)) return;
  if (!composer.requestId) {
    updateComposer(HOME, {});
    composer = composerDraft(HOME);
  }
  const requestId = composer.requestId;
  requireRecipientRoute(composer, draft.routeId ?? undefined);
  if (await submitRecipientReview(HOME, projectRoot ?? useProject.getState().project?.root ?? "")) return;
  if (!current()) return;
  const route = draft.routeId ? useAgentContext.getState().routes.get(draft.routeId) : null;
  if (
    draft.routeId &&
    (!route || route.providerId !== draft.provider || !agentExecutionRouteAvailable(route, providers))
  )
    throw new Error(tx("Execution route is unavailable"));
  if (route?.start) return startConversationRoute(route, composer);
  if (isCrewCoordinatorProvider(draft.provider))
    throw new Error(tx("Open Crew tasks and members from the Crew panel."));
  await requireAgentSessionAccess(draft.provider);
  if (!current()) return;
  requireSupportedAttachments(composer, draft.provider, draft.routeId ?? undefined);
  const effectiveIsolation = route?.supportsWorktree === false ? "local" : isolation;
  const effectiveRoot =
    route?.supportsWorktree === false ? (projectRoot ?? useProject.getState().project?.root ?? null) : projectRoot;
  const command = shellCommand(composer);
  const options = draftConfig(
    providers.find((p) => p.id === draft.provider),
    draft,
  );
  if (
    options.some(
      (o) =>
        o.category === "model" &&
        draft.config[o.id] !== undefined &&
        !o.values.some((v) => v.value === draft.config[o.id]),
    )
  )
    return;
  const model = options.find((o) => o.category === "model")?.current;
  const defaults = providerDefaults(draft.provider);
  const config = options.flatMap((o) => {
    // An untouched Codex tier inherits the runtime's default; explicit Off must still be sent.
    const value =
      o.id === "service_tier"
        ? ((model ? draft.thoughtLevels?.[model]?.[o.id] : undefined) ?? defaults[o.id] ?? null)
        : o.current;
    return value !== null && o.values.some((v) => v.value === value) ? [{ id: o.id, value }] : [];
  });
  try {
    const task = await call(
      commands.agentCreate({
        projectRoot: effectiveRoot,
        prompt: promptOf(
          HOME,
          { ...composer, routeId: draft.routeId ?? undefined },
          effectiveRoot ?? useProject.getState().project?.root ?? "",
        ),
        provider: draft.provider,
        config,
        isolation: effectiveIsolation,
        base: effectiveIsolation === "worktree" ? draft.base : null,
        mcpOverrides: draft.mcpOverrides ?? {},
        skillOverrides: draft.skillOverrides ?? {},
        // A `!` command runs in the new task before the agent hears anything.
        idle: command !== null,
      }),
    );
    if (!current()) return;
    // Its events can arrive before this reply: keep the newer state they carried.
    useAgents.setState((s) => ({
      tasks: s.tasks.has(task.id) ? s.tasks : new Map(s.tasks).set(task.id, task),
      entries: new Map(s.entries).set(task.id, s.entries.get(task.id) ?? []),
    }));
    remember(composer.text.trim());
    if (route) updateComposer(task.id, { routeId: route.id }, false);
    // A `!` line runs in the new task whatever was typed on the page meanwhile.
    const runCommand = () => {
      if (command !== null && current())
        void execShell(task.id, command).catch((e: unknown) =>
          notifications().notify({ level: "error", title: "Couldn't send the message", body: String(e) }),
        );
    };
    if (composerDraft(HOME).requestId !== requestId) return runCommand();
    updateDraft({ projectRoot });
    updateComposer(HOME, emptyDraft(), false);
    const clearedRequest = composerDraft(HOME).requestId;
    if (
      (await editorService().closeInput?.(HOME_KEY)) !== false &&
      current() &&
      composerDraft(HOME).requestId === clearedRequest
    )
      openTask(task.id);
    runCommand();
  } catch (e) {
    if (current()) throw e;
  }
}

let externalRefresh = 0;

function currentSessionScope() {
  const project = useProject.getState().project;
  const remote = useRemote.getState().session;
  const gen = generation;
  return () =>
    generation === gen && useProject.getState().project === project && useRemote.getState().session === remote;
}

/** Sessions on this machine that no task holds yet (a terminal, another editor: #312). */
export async function refreshExternalSessions(allProjects = false) {
  const current = currentSessionScope();
  const request = ++externalRefresh;
  try {
    const result = await call(commands.agentExternalSessions(allProjects));
    if (current() && request === externalRefresh)
      useAgents.setState({ external: result.sessions, externalProviderErrors: result.errors, externalError: null });
  } catch (e) {
    if (current() && request === externalRefresh)
      useAgents.setState({ externalError: e instanceof Error ? e.message : String(e) });
  }
}

export const showImportSessions = () => useAgents.setState({ importOpen: true });
export const hideImportSessions = () => useAgents.setState({ importOpen: false });

export const externalKey = (provider: string, sessionId: string) => `${provider}:${sessionId}`;

function markImporting(keys: readonly string[], on: boolean) {
  useAgents.setState((s) => {
    const importing = new Set(s.importing);
    for (const key of keys) {
      if (on) importing.add(key);
      else importing.delete(key);
    }
    return { importing };
  });
}

/** Records the task an external session became and opens it when asked; shared by import and fork. */
function adoptSessionTask(provider: string, sessionId: string, task: AgentTask, open: boolean) {
  useAgents.setState((s) => ({
    tasks: s.tasks.has(task.id) ? s.tasks : new Map(s.tasks).set(task.id, task),
    external: s.external.filter((e) => !(e.provider === provider && e.sessionId === sessionId)),
  }));
  if (open) openTask(task.id);
  return task;
}

/** Nothing is adopted once the project or remote it was asked in is gone (currentSessionScope). */
async function importOne(provider: string, sessionId: string, open: boolean) {
  const current = currentSessionScope();
  await requireAgentSessionAccess(provider);
  if (!current()) return;
  const task = await call(commands.agentImportSession(provider, sessionId));
  if (!current()) return;
  externalRefresh++;
  return adoptSessionTask(provider, sessionId, task, open);
}

async function forkOne(provider: string, sessionId: string, cwd: string, open: boolean) {
  const current = currentSessionScope();
  await requireAgentSessionAccess(provider);
  if (!current()) return;
  const task = await call(commands.agentForkSession(provider, sessionId, cwd));
  if (!current()) return;
  externalRefresh++;
  return adoptSessionTask(provider, sessionId, task, open);
}

/** Guards a single external-session operation against a concurrent one on the same session. */
async function runExternalOne(provider: string, sessionId: string, run: () => Promise<AgentTask | undefined>) {
  const key = externalKey(provider, sessionId);
  if (useAgents.getState().importing.has(key)) throw new Error(tx("Already importing"));
  const current = currentSessionScope();
  markImporting([key], true);
  try {
    return await run();
  } finally {
    if (current()) markImporting([key], false);
  }
}

/** Imports an external session as a task and opens it: its first turn loads it (#312). */
export async function importExternalSession(provider: string, sessionId: string) {
  return runExternalOne(provider, sessionId, () => importOne(provider, sessionId, true));
}

/** Forks a recorded session into a new task and opens it: its first turn continues the recording. */
export async function forkExternalSession(provider: string, sessionId: string, cwd: string) {
  return runExternalOne(provider, sessionId, () => forkOne(provider, sessionId, cwd, true));
}

/**
 * Runs external-session operations one after another, all marked pending from the start; only a
 * single one opens. Sessions already pending are skipped. Failures don't stop the rest and are
 * reported together at the end. A project switch ends the batch; an abort ends it after the
 * operation in flight and frees the sessions it didn't reach. Shared by import and fork.
 */
async function runExternalBatch<T extends { provider: string; sessionId: string; title: string }>(
  sessions: readonly T[],
  runOne: (session: T, open: boolean) => Promise<unknown>,
  failed: { one: string; many: string },
  onProgress?: (done: number) => void,
  signal?: AbortSignal,
) {
  const pending = useAgents.getState().importing;
  const batch = sessions.filter((s) => !pending.has(externalKey(s.provider, s.sessionId)));
  const keys = batch.map((s) => externalKey(s.provider, s.sessionId));
  markImporting(keys, true);
  const started = generation;
  const failures: string[] = [];
  let done = 0;
  for (const s of batch) {
    if (generation !== started) return;
    if (signal?.aborted) {
      markImporting(keys.slice(done), false);
      break;
    }
    try {
      // oxlint-disable-next-line no-await-in-loop -- operations are documented sequential: abort, generation and progress are checked between sessions
      await runOne(s, batch.length === 1);
    } catch (e) {
      failures.push(`${s.title}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      if (generation === started) markImporting([externalKey(s.provider, s.sessionId)], false);
    }
    onProgress?.(++done);
  }
  if (generation !== started || !failures.length) return;
  // Not awaited, so the caller's dialog closes instead of waiting behind the message.
  void showError(failures.length === 1 ? failed.one : failed.many, failures.join("\n"));
}

/** Imports sessions one after another; the batch rules are {@link runExternalBatch}'s. */
export async function importExternalSessions(
  sessions: readonly { provider: string; sessionId: string; title: string }[],
  onProgress?: (done: number) => void,
  signal?: AbortSignal,
) {
  await runExternalBatch(
    sessions,
    (s, open) => importOne(s.provider, s.sessionId, open),
    { one: tx("A session could not be imported"), many: tx("Some sessions could not be imported") },
    onProgress,
    signal,
  );
}

/** Forks sessions one after another; the batch rules are {@link runExternalBatch}'s. */
export async function forkExternalSessions(
  sessions: readonly { provider: string; sessionId: string; cwd: string; title: string }[],
  onProgress?: (done: number) => void,
  signal?: AbortSignal,
) {
  await runExternalBatch(
    sessions,
    (s, open) => forkOne(s.provider, s.sessionId, s.cwd, open),
    { one: tx("A session could not be forked"), many: tx("Some sessions could not be forked") },
    onProgress,
    signal,
  );
}

export function setIdeContext(on: boolean) {
  useAgents.setState({ ideContext: on });
  save(IDE_CONTEXT_KEY, on);
}

/** The IDE context of each mounted composer, by draft key. */
const ideContexts = new Map<string, () => IdeContext | null>();

/** Registers what composer `key` sends as IDE context; returns the unregister. */
export function provideIdeContext(key: string, context: () => IdeContext | null): () => void {
  ideContexts.set(key, context);
  return () => {
    if (ideContexts.get(key) === context) ideContexts.delete(key);
  };
}

/** The prompt of composer `key`, with the IDE context when it is on. */
function promptOf(key: string, composer: ComposerDraft, root: string): AgentPrompt {
  const context = useAgents.getState().ideContext ? (ideContexts.get(key)?.() ?? null) : null;
  const provider =
    key === HOME ? useAgents.getState().draft.provider : (useAgents.getState().tasks.get(key)?.provider ?? "");
  const input = agentAcceptsLocalAttachments(provider, composerExecutionRoute(key))
    ? withIdeContext(composer, context)
    : composer;
  return checkedPrompt(input, root);
}

function remember(text: string) {
  if (!text) return;
  const history = [text, ...useAgents.getState().history.filter((h) => h !== text)].slice(0, HISTORY_SIZE);
  useAgents.setState({ history });
  save(HISTORY_KEY, history);
}

/** Prompts sent from the project's other windows join this window's history. */
export function trackPromptHistory(): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === HISTORY_KEY) useAgents.setState({ history: load<string[]>(HISTORY_KEY, []) });
  };
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}

/** The `!` commands running per task, so Stop ends them. */
const shellRuns = new Map<string, Set<RequestId>>();

function trackShell(task: string, request: RequestId, running: boolean) {
  const runs = shellRuns.get(task) ?? new Set<RequestId>();
  if (running) runs.add(request);
  else runs.delete(request);
  if (runs.size) shellRuns.set(task, runs);
  else shellRuns.delete(task);
  useAgents.setState((s) => {
    const shellRunning = new Set(s.shellRunning);
    if (runs.size) shellRunning.add(task);
    else shellRunning.delete(task);
    return { shellRunning };
  });
}

/** Runs a `!` line in the task's folder; its output reaches the agent with the next message. */
async function runShell(task: string, composer: ComposerDraft, command: string) {
  clearSubmittedComposer(task, composer, generation);
  remember(`!${command}`);
  await execShell(task, command);
}

async function execShell(task: string, command: string) {
  const request = nextRequestId();
  trackShell(task, request, true);
  try {
    await call(commands.agentShell(task, command, request));
  } finally {
    trackShell(task, request, false);
  }
}

/** Stops the task's turn and the `!` commands it runs. */
export async function stopTask(task: string): Promise<void> {
  for (const request of shellRuns.get(task) ?? []) void commands.cancelRequest(request);
  if (isBusy(useAgents.getState().tasks.get(task)?.status ?? "ready")) await cancelTask(task);
}

/** Sends the session composer's message: queued while the agent works, or with `now` interrupting it. */
export async function sendMessage(task: string, now: boolean): Promise<void> {
  const composer = composerDraft(task);
  if (!canSend(composer)) return;
  // A conversation with a recipient is not a folder to run a command in.
  const addressed = composer.references?.some(
    (r) => r.kind === "recipient" && contextMentioned(composer.text, r.token),
  );
  const command = isConversation(task) || addressed ? null : shellCommand(composer);
  if (command !== null) return runShell(task, composer, command);
  const started = generation;
  requireConversationRecipients(task, composer);
  requireRecipientRoute(composer, composerExecutionRoute(task));
  if (
    await submitRecipientReview(
      task,
      useAgents.getState().tasks.get(task)?.projectRoot ?? useProject.getState().project?.root ?? "",
    )
  )
    return;
  await requireTaskAccess(task);
  if (isConversation(task)) {
    if (composer.images.length || toPrompt(composer).files.length)
      throw new Error(tx("This route does not accept local files or images. Remove the attachments to continue."));
    if (!useAgents.getState().conversationSnapshots.get(task)?.canSend)
      throw new Error(tx("This conversation is read-only."));
    const target = useAgents.getState().conversationTargets.get(task);
    const run = conversationRuns.get(task);
    if (!target || !run) throw new Error(tx("Connect your account before opening or sending in this chat."));
    const provider = useAgents.getState().tasks.get(task)?.provider ?? "";
    const access = getAgentSessionAccessProvider(provider);
    const identity = access?.getSnapshot().identity;
    const remote = useRemote.getState().session;
    const session = await conversationSession(task);
    checkedPrompt(composer, target.root);
    const references = await Promise.all(
      (composer.references ?? []).map((reference) =>
        resolveAgentContext(
          { providerId: reference.providerId, id: reference.id },
          { root: target.root, routeId: composerExecutionRoute(task), signal: run.controller.signal },
        ),
      ),
    );
    if (references.length) await requireTaskAccess(task);
    run.controller.signal.throwIfAborted();
    if (
      conversationRuns.get(task) !== run ||
      useProject.getState().project?.root !== target.root ||
      useRemote.getState().session !== remote ||
      getAgentSessionAccessProvider(provider) !== access ||
      access?.getSnapshot().identity !== identity
    )
      throw new Error(tx("Connect your account before opening or sending in this chat."));
    if (!useAgents.getState().conversationSnapshots.get(task)?.canSend)
      throw new Error(tx("This conversation is read-only."));
    await flushConversationReview(task);
    run.controller.signal.throwIfAborted();
    if (
      conversationRuns.get(task) !== run ||
      useProject.getState().project?.root !== target.root ||
      useRemote.getState().session !== remote ||
      getAgentSessionAccessProvider(provider) !== access ||
      access?.getSnapshot().identity !== identity ||
      !useAgents.getState().conversationSnapshots.get(task)?.canSend
    )
      throw new Error(tx("This conversation is read-only."));
    const resolved = { ...composer, references };
    requireRecipientRoute(resolved, composerExecutionRoute(task));
    requireConversationRecipients(task, resolved);
    await session.send(checkedPrompt(resolved, target.root).text);
    clearSubmittedComposer(task, composer, started);
    return;
  }
  requireSupportedAttachments(composer, useAgents.getState().tasks.get(task)?.provider ?? "", composer.routeId);
  await call(
    commands.agentPrompt(
      task,
      promptOf(
        task,
        composer,
        useAgents.getState().tasks.get(task)?.projectRoot ?? useProject.getState().project?.root ?? "",
      ),
      now,
    ),
  );
  clearSubmittedComposer(task, composer, started);
}

/** Moves the caret to the end of composer `key`. */
export function focusComposer(key: string) {
  useAgents.setState((s) => ({ focus: { key, seq: (s.focus?.seq ?? 0) + 1 } }));
}

/** Quotes `text` (a selection of the conversation) in the task's composer, to reply to it. */
export function quoteInComposer(task: string, text: string) {
  updateComposer(task, { text: withQuote(composerDraft(task).text, text) });
  focusComposer(task);
}

/** Copies the task's conversation into a new task (up to its first `turns` turns) and opens it. */
export async function forkTask(task: string, turns: number | null): Promise<void> {
  const current = currentSessionScope();
  try {
    await requireTaskAccess(task);
    if (!current()) return;
    const copy = await call(commands.agentFork(task, turns));
    if (!current()) return;
    useAgents.setState((s) => ({
      tasks: s.tasks.has(copy.id) ? s.tasks : new Map(s.tasks).set(copy.id, copy),
    }));
    openTask(copy.id);
  } catch (e) {
    if (current()) throw e;
  }
}

/** Puts a message back in the task's composer, above anything typed meanwhile. */
function restoreComposer(task: string, text: string, images: AgentImage[]) {
  const current = composerDraft(task);
  updateComposer(task, {
    text: current.text ? `${text}\n${current.text}` : text,
    images: [...images, ...current.images],
  });
  focusComposer(task);
}

/** Waits until a running turn has stopped, so it can be dropped. */
async function stopForEdit(task: string) {
  const busy = () => isBusy(useAgents.getState().tasks.get(task)?.status ?? "ready");
  if (!busy()) return;
  await cancelTask(task);
  await settled(task);
  if (busy()) throw new Error(tx("The agent is still stopping. Try again once it has stopped."));
}

/**
 * Runs the conversation again from turn `turn` with `text` as its message: the agent is
 * stopped if it works, that turn and the later ones are dropped and the files they changed
 * put back, then `text` is sent.
 * Whatever fails, the message is kept in the composer so it can be sent again.
 */
export async function rerunFrom(
  task: string,
  turn: number,
  text: string,
  images: AgentImage[] = [],
  confirmRewind?: { title: string; later?: boolean },
): Promise<boolean> {
  await requireTaskAccess(task);
  if (turn === 0) {
    if (
      !(await confirm({
        title: "Start a Fresh Agent Session",
        message:
          "This clears the entire conversation, puts the files the agent changed back as they were when the task started, and starts a fresh agent session with this message.",
        ok: "Start Fresh",
        icon: "warning",
      }))
    )
      return false;
  } else if (
    confirmRewind &&
    !(await confirm({
      title: confirmRewind.title,
      message: confirmRewind.later
        ? "The messages after this one are replaced, and the files the agent changed since go back to how they were before this message was sent."
        : "The files the agent changed since go back to how they were before this message was sent.",
      ok: "Roll Back",
      icon: "warning",
    }))
  ) {
    return false;
  }
  try {
    await stopForEdit(task);
    await call(commands.agentRollback(task, turn, true));
    await call(commands.agentPrompt(task, { text, files: [], images }, false));
  } catch (e) {
    restoreComposer(task, text, images);
    throw e;
  }
  return true;
}

/**
 * Rolls back to before `turn`: drops it and the later turns, puts back the files they changed,
 * and puts the message back in the composer to edit.
 */
export async function rollBackTo(task: string, turn: number, text: string, images: AgentImage[] = []): Promise<void> {
  try {
    await stopForEdit(task);
    const prompt = await call(commands.agentRollback(task, turn, true));
    // The agent only hands back the text; the images come from the message itself.
    restoreComposer(task, prompt?.text ?? text, images);
  } catch (e) {
    restoreComposer(task, text, images);
    throw e;
  }
}

/** Resolves once the task's turn has ended (or after a while). */
function settled(task: string, timeoutMs = 15_000): Promise<void> {
  const done = () => !isBusy(useAgents.getState().tasks.get(task)?.status ?? "ready");
  if (done()) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = () => {
      stop();
      clearTimeout(timer);
      resolve();
    };
    const stop = useAgents.subscribe(() => done() && finish());
    const timer = setTimeout(finish, timeoutMs);
  });
}

/** Sends an earlier message again (queued while the agent works). */
export const resendMessage = async (task: string, text: string) => {
  await requireTaskAccess(task);
  if (isConversation(task)) {
    if (!useAgents.getState().conversationSnapshots.get(task)?.canSend)
      throw new Error(tx("This conversation is read-only."));
    return (await conversationSession(task)).send(text);
  }
  return call(commands.agentPrompt(task, { text, files: [], images: [] }, false));
};

/** Takes a queued message back into the composer to edit it. */
export async function editQueued(task: string, queued: string): Promise<void> {
  const item = await call(commands.agentUnqueue(task, queued));
  const current = composerDraft(task);
  const cwd = useAgents.getState().tasks.get(task)?.cwd ?? "";
  const files: FileRef[] = item.prompt.files.map((path) => {
    const rel = path.startsWith(`${cwd}/`) ? path.slice(cwd.length + 1) : path;
    return isMentioned(item.prompt.text, rel) ? { path, rel } : { path, rel: basename(path), attached: true };
  });
  updateComposer(task, {
    text: current.text ? `${item.prompt.text}\n${current.text}` : item.prompt.text,
    files: [...files, ...current.files],
    images: [...item.prompt.images, ...current.images],
  });
}

export const removeQueued = (task: string, queued: string) => call(commands.agentUnqueue(task, queued));
export const sendQueuedNow = async (task: string, queued: string) => {
  await requireTaskAccess(task);
  return call(commands.agentSendQueuedNow(task, queued));
};
export const setTaskConfig = (task: string, option: string, value: string) =>
  call(commands.agentSetConfig(task, option, value));

export function setDraftMcpOverrides(mcpOverrides: Record<string, boolean>) {
  updateDraft({ mcpOverrides });
}

export function setDraftSkillOverrides(skillOverrides: Record<string, AgentSkillMode>) {
  updateDraft({ skillOverrides });
}

export async function setTaskMcpOverrides(task: string, overrides: Record<string, boolean>): Promise<void> {
  const prev = useAgents.getState().tasks.get(task);
  if (prev) {
    useAgents.setState((s) => ({
      tasks: new Map(s.tasks).set(task, { ...prev, mcpOverrides: overrides }),
    }));
  }
  const updated = await call(commands.agentSetMcpOverrides(task, overrides));
  useAgents.setState((s) => ({
    tasks: new Map(s.tasks).set(task, updated),
  }));
}

export async function setTaskSkillOverrides(task: string, overrides: Record<string, AgentSkillMode>): Promise<void> {
  const prev = useAgents.getState().tasks.get(task);
  if (prev) {
    useAgents.setState((s) => ({
      tasks: new Map(s.tasks).set(task, { ...prev, skillOverrides: overrides }),
    }));
  }
  const updated = await call(commands.agentSetSkillOverrides(task, overrides));
  useAgents.setState((s) => ({
    tasks: new Map(s.tasks).set(task, updated),
  }));
}

/** The composer the user is looking at: the Agents surface on show, else the one typed in last. */
function activeComposerKey(): string {
  const s = useAgents.getState();
  // The tool window shows one conversation at a time; its inline New Task page wins.
  if (s.sessionLocation === "toolWindow") {
    if (s.homeOpen) return HOME;
    if (s.docked && s.tasks.has(s.docked)) return s.docked;
  }
  const active = editorService().activeInput?.();
  if (active?.kind === HOME_KIND) return HOME;
  if (active?.kind === SESSION_KIND) {
    const task = (active.data as { task?: unknown } | undefined)?.task;
    if (typeof task === "string" && s.tasks.has(task)) return task;
  }
  // No agent tab has focus (the Project view has it): the one used last wins.
  for (const tab of editorService().openTabs?.() ?? []) {
    if (tab.input.kind === HOME_KIND) return HOME;
    if (tab.input.kind === SESSION_KIND) {
      const task = (tab.input.data as { task?: unknown } | undefined)?.task;
      if (typeof task === "string" && s.tasks.has(task)) return task;
    }
  }
  return s.lastComposer !== HOME && s.tasks.has(s.lastComposer) ? s.lastComposer : HOME;
}

/** The project a New Task started now would run in (the New Task page's project picker). */
export function homeProjectRoot(): string | null {
  const project = useProject.getState().project;
  const members = project?.workspace?.projects ?? [];
  const last = useAgents.getState().draft.projectRoot;
  return last && members.includes(last) ? last : (members[0] ?? project?.root ?? null);
}

/** A file or folder (trailing slash) to reference, with the lines meant. */
export interface ReferenceTarget {
  path: string;
  lines?: { from: number; to: number };
}

/** The active composer's task and path roots for agent references. */
export function composerReferenceContext() {
  const key = activeComposerKey();
  const task = key === HOME ? null : (useAgents.getState().tasks.get(key) ?? null);
  const project = useProject.getState().project;
  const root = (task ? task.cwd : homeProjectRoot()) ?? "";
  const roots = {
    root,
    projectRoot: (task ? (task.projectRoot ?? project?.root) : null) ?? root,
    members: project?.workspace?.projects,
  };
  return { key, task, roots };
}

/**
 * Adds `@file` references (with an optional line range) to the composer on show (else the one
 * typed in last) and shows it: IDEA-style "send this to the chat". Paths resolve like the
 * composer's own drops: inside the task's folder, or named by their workspace project. Returns
 * how many were added; a path outside every project shows a notice.
 */
export function addReferences(targets: readonly ReferenceTarget[]): number {
  // A reference the message already holds (same file, same lines) is not added a second time.
  return appendToComposer(
    (mentions, text) => mentions.filter((m, i) => !hasMention(text, m) && mentions.indexOf(m) === i).join(" "),
    targets,
  );
}

/**
 * Appends text to the agent message typed last (a task's or New Task's) and opens it; nothing is
 * sent. `compose` gets the `@` mentions of `targets` (those inside this window's projects, which
 * also become chips) and the message's current text. Returns how many targets were referenced.
 */
export function appendToComposer(
  compose: (mentions: readonly string[], text: string) => string,
  targets: readonly ReferenceTarget[] = [],
): number {
  const { key, task, roots } = composerReferenceContext();
  const current = composerDraft(key);
  const files: FileRef[] = [];
  const mentions: string[] = [];
  for (const { path, lines } of targets) {
    const ref = roots.root ? referenceOf(roots, path) : null;
    if (!ref) continue;
    // A folder keeps its trailing slash, so its chip is a folder reference.
    const rel = /[\\/]$/.test(path) && ref.rel !== "." ? `${ref.rel}/` : ref.rel;
    files.push({ path: ref.path, rel });
    mentions.push(mentionOf(rel, lines));
  }
  if (files.length < targets.length)
    notifications().notify({ level: "info", title: tx("Only files of this window's projects can be referenced") });
  const joined = compose(mentions, current.text);
  if (!joined) {
    // Every reference is already in the message: show it rather than doing nothing.
    if (!files.length) return 0;
    if (task) openTask(task.id);
    else openHome();
    return files.length;
  }
  // A block of several lines (a test failure) goes in a paragraph of its own.
  const text = joined.includes("\n")
    ? `${current.text.trimEnd() ? `${current.text.trimEnd()}\n\n` : ""}${joined}\n`
    : current.text && !/\s$/.test(current.text)
      ? `${current.text} ${joined} `
      : `${current.text}${joined} `;
  const added = files.filter(
    (f, i) =>
      !current.files.some((c) => c.path === f.path && c.rel === f.rel) &&
      files.findIndex((o) => o.path === f.path && o.rel === f.rel) === i,
  );
  updateComposer(key, { text, files: [...current.files, ...added] });
  if (task) openTask(task.id);
  else openHome();
  return files.length;
}

/** Stops the task's turn, or with `subagent` only that subagent's work. */
export const cancelTask = (task: string, subagent: string | null = null) => call(commands.agentCancel(task, subagent));
export const stopBackgroundTask = (task: string, background: string) =>
  call(commands.agentStopBackground(task, background));
export const respond = async (task: string, permission: number, option: string | null) => {
  await requireTaskAccess(task);
  if (isConversation(task)) return (await conversationSession(task)).respond(permission, option);
  return call(commands.agentRespond(task, permission, option));
};
export async function reviewConversation(
  task: string,
  request: import("@/workbench/agentConversations").AgentConversationReviewRequest,
) {
  const run = conversationRuns.get(task);
  const target = useAgents.getState().conversationTargets.get(task);
  const remote = useRemote.getState().session;
  const provider = useAgents.getState().tasks.get(task)?.provider ?? "";
  const access = getAgentSessionAccessProvider(provider);
  const identity = access?.getSnapshot().identity;
  await requireTaskAccess(task);
  if (!run || !target) throw new Error(tx("This conversation is read-only."));
  const session = await conversationSession(task);
  run.controller.signal.throwIfAborted();
  const snapshot = useAgents.getState().conversationSnapshots.get(task);
  if (
    conversationRuns.get(task) !== run ||
    useRemote.getState().session !== remote ||
    getAgentSessionAccessProvider(provider) !== access ||
    access?.getSnapshot().identity !== identity ||
    useProject.getState().project?.root !== target.root ||
    !snapshot ||
    !session.review
  )
    throw new Error(tx("This conversation is read-only."));
  if (snapshot.review?.id !== request.cardId || snapshot.review.revision !== request.revision)
    throw new Error(tx("This review changed while you were editing. Your edits are kept."));
  if (
    request.action !== null &&
    !snapshot.review.actions.some((action) => action.id === request.action && !action.disabled)
  )
    throw new Error(tx("This review action is unavailable."));
  await session.review(request);
  run.controller.signal.throwIfAborted();
  if (conversationRuns.get(task) !== run || useRemote.getState().session !== remote)
    throw new Error(tx("This conversation is read-only."));
  return useAgents.getState().conversationSnapshots.get(task)?.review;
}

export const answerQuestion = async (task: string, question: string, answer: string | null) => {
  const current = currentSessionScope();
  await requireTaskAccess(task);
  if (!current()) throw new Error(tx("This conversation is read-only."));
  return call(commands.agentAnswerQuestion(task, question, answer));
};
export const unarchiveTask = (task: string) => call(commands.agentUnarchive(task));
export const renameTask = (task: string, title: string) => call(commands.agentRename(task, title));
export const archiveTask = (task: string) => call(commands.agentArchive(task));
export const deleteTask = (task: string, removeWorktree: boolean) => call(commands.agentDelete(task, removeWorktree));

let homeContextRequest: AbortController | null = null;
let homeContextRevision = 0;

/** Reference resolution must acknowledge first to avoid calling back into the waiting plugin actor. */
export function queueHomeWithContext(value: unknown): void | Promise<void> {
  let input: unknown = value;
  try {
    if (typeof input === "string") input = JSON.parse(input);
  } catch {
    /* The queued validation reports malformed input. */
  }
  if (input && typeof input === "object") {
    const plain = input as { freshDraft?: unknown; references?: unknown; routeId?: unknown };
    if (
      plain.freshDraft === true &&
      (plain.routeId === undefined ||
        (typeof plain.routeId === "string" && !!useAgentContext.getState().routes.get(plain.routeId)?.start)) &&
      (plain.references === undefined || (Array.isArray(plain.references) && plain.references.length === 0))
    )
      return openHomeWithContext(value);
  }
  const revision = homeContextRevision;
  const project = useProject.getState().project;
  const remote = useRemote.getState().session;
  setTimeout(() => {
    if (
      homeContextRevision !== revision ||
      useProject.getState().project !== project ||
      useRemote.getState().session !== remote
    )
      return;
    void openHomeWithContext(value).catch((error: unknown) => {
      if (error instanceof Error && error.name === "AbortError") return;
      notifications().notify({
        level: "error",
        title: tx("Could not add context to the draft"),
        ...(error instanceof Error ? { body: error.message.slice(0, 512) } : {}),
      });
    });
  }, 0);
}

/** Resolves explicit identities before opening a reviewed draft; never starts an agent. */
export async function openHomeWithContext(value: unknown) {
  const input = (typeof value === "string" ? JSON.parse(value) : value) as {
    text?: unknown;
    references?: unknown;
    routeId?: unknown;
    appendToDraft?: unknown;
    freshDraft?: unknown;
    root?: unknown;
    optionsContext?: unknown;
  } | null;
  const requestedReferences = input?.references ?? [];
  if (
    !input ||
    typeof input.text !== "string" ||
    input.text.length > 65536 ||
    (input.appendToDraft !== undefined && typeof input.appendToDraft !== "boolean") ||
    (input.freshDraft !== undefined && typeof input.freshDraft !== "boolean") ||
    (input.freshDraft === true && input.appendToDraft === true) ||
    (input.root !== undefined && (typeof input.root !== "string" || input.root.length > 4096)) ||
    (input.optionsContext !== undefined &&
      (typeof input.optionsContext !== "string" || !input.optionsContext || input.optionsContext.length > 8192)) ||
    !Array.isArray(requestedReferences) ||
    requestedReferences.length > 16 ||
    requestedReferences.some(
      (r: unknown) =>
        !r ||
        typeof r !== "object" ||
        typeof (r as { providerId?: unknown }).providerId !== "string" ||
        typeof (r as { id?: unknown }).id !== "string",
    )
  )
    throw new Error(tx("Invalid context reference"));
  const project = useProject.getState().project;
  const remote = useRemote.getState().session;
  if (input.root !== undefined && input.root !== project?.root)
    throw new Error(tx("Context belongs to another project"));
  const fresh = input.freshDraft === true;
  restoreComposerScope();
  const requestedRoute =
    typeof input.routeId === "string" ? useAgentContext.getState().routes.get(input.routeId) : undefined;
  if (input.optionsContext !== undefined && (!fresh || !requestedRoute?.start))
    throw new Error(tx("Invalid context reference"));
  const root = requestedRoute?.start
    ? project?.root
    : defaultTaskProject(project, editorService().activePath(), useAgents.getState().draft.projectRoot);
  if (!root) throw new Error(tx("Context requires an open project"));
  homeContextRequest?.abort();
  const controller = new AbortController();
  homeContextRequest = controller;
  const destination = useAgents.getState().draft;
  const composerRoute = composerDraft(HOME).routeId;
  const targetRouteId =
    typeof input.routeId === "string"
      ? input.routeId
      : input.appendToDraft === true
        ? (composerRoute ?? destination.routeId ?? undefined)
        : undefined;
  const targetRoute = targetRouteId ? useAgentContext.getState().routes.get(targetRouteId) : undefined;
  const localProvider = preferredCompanyProvider(
    companyProviders(useAgents.getState().providers),
    destination.localProvider ?? destination.provider,
  );
  const targetProvider = targetRoute?.providerId ?? (fresh ? localProvider : destination.provider);
  let destinationChanged = false;
  const contextDisposers = [
    useProject.subscribe((state) => {
      if (state.project !== project) controller.abort(new Error(tx("Context belongs to another project")));
    }),
    useRemote.subscribe((state) => {
      if (state.session !== remote) controller.abort();
    }),
    useAgents.subscribe((state) => {
      if (
        state.draft.provider !== destination.provider ||
        state.draft.routeId !== destination.routeId ||
        composerDraft(HOME).routeId !== composerRoute
      )
        destinationChanged = true;
    }),
  ];
  const requireImageDestination = () => {
    controller.signal.throwIfAborted();
    if (useProject.getState().project !== project) throw new Error(tx("Context belongs to another project"));
    if (
      destinationChanged ||
      useRemote.getState().session !== remote ||
      useAgents.getState().draft.provider !== destination.provider ||
      useAgents.getState().draft.routeId !== destination.routeId ||
      composerDraft(HOME).routeId !== composerRoute
    )
      throw new DOMException("Context request cancelled", "AbortError");
    if (targetRouteId && useAgentContext.getState().routes.get(targetRouteId) !== targetRoute)
      throw new Error(tx("Execution route is unavailable"));
    if (!agentAcceptsLocalAttachments(targetProvider, targetRouteId))
      throw new Error(tx("This route does not accept local files or images. Remove the attachments to continue."));
  };
  try {
    const selections = [
      ...new Map(
        (requestedReferences as { providerId: string; id: string }[]).map((r) => [
          JSON.stringify([r.providerId, r.id]),
          r,
        ]),
      ).values(),
    ];
    const providers = selections.map((selection) => useAgentContext.getState().providers.get(selection.providerId));
    const imageBytes = (image: { data: string }) =>
      Math.ceil((image.data.length * 3) / 4) - (image.data.endsWith("==") ? 2 : image.data.endsWith("=") ? 1 : 0);
    let resolvedImageBytes = 0;
    let resolvedImageCount = 0;
    const resolved = await Promise.all(
      selections.map(async (selection) => {
        const result = await resolveAgentContextWithArtifacts(selection, {
          root,
          routeId: targetRouteId,
          signal: controller.signal,
        });
        if (result.artifacts.length) {
          requireImageDestination();
          resolvedImageCount += result.artifacts.length;
          resolvedImageBytes += result.artifacts.reduce((total, image) => total + imageBytes(image), 0);
          if (resolvedImageCount > MAX_AGENT_CONTEXT_IMAGES || resolvedImageBytes > MAX_AGENT_CONTEXT_IMAGE_TOTAL_BYTES)
            throw new Error(tx("Context images exceed the draft attachment limit"));
        }
        return result;
      }),
    );
    const references = resolved.map((result) => result.reference);
    const images: AgentImage[] = resolved.flatMap((result) =>
      result.artifacts.map(({ mimeType, data, name }) => ({ mimeType, data, name: name ?? null })),
    );
    controller.signal.throwIfAborted();
    if (useProject.getState().project !== project) throw new Error(tx("Context belongs to another project"));
    if (references.filter((r) => r.kind === "recipient").length > 1) throw new Error(tx("Choose one recipient"));
    let route = typeof input.routeId === "string" ? useAgentContext.getState().routes.get(input.routeId) : null;
    if (route && !route.start && !agentExecutionRouteAvailable(route, useAgents.getState().providers)) {
      await refreshProviders();
      controller.signal.throwIfAborted();
      route = typeof input.routeId === "string" ? useAgentContext.getState().routes.get(input.routeId) : null;
    }
    if (useProject.getState().project !== project || useRemote.getState().session !== remote)
      throw new DOMException("Context request cancelled", "AbortError");
    if (input.routeId && (!route || !agentExecutionRouteAvailable(route, useAgents.getState().providers)))
      throw new Error(tx("Execution route is unavailable"));
    if (
      (requestedRoute?.start
        ? project?.root
        : defaultTaskProject(project, editorService().activePath(), useAgents.getState().draft.projectRoot)) !== root
    )
      throw new Error(tx("Context belongs to another project"));
    restoreComposerScope();
    const current = composerDraft(HOME);
    let combinedImages = fresh ? [] : current.images;
    if (images.length) {
      requireImageDestination();
      if (
        selections.some(
          (selection, index) => useAgentContext.getState().providers.get(selection.providerId) !== providers[index],
        )
      )
        throw new Error(tx("Context provider is unavailable"));
      combinedImages = fresh ? [] : [...current.images];
      for (const image of images)
        if (!combinedImages.some((existing) => existing.mimeType === image.mimeType && existing.data === image.data))
          combinedImages.push(image);
      if (
        combinedImages.length > MAX_AGENT_CONTEXT_IMAGES ||
        combinedImages.reduce((total, image) => total + imageBytes(image), 0) > MAX_AGENT_CONTEXT_IMAGE_TOTAL_BYTES
      )
        throw new Error(tx("Context images exceed the draft attachment limit"));
    }
    const append = input.appendToDraft === true;
    const combinedReferences = append
      ? [
          ...new Map(
            [...(current.references ?? []), ...references].map((r) => [JSON.stringify([r.providerId, r.id]), r]),
          ).values(),
        ]
      : references;
    requireRecipientRoute(
      { ...current, references: combinedReferences },
      route?.id ?? (append ? (destination.routeId ?? undefined) : undefined),
    );
    if (combinedReferences.length > 16) throw new Error(tx("Too many context references"));
    if (combinedReferences.some((r) => r.root !== root)) throw new Error(tx("Context belongs to another project"));
    if (combinedReferences.filter((r) => r.kind === "recipient").length > 1)
      throw new Error(tx("Choose one recipient"));
    let text = append && current.text ? current.text + (input.text ? "\n\n" + input.text : "") : input.text;
    for (const reference of combinedReferences)
      if (!contextMentioned(text, reference.token)) text += (text ? " " : "") + reference.token;
    if (text.length > 65536) throw new Error(tx("Invalid context reference"));
    const occupiedRecovery = !!useAgents.getState().previousDraft && hasDraftContent(composerDraft(PREVIOUS_HOME));
    if (fresh && useAgents.getState().previousDraft) {
      if (
        current.text === text &&
        current.routeId === (route?.id ?? undefined) &&
        destination.optionsContext === input.optionsContext &&
        !current.references?.length &&
        !references.length &&
        !current.files.length &&
        !current.images.length &&
        !images.length
      ) {
        openHome();
        return;
      }
      if (occupiedRecovery && hasDraftContent(current))
        throw new Error(tx("Finish or clear the current draft before opening another assignment."));
    }
    if (fresh && !occupiedRecovery) preserveHomeDraft();
    openHome();
    if (fresh) {
      const draft = savedDraft({
        provider: targetProvider,
        config: targetProvider === destination.provider && !destination.routeId ? destination.config : {},
        ...(targetProvider === destination.provider && !destination.routeId
          ? { thoughtLevels: destination.thoughtLevels }
          : {}),
        projectRoot: root,
        optionsContext: input.optionsContext as string | undefined,
        routeId: route?.id ?? null,
        localProvider,
        isolation: "local",
        base: null,
      });
      useAgents.setState({ draft });
      save(DRAFT_KEY, draft);
    }
    updateComposer(HOME, {
      ...(fresh ? { ...emptyDraft(), contextPending: false } : {}),
      text,
      references: combinedReferences,
      ...(images.length ? { images: combinedImages } : {}),
      routeId: route?.id ?? (append ? current.routeId : undefined),
    });
    if (!append || route)
      updateDraft({
        routeId: route?.id ?? null,
        ...(route
          ? {
              localProvider: useAgents.getState().draft.routeId
                ? useAgents.getState().draft.localProvider
                : useAgents.getState().draft.provider,
              provider: route.providerId,
              config: {},
            }
          : {}),
      });
  } finally {
    contextDisposers.forEach((dispose) => dispose());
    controller.abort();
    if (homeContextRequest === controller) homeContextRequest = null;
  }
}

function withOrder(base: Omit<TaskOrganize, "order">, order: Record<string, string[]> | undefined): TaskOrganize {
  return order ? { ...base, order } : base;
}

/** Applies `change` to the saved arrange state of the project the tasks belong to. */
function changeOrganize(change: (organize: TaskOrganize) => TaskOrganize) {
  const s = useAgents.getState();
  const organize = change(s.organize);
  if (organize === s.organize) return;
  useAgents.setState({ organize });
  saveOrganize(s.organizeRoot, organize);
}

/** Pins or unpins the tasks: pinned ones sit above every group, and keep their group meanwhile. */
export function pinTasks(tasks: readonly string[], pinned: boolean) {
  changeOrganize((organize) => {
    const next = new Set(organize.pinned);
    for (const task of tasks) {
      if (pinned) next.add(task);
      else next.delete(task);
    }
    const order = pinned ? organize.order : removeFromOrder(organize.order, [PINNED_SECTION], new Set(tasks));
    return withOrder({ groups: organize.groups, groupOf: organize.groupOf, pinned: [...next] }, order);
  });
}

/** The user's groups, in the order the tool window shows them. */
export const taskGroups = (): OrganizeGroup[] => useAgents.getState().organize.groups;

/** Adds a group and puts `tasks` in it; returns the new group. */
export function newTaskGroup(name: string, tasks: readonly string[] = []): OrganizeGroup {
  const group: OrganizeGroup = {
    id: `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    name: name.trim(),
  };
  changeOrganize((organize) => ({
    ...organize,
    groups: [...organize.groups, group],
    groupOf: tasks.length
      ? { ...organize.groupOf, ...Object.fromEntries(tasks.map((task) => [task, group.id])) }
      : organize.groupOf,
  }));
  return group;
}

export function renameTaskGroup(group: string, name: string) {
  changeOrganize((organize) => ({
    ...organize,
    groups: organize.groups.map((g) => (g.id === group ? { ...g, name: name.trim() } : g)),
  }));
}

/** Removes a group; its tasks go back to the status groups. */
export function deleteTaskGroup(group: string) {
  changeOrganize((organize) => {
    const section = customSection(group);
    let order = organize.order;
    if (order && section in order) {
      const rest = { ...order };
      delete rest[section];
      order = compactOrder(rest);
    }
    return withOrder(
      {
        groups: organize.groups.filter((g) => g.id !== group),
        groupOf: Object.fromEntries(Object.entries(organize.groupOf).filter(([, g]) => g !== group)),
        pinned: organize.pinned,
      },
      order,
    );
  });
}

/** Moves the tasks into `group`, out of the pinned section; `null` puts them back among the status groups. */
export function moveTasksToGroup(tasks: readonly string[], group: string | null) {
  changeOrganize((organize) => {
    const groupOf = { ...organize.groupOf };
    const leftSections = new Set<string>();
    for (const task of tasks) {
      const prev = organize.groupOf[task];
      if (prev && prev !== group) leftSections.add(customSection(prev));
      if (group) groupOf[task] = group;
      else delete groupOf[task];
    }
    if (group) leftSections.add(PINNED_SECTION);
    const moved = new Set(tasks);
    const order = removeFromOrder(organize.order, leftSections, moved);
    return withOrder(
      {
        groups: organize.groups,
        groupOf,
        pinned: group ? organize.pinned.filter((id) => !moved.has(id)) : organize.pinned,
      },
      order,
    );
  });
}

/** Returns tasks to their status group (unpinned and out of any custom group). */
export function moveTasksToStatusGroup(tasks: readonly string[]) {
  changeOrganize((organize) => {
    const moved = new Set(tasks);
    const groupOf = { ...organize.groupOf };
    const leftSections = new Set<string>([PINNED_SECTION]);
    for (const task of tasks) {
      const prev = organize.groupOf[task];
      if (prev) leftSections.add(customSection(prev));
      delete groupOf[task];
    }
    const order = removeFromOrder(organize.order, leftSections, moved);
    return withOrder(
      {
        groups: organize.groups,
        groupOf,
        pinned: organize.pinned.filter((id) => !moved.has(id)),
      },
      order,
    );
  });
}

/** Places `sourceId` before or after `targetId` (moving it into the target's section when needed). */
export function reorderTask(sourceId: string, targetId: string, position: "before" | "after") {
  const tasks = useAgents.getState().tasks.values();
  changeOrganize((organize) => reorderTaskInOrganize(organize, tasks, sourceId, targetId, position));
}

/** Reorders a custom group before or after another custom group. */
export function reorderTaskGroup(sourceId: string, targetId: string, position: "before" | "after") {
  changeOrganize((organize) => reorderGroupsInOrganize(organize, sourceId, targetId, position));
}
