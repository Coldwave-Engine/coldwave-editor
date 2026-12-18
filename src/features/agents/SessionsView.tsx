import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { basename, useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import { useTx } from "@/platform/i18n";
import { executeAction } from "@/platform/actions";
import { useTabs } from "@/editor/core/controller";
import { editorService } from "@/workbench/contributions";
import { useAgentConversations } from "@/workbench/agentConversations";
import { Icon, T } from "@/ui";
import { age, providerIcon, SESSION_KIND, sessionKey } from "./model";
import { importExternalSession, openTask, refreshExternalSessions, useAgents } from "./store";
import styles from "./Sessions.module.css";

const providers = ["codex", "claude", "cursor", "opencode"] as const;
const names: Record<string, string> = { codex: "Codex", claude: "Claude", cursor: "Cursor", opencode: "OpenCode" };

type SessionScope = "project" | "all";

interface SessionRow {
  key: string;
  task: string | null;
  provider: string;
  title: string;
  updatedMs: number | null | undefined;
  sessionId?: string;
  cwd: string | null;
  inProject: boolean;
  projectLabel: string | null;
}

function isInRoots(cwd: string | null | undefined, roots: ReadonlySet<string>): boolean {
  if (!cwd) return true;
  const norm = cwd.replace(/\/+$/, "");
  for (const root of roots) {
    const r = root.replace(/\/+$/, "");
    if (norm === r || norm.startsWith(r + "/") || norm.startsWith(r + "\\")) return true;
  }
  return false;
}

export function SessionsView() {
  const tx = useTx();
  const project = useProject((s) => s.project);
  const remote = useRemote((s) => s.session);
  const tasks = useAgents((s) => s.tasks);
  const registeredProviders = useAgents((s) => s.providers);
  const conversationProviders = useAgentConversations((s) => s.providers);
  const providerNames = useMemo(() => {
    const labels = new Map(Object.entries(names));
    for (const item of registeredProviders) if (item.name) labels.set(item.id, item.name);
    for (const item of conversationProviders.values()) if (item.label) labels.set(item.agentProviderId, item.label);
    return labels;
  }, [registeredProviders, conversationProviders]);
  const external = useAgents((s) => s.external);
  const discoveryError = useAgents((s) => s.externalError);
  const providerErrors = useAgents((s) => s.externalProviderErrors);
  const panes = useTabs((s) => s.panes);
  const activePane = useTabs((s) => s.activePane);
  const activeInput = panes[activePane]?.tabs.find((tab) => tab.id === panes[activePane]?.active)?.input;
  const openSessions = useMemo(
    () =>
      new Set(
        Object.values(panes).flatMap((pane) =>
          pane.tabs.filter((tab) => tab.input.kind === SESSION_KIND).map((tab) => tab.input.key),
        ),
      ),
    [panes],
  );
  const [provider, setProvider] = useState("");
  const [query, setQuery] = useState("");
  const [scopeState, setScopeState] = useState<{
    project: typeof project;
    remote: typeof remote;
    scope: SessionScope;
  } | null>(null);
  const scopeFilter = scopeState?.project === project && scopeState.remote === remote ? scopeState.scope : null;
  const visibleProviderStates = providerErrors.filter((error) => !provider || error.provider === provider);
  const unavailableProviders = visibleProviderStates.filter((error) => error.kind === "unavailable");
  const visibleProviderErrors = visibleProviderStates.filter((error) => error.kind !== "unavailable");
  const discoveryFailed = !!discoveryError || visibleProviderErrors.length > 0;
  const [loadingState, setLoading] = useState<{
    project: typeof project;
    remote: typeof remote;
    active: boolean;
  } | null>(null);
  const [operation, setOperation] = useState<{
    project: typeof project;
    remote: typeof remote;
    pending: string | null;
    error: string | null;
  } | null>(null);
  const loading =
    !!project && (loadingState?.project === project && loadingState.remote === remote ? loadingState.active : true);
  const activeOperation = operation?.project === project && operation.remote === remote ? operation : null;
  const pending = activeOperation?.pending ?? null;
  const error = activeOperation?.error ?? null;
  const revision = useRef(0);
  const scope = useRef(0);
  const load = useCallback(async () => {
    const request = ++revision.current;
    try {
      await refreshExternalSessions(true);
    } finally {
      if (request === revision.current) setLoading({ project, remote, active: false });
    }
  }, [project, remote]);
  const refresh = () => {
    setLoading({ project, remote, active: true });
    void load();
  };
  const invalidate = useCallback(() => {
    revision.current++;
    scope.current++;
  }, []);
  useEffect(() => {
    useAgents.setState({ external: [], externalError: null, externalProviderErrors: [] });
    if (project) void load();
    return invalidate;
  }, [project, remote, load, invalidate]);

  const { allRows, projectCount, otherCount } = useMemo(() => {
    if (!project) return { allRows: [] as SessionRow[], projectCount: 0, otherCount: 0 };
    const roots = new Set([project.root, ...(project.workspace?.projects ?? [])]);
    const local: SessionRow[] = [...tasks.values()]
      .filter((task) => !task.projectRoot || roots.has(task.projectRoot))
      .map((task) => ({
        key: `task:${task.id}`,
        task: task.id,
        provider: task.provider,
        title: task.title,
        updatedMs: task.updatedMs ?? task.createdMs,
        cwd: task.projectRoot ?? task.cwd,
        inProject: true,
        projectLabel: null,
      }));
    const imported: SessionRow[] = external.map((session) => {
      const cwd = session.cwd ?? null;
      const inProject = isInRoots(cwd, roots);
      return {
        key: `${session.provider}:${session.sessionId}`,
        task: null,
        provider: session.provider,
        title: session.title,
        updatedMs: session.updatedMs,
        sessionId: session.sessionId,
        cwd,
        inProject,
        projectLabel: !inProject && cwd ? basename(cwd.replace(/\/+$/, "")) : null,
      };
    });
    const combined = [...local, ...imported].sort((a, b) => (b.updatedMs ?? 0) - (a.updatedMs ?? 0));
    const inProj = combined.filter((r) => r.inProject).length;
    return { allRows: combined, projectCount: inProj, otherCount: combined.length - inProj };
  }, [tasks, external, project]);

  // The four known providers, then any other that a found session or a failure names.
  const visibleProviders = useMemo(() => {
    const found = [...external.map((session) => session.provider), ...providerErrors.map((error) => error.provider)];
    return [...new Set<string>([...providers, ...found.filter(Boolean)])];
  }, [external, providerErrors]);
  const providerName = (id: string) => providerNames.get(id) ?? id;

  const autoFallbackToAll = scopeFilter === null && !loading && projectCount === 0 && otherCount > 0;
  const effectiveScope: SessionScope = scopeFilter ?? (autoFallbackToAll ? "all" : "project");

  const rows = useMemo(() => {
    const search = query.toLowerCase().trim();
    return allRows.filter(
      (row) =>
        (effectiveScope === "all" || row.inProject) &&
        (!provider || row.provider === provider) &&
        `${row.title} ${row.provider} ${row.projectLabel ?? ""}`.toLowerCase().includes(search),
    );
  }, [allRows, effectiveScope, provider, query]);

  async function resume(row: SessionRow) {
    const request = scope.current;
    setOperation({ project, remote, pending: row.key, error: null });
    try {
      if (!row.inProject && row.cwd) {
        await executeAction("file.openProjectPath", row.cwd);
      } else if (row.task) {
        const key = sessionKey(row.task);
        const existing = Object.values(useTabs.getState().panes)
          .flatMap((pane) => pane.tabs)
          .find((tab) => tab.input.kind === SESSION_KIND && tab.input.key === key);
        if (existing) await editorService().openInput(existing.input, { focus: true });
        else openTask(row.task);
      } else if (row.sessionId) {
        await importExternalSession(row.provider, row.sessionId);
      }
      if (request === scope.current) setOperation(null);
    } catch (e) {
      if (request === scope.current)
        setOperation({ project, remote, pending: null, error: e instanceof Error ? e.message : String(e) });
    }
  }

  return (
    <section className={styles.view} aria-label={tx("Sessions")}>
      <div className={styles.controls}>
        <div className={styles.searchRow}>
          <input
            type="search"
            aria-label={tx("Search sessions")}
            placeholder={tx("Search sessions")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button
            type="button"
            aria-label={tx("Refresh sessions")}
            title={tx("Refresh sessions")}
            disabled={loading || !project}
            onClick={() => void refresh()}
          >
            <Icon name="refresh" size={14} />
          </button>
        </div>
        <div className={styles.filters} role="group" aria-label={tx("Session provider")}>
          {["", ...visibleProviders].map((id) => (
            <button type="button" key={id} aria-pressed={provider === id} onClick={() => setProvider(id)}>
              {id ? providerName(id) : <T>All</T>}
            </button>
          ))}
        </div>
        <div className={styles.scopeRow}>
          <p className={styles.hint}>
            {autoFallbackToAll ? (
              <T>No sessions in this project — showing other projects</T>
            ) : effectiveScope === "all" ? (
              <T>Sessions across all projects</T>
            ) : (
              <T>Sessions for this project</T>
            )}
          </p>
          {(otherCount > 0 || scopeFilter !== null) && (
            <div className={styles.scopeToggle} role="group" aria-label={tx("Session scope")}>
              <button
                type="button"
                aria-pressed={effectiveScope === "project"}
                onClick={() => setScopeState({ project, remote, scope: "project" })}
              >
                <T>This project</T>
              </button>
              <button
                type="button"
                aria-pressed={effectiveScope === "all"}
                onClick={() => setScopeState({ project, remote, scope: "all" })}
              >
                <T>All projects</T>
              </button>
            </div>
          )}
        </div>
      </div>
      {(error || discoveryFailed) && (
        <div className={styles.error}>
          {(error || discoveryError) && <p role="alert">{error || discoveryError}</p>}
          {visibleProviderErrors.map((failure) => (
            <p role="alert" key={failure.provider}>
              {providerName(failure.provider)}: {failure.message}
            </p>
          ))}
          {discoveryFailed && (
            <button type="button" disabled={loading || !project} onClick={() => void refresh()}>
              <T>Retry</T>
            </button>
          )}
        </div>
      )}
      <div className={styles.list} aria-busy={loading}>
        {!project && (
          <p role="status">
            <T>Open a project to find sessions.</T>
          </p>
        )}
        {loading && (
          <p role="status">
            <T>Finding sessions…</T>
          </p>
        )}
        {project && !loading && !discoveryFailed && !(provider && unavailableProviders.length) && rows.length === 0 && (
          <p role="status">
            <T>No matching sessions</T>
          </p>
        )}
        {rows.map((row) => {
          const key = row.task ? sessionKey(row.task) : null;
          const viewing = key !== null && activeInput?.kind === SESSION_KIND && activeInput.key === key;
          const alreadyOpen = key !== null && openSessions.has(key);
          const action = !row.inProject
            ? "Open project"
            : key === null
              ? "Continue here"
              : alreadyOpen
                ? "View"
                : "Open chat";
          return (
            <article key={row.key} className={styles.row}>
              <Icon name={providerIcon(row.provider)} size={16} />
              <div className={styles.details}>
                <span className={styles.title} title={row.cwd ? `${row.title}\n${row.cwd}` : row.title}>
                  {row.title}
                </span>
                <span className={styles.meta}>
                  {providerNames.get(row.provider) ?? row.provider}
                  {row.projectLabel && (
                    <>
                      <span aria-hidden="true"> · </span>
                      <span className={styles.projectBadge} title={row.cwd ?? undefined}>
                        {row.projectLabel}
                      </span>
                    </>
                  )}
                  {alreadyOpen && !viewing && (
                    <>
                      <span aria-hidden="true"> · </span>
                      <span>
                        <T>Already open</T>
                      </span>
                    </>
                  )}
                  {row.updatedMs != null && row.updatedMs > 0 && (
                    <>
                      <span aria-hidden="true"> · </span>
                      {age(row.updatedMs)}
                    </>
                  )}
                </span>
              </div>
              {viewing ? (
                <span className={styles.viewing} role="status" aria-label={tx("Viewing") + ": " + row.title}>
                  <T>Viewing</T>
                </span>
              ) : (
                <button
                  type="button"
                  disabled={pending !== null}
                  onClick={() => void resume(row)}
                  aria-label={tx(action) + ": " + row.title}
                >
                  {pending === row.key ? <T>Opening…</T> : tx(action)}
                </button>
              )}
            </article>
          );
        })}
      </div>
      <footer className={styles.footer}>
        {unavailableProviders.length > 0 && (
          <details className={styles.availability} open={!!provider} key={provider}>
            <summary>
              <T>Unavailable providers</T>: {unavailableProviders.map((item) => providerName(item.provider)).join(", ")}
            </summary>
            {unavailableProviders.map((item) => (
              <p key={item.provider}>
                {providerName(item.provider)}: {item.message}
              </p>
            ))}
          </details>
        )}
        <T>
          Stop work in the original app before continuing here. Continue here loads the saved conversation without
          sending a message.
        </T>
        <p>
          <T>
            Cursor and OpenCode show sessions exposed by the installed provider when it supports listing and resume.
            Desktop app chats may not be included.
          </T>
        </p>
      </footer>
    </section>
  );
}
