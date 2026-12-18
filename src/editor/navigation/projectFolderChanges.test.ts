import { expect, it } from "vitest";
import { affectsMarkers } from "./implementationGutter";

// The project's own folder, under its name here and under the old one a project may still have,
// is passed over like build output: a change inside it does not recompute the gutter's markers.
// These lines stood in upstream's lineMarkers.test.ts until 26 Nov 2026.
it("ignores changes inside the project's folder, under either name", () => {
  expect(
    affectsMarkers(["/p/.coldwave/settings.toml", "C:\\p\\.coldwave\\run.toml", "/p/.openidea/workspace.json"]),
  ).toBe(false);
  expect(affectsMarkers(["/p/.coldwave/settings.toml", "/p/src/Shape.java"])).toBe(true);
  expect(affectsMarkers(["/p/src/.coldwave-adapter/Shape.java"])).toBe(true);
});
