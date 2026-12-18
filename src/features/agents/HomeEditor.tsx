/** New Task page: one prompt box with the agent and its settings; where it works in a quiet line under it. */
import clsx from "clsx";
import { useEffect, useRef, useState } from "react";
import type { AgentProbe, Branch } from "@/bindings";
import { executeAction } from "@/platform/actions";
import { call, commands } from "@/platform/ipc";
import { useTx, useTxTemplate } from "@/platform/i18n";
import { useLocalMachineLabel } from "@/platform/platformInfo";
import { basename, useProject } from "@/platform/project";
import { rememberedAgent } from "./continueWith";
import { Button, Icon, Select, T, tooltipAttrs, type SelectOption } from "@/ui";
import { defaultTaskProject } from "./project";
import { maybeEditorService, useEditorShown, type EditorInput } from "@/workbench/contributions";
import {
  agentAcceptsLocalAttachments,
  agentExecutionRouteAvailable,
  useAgentContext,
  type AgentRouteOptions,
} from "@/workbench/agentContext";
import { ConversationFoot } from "@/workbench/agentTurns";
import { useChromeFilter } from "@/workbench/chromeFilter";
import { useAgentSessionAccess } from "@/workbench/agentSessionAccess";
import { Composer } from "./Composer";
import { ComposerContextControls, ComposerRouteControls, useComposerRoutes } from "./ComposerScope";
import { selectDraftExecutionRoute } from "./composerDestination";
import { SubmitButton } from "./SubmitButton";
import { canSend, emptyDraft, submittedRecipient } from "./composerModel";
import { ConfigPickers } from "./ConfigPickers";
import { HermesProfilePicker } from "./HermesProfilePicker";
import { McpPicker } from "./McpPicker";
import { SkillsPicker } from "./SkillsPicker";
import { useEffortFocus } from "./effortFocus";
import { useAgentFontZoomSurface } from "./fontZoom";
import { HOME_KEY, providerIcon } from "./model";
import { ADD_AGENT, providerOptions as agentOptions } from "./providerOptions";
import {
  HOME,
  NO_COMMANDS,
  draftConfig,
  refreshProviders,
  refreshModels,
  setDraftMcpOverrides,
  setDraftSkillOverrides,
  setDraftOption,
  startTask,
  updateDraft,
  updateComposer,
  useAgentCommands,
  useAgents,
} from "./store";
import { engageComposer, engageOnKey, useComposerEngaged } from "./engagement";
import { useAgentSettings } from "./agentSettings";
import {
  companyProviders,
  isCrewCoordinatorProvider,
  pickerProviders,
  preferredCompanyProvider,
} from "./providerPolicy";
import styles from "./Home.module.css";

