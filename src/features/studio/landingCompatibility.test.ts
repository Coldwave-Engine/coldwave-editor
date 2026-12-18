import { expect, it } from "vitest";
import type { EngineLanding } from "@/bindings";
import { cellsOf, entryCells, STAGES } from "./landing";

it("leaves saved tests and budget empty when an older engine answers only five stages", () => {
  const stages = STAGES.filter((name) => name !== "tests").map((name) => ({ name, passes: true }));
  expect(cellsOf(stages).map((cell) => cell.state)).toEqual(["ok", "ok", "ok", "ok", "ok", "none", "none"]);
});

it("uses the older log's verdict or stages heard locally when the log keeps no stages", () => {
  const entry: EngineLanding = { n: 1, copy: "lip", verdict: "landed" };
  expect(entryCells(entry, undefined).map((cell) => cell.state)).toEqual([
    "ok",
    "ok",
    "ok",
    "ok",
    "ok",
    "none",
    "none",
  ]);
  const held = { ...entry, verdict: "held" };
  expect(entryCells(held, undefined).map((cell) => cell.state)).toEqual(Array(7).fill("none"));
  expect(entryCells(held, [{ name: "loads", passes: false }]).map((cell) => cell.state)).toEqual([
    "no",
    "none",
    "none",
    "none",
    "none",
    "none",
    "none",
  ]);
});
