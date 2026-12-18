import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SourceNote as Note } from "./notes";

const engine = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("@/platform/ipc", () => ({
  call: engine.read,
  commands: { engineRead: (method: string, params: string) => ({ method, params }) },
}));
vi.mock("@/platform/actions", () => ({ executeAction: vi.fn() }));
vi.mock("./Sources", () => ({ whenOf: () => "" }));

import { useSources } from "./notes";
import { SourceNote } from "./SourceNote";

beforeEach(() => {
  useSources.setState({ files: null, notes: {}, unlicensed: [], shown: "every", error: null });
  engine.read.mockReset();
});
afterEach(cleanup);

function answer(notes: Record<string, Note | null>) {
  engine.read.mockImplementation(async ({ method, params }: { method: string; params: string }) => {
    if (method === "assets.sources")
      return JSON.stringify({
        files: Object.keys(notes).map((path) => ({ path, noted: true })),
        unlicensed: [],
      });
    const { path } = JSON.parse(params) as { path: string };
    return JSON.stringify({ path, by: "service", note: notes[path], note_file: `${path}.from.toml`, changed: false });
  });
}

it("loads the other notes when the Inspector opens first, and marks the picked step", async () => {
  answer({
    "last.png": { chain: "snail", step: 3, by: "stub" },
    "first.png": { chain: "snail", step: 1, by: "stub" },
    "picked.png": { chain: "snail", step: 2, by: "stub", cost: "0.00 · stub" },
  });
  render(<SourceNote path="picked.png" />);
  await screen.findByText("a chain of 3 steps");
  const chain = screen.getByTestId("source-chain");
  expect([...chain.querySelectorAll("[data-path]")].map((row) => row.textContent)).toEqual([
    "step 1first.pngstub · no cost",
    "step 2picked.png0.00 · stubpicked",
    "step 3last.pngstub · no cost",
  ]);
  expect(chain.querySelector('[aria-current="true"]')?.getAttribute("data-path")).toBe("picked.png");
  expect(engine.read).toHaveBeenCalledWith({ method: "assets.sources", params: "{}" });
});

it("marks a picked earlier keep without counting it as another step", async () => {
  answer({
    "early.png": { chain: "snail", step: 1, kept: "@1", by: "stub" },
    "later.png": { chain: "snail", step: 1, kept: "@2", by: "stub" },
  });
  render(<SourceNote path="early.png" />);
  await screen.findByText("kept earlier");
  const chain = screen.getByTestId("source-chain");
  expect(chain.textContent).toContain("a chain of 1 step");
  expect([...chain.querySelectorAll("[data-path]")].map((row) => row.textContent)).toEqual([
    "step 1later.pngstub · no cost",
    "step 1early.pngstub · no costkept earlierpicked",
  ]);
  expect(chain.querySelector('[aria-current="true"]')?.getAttribute("data-path")).toBe("early.png");
});

it("adds nothing for a note without a chain and does not fetch the other notes", async () => {
  answer({ "plain.png": { by: "stub", cost: "stub · no cost" } });
  render(<SourceNote path="plain.png" />);
  await screen.findByText("stub · no cost");
  await waitFor(() => expect(engine.read).toHaveBeenCalledTimes(1));
  expect(screen.queryByTestId("source-chain")).toBeNull();
});