export function HomeEditor({ docked = false, input }: { docked?: boolean; input?: EditorInput }) {
  const worded = useChromeFilter((s) => s.filter?.conversation);
  const framed = useChromeFilter((s) => s.filter?.framed === true);
  const tx = useTx();
  const txTemplate = useTxTemplate();
  const localMachine = useLocalMachineLabel();
  const draft = useAgents((s) => s.draft);
  // In a layout that carries conversations between agents, a project starts a new one
  // with the agent last chosen for it.
  const carries = !!worded?.context;
  const projectRoot = useProject((s) => s.project?.root);
  const providerCount = useAgents((s) => s.providers.length);
  useEffect(() => {
    const id = carries ? rememberedAgent(projectRoot) : undefined;
    if (id && id !== useAgents.getState().draft.provider) updateDraft({ provider: id });
  }, [carries, projectRoot, providerCount]);
  const previousDraft = useAgents((s) => s.previousDraft);
  const providers = useAgents((s) => s.providers);
  const routes = useComposerRoutes();
  const contextProviders = useAgentContext((s) => s.providers);
  const history = useAgents((s) => s.history);
  const composer = useAgents((s) => s.composers.get(HOME)) ?? emptyDraft();
  const reviewRecipient = submittedRecipient(composer, contextProviders);
  const project = useProject((s) => s.project);
  const selected = project?.workspace?.projects.includes(draft.projectRoot ?? "")
    ? draft.projectRoot
    : defaultTaskProject(project, maybeEditorService()?.activePath() ?? null, draft.projectRoot);
  const members = project?.workspace?.projects ?? [];
  const root = members.includes(selected ?? "") ? selected! : (members[0] ?? project?.root ?? "");
  // Send to Agent resolves references against the project picked here.
  useEffect(() => {
    if (members.length && draft.projectRoot !== root) updateDraft({ projectRoot: root });
  }, [members.length, root, draft.projectRoot]);
  const [repoState, setRepoState] = useState<{
    root: string;
    branches: Branch[];
    current: string | null;
    isGit: boolean;
  } | null>(null);
  const branches = repoState?.root === root ? repoState.branches : [];
  const current = repoState?.root === root ? repoState.current : null;
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [mcpOpenRequest, setMcpOpenRequest] = useState(0);
  const [skillsOpenRequest, setSkillsOpenRequest] = useState(0);
  // Kept mounted while another tab shows: what changed meanwhile is read again when it shows.
  const shown = useEditorShown();

  // Agents installed in Settings (its own window) show up when this one is back in front.
  useEffect(() => {
    const refresh = () => void refreshProviders();
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, []);

  useEffect(() => {
    if (!shown) return;
    let live = true;
    const repo = project?.workspace ? root : null;
    void Promise.all([call(commands.vcsBranchInfo(repo)), call(commands.vcsBranches(repo))])
      .then(([info, list]) => {
        if (!live) return;
        setRepoState({ root, branches: list.filter((b) => !b.remote), current: info.head, isGit: true });
      })
      .catch(() => {
        if (live) setRepoState({ root, branches: [], current: null, isGit: false });
      });
    return () => {
      live = false;
    };
  }, [root, project?.workspace, shown]);

  useEffect(() => {
    if (!draft.routeId || routes.has(draft.routeId)) return;
    const replacement = [...routes.values()].find((route) => route.start && route.replaces?.includes(draft.routeId!));
    const local = preferredCompanyProvider(companyProviders(providers), draft.localProvider ?? draft.provider);
    if (!replacement && (!isCrewCoordinatorProvider(draft.provider) || !local)) return;
    updateDraft({ routeId: replacement?.id ?? null, provider: replacement?.providerId ?? local, config: {} });
    updateComposer(HOME, { routeId: replacement?.id });
  }, [draft.routeId, draft.provider, draft.localProvider, routes, providers]);

  const selectedRoute = draft.routeId ? routes.get(draft.routeId) : undefined;
  const standaloneRouteDescription = selectedRoute?.description && !selectedRoute.configure;
  const conversationRoute = !reviewRecipient && !!selectedRoute?.start;
  const access = useAgentSessionAccess(conversationRoute ? selectedRoute.providerId : "");
  const contextRoot = reviewRecipient?.root ?? (conversationRoute ? (project?.root ?? root) : root);
  const [routeOptions, setRouteOptions] = useState<{
    key: string;
    scope: string;
    value?: AgentRouteOptions;
    error?: string;
  }>();
  const [optionsRetry, setOptionsRetry] = useState(0);
  const optionsScope = JSON.stringify([selectedRoute?.id, contextRoot, access.identity]);
  const optionsKey = JSON.stringify([
    selectedRoute?.id,
    contextRoot,
    draft.config,
    draft.optionsContext,
    access.status,
    access.identity,
  ]);
  const configured = routeOptions?.key === optionsKey ? routeOptions : undefined;
  useEffect(() => {
    if (reviewRecipient || !selectedRoute?.configure || access.status !== "allowed") return;
    const controller = new AbortController();
    void selectedRoute
      .configure({ root: contextRoot, signal: controller.signal, values: draft.config, context: draft.optionsContext })
      .then((value) => {
        if (!controller.signal.aborted) setRouteOptions({ key: optionsKey, scope: optionsScope, value });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setRouteOptions({
            key: optionsKey,
            scope: optionsScope,
            error: error instanceof Error ? error.message : tx("Task options are unavailable"),
          });
      });
    return () => controller.abort();
  }, [
    reviewRecipient,
    selectedRoute,
    access.status,
    contextRoot,
    draft.config,
    draft.optionsContext,
    optionsKey,
    optionsScope,
    optionsRetry,
    tx,
  ]);
  const localProviders = companyProviders(providers);
  const provider =
    reviewRecipient || conversationRoute
      ? undefined
      : draft.routeId
        ? providers.find((p) => p.id === selectedRoute?.providerId)
        : (localProviders.find((p) => p.id === draft.provider) ?? localProviders[0]);

  const catalog = useAgents((s) => (draft.routeId ? undefined : s.modelCatalogs.get(provider?.id ?? "")));
  const requestingModels = useAgents((s) => s.modelRequests.has(provider?.id ?? ""));
  const requestTarget = useAgents((s) => s.modelRequestTargets.get(provider?.id ?? ""));
  const { defaults, fitWindowWidth, newTaskApprovals } = useAgentSettings();
  const providerDefaults = (provider && defaults[provider.id]) || {};
  const config = draftConfig(provider, draft, providerDefaults, newTaskApprovals);
  const model = config.find((o) => o.category === "model");
  const selectedModel = model?.current ?? null;
  const selectedModelRef = useRef(selectedModel);
  useEffect(() => {
    selectedModelRef.current = selectedModel;
  }, [selectedModel]);
  const attemptedModels = useRef(new Set<string>());
  const launch = provider && JSON.stringify([provider.program, provider.args, provider.env, provider.command]);
  const engaged = useComposerEngaged((s) => s.engaged);
  // The probe starts the agent's program too.
  const probe = useProbe(provider?.installed ? provider.id : null, provider?.command, shown && engaged);
  useEffect(() => {
    if (!engaged || draft.routeId || !provider?.installed) return;
    const refresh = () => void refreshModels(provider.id, false, selectedModelRef.current);
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [engaged, draft.routeId, provider?.id, provider?.installed, launch, project?.root]);
  const unknownModelSettings =
    !!selectedModel &&
    !!model?.values.some((v) => v.value === selectedModel) &&
    !Object.hasOwn((catalog ?? provider)?.thoughtLevels ?? {}, selectedModel);
  useEffect(() => {
    if (!engaged || draft.routeId || !provider?.installed || !selectedModel || !unknownModelSettings) return;
    const key = JSON.stringify([provider.id, launch, project?.root, selectedModel]);
    if (requestTarget === selectedModel) attemptedModels.current.add(key);
    if (requestingModels || catalog?.refreshing || attemptedModels.current.has(key)) return;
    attemptedModels.current.add(key);
    void refreshModels(provider.id, false, selectedModel);
  }, [
    engaged,
    draft.routeId,
    provider?.id,
    provider?.installed,
    launch,
    project?.root,
    selectedModel,
    unknownModelSettings,
    requestingModels,
    catalog,
    requestTarget,
  ]);
  const currentModelRequest = requestTarget === undefined || requestTarget === selectedModel;
  const homeRoot = useRef<HTMLDivElement>(null);
  const { zoomStyle } = useAgentFontZoomSurface(homeRoot, input?.key ?? HOME_KEY, docked);
  const unavailableModel = config.some(
    (o) =>
      o.category === "model" &&
      draft.config[o.id] !== undefined &&
      !o.values.some((v) => v.value === draft.config[o.id]),
  );
  const effortAnnouncement = useEffortFocus(homeRoot, shown && !starting && !unavailableModel, config, setDraftOption);
  // Asking for the project's commands has the host list the agent's models: that starts it too.
  const agentCommands = useAgentCommands(engaged ? provider?.id : undefined, null, provider?.commands ?? NO_COMMANDS);
  const providerOptions: SelectOption[] = agentOptions(pickerProviders(localProviders, provider?.id), tx, providerIcon);
  // Without git under the project there are no worktrees: force the local checkout.
  const isGit = project?.workspace ? repoState?.root === root && repoState.isGit : (project?.isGit ?? false);
  const supportsWorktree = !reviewRecipient && !conversationRoute && selectedRoute?.supportsWorktree !== false;
  const localAttachments =
    !reviewRecipient &&
    !conversationRoute &&
    agentAcceptsLocalAttachments(provider?.id ?? draft.provider, draft.routeId ?? undefined);
  const isolation = isGit && supportsWorktree ? draft.isolation : "local";
  const base = draft.base ?? current;
  const recipientRouteUnavailable =
    !!reviewRecipient && !!draft.routeId && !contextProviders.get(reviewRecipient.providerId)?.executionRouteId;
  const canStart =
    !recipientRouteUnavailable &&
    canSend(composer) &&
    (reviewRecipient
      ? !!project
      : conversationRoute
        ? !!project &&
          access.status === "allowed" &&
          selectedRoute.providerId === draft.provider &&
          agentExecutionRouteAvailable(selectedRoute, providers) &&
          (!selectedRoute.configure || configured?.value?.ready === true)
        : !!provider?.installed && provider.id === draft.provider && !unavailableModel) &&
    !starting &&
    (reviewRecipient || conversationRoute || !project?.workspace || repoState?.root === root);

  const openMcp = () => setMcpOpenRequest((n) => n + 1);
  const openSkills = () => setSkillsOpenRequest((n) => n + 1);
  const agentTitle = [provider?.name ?? tx("Agent"), probe?.version].filter(Boolean).join(" ");

  const start = () => {
    if (!canStart) return;
    setStarting(true);
    setError(null);
    if (!reviewRecipient && selectedRoute?.configure && configured?.value)
      updateDraft({ config: { ...configured.value.values }, optionsContext: configured.value.context });
    startTask(isolation, project?.workspace ? root : null)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setStarting(false));
  };

  return (
    <div
      ref={homeRoot}
      className={clsx(styles.home, docked && styles.docked, fitWindowWidth && styles.fitWidth)}
      onPointerDownCapture={engageComposer}
      onKeyDownCapture={engageOnKey}
      style={zoomStyle}
    >
      {/* In the tool window the box sits at the bottom, with the question as a hint line just above it. */}
      {docked && (
        <div className={styles.dockedIntro}>
          <h1 className={styles.heading}>{worded ? worded.prompt : <T>What should the agent do?</T>}</h1>
        </div>
      )}
      <div className={styles.inner}>
        {!docked && (
          <h1 className={styles.heading}>
            <T>What should the agent do?</T>
          </h1>
        )}
        {previousDraft && (
          <Button
            size="small"
            variant="ghost"
            onClick={() => void executeAction("agents.restorePreviousDraft")}
            disabled={starting}
          >
            Restore previous draft
          </Button>
        )}
        <ConversationFoot />
        <Composer
          id={HOME}
          contextRouteId={draft.routeId ?? undefined}
          className={docked ? undefined : styles.composer}
          autoFocus={shown}
          placeholder={
            docked
              ? "Describe a task…"
              : !localAttachments
                ? "Describe a task. @ selects a recipient, # adds context, / runs a command"
                : [...contextProviders.values()].some((p) => p.triggers.includes("#"))
                  ? "Describe a task for the agent. @ references a file or folder, # adds context, / runs a command"
                  : "Describe a task for the agent. @ references a file or folder, / runs a command"
          }
          root={contextRoot}
          projectRoot={contextRoot}
          localAttachments={localAttachments}
          commands={reviewRecipient ? NO_COMMANDS : agentCommands}
          history={history}
          config={config}
          onConfig={setDraftOption}
          onSubmit={start}
          onOpenMcp={provider ? openMcp : undefined}
          onOpenSkills={provider && !framed ? openSkills : undefined}
          disabled={!canStart}
          addMenu={
            provider
              ? [
                  { id: "mcp", label: "MCP Servers…", icon: "plugin", run: openMcp },
                  // A layout that draws only its frame has no Skills entry.
                  ...(framed ? [] : [{ id: "skills", label: "Skills…", icon: "bulb", run: openSkills }]),
                ]
              : undefined
          }
          contextControls={
            <div className={styles.where}>
              <ComposerContextControls
                routes={routes}
                providers={providers}
                routeId={draft.routeId ?? "__local__"}
                projectRoot={reviewRecipient ? (project?.root ?? contextRoot) : contextRoot}
                projectName={
                  reviewRecipient || conversationRoute ? project?.name : members.length ? basename(root) : project?.name
                }
                projects={reviewRecipient || conversationRoute ? [contextRoot] : members}
                onRoute={selectDraftExecutionRoute}
                onProject={(path) => {
                  if (!reviewRecipient) updateDraft({ projectRoot: path, base: null });
                }}
              />
              {!reviewRecipient && selectedRoute?.configure && access.status === "allowed" && (
                <ComposerRouteControls
                  description={selectedRoute.description}
                  options={configured?.value ?? (routeOptions?.scope === optionsScope ? routeOptions.value : undefined)}
                  loading={!configured}
                  disabled={starting}
                  error={configured?.error}
                  onChange={(id, value) => {
                    if (!configured?.value) return;
                    updateDraft({
                      config: { ...configured.value.values, [id]: value },
                      optionsContext: configured.value.context,
                    });
                    setError(null);
                  }}
                  onReload={() => {
                    setRouteOptions((previous) => (previous ? { ...previous, key: "" } : previous));
                    setOptionsRetry((value) => value + 1);
                  }}
                />
              )}
              {conversationRoute && (access.status !== "allowed" || standaloneRouteDescription) && (
                <span className={styles.routeNotice} role="status">
                  {access.status === "checking"
                    ? tx("Checking chat access…")
                    : access.status === "denied"
                      ? access.message
                      : selectedRoute.description}
                  {access.status === "denied" && access.access?.connect && (
                    <Button
                      variant="ghost"
                      size="small"
                      disabled={starting}
                      onClick={() => {
                        setStarting(true);
                        setError(null);
                        void access.access
                          ?.connect?.()
                          .catch((error: unknown) => setError(error instanceof Error ? error.message : String(error)))
                          .finally(() => setStarting(false));
                      }}
                    >
                      Connect
                    </Button>
                  )}
                </span>
              )}
              {recipientRouteUnavailable && (
                <span role="status">
                  {tx`This recipient uses the current project. Choose ${localMachine} to continue.`}
                </span>
              )}
              {!reviewRecipient && draft.routeId && !routes.has(draft.routeId) && (
                <span role="status">{tx("Execution route is unavailable")}</span>
              )}
              {isGit && supportsWorktree && (
                <Select
                  variant="ghost"
                  aria-label="Isolation"
                  value={isolation}
                  options={[
                    {
                      value: "worktree",
                      label: tx("New worktree"),
                      icon: "branch",
                      detail: tx("away from your changes"),
                    },
                    {
                      value: "local",
                      label: tx("Local checkout"),
                      icon: "folder",
                      detail: tx("edits your files directly"),
                    },
                  ]}
                  onChange={(isolation) => updateDraft({ isolation, isolationChosen: true })}
                />
              )}
              {/* A folder that isn't a repository has no branch: the one Git found below it isn't where the agent runs. */}
              {!reviewRecipient && !conversationRoute && isolation === "local" && isGit && current && (
                <>
                  {!docked && (
                    <span className={styles.note}>
                      <T>on</T>
                    </span>
                  )}
                  <span className={styles.project} title={current}>
                    <Icon name="branch" size={14} />
                    <span className={styles.label}>{current}</span>
                  </span>
                </>
              )}
              {isolation === "worktree" && branches.length > 0 && (
                <>
                  {!docked && (
                    <span className={styles.note}>
                      <T>from</T>
                    </span>
                  )}
                  <Select
                    variant="ghost"
                    aria-label="Base branch"
                    value={base}
                    options={branches.map((b) => ({ value: b.name, label: b.name, verbatim: true }))}
                    onChange={(b) => updateDraft({ base: b === current ? null : b })}
                  />
                </>
              )}
            </div>
          }
          toolbar={
            !reviewRecipient &&
            !conversationRoute && (
              <>
                {draft.routeId ? (
                  <span className={styles.routeProvider} aria-label={tx("Agent")}>
                    <Icon name={providerIcon(selectedRoute?.providerId ?? provider?.id ?? "")} size={14} />
                    {provider?.name ?? selectedRoute?.label ?? tx("Unavailable")}
                  </span>
                ) : (
                  <span
                    className={styles.agentPicker}
                    data-named={carries || undefined}
                    {...tooltipAttrs(agentTitle, undefined, true)}
                  >
                    <Select
                      variant="ghost"
                      aria-label="Agent"
                      value={provider?.id ?? null}
                      options={providerOptions}
                      renderValue={(o) =>
                        o?.icon ? (
                          // Where conversations are carried between agents the agent is named, as in an open one.
                          <span className={styles.agentNamed}>
                            <Icon name={o.icon} size={14} />
                            {carries && provider?.name}
                          </span>
                        ) : (
                          <T>Agent</T>
                        )
                      }
                      onChange={(id) =>
                        id === ADD_AGENT
                          ? void executeAction("agents.addAgent")
                          : (() => {
                              updateDraft({ provider: id, config: {}, routeId: null });
                              updateComposer(HOME, { routeId: undefined });
                            })()
                      }
                    />
                  </span>
                )}
                {!draft.routeId && (
                  <HermesProfilePicker
                    provider={provider?.id}
                    onChange={(id) => updateDraft({ provider: id, config: {}, routeId: null })}
                  />
                )}
                <ConfigPickers
                  key={provider?.id}
                  rowFor={carries ? (provider?.id ?? "") : undefined}
                  config={config}
                  onChange={setDraftOption}
                  modelRefresh={
                    !draft.routeId && provider?.installed
                      ? {
                          draft: true,
                          refreshing: requestingModels || (catalog?.refreshing ?? false),
                          loadingSettings: unknownModelSettings && (requestingModels || (catalog?.refreshing ?? false)),
                          retryAtMs:
                            currentModelRequest || (!unknownModelSettings && !catalog?.error)
                              ? (catalog?.retryAtMs ?? null)
                              : null,
                          error: !requestingModels && currentModelRequest ? (catalog?.error ?? null) : null,
                          onRefresh: () => void executeAction("agents.refreshModels", null),
                        }
                      : undefined
                  }
                />
                {provider && (
                  <McpPicker
                    provider={provider.id}
                    overrides={draft.mcpOverrides}
                    onChange={setDraftMcpOverrides}
                    openRequest={mcpOpenRequest}
                    hideTrigger
                  />
                )}
                {provider && (
                  <SkillsPicker
                    provider={provider.id}
                    overrides={draft.skillOverrides}
                    onChange={setDraftSkillOverrides}
                    openRequest={skillsOpenRequest}
                    hideTrigger
                  />
                )}
              </>
            )
          }
          actions={
            <SubmitButton
              label={starting ? "Starting…" : "Start"}
              pending={starting}
              disabled={!canStart}
              onClick={start}
            />
          }
        />
        {/* Notes under the box don't take part in centring, so the box stays put as they come and go. */}
        <div className={styles.notes}>
          {effortAnnouncement && (
            <p className={styles.note} role="status" aria-live="polite" aria-atomic="true">
              {tx("Effort: {level}").replace("{level}", effortAnnouncement)}
            </p>
          )}
          {unavailableModel && (
            <p className={styles.warning} role="alert">
              <T>Choose another model before starting.</T>
            </p>
          )}
          {probe?.error && (
            <p className={styles.warning}>
              {txTemplate(`${provider?.name ?? probe.provider} didn't start: ${probe.error}`)}
            </p>
          )}
          {(error || (provider && !provider.installed) || (provider && !provider.config.length)) && (
            <p
              className={error || !provider?.installed ? styles.warning : styles.note}
              role={error ? "alert" : undefined}
            >
              {error ??
                (provider && !provider.installed ? (
                  txTemplate(`${provider.command} was not found on PATH`)
                ) : draft.routeId ? (
                  <T>
                    This route uses its provider's configured preferences; model and mode overrides are not offered.
                  </T>
                ) : (
                  <T>Models and modes appear after this agent's first task.</T>
                ))}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

/** Rechecks the installed agent when this page is shown or its window regains focus; opens no session. */
function useProbe(provider: string | null, command: string | undefined, shown: boolean): AgentProbe | null {
  const [probe, setProbe] = useState<AgentProbe | null>(null);
  useEffect(() => {
    if (!provider || !shown) return;
    let live = true;
    let pending = false;
    const refresh = () => {
      if (pending) return;
      pending = true;
      call(commands.agentProbe(provider, true))
        .then((p) => live && setProbe(p))
        .catch(() => {})
        .finally(() => {
          pending = false;
        });
    };
    refresh();
    window.addEventListener("focus", refresh);
    return () => {
      live = false;
      window.removeEventListener("focus", refresh);
    };
  }, [provider, command, shown]);
  return probe?.provider === provider ? probe : null;
}
