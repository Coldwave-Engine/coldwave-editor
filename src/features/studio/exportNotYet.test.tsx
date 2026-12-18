import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ open: vi.fn(async () => {}) }));
vi.mock("@/platform/openUrl", () => ({ openExternalUrl: mocks.open }));
import { NotThereYet, PHONES_GUIDE } from "./ExportNotYet";

it("says what is true of phones and consoles today, never that they were not started", () => {
  const { container } = render(<NotThereYet />);
  const rows = [...container.querySelectorAll("b")].map((b) => b.textContent);
  expect(rows).toEqual([
    "No installer",
    "Not signed",
    "Only this kind of computer",
    "Phones from the command line",
    "Consoles are planned",
    "No publishing",
  ]);
  expect(container.textContent).not.toContain("Not started");
  // Phones: the engine's commands make the apps today; the editor's buttons are what is missing.
  const phones = container.querySelectorAll("b")[3]!.parentElement!;
  expect(phones.textContent).toContain(
    "frost export ios and frost export android make the apps today. Buttons here are coming.",
  );
  fireEvent.click(screen.getByRole("button", { name: "The guide to phones" }));
  expect(mocks.open).toHaveBeenCalledWith(PHONES_GUIDE);
  // Consoles: planned, and what a port waits on.
  const consoles = container.querySelectorAll("b")[4]!.parentElement!;
  expect(consoles.textContent).toContain("A port needs an agreement with each platform holder first.");
});
