import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { SourceDialog } from "./SourceDialog";
import { useProject } from "@/platform/project";
import type { DataSource } from "@/platform/ipc";

const api = vi.hoisted(() => ({ test: vi.fn(), save: vi.fn() }));
vi.mock("@/platform/ipc", async (original) => {
  const actual = await original<typeof import("@/platform/ipc")>();
  return { ...actual, commands: { ...actual.commands, dbTest: api.test } };
});
vi.mock("./store", async (original) => ({ ...(await original<object>()), saveSource: api.save, closeDialog: vi.fn() }));

const source: DataSource = {
  id: "port-fixture",
  name: "Ports",
  driver: "postgres",
  host: "localhost",
  port: 5432,
  ssh: { enabled: true, host: "bastion", port: 22, auth: "openSsh" },
};
const hint = "Enter a whole number from 1 to 65535, or leave blank for the default port.";
const field = () => screen.getByRole("textbox", { name: "Port:" });
const testButton = () => screen.getByRole("button", { name: "Test Connection" });
const saveButton = () => screen.getByRole("button", { name: "OK" });
const open = (kind: "database" | "ssh", initial = source) => {
  render(<SourceDialog initial={initial} />);
  if (kind === "ssh") fireEvent.click(screen.getByRole("tab", { name: "SSH/SSL" }));
};
beforeEach(() => {
  vi.clearAllMocks();
  api.test.mockResolvedValue({ status: "ok", data: "ready" });
  api.save.mockResolvedValue(undefined);
  useProject.setState({ opening: false });
});

it.each(["database", "ssh"] as const)("preserves invalid %s port drafts and blocks test/save", (kind) => {
  open(kind);
  for (const raw of ["0", "65536", "-1", "1.5", "5432junk", " 5432 "]) {
    fireEvent.change(field(), { target: { value: raw } });
    expect(field()).toHaveValue(raw);
    expect(field()).toHaveAttribute("aria-invalid", "true");
    expect(field()).toHaveAccessibleDescription(hint);
    expect(testButton()).toBeDisabled();
    expect(saveButton()).toBeDisabled();
    fireEvent.click(testButton());
    fireEvent.click(saveButton());
  }
  expect(api.test).not.toHaveBeenCalled();
  expect(api.save).not.toHaveBeenCalled();
});

it.each(["database", "ssh"] as const)("accepts %s boundary ports and sends whole numbers", async (kind) => {
  open(kind);
  for (const raw of ["1", "65535"]) {
    fireEvent.change(field(), { target: { value: raw } });
    expect(field()).toHaveValue(raw);
    expect(field()).not.toHaveAttribute("aria-invalid", "true");
    fireEvent.click(testButton());
    // oxlint-disable-next-line no-await-in-loop -- the test takes its steps in order, each after the one before has settled
    await waitFor(() => expect(testButton()).toBeEnabled());
    const tested = api.test.mock.calls.at(-1)![0] as DataSource;
    expect(kind === "database" ? tested.port : tested.ssh?.port).toBe(Number(raw));
  }
  fireEvent.click(saveButton());
  await waitFor(() => expect(api.save).toHaveBeenCalledOnce());
  const saved = api.save.mock.calls[0]![0] as DataSource;
  expect(kind === "database" ? saved.port : saved.ssh?.port).toBe(65535);
});

it.each(["database", "ssh"] as const)("keeps an intentionally empty %s port as the default", async (kind) => {
  open(kind);
  fireEvent.change(field(), { target: { value: "" } });
  expect(field()).toHaveValue("");
  expect(testButton()).toBeEnabled();
  expect(saveButton()).toBeEnabled();
  fireEvent.click(saveButton());
  await waitFor(() => expect(api.save).toHaveBeenCalledOnce());
  const saved = api.save.mock.calls[0]![0] as DataSource;
  expect(kind === "database" ? saved.port : saved.ssh?.port).toBeNull();
});

it("retains the vendor default when its database port is intentionally blank", async () => {
  open("database", { ...source, vendor: "redshift", port: 5439 });
  fireEvent.change(field(), { target: { value: "" } });
  fireEvent.click(saveButton());
  await waitFor(() => expect(api.save).toHaveBeenCalledOnce());
  expect(api.save.mock.calls[0]![0].port).toBe(5439);
});

it.each(["database", "ssh"] as const)(
  "allows pasting and correcting a %s port without losing the raw draft",
  async (kind) => {
    const user = userEvent.setup();
    open(kind);
    await user.clear(field());
    await user.paste("6543junk");
    expect(field()).toHaveValue("6543junk");
    expect(testButton()).toBeDisabled();
    await user.clear(field());
    await user.paste("6543");
    expect(field()).toHaveValue("6543");
    expect(testButton()).toBeEnabled();
    expect(field()).not.toHaveAttribute("aria-invalid", "true");
  },
);

it("preserves valid driver port switching and URL-to-fields updates", () => {
  open("database");
  fireEvent.click(screen.getByRole("button", { name: "Data source type" }));
  fireEvent.click(within(screen.getByRole("listbox")).getByText("MySQL", { exact: true }));
  expect(field()).toHaveValue("3306");
  fireEvent.change(field(), { target: { value: "5544" } });
  fireEvent.click(screen.getByRole("button", { name: "Data source type" }));
  fireEvent.click(within(screen.getByRole("listbox")).getByText("PostgreSQL", { exact: true }));
  expect(field()).toHaveValue("5544");
  fireEvent.change(screen.getByRole("textbox", { name: "URL:" }), {
    target: { value: "postgresql://localhost:6543/example" },
  });
  expect(field()).toHaveValue("6543");
  expect(testButton()).toBeEnabled();
});
