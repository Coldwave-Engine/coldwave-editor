import { describe, expect, it, vi } from "vitest";
import {
  hasSearchMatch,
  searchAccumulator,
  searchChunks,
  SEARCH_CHUNK_CHARS,
  SEARCH_CHUNK_PARTS,
  smallSearch,
  type SearchData,
} from "./dataSearch";
import { cellMatcher, findCells, rowMatches, type SearchOptions } from "./resultView";
const options: SearchOptions = { caseSensitive: false, wholeWord: false, regex: false };
const data = [
  ["Alice", "London"],
  [null, "alice@example"],
  ["aLiCe", "東京"],
  ["other", "Alice Alice"],
];
const value = (r: number, c: number) => data[r]?.[c] ?? null;
const source: SearchData = { rowCount: data.length, columnCount: 2, rows: [3, 1, 2, 0], value };
const run = (input: SearchData, query: string, flags = options, filterRows = false) => {
  const next = searchChunks(input);
  const scan = searchAccumulator(query, flags, input.columnCount, filterRows);
  for (;;) {
    const chunk = next();
    scan.append(chunk);
    if (chunk.done) return scan.finish();
  }
};
describe("packed data search", () => {
  it.each([false, true])("preserves displayed row/cell mapping and matcher semantics (filter: %s)", (filter) => {
    for (const [query, flags] of [
      ["alice", options],
      ["Alice", { ...options, caseSensitive: true }],
      ["alice", { ...options, wholeWord: true }],
      ["東京|alice", { ...options, regex: true }],
      ["(?=.)", { ...options, regex: true }],
    ] as const) {
      const test = cellMatcher(query, flags);
      if (typeof test !== "function") throw new Error("invalid test query");
      const rows = filter ? source.rows!.filter((row) => rowMatches(row, 2, value, test)) : source.rows!;
      const expected = findCells(rows, 2, value, test);
      const result = run(source, query, flags, filter);
      expect(result.order && [...result.order]).toEqual(filter ? rows : null);
      expect([...result.matches]).toEqual(expected.map(({ row, col }) => row * 2 + col));
      for (let row = 0; row < rows.length; row++)
        for (let col = 0; col < 2; col++)
          expect(hasSearchMatch(result.matches, row, col, 2)).toBe(
            expected.some((cell) => cell.row === row && cell.col === col),
          );
    }
  });
  it("bounds every upload, splits huge values and rejoins surrogate boundaries exactly", () => {
    const huge = "x".repeat(SEARCH_CHUNK_CHARS - 1) + "😀needle" + "y".repeat(SEARCH_CHUNK_CHARS * 2);
    const get = vi.fn(() => huge);
    const input: SearchData = { rowCount: 1, columnCount: 1, rows: [17], value: get };
    const next = searchChunks(input);
    const scan = searchAccumulator("😀needle", options, 1, true);
    const fragments: string[] = [];
    for (;;) {
      const chunk = next();
      expect(chunk.parts.length).toBeLessThanOrEqual(SEARCH_CHUNK_PARTS);
      expect(chunk.parts.reduce((n, part) => n + (part?.length ?? 0), 0)).toBeLessThanOrEqual(SEARCH_CHUNK_CHARS);
      fragments.push(...chunk.parts.filter((part): part is string => part !== null));
      scan.append(chunk);
      if (chunk.done) break;
    }
    expect(fragments.join("")).toBe(huge);
    expect(get).toHaveBeenCalledOnce();
    expect([...scan.finish().order!]).toEqual([17]);
    expect([...scan.finish().matches]).toEqual([0]);
  });
  it("preserves null, empty values and row boundaries across chunks", () => {
    const input: SearchData = {
      rowCount: 300,
      columnCount: 3,
      rows: null,
      value: (row, col) => (col === 0 ? null : col === 1 ? "" : String(row)),
    };
    const result = run(input, "^$", { ...options, regex: true }, true);
    expect(result.order).toHaveLength(300);
    expect([...result.matches]).toEqual(Array.from({ length: 300 }, (_, row) => row * 3 + 1));
  });
  it("keeps only bounded literal searches on the synchronous path", () => {
    expect(smallSearch(source, "alice", options, true)).toEqual(run(source, "alice", options, true));
    expect(smallSearch(source, "alice", { ...options, regex: true }, false)).toBeNull();
    const get = vi.fn(() => "needle");
    expect(smallSearch({ ...source, rows: null, rowCount: 1000, value: get }, "needle", options, false)).toBeNull();
    expect(get).not.toHaveBeenCalled();
    expect(
      smallSearch(
        { ...source, rows: null, rowCount: 1, columnCount: 1, value: () => "x".repeat(SEARCH_CHUNK_CHARS + 1) },
        "x",
        options,
        false,
      ),
    ).toBeNull();
  });
  it("searches each source cell only once when also filtering rows", () => {
    const get = vi.fn(value);
    run({ ...source, value: get }, "alice", options, true);
    expect(get).toHaveBeenCalledTimes(data.length * 2);
  });
});
