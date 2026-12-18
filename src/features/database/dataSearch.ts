import type { Cell } from "./model";
import { cellMatcher, type SearchOptions } from "./resultView";

export interface SearchData {
  rowCount: number;
  columnCount: number;
  rows: readonly number[] | null;
  value: (row: number, col: number) => Cell;
}

export interface DataSearchResult {
  order: Float64Array | null;
  /** Sorted display-row * columnCount + column positions. */
  matches: Float64Array;
}

export interface SearchChunk {
  parts: Cell[];
  ends: boolean[];
  rows: number[];
  done: boolean;
}

export type SearchMessage =
  | { type: "start"; query: string; options: SearchOptions; columnCount: number; filterRows: boolean }
  | { type: "chunk"; chunk: SearchChunk };
export type SearchReply = { type: "next" } | { type: "result"; result: DataSearchResult } | { type: "error" };

export const SEARCH_CHUNK_CHARS = 64_000;
export const SEARCH_CHUNK_PARTS = 256;
const SMALL_SEARCH_CELLS = 1024;

/** One bounded upload at a time, including cells larger than a message. */
export function searchChunks(data: SearchData): () => SearchChunk {
  const count = (data.rows?.length ?? data.rowCount) * data.columnCount;
  let position = 0;
  let offset = 0;
  let cell: Cell | undefined;
  return () => {
    const parts: Cell[] = [];
    const ends: boolean[] = [];
    const rows: number[] = [];
    let chars = 0;
    while (position < count && parts.length < SEARCH_CHUNK_PARTS && chars < SEARCH_CHUNK_CHARS) {
      const row = Math.floor(position / data.columnCount);
      const sourceRow = data.rows?.[row] ?? row;
      if (cell === undefined) cell = data.value(sourceRow, position % data.columnCount);
      const end = cell === null ? 0 : Math.min(cell.length, offset + SEARCH_CHUNK_CHARS - chars);
      const part = cell === null ? null : cell.slice(offset, end);
      const complete = cell === null || end === cell.length;
      parts.push(part);
      ends.push(complete);
      rows.push(sourceRow);
      chars += part?.length ?? 0;
      if (complete) {
        position++;
        offset = 0;
        cell = undefined;
      } else offset = end;
    }
    return { parts, ends, rows, done: position === count };
  };
}

/** Search and row filtering share one scan; partial cells are joined only in the worker. */
export function searchAccumulator(query: string, options: SearchOptions, columnCount: number, filterRows: boolean) {
  const test = cellMatcher(query, options);
  if (typeof test !== "function") throw new Error("Invalid search");
  const matches: number[] = [];
  const order: number[] = [];
  const fragments: string[] = [];
  const matchedColumns: number[] = [];
  let column = 0;
  let row = 0;
  return {
    append(chunk: SearchChunk) {
      for (let i = 0; i < chunk.parts.length; i++) {
        const part = chunk.parts[i]!;
        if (part !== null) fragments.push(part);
        if (!chunk.ends[i]) continue;
        const text = part === null ? null : fragments.length === 1 ? fragments[0]! : fragments.join("");
        fragments.length = 0;
        if (text !== null && test(text)) matchedColumns.push(column);
        column++;
        if (column === columnCount) {
          const displayRow = filterRows ? order.length : row;
          if (matchedColumns.length) {
            if (filterRows) order.push(chunk.rows[i]!);
            for (const col of matchedColumns) matches.push(displayRow * columnCount + col);
          }
          matchedColumns.length = 0;
          column = 0;
          row++;
        }
      }
    },
    finish(): DataSearchResult {
      return { order: filterRows ? Float64Array.from(order) : null, matches: Float64Array.from(matches) };
    },
  };
}

/** Only bounded literal searches run during render; regular expressions always use the worker. */
export function smallSearch(
  data: SearchData,
  query: string,
  options: SearchOptions,
  filterRows: boolean,
): DataSearchResult | null {
  if (options.regex || (data.rows?.length ?? data.rowCount) * data.columnCount > SMALL_SEARCH_CELLS) return null;
  const chunk: SearchChunk = { parts: [], ends: [], rows: [], done: true };
  let chars = 0;
  for (let row = 0; row < (data.rows?.length ?? data.rowCount); row++) {
    const sourceRow = data.rows?.[row] ?? row;
    for (let col = 0; col < data.columnCount; col++) {
      const cell = data.value(sourceRow, col);
      chars += cell?.length ?? 0;
      if (chars > SEARCH_CHUNK_CHARS) return null;
      chunk.parts.push(cell);
      chunk.ends.push(true);
      chunk.rows.push(sourceRow);
    }
  }
  const search = searchAccumulator(query, options, data.columnCount, filterRows);
  search.append(chunk);
  return search.finish();
}

export function hasSearchMatch(matches: Float64Array, row: number, column: number, columnCount: number): boolean {
  const target = row * columnCount + column;
  let lo = 0;
  let hi = matches.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (matches[mid]! < target) lo = mid + 1;
    else hi = mid;
  }
  return matches[lo] === target;
}
