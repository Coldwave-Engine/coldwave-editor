import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

const load = vi.hoisted(() => {
  let release!: () => void;
  return { count: 0, ready: new Promise<void>((resolve) => (release = resolve)), release: () => release() };
});
vi.mock("./RunDialogs", async (original) => {
  load.count++;
  await load.ready;
  return original();
});
vi.mock("@/platform/ipc", async (original) => ({
  ...(await original<typeof import("@/platform/ipc")>()),
  isTauri: () => false,
}));

import { promptSecret, promptValue, RunDialogsOverlay, useRunDialog } from "./dialogs";

it("keeps prompt requests before the first view load and preserves submit, cancel and reuse", async () => {
  render(<RunDialogsOverlay />);
  expect(load.count).toBe(0);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

  let pending!: Promise<string | null>;
  act(() => {
    pending = promptValue("Synthetic prompt");
  });
  expect(useRunDialog.getState().pending?.title).toBe("Synthetic prompt");
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  await act(async () => load.release());

  const field = await screen.findByRole("textbox", { name: "Value" });
  fireEvent.change(field, { target: { value: "retained request" } });
  fireEvent.click(screen.getByRole("button", { name: "OK" }));
  await expect(pending).resolves.toBe("retained request");
  expect(useRunDialog.getState().pending).toBeNull();

  let secret!: ReturnType<typeof promptSecret>;
  act(() => {
    secret = promptSecret("Synthetic authentication", true);
  });
  fireEvent.change(await screen.findByLabelText("Password or passphrase"), { target: { value: "synthetic" } });
  fireEvent.click(screen.getByRole("button", { name: "Connect" }));
  await expect(secret).resolves.toEqual({ secret: "synthetic", save: true });
  expect(useRunDialog.getState().secret).toBeNull();

  act(() => {
    pending = promptValue("Cancel prompt");
  });
  fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
  await expect(pending).resolves.toBeNull();
  expect(load.count).toBe(1);
});
