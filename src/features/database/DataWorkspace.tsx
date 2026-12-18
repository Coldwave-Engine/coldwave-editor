import { useEffect, useState } from "react";
import { executeAction } from "@/platform/actions";
import { call, commands, type DbDriverCapabilities } from "@/platform/ipc";
import { useProject } from "@/platform/project";
import { useRemote } from "@/platform/remote";
import { databaseScopeKey } from "./scope";
import { tx } from "@/platform/i18n";
import { Button, EmptyState, Icon, IconButton, T } from "@/ui";
import type { EditorInput } from "@/workbench/contributions";
import { DatabaseView } from "./DatabaseView";
import { DataBrowser } from "./DataBrowser";
import { loadSources, openConsole, openSourceDialog, useDatabase } from "./store";
import { useLoadSources } from "./useLoadSources";
import { openWorkspace, type DataWorkspaceRef } from "./workspaceInput";
import { vendorOf } from "./vendors";
import { splitTarget } from "./model";
import styles from "./DataWorkspace.module.css";

export function DataWorkspaceRail() {
  return (
    <div className={styles.rail}>
      <DatabaseView compact onOpenSource={(id) => void openWorkspace(id)} />
      <div className={styles.railFooter}>
        <span>
          <T>Double-click a source to open it</T>
        </span>
        <IconButton size="small" icon="layout" title="Source overview" onClick={() => void openWorkspace()} />
      </div>
    </div>
  );
}

