import { useMemo, useState } from "react";
import type { AgentProvider, AgentTask } from "@/bindings";
import { useTx } from "@/platform/i18n";
import { useLocalMachineLabel } from "@/platform/platformInfo";
import { basename, useProject } from "@/platform/project";
import {
  agentExecutionRouteAvailable,
  useAgentContext,
  type AgentExecutionRoute,
  type AgentRouteOptions,
} from "@/workbench/agentContext";
import { IconButton, Select } from "@/ui";
import { isCrewCoordinatorProvider } from "./providerPolicy";
import { openTaskWithComposerContext } from "./composerDestination";
import { composerExecutionRoute, useAgents } from "./store";
import styles from "./Home.module.css";

export function useComposerRoutes() {
  const registered = useAgentContext((state) => state.routes);
  return useMemo(
    () => new Map([...registered].filter(([, route]) => !!route.start || !isCrewCoordinatorProvider(route.providerId))),
    [registered],
  );
}

export function ComposerContextControls({
  routes,
  providers,
  routeId,
  projectRoot,
  projectName,
  projects,
  onRoute,
  onProject,
  disabled = false,
}: {
  routes: ReadonlyMap<string, AgentExecutionRoute>;
  providers: readonly AgentProvider[];
  routeId: string;
  projectRoot: string;
  projectName?: string;
  projects: readonly string[];
  onRoute: (value: string) => void;
  onProject: (value: string) => void;
  disabled?: boolean;
}) {
  const tx = useTx();
  const localMachine = useLocalMachineLabel();
  return (
    <>
      <Select
        variant="ghost"
        aria-label={tx("Execution route")}
        value={routeId}
        disabled={disabled}
        options={[
          { value: "__local__", label: localMachine },
          ...(!routes.has("coldwave.crew.member")
            ? [{ value: "__crew__", label: tx("Local Crew"), detail: tx("Not configured"), disabled: true }]
            : []),
          ...[...routes.values()].map((route) => ({
            value: route.id,
            label: route.label,
            detail: route.description,
            disabled: !agentExecutionRouteAvailable(route, providers),
          })),
        ]}
        onChange={onRoute}
      />
      {projectRoot ? (
        <Select
          variant="ghost"
          aria-label={tx("Project")}
          className={styles.projectPicker}
          value={projectRoot}
          disabled={disabled}
          options={(projects.length ? projects : [projectRoot]).map((path) => ({
            value: path,
            label: path === projectRoot && projectName ? projectName : basename(path),
            verbatim: true,
            detail: path,
          }))}
          onChange={onProject}
        />
      ) : (
        <span className={styles.project} title={projectRoot}>
          {projectName ?? basename(projectRoot)}
        </span>
      )}
    </>
  );
}

export function ComposerRouteControls({
  options,
  description,
  loading,
  disabled,
  error,
  onChange,
  onReload,
}: {
  options?: AgentRouteOptions;
  description?: string;
  loading: boolean;
  disabled: boolean;
  error?: string;
  onChange: (id: string, value: string) => void;
  onReload: () => void;
}) {
  const tx = useTx();
  return (
    <>
      <div className={styles.routeOptions} aria-busy={loading || undefined}>
        {options?.fields.map((field) => (
          <Select
            key={field.id}
            variant="ghost"
            className={styles.routeOptionPicker}
            aria-label={field.label}
            value={field.value}
            options={field.options}
            disabled={disabled || loading}
            onChange={(value) => onChange(field.id, value)}
          />
        ))}
        <IconButton
          icon="refresh"
          title="Reload task options"
          className={styles.routeReload}
          disabled={disabled || loading}
          onClick={onReload}
        />
      </div>
      {loading && (
        <span className={styles.routeNotice} role="status">
          {tx("Loading task options…")}
        </span>
      )}
      {!loading && (options?.notice || description) && (
        <div className={styles.routeSummary} role="status">
          {options?.notice && <span>{options.notice}</span>}
          {description && <IconButton icon="info" title={description} data-tooltip-focus="" />}
        </div>
      )}
      {error && (
        <span className={styles.routeNotice + " " + styles.warning} role="alert">
          {error}
        </span>
      )}
    </>
  );
}

export function SessionComposerContext({ task }: { task: AgentTask }) {
  const tx = useTx();
  const project = useProject((state) => state.project);
  const routes = useComposerRoutes();
  const providers = useAgents((state) => state.providers);
  const routeId = composerExecutionRoute(task.id) ?? "__local__";
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const root = task.projectRoot ?? task.cwd;
  const members = project?.workspace?.projects ?? (project ? [project.root] : []);
  const projects = [...new Set([root, ...members])];
  const change = (route: string, destination: string) => {
    if (pending) return;
    setPending(true);
    setError(undefined);
    void openTaskWithComposerContext(task.id, route, destination)
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)))
      .finally(() => setPending(false));
  };
  return (
    <>
      <div className={styles.where}>
        <ComposerContextControls
          routes={routes}
          providers={providers}
          routeId={routeId}
          projectRoot={root}
          projectName={root === project?.root ? project.name : basename(root)}
          projects={projects}
          disabled={pending}
          onRoute={(route) => {
            if (route !== routeId) change(route, members.includes(root) ? root : (members[0] ?? root));
          }}
          onProject={(destination) => {
            if (destination !== root) change("__local__", destination);
          }}
        />
        <span className={styles.note}>{tx("Changing destination opens a new task; this chat stays here.")}</span>
      </div>
      {error && (
        <p className={styles.warning} role="alert">
          {error}
        </p>
      )}
    </>
  );
}
