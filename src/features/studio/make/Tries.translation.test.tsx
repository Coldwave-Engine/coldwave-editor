import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { create } from "zustand";
import { _resetI18nForTests, setLocale } from "@/platform/i18n";
vi.mock("../trial", () => ({ onFilesStep: () => () => {}, moveStep: vi.fn() }));
vi.mock("./makeStore", () => ({
  useMake: create(() => ({ made: [], replay: { steps: [{ step: 2, path: "walk.png" }] } })),
  dropTries: vi.fn(),
  pickTry: vi.fn(),
}));
import { Tries } from "./Tries";
afterEach(() => {
  cleanup();
  _resetI18nForTests();
});
it("translates the replay step with a simple placeholder", async () => {
  await setLocale("zh");
  render(<Tries forWhat={null} onKeep={() => {}} />);
  expect(screen.getByText("正在重做步骤 2 · walk.png")).toBeTruthy();
});
