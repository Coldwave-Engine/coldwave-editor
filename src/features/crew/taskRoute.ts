import { tx } from "@/platform/i18n";
import { agentContextText, type AgentExecutionRoute, type AgentRouteOptions } from "@/workbench/agentContext";
import {
  CREW_AGENT,
  CREW_CHAT,
  crewOrigin,
  CrewChatError,
  denied,
  identifier,
  invalid,
  row,
  text,
  type ChatBackend,
  type ChatScope,
} from "./chatProtocol";
import type { CrewTaskDraft } from "./nativeChat";

type Values = Readonly<Record<string, string>>;
type Field = AgentRouteOptions["fields"][number];
type Option = Field["options"][number];
type Seed = { id: string; draft: CrewTaskDraft };
const seeds = new Map<string, Seed>();
const scopeKey = (scope: ChatScope) => JSON.stringify([crewOrigin(), scope.root, scope.account]);
const contextKey = (scope: ChatScope, handoffId = "") => JSON.stringify([scopeKey(scope), handoffId]);
const attemptKey = (scope: ChatScope) => `task-create:${scopeKey(scope)}`;
const uncertainCreation = () => tx("Crew did not confirm task creation. Check Crew, then reload task options.");
function checkedContext(context: string | undefined, scope: ChatScope): string {
  if (!context) return contextKey(scope);
  try {
    const parsed: unknown = JSON.parse(context);
    if (Array.isArray(parsed) && parsed.length === 2 && parsed[0] === scopeKey(scope) && typeof parsed[1] === "string")
      return context;
  } catch {
    // A restored context from another account is not an execution destination.
  }
  throw denied();
}
function missingSeed(context: string | undefined, scope: ChatScope, seed?: Seed): boolean {
  if (!context || seed) return false;
  try {
    const previous: unknown = JSON.parse(context);
    return (
      Array.isArray(previous) && previous[0] === scopeKey(scope) && typeof previous[1] === "string" && !!previous[1]
    );
  } catch {
    return false;
  }
}
const projectId = (value: unknown): number | undefined => {
  const number = typeof value === "string" && /^[1-9]\d*$/.test(value) ? Number(value) : value;
  return typeof number === "number" && Number.isSafeInteger(number) && number > 0 ? number : undefined;
};
const rows = (value: unknown, limit: number) => {
  if (!Array.isArray(value) || value.length > limit) throw invalid();
  return value.map(row);
};
const field = (id: string, label: string, value: string, options: readonly Option[]): Field => ({
  id,
  label,
  value,
  options,
});
const selected = (value: string | undefined, options: readonly Option[], fallback = "") =>
  value === undefined ? fallback : options.some((option) => option.value === value && !option.disabled) ? value : "";

/** A web handoff supplies structured source metadata; prompt text never selects an execution source. */
export function crewTaskDraftContext(scope: ChatScope, handoffId: string): string {
  if (!identifier(handoffId)) throw invalid();
  return contextKey(scope, handoffId);
}

export function seedCrewTaskDraft(scope: ChatScope, draft: CrewTaskDraft, handoffId: string): () => void {
  const key = crewTaskDraftContext(scope, handoffId),
    previous = seeds.get(key),
    seed = { id: handoffId, draft: structuredClone(draft) };
  seeds.set(key, seed);
  while (seeds.size > 128) seeds.delete(seeds.keys().next().value!);
  return () => {
    if (seeds.get(key) !== seed) return;
    if (previous) seeds.set(key, previous);
    else seeds.delete(key);
  };
}

function seededValues(seed: Seed): Record<string, string> {
  const draft = seed.draft;
  return {
    team: draft.team,
    _team: draft.team,
    _handoff: seed.id,
    mode: draft.mode,
    model: draft.model ?? "",
    effort: draft.effort ?? "",
    deviceId: draft.deviceId ?? "",
    ...(draft.autoMr === undefined ? {} : { autoMr: String(draft.autoMr) }),
    ...(draft.autoFix === undefined ? {} : { autoFix: String(draft.autoFix) }),
    ...(draft.targetBranch ? { targetBranch: draft.targetBranch } : {}),
    ...Object.fromEntries(draft.projectIds.map((id, index) => [`repository${index}`, String(id)])),
  };
}

