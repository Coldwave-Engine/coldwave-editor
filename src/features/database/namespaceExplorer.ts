import { useEffect, useRef, useState } from "react";
import {
  call,
  commands,
  isCancelled,
  nextRequestId,
  type DataSource,
  type DbNamespace,
  type RequestId,
} from "@/platform/ipc";
import { useProject } from "@/platform/project";
import { useDatabase, withConnection } from "./store";
import type { DbNode } from "./nodes";

type Entry = { items?: DbNamespace[]; loading: boolean; error?: string };
const sourceKey = (source: DataSource) => JSON.stringify(source);

export function namespaceChildren(id: string, items: DbNamespace[], prefix: string[] = []): DbNode[] {
  const children = new Map<string, DbNode>();
  for (const namespace of items) {
    if (namespace.path.length <= prefix.length || !prefix.every((part, index) => namespace.path[index] === part))
      continue;
    const path = namespace.path.slice(0, prefix.length + 1);
    const key = JSON.stringify([id, "namespace", path]);
    const leaf = path.length === namespace.path.length ? namespace : undefined;
    if (!children.has(key) || leaf)
      children.set(key, { kind: "namespace", key, id, path, name: leaf?.name || path.at(-1)!, namespace: leaf });
  }
  return [...children.values()].sort((a, b) =>
    (a.kind === "namespace" ? a.name : "").localeCompare(b.kind === "namespace" ? b.name : ""),
  );
}

/** Metadata is loaded only by explicit expansion/refresh, never by mounting a rail. */
export function useNamespaceExplorer() {
  const project = useProject((s) => s.project);
  const sources = useDatabase((s) => s.sources);
  const scope = JSON.stringify([project?.root, sources]);
  type Entries = Record<string, Entry>;
  const [cache, setCache] = useState<{ scope: string; entries: Entries }>({ scope, entries: {} });
  const entries = cache.scope === scope ? cache.entries : {};
  const setEntries = (update: Entries | ((old: Entries) => Entries)) =>
    setCache((old) => ({
      scope,
      entries: typeof update === "function" ? update(old.scope === scope ? old.entries : {}) : update,
    }));
  const pending = useRef(new Map<string, { request: RequestId; source: string; root: string | undefined }>());
  const mounted = useRef(true);
  const cancel = (id: string) => {
    const old = pending.current.get(id);
    pending.current.delete(id);
    if (old) void commands.cancelRequest(old.request);
  };
  useEffect(() => {
    const active = pending.current;
    mounted.current = true;
    return () => {
      mounted.current = false;
      for (const { request } of active.values()) void commands.cancelRequest(request);
      active.clear();
    };
  }, []);
  useEffect(() => {
    for (const [id, request] of pending.current) {
      const source = sources.find((value) => value.id === id);
      if (request.root !== project?.root || !source || sourceKey(source) !== request.source) cancel(id);
    }
    // A restored expansion must not reconnect a hidden or newly mounted source.
    useDatabase.setState((state) => ({
      treeExpanded: new Set(
        [...state.treeExpanded].filter(
          (key) =>
            !sources.some(
              (source) => source.id === key && (source.driver === "redis" || source.driver === "couchbase"),
            ),
        ),
      ),
    }));
  }, [project?.root, sources]);
  const load = async (source: DataSource) => {
    const id = source.id ?? "";
    cancel(id);
    const request = nextRequestId();
    const context = { request, source: sourceKey(source), root: project?.root };
    pending.current.set(id, context);
    const current = () =>
      mounted.current &&
      pending.current.get(id) === context &&
      useProject.getState().project?.root === context.root &&
      sourceKey(useDatabase.getState().sources.find((value) => value.id === id) ?? {}) === context.source;
    setEntries((old) => ({ ...old, [id]: { items: old[id]?.items, loading: true } }));
    try {
      const items = await withConnection(id, () => {
        if (!current()) throw new Error("Request superseded");
        return call(commands.dbNamespaces(request, id));
      });
      if (current()) setEntries((old) => ({ ...old, [id]: { items, loading: false } }));
    } catch (error) {
      if (current() && !isCancelled(error))
        setEntries((old) => ({
          ...old,
          [id]: {
            items: old[id]?.items,
            loading: false,
            error: error instanceof Error ? error.message : String(error),
          },
        }));
    } finally {
      if (pending.current.get(id) === context) pending.current.delete(id);
    }
  };
  return { entries, load, cancel };
}