export function DataWorkspace({ input }: { input: EditorInput }) {
  const ref = input.data as DataWorkspaceRef;
  const project = useProject((s) => s.project);
  const opening = useProject((s) => s.opening);
  const remote = useRemote((s) => s.session);
  const root = project?.root;
  const scope = databaseScopeKey(project, remote);
  const current = ref.scope ? ref.scope === scope : !remote && ref.root === root;
  const sources = useDatabase((s) => s.sources);
  const loaded = useDatabase((s) => s.loaded);
  const sourcesError = useDatabase((s) => s.sourcesError);
  const connected = useDatabase((s) => s.connected);
  const isConnected = (id: string | null | undefined) => [...connected].some((target) => splitTarget(target).id === id);
  const source = sources.find((s) => s.id === ref.sourceId);
  const scopeRevision = useLoadSources(current);
  const [attempt, setAttempt] = useState(0);
  const capabilityKey = JSON.stringify([
    source?.id,
    source?.driver,
    project?.sessionId,
    scope,
    ref.scope,
    scopeRevision,
    attempt,
  ]);
  const [capabilityResult, setCapabilityResult] = useState<{
    key: string;
    value: DbDriverCapabilities | null;
    error: string | null;
  } | null>(null);
  const capabilities = capabilityResult?.key === capabilityKey ? capabilityResult.value : null;
  const error = capabilityResult?.key === capabilityKey ? capabilityResult.error : null;
  useEffect(() => {
    let live = true;
    if (source?.id && current && !opening)
      void call(commands.dbCapabilities(source.id)).then(
        (value) => {
          if (live) setCapabilityResult({ key: capabilityKey, value, error: null });
        },
        (e: unknown) => {
          if (live) setCapabilityResult({ key: capabilityKey, value: null, error: String(e) });
        },
      );
    return () => {
      live = false;
    };
  }, [source?.id, current, opening, capabilityKey]);
  if (!current) return <EmptyState title="Open this workspace in its original project" />;
  if (sourcesError)
    return (
      <EmptyState title="Cannot read data sources">
        <p role="alert">{sourcesError}</p>
        <p>
          <T>Your source settings are retained. Retry loading, or reconnect to the remote workspace.</T>
        </p>
        <Button onClick={() => void loadSources()}>
          <T>Retry</T>
        </Button>
      </EmptyState>
    );
  if (!ref.sourceId)
    return (
      <div className={styles.workspace}>
        <div className={styles.welcome}>
          <div className={styles.welcomeTitle}>
            <h2>
              <T>Ledger</T>
            </h2>
            {sources.length > 0 && (
              <Button size="small" onClick={() => openSourceDialog(null)}>
                <T>New Data Source…</T>
              </Button>
            )}
          </div>
          <p>
            <T>Choose a source to browse data or open its query console. Connections start only when requested.</T>
          </p>
          {!loaded ? (
            <div className={styles.skeleton} role="status" aria-label={tx("Loading data sources…")} />
          ) : !sources.length ? (
            <div className={styles.getStarted}>
              <Icon name="toolwindow-database" size={24} />
              <strong>
                <T>Add your first data source</T>
              </strong>
              <p>
                <T>PostgreSQL and ClickHouse consoles, Redis keys, and Couchbase documents in one workspace.</T>
              </p>
              <Button size="small" onClick={() => openSourceDialog(null)}>
                <T>New Data Source…</T>
              </Button>
            </div>
          ) : (
            <div className={styles.sources}>
              {sources.map((s) => (
                <button key={s.id} className={styles.source} onClick={() => void openWorkspace(s.id ?? null)}>
                  <Icon name={vendorOf(s).icon} />
                  <span className={styles.sourceIdentity}>
                    <strong>{s.name}</strong>
                    <small>
                      {vendorOf(s).label}
                      {s.database ? ` · ${s.database}` : ""}
                    </small>
                  </span>
                  <span className={styles.connectionState} data-connected={isConnected(s.id) || undefined}>
                    <span className={styles.statusDot} />
                    <T>{isConnected(s.id) ? "Connected" : "Not connected"}</T>
                  </span>
                  <Icon name="chevron-right" size={12} />
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  if (!source)
    return loaded ? (
      <EmptyState title="Data source is no longer available" />
    ) : (
      <div className={styles.skeleton} role="status" aria-label={tx("Loading data sources…")} />
    );
  return (
    <div className={styles.workspace}>
      <header className={styles.header}>
        <Icon name={vendorOf(source).icon} />
        <span className={styles.headerIdentity}>
          <strong title={source.name}>{source.name}</strong>
          <span className={styles.muted}>{vendorOf(source).label}</span>
        </span>
        <span className={styles.connectionState} data-connected={isConnected(source.id) || undefined}>
          <span className={styles.statusDot} />
          <T>{isConnected(source.id) ? "Connected" : "Not connected"}</T>
        </span>
        <span className={styles.grow} />
        {capabilities?.queryLanguage === "sqlpp" && (
          <Button size="small" onClick={() => void openConsole(source.id ?? "")}>
            <T>SQL++ Console</T>
          </Button>
        )}
        <IconButton icon="settings" title="Data Source Properties" onClick={() => openSourceDialog(source)} />
      </header>
      {error ? (
        <div className={styles.notice} role="alert">
          {error}
          <Button size="small" onClick={() => setAttempt((n) => n + 1)}>
            <T>Retry</T>
          </Button>
        </div>
      ) : !capabilities ? (
        <div className={styles.skeleton} role="status" aria-label={tx("Loading Ledger")} />
      ) : capabilities.keyBrowser || capabilities.documentBrowser ? (
        <DataBrowser
          key={JSON.stringify([source, ref.namespace])}
          source={source}
          capabilities={capabilities}
          initialNamespace={ref.namespace}
        />
      ) : (
        <div className={styles.welcome}>
          <h2>
            <T>Query and explore</T>
          </h2>
          <p>
            <T>
              Use the source explorer for schemas and tables. Each console keeps its query history and opens results in
              the native data grid.
            </T>
          </p>
          <div className={styles.actions}>
            <Button onClick={() => void openConsole(source.id ?? "")}>
              <Icon name="db-console" />
              <T>Open Query Console</T>
            </Button>
            <Button
              onClick={() => {
                useDatabase.setState({ selectedSource: source.id ?? null });
                void executeAction("db.showToolWindow");
              }}
            >
              <Icon name="db-schema" />
              <T>Browse Schemas</T>
            </Button>
          </div>
          <dl className={styles.facts}>
            <dt>
              <T>Query language</T>
            </dt>
            <dd>{capabilities.queryLanguage === "googlesql" ? "GoogleSQL" : "SQL"}</dd>
            <dt>
              <T>Transactions</T>
            </dt>
            <dd>
              <T>{capabilities.transactions ? "Supported" : "Not supported"}</T>
            </dd>
            <dt>
              <T>Row editing</T>
            </dt>
            <dd>
              <T>{capabilities.rowEditing && !source.readOnly ? "Available for editable tables" : "Read-only"}</T>
            </dd>
            <dt>
              <T>Explain Plan</T>
            </dt>
            <dd>
              <T>{capabilities.explain ? "Supported" : "Not supported"}</T>
            </dd>
          </dl>
        </div>
      )}
    </div>
  );
}
