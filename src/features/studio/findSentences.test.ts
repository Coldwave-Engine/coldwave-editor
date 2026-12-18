/**
 * Find anything lists the Studio's actions by their sentences, never by a title changed in
 * case: every action it can show carries one, where the action is declared.
 */
import { expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ Channel: class {} }));

import { studioActions } from "./actions";

it("every Studio action Find anything can show has its sentence, or says it is not offered", () => {
  const shown = studioActions(() => {}).filter((a) => a.id.startsWith("studio.") && !a.hidden);
  expect(shown.filter((a) => a.sentence !== false && !a.sentence?.trim()).map((a) => a.id)).toEqual([]);
});

it("a sentence starts with a capital and has no full stop", () => {
  const odd = studioActions(() => {})
    .filter((a) => typeof a.sentence === "string")
    .filter((a) => !/^[A-Z0-9"]/.test(a.sentence as string) || (a.sentence as string).endsWith("."))
    .map((a) => a.id);
  expect(odd).toEqual([]);
});
