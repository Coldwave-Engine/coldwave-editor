import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";

const mocks = vi.hoisted(() => ({ execute: vi.fn(), test: vi.fn() }));
vi.mock("@/platform/actions", async (original) => ({
  ...(await original<typeof import("@/platform/actions")>()),
  executeAction: mocks.execute,
}));
vi.mock("@/platform/ipc", async (original) => ({
  ...(await original<typeof import("@/platform/ipc")>()),
  call: (p: unknown) => p,
  commands: { engineCopyTest: mocks.test },
}));
vi.mock("./CopiesGroup", () => ({ Explained: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("./copies", async () => {
  const { create } = await import("zustand");
  return { useCopies: create(() => ({ copies: [], busy: null, landing: 0 })) };
});
vi.mock("./store", async () => {
  const { create } = await import("zustand");
  return { useStudio: create(() => ({ project: "game.toml" })) };
});
import { TwoHandsCard } from "./TwoHandsCard";
import { useCopies } from "./copies";
import { compareHands, useTwoHands } from "./twoHands";

beforeEach(() => {
  vi.clearAllMocks();
  useCopies.setState({
    copies: [
      { copy: "lip", hand: 1, who: "Ana", about: "A lip on the ledge, 4 px" },
      { copy: "thud", hand: 2, who: "agent-b", about: "The hero falls faster by the ledge" },
      { copy: "third", hand: 3, who: "Cy" },
    ],
    busy: null,
    landing: 0,
  });
  useTwoHands.setState({ result: null, busy: false, error: null, held: false });
  mocks.test.mockImplementation(async (_copy, _says, withCopies) =>
    withCopies.length ? { passes: false, differs: { step: 76 } } : { passes: true },
  );
});

it("keeps Party's option unique while the agent menu is open and selects another copy", async () => {
  const { container } = render(
    <>
      <div role="listbox" aria-label="Party">
        <div role="option" aria-selected="false">
          agent-b
        </div>
      </div>
      <TwoHandsCard rowKey="hand:1">The selected hand</TwoHandsCard>
    </>,
  );
  expect(screen.getAllByRole("option", { name: "agent-b" })).toHaveLength(1);
  expect(container.querySelector("select")).toBeNull();
  const picker = screen.getByRole("button", { name: "Test with another hand" });
  expect(picker).toHaveTextContent("agent-b");
  fireEvent.click(picker);
  const menu = await screen.findByRole("menu", { name: "Test with another hand" });
  expect(picker).toHaveAttribute("aria-haspopup", "menu");
  expect(picker).toHaveAttribute("aria-expanded", "true");
  expect(screen.getAllByRole("option", { name: "agent-b" })).toHaveLength(1);
  expect(within(menu).getByRole("menuitem", { name: "agent-b" })).toBeVisible();
  fireEvent.click(within(menu).getByRole("menuitem", { name: "Cy" }));
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  expect(picker).toHaveTextContent("Cy");
  expect(picker).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(screen.getByRole("button", { name: "Test together" }));
  expect(mocks.execute).toHaveBeenCalledWith("studio.twoHands.test", ["lip", "third"]);
});

it("shows the full change sentence and no placeholder or unrelated picture after a together failure", async () => {
  await compareHands("lip", "thud");
  const { container } = render(<TwoHandsCard rowKey="hand:1">The selected hand</TwoHandsCard>);
  expect(screen.getByText("The hero falls faster by the ledge")).toHaveAttribute("data-hand-about");
  expect(container).not.toHaveTextContent("not available in this view yet");
  expect(container).not.toHaveTextContent("picture is waiting");
  expect(container.querySelector("img, canvas")).toBeNull();
  act(() => useTwoHands.setState({ held: true }));
  expect(screen.getByText("Both held. Neither change has landed.")).toBeVisible();
  expect(container.querySelector("img, canvas")).toBeNull();
});

it("disables the picker while copies are being tested", () => {
  useTwoHands.setState({ busy: true });
  render(<TwoHandsCard rowKey="hand:1">The selected hand</TwoHandsCard>);
  expect(screen.getByRole("button", { name: "Test with another hand" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Testing…" })).toBeDisabled();
});

it("shows an error under the two hands it is about, not under whichever hand is picked", async () => {
  // A refusal for Ana and agent-b stood as an alert under Cy's card.
  mocks.test.mockRejectedValue(new Error("the copy is busy"));
  await compareHands("lip", "thud");
  const { rerender } = render(<TwoHandsCard rowKey="hand:3">Cy</TwoHandsCard>);
  expect(screen.queryByRole("alert")).toBeNull();
  rerender(<TwoHandsCard rowKey="hand:1">Ana</TwoHandsCard>);
  expect(screen.getByRole("alert")).toHaveTextContent("the copy is busy");
  rerender(<TwoHandsCard rowKey="hand:2">agent-b</TwoHandsCard>);
  expect(screen.getByRole("alert")).toHaveTextContent("the copy is busy");
});
