import { beforeEach, expect, it } from "vitest";
import { loadToolWindowLayout, resetToolWindowLayout, setToolWindowSplit, useToolWindowLayout } from "./store";

// The seam in upstream's store.ts: the kept split shares have a `columns` one beside the three sides'.
// It stood in upstream's own test file until 26 Nov 2026.

beforeEach(() => {
  localStorage.clear();
  resetToolWindowLayout();
  loadToolWindowLayout("/work/a");
});

it("keeps the right side's share as two columns apart from its share stacked", () => {
  setToolWindowSplit("right", 0.6);
  setToolWindowSplit("columns", 0.4);
  loadToolWindowLayout("/work/a");
  expect(useToolWindowLayout.getState().splits).toMatchObject({ right: 0.6, columns: 0.4 });
  // A layout saved before there were columns has them even.
  localStorage.setItem("openidea.layout.v1:/work/before", JSON.stringify({ v: 2, splits: { right: 0.7 } }));
  loadToolWindowLayout("/work/before");
  expect(useToolWindowLayout.getState().splits).toMatchObject({ right: 0.7, columns: 0.5 });
});
