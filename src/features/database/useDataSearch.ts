import { useCallback, useEffect, useMemo, useState } from "react";
import { cellMatcher, type SearchOptions } from "./resultView";
import {
  searchChunks,
  smallSearch,
  type DataSearchResult,
  type SearchData,
  type SearchMessage,
  type SearchReply,
} from "./dataSearch";

interface SearchInput extends SearchData {
  dataIdentity?: unknown;
  query: string;
  options: SearchOptions;
  filterRows: boolean;
}

export function useDataSearch(input: SearchInput) {
  const { dataIdentity, rowCount, columnCount, rows, value, query, options, filterRows } = input;
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const key = useMemo(
    () => ({ dataIdentity, rowCount, columnCount, rows, value, query, options, filterRows, attempt }),
    [dataIdentity, rowCount, columnCount, rows, value, query, options, filterRows, attempt],
  );
  const matcher = useMemo(() => cellMatcher(query, options), [query, options]);
  const active = typeof matcher === "function";
  const immediate = useMemo(
    () => (active ? smallSearch(key, query, options, filterRows) : null),
    [key, active, query, options, filterRows],
  );
  const [completed, setCompleted] = useState<{
    key: SearchInput;
    result: DataSearchResult | null;
    failed: boolean;
  } | null>(null);
  const result = immediate ?? (completed?.key === key ? completed.result : null);
  const failed = completed?.key === key && completed.failed;
  const [last, setLast] = useState<{ key: SearchInput; result: DataSearchResult } | null>(null);
  if (result && last?.result !== result) setLast({ key, result });
  const sameData =
    last &&
    last.key.dataIdentity === dataIdentity &&
    last.key.value === value &&
    last.key.rows === rows &&
    last.key.rowCount === rowCount &&
    last.key.columnCount === columnCount;
  const order = result?.order ?? (active && filterRows && !result && sameData ? last.result.order : null);
  useEffect(() => {
    if (!active || immediate) return;
    let live = true;
    let worker: Worker | null = null;
    const finish = (result: DataSearchResult | null, failed: boolean) => {
      if (!live) return;
      live = false;
      worker?.terminate();
      setCompleted({ key, result, failed });
    };
    try {
      worker = new Worker(new URL("./dataSearch.worker.ts", import.meta.url), { type: "module" });
      const next = searchChunks(key);
      worker.onmessage = (event: MessageEvent<SearchReply>) => {
        if (!live) return;
        const message = event.data;
        if (message.type === "result") finish(message.result, false);
        else if (message.type === "error") finish(null, true);
        else {
          // The acknowledgement is a new event-loop task; only one bounded upload can be in flight.
          try {
            worker?.postMessage({ type: "chunk", chunk: next() } satisfies SearchMessage);
          } catch {
            finish(null, true);
          }
        }
      };
      worker.onerror = (event) => {
        event.preventDefault();
        finish(null, true);
      };
      worker.postMessage({ type: "start", query, options, columnCount, filterRows } satisfies SearchMessage);
    } catch {
      finish(null, true);
    }
    return () => {
      live = false;
      worker?.terminate();
    };
  }, [key, active, immediate, query, options, columnCount, filterRows]);
  return { result, order, retry, pending: active && !result && !failed, failed, invalid: matcher === "invalid" };
}
