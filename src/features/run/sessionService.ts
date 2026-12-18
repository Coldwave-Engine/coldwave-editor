import { tx } from "@/platform/i18n";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import { withRunTarget } from "@/platform/runTargetSelection";
import type { RunConfig, RunId } from "@/bindings";
import { provideRunSessions, type RunSessionHandle, type RunSessionService } from "@/workbench/runSessions";
import { loadConfigs, startRun, stopSession, useRun, type RunSession } from "./store";

function handle(session: RunSession): RunSessionHandle | undefined {
  if (session.runId === null) return undefined;
  return {
    sessionId: session.id,
    runId: session.runId,
    configId: session.config.id,
    name: session.config.name,
    status: session.status,
    exitCode: session.exitCode,
    ...(session.httpPort === undefined ? {} : { httpPort: session.httpPort }),
  };
}

function current(runId: RunId): RunSessionHandle | undefined {
  const session = useRun.getState().sessions.find((s) => s.runId === runId);
  return session ? handle(session) : undefined;
}

function launchParams(value: Readonly<Record<string, string>> | undefined): Record<string, string> | undefined {
  if (!value) return undefined;
  const entries = Object.entries(value);
  if (
    entries.length > 16 ||
    entries.some(([key, text]) => !key || key.length > 160 || typeof text !== "string" || text.length > 512)
  )
    throw new Error(tx("Invalid run launch context"));
  return Object.fromEntries(entries);
}

export const runSessionService: RunSessionService = {
  async configurations() {
    if (!useRun.getState().loaded) await loadConfigs();
    return useRun
      .getState()
      .configs.filter((config) => config.kind !== "compound")
      .map((config) => ({ id: config.id, name: config.name, local: !withRunTarget(config).target }));
  },
  async start(configId, options) {
    const project = useProject.getState().project;
    if (!project) throw new Error(tx("Context requires an open project"));
    const remote = useRemote.getState().session;
    const checkContext = () => {
      if (useProject.getState().project !== project || useRemote.getState().session !== remote)
        throw new Error(tx("Project changed"));
    };
    const requireLocal = options?.requireLocal ?? false;
    const context = launchParams(options?.launchParams);
    if (!useRun.getState().loaded) await loadConfigs();
    checkContext();
    const config = useRun.getState().configs.find((entry) => entry.id === configId);
    if (!config || config.kind === "compound") throw new Error(tx("Run configuration is unavailable"));
    let launchError: Error | undefined;
    const checkLaunchContext = (launch: RunConfig = config) => {
      checkContext();
      if (requireLocal && (remote || withRunTarget(launch).target)) {
        launchError = new Error(tx("Run configuration must be local"));
        throw launchError;
      }
    };
    checkLaunchContext();
    const session = await startRun(config, undefined, undefined, {
      show: false,
      contextParams: context,
      checkContext: checkLaunchContext,
    });
    if (launchError) throw launchError;
    checkLaunchContext();
    const result = session ? handle(session) : undefined;
    if (!result) throw new Error(tx("Run configuration did not start a process"));
    return result;
  },
  list: () =>
    useRun.getState().sessions.flatMap((session) => {
      const value = handle(session);
      return value ? [value] : [];
    }),
  get: current,
  subscribe(runId, listener) {
    const project = useProject.getState().project;
    listener(current(runId));
    let last = JSON.stringify(current(runId));
    const notify = () => {
      const value = useProject.getState().project === project ? current(runId) : undefined;
      const next = JSON.stringify(value);
      if (next !== last) {
        last = next;
        listener(value);
      }
    };
    const offRun = useRun.subscribe(notify);
    const offProject = useProject.subscribe(notify);
    return () => {
      offRun();
      offProject();
    };
  },
  async stop(runId) {
    const session = useRun.getState().sessions.find((entry) => entry.runId === runId);
    if (!session) throw new Error(tx("Run session is no longer available"));
    await stopSession(session.id);
  },
};

export function registerRunSessionService(): () => void {
  return provideRunSessions(runSessionService);
}