function repositories(values: Values): number[] {
  const result: number[] = [];
  for (let index = 0; index < 32; index++) {
    const value = projectId(values[`repository${index}`]);
    if (value && !result.includes(value)) result.push(value);
  }
  return result;
}

function repositoryFields(chosen: number[], options: readonly Option[], locked: boolean, mr: boolean): Field[] {
  const ids = [...chosen.map(String), ...(chosen.length < 32 && !mr ? [""] : [])];
  return ids.map((value, index) => {
    const fixed = locked && index === 0 && !!value;
    return field(`repository${index}`, tx("Repository"), value, [
      { value: "", label: index === 0 ? tx("No repository") : tx("Add repository"), disabled: fixed },
      ...options
        .filter((option) => option.value === value || !ids.includes(option.value))
        .map((option) => ({ ...option, disabled: fixed && option.value !== value })),
      ...(value && !options.some((option) => option.value === value)
        ? [{ value, label: tx("Repository unavailable"), disabled: true }]
        : []),
    ]);
  });
}

function sourceNotice(seed?: Seed): string | undefined {
  const source = seed?.draft.source;
  if (source?.kind === "gitlab") return `${tx("GitLab issue")} #${source.issueIid}`;
  if (source?.kind === "jira") return `${tx("Jira issue")} ${source.jiraKey}`;
  if (source?.kind === "mr") return tx("Continue the selected merge request.");
}

