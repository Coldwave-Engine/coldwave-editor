import { useEffect, useMemo, useRef, useState } from "react";
import {
  call,
  commands,
  isCancelled,
  IpcError,
  nextRequestId,
  type DataSource,
  type DbBrowsePage,
  type DbDriverCapabilities,
  type DbItemDetail,
  type DbItemSummary,
  type DbNamespace,
  type RequestId,
} from "@/platform/ipc";
import { tx } from "@/platform/i18n";
import { Button, EmptyState, IconButton, Input, Select, T } from "@/ui";
import { DataValuePreview } from "./DataValuePreview";
import { withConnection } from "./store";
import styles from "./DataWorkspace.module.css";

const PAGE_SIZES = [25, 50, 100, 200];
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const itemName = (item: { name: string }) => item.name || tx("(empty key)");
const namespaceKey = (namespace: DbNamespace) => JSON.stringify(namespace.path);
const invalidCursor = (error: unknown) =>
  error instanceof IpcError &&
  error.kind === "invalidInput" &&
  /^(Invalid (Redis|Couchbase) page cursor|Redis page cursor expired or belongs to another view; restart browsing|Couchbase page cursor belongs to a different connection, collection or filter)$/.test(
    error.message,
  );

/** Opaque cursors are server-owned. An empty page can still have a continuation. */
export function DataBrowser({
  source,
  capabilities,
  initialNamespace,
}: {
  source: DataSource;
  capabilities: DbDriverCapabilities;
  initialNamespace?: DbNamespace;
}) {
  const id = source.id ?? "";
  const [namespaces, setNamespaces] = useState<DbNamespace[]>(initialNamespace ? [initialNamespace] : []);
  const [namespace, setNamespace] = useState<DbNamespace | null>(initialNamespace ?? null);
  const [pageSize, setPageSize] = useState(50);
  const [prefix, setPrefix] = useState("");
  const [appliedPrefix, setAppliedPrefix] = useState("");
  const [page, setPage] = useState<DbBrowsePage | null>(null);
  const [cursors, setCursors] = useState<Array<string | null>>([null]);
  const [pageIndex, setPageIndex] = useState(0);
  const [sort, setSort] = useState<"ascending" | "descending">("ascending");
  const [selected, setSelected] = useState<DbItemSummary | null>(null);
  const [detail, setDetail] = useState<DbItemDetail | null>(null);
  const [detailCursors, setDetailCursors] = useState<Array<string | null>>([null]);
  const [detailIndex, setDetailIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [restartPage, setRestartPage] = useState(false);
  const [restartValue, setRestartValue] = useState(false);
  const requests = useRef<{ list: RequestId | null; detail: RequestId | null; mounted: boolean }>({
    list: null,
    detail: null,
    mounted: true,
  });
  const cancel = (kind: "list" | "detail") => {
    const request = requests.current[kind];
    requests.current[kind] = null;
    if (request !== null) void commands.cancelRequest(request).catch(() => {});
    if (kind === "list") setBusy(false);
    else setReading(false);
  };
  const begin = (kind: "list" | "detail") => {
    cancel(kind);
    const request = nextRequestId();
    requests.current[kind] = request;
    if (kind === "list") {
      setBusy(true);
      setError(null);
    } else {
      setReading(true);
      setReadError(null);
    }
    return request;
  };
  const current = (kind: "list" | "detail", request: RequestId) =>
    requests.current.mounted && requests.current[kind] === request;
  useEffect(() => {
    requests.current.mounted = true;
    const pending = requests.current;
    return () => {
      pending.mounted = false;
      for (const kind of ["list", "detail"] as const) {
        if (pending[kind] !== null) void commands.cancelRequest(pending[kind]!).catch(() => {});
        pending[kind] = null;
      }
    };
  }, []);

  async function browse(
    target: DbNamespace,
    cursor: string | null,
    index: number,
    filter: string,
    history: Array<string | null>,
    request = begin("list"),
    size = pageSize,
  ) {
    try {
      const result = await withConnection(id, () => {
        if (!current("list", request)) throw new Error("Request superseded");
        return call(commands.dbBrowse(request, id, target.path, cursor, size, filter));
      });
      if (!current("list", request)) return;
      setPage(result);
      setRestartPage(false);
      setPageSize(size);
      setNamespace(target);
      setPageIndex(index);
      setCursors(history);
      setAppliedPrefix(filter);
      const retain =
        !restartPage &&
        selected &&
        namespace &&
        namespaceKey(namespace) === namespaceKey(target) &&
        index === pageIndex &&
        size === pageSize &&
        filter === appliedPrefix &&
        result.items.some((item) => item.id === selected.id);
      if (retain)
        void read(
          selected,
          restartValue ? null : (detailCursors[detailIndex] ?? null),
          restartValue ? 0 : detailIndex,
          restartValue ? [null] : detailCursors,
        );
      else {
        cancel("detail");
        setSelected(null);
        setDetail(null);
        setReadError(null);
        setDetailIndex(0);
        setDetailCursors([null]);
      }
    } catch (e) {
      if (current("list", request) && !isCancelled(e)) {
        setError(message(e));
        if (cursor !== null && invalidCursor(e)) {
          setRestartPage(true);
          setRestartValue(true);
          cancel("detail");
        }
      }
    } finally {
      if (current("list", request)) {
        requests.current.list = null;
        setBusy(false);
      }
    }
  }
  async function discover(refresh = false) {
    const request = begin("list");
    try {
      const result = await withConnection(id, () => {
        if (!current("list", request)) throw new Error("Request superseded");
        return call(commands.dbNamespaces(request, id));
      });
      if (!current("list", request)) return;
      setNamespaces(result);
      const matched = result.find((n) => namespace && namespaceKey(n) === namespaceKey(namespace));
      if (initialNamespace && !matched) throw new Error(tx("Selected namespace is no longer available"));
      const target = matched ?? result[0];
      if (target) {
        const same = refresh && !restartPage && namespace && namespaceKey(namespace) === namespaceKey(target);
        await browse(
          target,
          same ? (cursors[pageIndex] ?? null) : null,
          same ? pageIndex : 0,
          refresh ? appliedPrefix : prefix,
          same ? cursors : [null],
          request,
        );
      } else {
        cancel("detail");
        setReadError(null);
        setDetailIndex(0);
        setDetailCursors([null]);
        setCursors([null]);
        setPageIndex(0);
        setNamespace(null);
        setPage({ items: [], nextCursor: null, mayRepeat: false });
        setSelected(null);
        setDetail(null);
      }
    } catch (e) {
      if (current("list", request) && !isCancelled(e)) setError(message(e));
    } finally {
      if (current("list", request)) {
        requests.current.list = null;
        setBusy(false);
      }
    }
  }
  async function read(
    item: DbItemSummary,
    cursor: string | null = null,
    index = 0,
    history: Array<string | null> = [null],
  ) {
    if (!namespace) return;
    const request = begin("detail");
    if (selected?.id !== item.id) {
      setDetail(null);
      setDetailIndex(0);
      setDetailCursors([null]);
      setRestartValue(false);
    }
    setSelected(item);
    try {
      const result = await withConnection(id, () => {
        if (!current("detail", request)) throw new Error("Request superseded");
        return call(commands.dbReadItem(request, id, namespace.path, item.id, cursor, pageSize));
      });
      if (!current("detail", request)) return;
      setDetail(result);
      setRestartValue(false);
      setDetailIndex(index);
      setDetailCursors(history);
    } catch (e) {
      if (current("detail", request) && !isCancelled(e)) {
        setReadError(message(e));
        if (cursor !== null && invalidCursor(e)) setRestartValue(true);
      }
    } finally {
      if (current("detail", request)) {
        requests.current.detail = null;
        setReading(false);
      }
    }
  }
  const items = useMemo(
    () => [...(page?.items ?? [])].sort((a, b) => (sort === "ascending" ? 1 : -1) * a.name.localeCompare(b.name)),
    [page, sort],
  );
  const refresh = () => void discover(true);
  return (
    <div className={styles.browser}>
      <div className={styles.toolbar}>
        <span className={styles.readOnly}>
          <T>Read-only</T>
        </span>
        <Select
          className={styles.namespaceSelect}
          aria-label="Data namespace"
          value={namespace ? namespaceKey(namespace) : ""}
          options={
            namespaces.length
              ? namespaces.map((n) => ({ value: namespaceKey(n), label: n.path.join(" / ") || n.name }))
              : [{ value: "", label: tx("Data namespace") }]
          }
          disabled={busy || !namespaces.length}
          onChange={(key) => {
            const target = namespaces.find((n) => namespaceKey(n) === key);
            if (target) void browse(target, null, 0, prefix, [null]);
          }}
        />
        <form
          className={styles.filter}
          onSubmit={(e) => {
            e.preventDefault();
            if (namespace) void browse(namespace, null, 0, prefix, [null]);
          }}
        >
          <Input
            aria-label={capabilities.keyBrowser ? "Key prefix" : "Document ID prefix"}
            placeholder={capabilities.keyBrowser ? "Key prefix" : "Document ID prefix"}
            value={prefix}
            onChange={(e) => setPrefix(e.target.value)}
          />
          <Button type="submit" size="small" disabled={!namespace || busy}>
            <T>Apply</T>
          </Button>
        </form>
        {busy ? (
          <IconButton icon="stop" title="Cancel data request" onClick={() => cancel("list")} />
        ) : (
          <IconButton icon="refresh" title="Refresh data" onClick={refresh} />
        )}
      </div>
      {error && (
        <div className={styles.notice} role="alert">
          <span>{error}</span>
          <Button size="small" onClick={refresh}>
            <T>Retry</T>
          </Button>
        </div>
      )}
      <div className={styles.browserBody}>
        <section
          className={styles.itemList}
          aria-label={tx(capabilities.keyBrowser ? "Keys" : "Documents")}
          aria-busy={busy}
        >
          {!page ? (
            busy ? (
              <div className={styles.skeleton} role="status" aria-label={tx("Loading data items")} />
            ) : (
              <div className={styles.welcome}>
                <p>
                  <T>Browse this source with read-only requests. No query runs until you connect.</T>
                </p>
                <Button onClick={() => void discover()}>
                  <T>Connect and Browse</T>
                </Button>
              </div>
            )
          ) : (
            <>
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <thead>
                    <tr>
                      <th aria-sort={sort}>
                        <button
                          onClick={() => setSort((s) => (s === "ascending" ? "descending" : "ascending"))}
                          title={tx("Sort this page by name")}
                        >
                          <T>Name</T> {sort === "ascending" ? "↑" : "↓"}
                        </button>
                      </th>
                      <th>
                        <T>Type</T>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((item, index) => (
                      <tr
                        key={`${item.id}:${index}`}
                        data-selected={item.id === selected?.id || undefined}
                        aria-selected={item.id === selected?.id}
                      >
                        <td>
                          <button
                            title={itemName(item)}
                            disabled={busy}
                            onClick={() => void read(item)}
                            onKeyDown={(event) => {
                              if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
                              const next = event.currentTarget
                                .closest("tr")
                                ?.[
                                  event.key === "ArrowDown" ? "nextElementSibling" : "previousElementSibling"
                                ]?.querySelector<HTMLButtonElement>("button");
                              if (next) {
                                event.preventDefault();
                                next.focus();
                              }
                            }}
                          >
                            {itemName(item)}
                          </button>
                        </td>
                        <td>{item.kind}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!items.length && (
                  <EmptyState
                    title={page.nextCursor ? "No matches on this page. Continue scanning." : "No matching items"}
                  />
                )}
              </div>
              <footer className={styles.footer}>
                <span className={styles.footerCount} title={`${items.length.toLocaleString()} ${tx("on this page")}`}>
                  {items.length.toLocaleString()} <T>on this page</T>
                </span>
                <Select
                  aria-label="Items per page"
                  value={String(pageSize)}
                  options={PAGE_SIZES.map((size) => ({ value: String(size), label: String(size) }))}
                  disabled={busy}
                  onChange={(value) => {
                    const size = Number(value);
                    if (PAGE_SIZES.includes(size) && namespace)
                      void browse(namespace, null, 0, appliedPrefix, [null], undefined, size);
                  }}
                />
                <span
                  className={styles.pageNumber}
                  title={`${tx("Page")} ${pageIndex + 1}`}
                  aria-label={`${tx("Page")} ${pageIndex + 1}`}
                >
                  {pageIndex + 1}
                </span>
                <IconButton
                  icon="chevron-left"
                  title="Previous data page"
                  disabled={pageIndex === 0 || busy || restartPage}
                  onClick={() =>
                    void browse(namespace!, cursors[pageIndex - 1] ?? null, pageIndex - 1, appliedPrefix, cursors)
                  }
                />
                <IconButton
                  icon="chevron-right"
                  title="Next data page"
                  disabled={!page.nextCursor || busy || restartPage}
                  onClick={() => {
                    const history = [...cursors.slice(0, pageIndex + 1), page.nextCursor];
                    void browse(namespace!, page.nextCursor, pageIndex + 1, appliedPrefix, history);
                  }}
                />
              </footer>
              {page.mayRepeat && (
                <div className={styles.caption}>
                  <T>Scan results can repeat or change while the source changes. Sorting applies to this page.</T>
                </div>
              )}
            </>
          )}
        </section>
        <section className={styles.inspector} aria-label={tx("Value inspector")} aria-busy={reading}>
          <div className={styles.inspectorHeader}>
            <strong title={selected ? itemName(selected) : undefined}>
              {selected ? itemName(selected) : tx("Value inspector")}
            </strong>
            <span className={styles.grow} />
            {reading && <IconButton icon="stop" title="Cancel value request" onClick={() => cancel("detail")} />}
          </div>
          {readError && (
            <div className={styles.notice} role="alert">
              <span>{readError}</span>
              <Button
                size="small"
                onClick={() =>
                  selected &&
                  void read(
                    selected,
                    restartValue ? null : (detailCursors[detailIndex] ?? null),
                    restartValue ? 0 : detailIndex,
                    restartValue ? [null] : detailCursors,
                  )
                }
              >
                <T>Retry</T>
              </Button>
            </div>
          )}
          {detail ? (
            <>
              <div className={styles.valueMeta}>
                <span>{detail.kind}</span>
                <span>{detail.value.encoding}</span>
                {detail.size !== null && (
                  <span>
                    <T>Size</T>: {detail.size.toLocaleString()}
                  </span>
                )}
                {detail.ttlMs !== null && (
                  <span>
                    <T>TTL (ms)</T>: {detail.ttlMs.toLocaleString()}
                  </span>
                )}
              </div>
              <DataValuePreview text={detail.value.text} encoding={detail.value.encoding} />
              {detail.value.truncated && (
                <div className={styles.caption}>
                  <T>Bounded preview. The full value exceeds the preview limit.</T>
                </div>
              )}
              <footer className={styles.footer}>
                <span>
                  <T>Value page</T> {detailIndex + 1}
                </span>
                <span className={styles.grow} />
                <IconButton
                  icon="chevron-left"
                  title="Previous value page"
                  disabled={detailIndex === 0 || reading || restartValue || restartPage}
                  onClick={() =>
                    selected &&
                    void read(selected, detailCursors[detailIndex - 1] ?? null, detailIndex - 1, detailCursors)
                  }
                />
                <IconButton
                  icon="chevron-right"
                  title="Next value page"
                  disabled={!detail.nextCursor || reading || restartValue || restartPage}
                  onClick={() =>
                    selected &&
                    void read(selected, detail.nextCursor, detailIndex + 1, [
                      ...detailCursors.slice(0, detailIndex + 1),
                      detail.nextCursor,
                    ])
                  }
                />
              </footer>
            </>
          ) : reading ? (
            <div className={styles.skeleton} role="status" aria-label={tx("Loading item value")} />
          ) : (
            <EmptyState title="Select an item to inspect its value" />
          )}
        </section>
      </div>
    </div>
  );
}