function configuredOptions(
  data: Record<string, unknown>,
  values: Values,
  context: string,
  seed: Seed | undefined,
  allowDefault: boolean,
): AgentRouteOptions {
  const teams = rows(data.teams, 1000)
    .filter((team) => team.member === true)
    .map((team) => ({ value: text(team.name, 256), label: text(team.display_name, 256) || text(team.name, 256) }))
    .filter((team) => team.value);
  const locked = !!seed?.draft.source && seed.draft.source.kind !== "describe";
  const mr = seed?.draft.source?.kind === "mr";
  const team = selected(values.team || undefined, teams, allowDefault ? text(data.team, 256) : "");
  const sameTeam = !values._team || values._team === team;
  const chosen = sameTeam ? repositories(values) : [];
  const repositoryOptions = rows(data.repositories, 10000)
    .filter((repository) => projectId(repository.id))
    .map((repository) => ({
      value: String(repository.id),
      label: text(repository.path, 512) || text(repository.name, 256) || String(repository.id),
    }));
  if (locked)
    for (const id of seed.draft.projectIds)
      if (!repositoryOptions.some((option) => option.value === String(id)))
        repositoryOptions.push({ value: String(id), label: `${tx("Repository")} #${id}` });
  const models = rows(data.models, 1000).map((model) => ({
    value: text(model.id, 256),
    label: text(model.name, 256) || text(model.id, 256),
    disabled: model.unavailable === true,
  }));
  const devices = rows(data.devices, 1000).filter((device) => identifier(device.id));
  const deviceOptions = devices.map((device) => ({
    value: String(device.id),
    label: text(device.name, 256) || String(device.id),
  }));
  const mode = mr ? "work" : values.mode === "plan" ? "plan" : "work";
  const model = values.model === "auto" ? "" : selected(values.model, models);
  const effort = ["low", "medium", "high"].includes(values.effort ?? "") ? values.effort! : "";
  const deviceId = selected(values.deviceId, deviceOptions);
  const defaults = row(data.defaults);
  const sourceValid =
    !locked ||
    (team === seed.draft.team &&
      (seed.draft.source?.kind !== "gitlab" || chosen[0] === seed.draft.projectIds[0]) &&
      (seed.draft.source?.kind !== "jira" || chosen.length > 0));
  const ready =
    !!team &&
    devices.length > 0 &&
    sourceValid &&
    chosen.every((id) => repositoryOptions.some((option) => option.value === String(id))) &&
    (!values.model || values.model === "auto" || model === values.model) &&
    (!values.deviceId || deviceId === values.deviceId);
  const selectedDevice = devices.find((device) => device.id === deviceId);
  return {
    context,
    ready,
    values: {
      team,
      _team: team,
      ...(seed ? { _handoff: seed.id } : {}),
      mode,
      model,
      effort,
      deviceId,
      autoMr: values.autoMr ?? String(defaults.auto_mr !== false),
      autoFix: values.autoFix ?? String(defaults.auto_fix !== false),
      ...(sameTeam && values.targetBranch ? { targetBranch: values.targetBranch } : {}),
      ...Object.fromEntries(chosen.map((id, index) => [`repository${index}`, String(id)])),
    },
    fields: [
      field("team", tx("Team"), team, [
        { value: "", label: tx("Choose a team"), disabled: locked },
        ...teams.map((option) => ({ ...option, disabled: locked && option.value !== seed.draft.team })),
      ]),
      ...repositoryFields(chosen, repositoryOptions, seed?.draft.source?.kind === "gitlab" || mr, mr),
      field("mode", tx("Task type"), mode, [
        { value: "work", label: tx("Follow request") },
        { value: "plan", label: tx("Plan only"), disabled: mr },
      ]),
      field("model", tx("Model"), model, [{ value: "", label: tx("Team default") }, ...models]),
      field("effort", tx("Effort"), effort, [
        { value: "", label: tx("Default effort") },
        { value: "low", label: tx("Low") },
        { value: "medium", label: tx("Medium") },
        { value: "high", label: tx("High") },
      ]),
      field("deviceId", tx("Device"), deviceId, [{ value: "", label: tx("Automatic device") }, ...deviceOptions]),
    ],
    notice:
      seed?.draft.source?.kind === "jira" && !chosen.length
        ? tx("Choose a repository for this Jira issue.")
        : !devices.length
          ? tx("Connect a Crew device to start a task.")
          : selectedDevice?.task_outputs === false ||
              (!deviceId && devices.every((device) => device.task_outputs === false))
            ? tx("Update Crew Desktop on this device to run tasks.")
            : !sourceValid
              ? tx("Reopen this source in Crew to choose its team and repository.")
              : sourceNotice(seed),
  };
}

export function createCrewTaskRoute(
  backend: ChatBackend,
  currentScope: () => ChatScope | undefined,
): AgentExecutionRoute {
  const authority = (root: string, signal: AbortSignal) => {
    signal.throwIfAborted();
    const scope = currentScope();
    if (!scope || scope.root !== root || !backend.valid(scope)) throw denied();
    return scope;
  };
  const configure: NonNullable<AgentExecutionRoute["configure"]> = async (request) => {
    const scope = authority(request.root, request.signal),
      context = checkedContext(request.context, scope),
      seed = seeds.get(context),
      freshSeed = !!seed && request.values._handoff !== seed.id;
    const values = freshSeed ? seededValues(seed) : request.values;
    const data = row(
      await backend.request(
        scope,
        {
          kind: "taskOptions",
          ...(values.team ? { team: values.team } : {}),
          ...((!values._team || values._team === values.team) && repositories(values)[0]
            ? { projectId: repositories(values)[0] }
            : {}),
        },
        request.signal,
      ),
    );
    if (scopeKey(authority(request.root, request.signal)) !== scopeKey(scope) || seeds.get(context) !== seed)
      throw denied();
    let attempt = backend.attempt(attemptKey(scope));
    if (attempt && values.reconcileCreation === attempt.clientId) {
      backend.saveAttempt(attemptKey(scope));
      attempt = undefined;
    }
    const result = configuredOptions(data, values, context, seed, !request.context || freshSeed);
    if (missingSeed(request.context, scope, seed) || (!seed && !!values._handoff))
      return {
        ...result,
        values: { ...result.values, ...(values._handoff ? { _handoff: values._handoff } : {}) },
        ready: false,
        notice: tx("Reopen this source in Crew to restore its task options."),
      };
    if (attempt)
      return {
        ...result,
        ready: false,
        notice: uncertainCreation(),
        fields: [
          ...result.fields,
          field("reconcileCreation", tx("Previous task creation"), "", [
            { value: "", label: tx("Check Crew before sending again") },
            { value: attempt.clientId, label: tx("I checked Crew") },
          ]),
        ],
      };
    return result;
  };
  return {
    id: "coldwave.crew.task",
    providerId: CREW_AGENT,
    label: tx("Crew task"),
    conversation: { providerId: CREW_CHAT, kind: "task" },
    supportsWorktree: false,
    supportsLocalAttachments: false,
    supportsLocalChanges: false,
    configure,
    async start(request) {
      const scope = authority(request.root, request.signal),
        context = checkedContext(request.optionsContext, scope),
        seed = seeds.get(context),
        key = attemptKey(scope);
      if (request.optionsContext !== context) throw denied();
      if (backend.attempt(key)) throw new Error(uncertainCreation());
      if (request.references.some((reference) => reference.kind === "recipient"))
        throw new Error(tx("Choose the Crew task destination before sending."));
      const options = await configure({
        root: request.root,
        values: request.options ?? {},
        context: request.optionsContext,
        signal: request.signal,
      });
      if (options.context !== request.optionsContext || seeds.get(context) !== seed) throw denied();
      if (!options.ready) throw new Error(tx("Review the Crew task options before sending."));
      const prompt =
        request.text.trim() + agentContextText(request.references, request.requestId, "coldwave.crew.task");
      if (!request.text.trim() || new TextEncoder().encode(prompt).length > 16000)
        throw new Error(tx("Crew messages must contain 1 to 16000 UTF-8 bytes."));
      const values = options.values;
      const input: CrewTaskDraft = {
        team: values.team!,
        prompt,
        projectIds: repositories(values),
        mode: values.mode === "plan" ? "plan" : "work",
        ...(values.model ? { model: values.model } : {}),
        ...(values.effort ? { effort: values.effort as "low" | "medium" | "high" } : {}),
        ...(values.deviceId ? { deviceId: values.deviceId } : {}),
        autoMr: values.autoMr !== "false",
        autoFix: values.autoFix !== "false",
        ...(values.targetBranch ? { targetBranch: values.targetBranch } : {}),
        source: seed?.draft.source ?? { kind: "describe" },
      };
      authority(request.root, request.signal);
      if (backend.attempt(key)) throw new Error(uncertainCreation());
      backend.saveAttempt(key, { text: prompt, clientId: crypto.randomUUID() });
      let received = false;
      try {
        const receipt = row(await backend.request(scope, { kind: "taskCreate", input }, request.signal));
        received = true;
        if (scopeKey(authority(request.root, request.signal)) !== scopeKey(scope)) throw denied();
        if (!identifier(receipt.id)) throw invalid();
        backend.saveAttempt(key);
        if (seed && seeds.get(context) === seed) seeds.delete(context);
        return {
          providerId: CREW_CHAT,
          kind: "task",
          id: receipt.id,
          root: scope.root,
          account: scope.account,
          origin: crewOrigin(),
        };
      } catch (failure) {
        if (
          !received &&
          failure instanceof CrewChatError &&
          [400, 401, 403, 404, 409, 413, 422].includes(failure.status)
        )
          backend.saveAttempt(key);
        throw new Error(
          backend.attempt(key)
            ? uncertainCreation()
            : failure instanceof Error
              ? failure.message
              : tx("Crew returned an invalid response."),
          { cause: failure },
        );
      }
    },
  };
}
