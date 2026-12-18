import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { SourceDialog } from "./SourceDialog";
import { useProject } from "@/platform/project";
import type { DataSource } from "@/platform/ipc";
import styles from "./Database.module.css";

const api = vi.hoisted(() => ({ test: vi.fn(), save: vi.fn(), close: vi.fn(), trust: vi.fn() }));
vi.mock("@/platform/ipc", async (original) => {
  const actual = await original<typeof import("@/platform/ipc")>();
  return { ...actual, commands: { ...actual.commands, dbTest: api.test, dbTrustSshHost: api.trust } };
});
vi.mock("./store", async (original) => ({
  ...(await original<object>()),
  saveSource: api.save,
  closeDialog: api.close,
}));
const source: DataSource = { id: "status-fixture", name: "Status", driver: "postgres", host: "localhost" };
const ok = <T,>(data: T) => ({ status: "ok" as const, data });
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};
const status = () => screen.getByRole("status");
const testButton = () => screen.getByRole("button", { name: "Test Connection" });
const saveButton = () => screen.getByRole("button", { name: "OK" });
const neutral = () => {
  expect(status()).not.toHaveClass(styles.bad!);
  expect(status()).not.toHaveClass(styles.ok!);
};
beforeEach(() => {
  vi.resetAllMocks();
  api.test.mockResolvedValue(ok("ready"));
  api.save.mockResolvedValue(undefined);
  api.trust.mockResolvedValue(ok(null));
  useProject.setState({ opening: false });
});

it("keeps the empty idle status neutral", () => {
  render(<SourceDialog initial={source} />);
  expect(status()).toBeEmptyDOMElement();
  neutral();
});

it("shows neutral Connecting while testing and success only after completion", async () => {
  const pending = deferred<ReturnType<typeof ok<string>>>();
  api.test.mockReturnValueOnce(pending.promise);
  render(<SourceDialog initial={source} />);
  fireEvent.click(testButton());
  expect(status()).toHaveTextContent("Connecting…");
  neutral();
  expect(testButton()).toBeDisabled();
  expect(saveButton()).toBeDisabled();
  await act(async () => pending.resolve(ok("ready")));
  expect(status()).toHaveTextContent("Succeeded: ready");
  expect(status()).toHaveClass(styles.ok!);
  expect(status()).not.toHaveClass(styles.bad!);
});

it("replaces an old success with neutral Saving during save", async () => {
  const pending = deferred<void>();
  api.save.mockReturnValueOnce(pending.promise);
  render(<SourceDialog initial={source} />);
  fireEvent.click(testButton());
  await screen.findByText("Succeeded: ready");
  fireEvent.click(saveButton());
  expect(status()).toHaveTextContent("Saving…");
  expect(status()).not.toHaveTextContent("Connecting");
  expect(status()).not.toHaveTextContent("Succeeded");
  neutral();
  expect(testButton()).toBeDisabled();
  expect(saveButton()).toBeDisabled();
  fireEvent.keyDown(document.body, { key: "Enter" });
  fireEvent.click(saveButton());
  expect(api.save).toHaveBeenCalledOnce();
  await act(async () => pending.resolve(undefined));
  expect(api.close).toHaveBeenCalledOnce();
});

it.each(["test", "save"] as const)("uses danger color only for a settled %s failure", async (kind) => {
  const pending = deferred<never>();
  api[kind].mockReturnValueOnce(pending.promise);
  render(<SourceDialog initial={source} />);
  fireEvent.click(kind === "test" ? testButton() : saveButton());
  await act(async () => pending.reject(new Error("Request failed")));
  expect(status()).toHaveTextContent("Request failed");
  expect(status()).toHaveClass(styles.bad!);
  expect(status()).not.toHaveClass(styles.ok!);
});

it.each(["test", "save"] as const)("guards repeated %s dispatch before pending state renders", async (kind) => {
  const pending = deferred<ReturnType<typeof ok<string>> | undefined>();
  api[kind].mockReturnValue(pending.promise);
  render(<SourceDialog initial={source} />);
  const button = kind === "test" ? testButton() : saveButton();
  act(() => {
    button.click();
    button.click();
  });
  expect(api[kind]).toHaveBeenCalledOnce();
  await act(async () => pending.resolve(kind === "test" ? ok("ready") : undefined));
});

it("ignores a late test reply after a raw port edit and restores neutral idle status", async () => {
  const pending = deferred<ReturnType<typeof ok<string>>>();
  api.test.mockReturnValueOnce(pending.promise);
  render(<SourceDialog initial={source} />);
  fireEvent.click(testButton());
  fireEvent.change(screen.getByRole("textbox", { name: "Port:" }), { target: { value: "0" } });
  await act(async () => pending.resolve(ok("obsolete")));
  expect(screen.getByRole("textbox", { name: "Port:" })).toHaveValue("0");
  expect(status()).toBeEmptyDOMElement();
  neutral();
  expect(saveButton()).toBeDisabled();
});

it("clears the old error while trusting and retrying a connection", async () => {
  api.test.mockResolvedValueOnce({
    status: "error",
    error: { kind: "permissionDenied", message: "Unknown SSH host key: fixture", data: null },
  });
  const trust = deferred<ReturnType<typeof ok<null>>>();
  api.trust.mockReturnValueOnce(trust.promise);
  render(<SourceDialog initial={source} />);
  fireEvent.click(testButton());
  const retry = await screen.findByRole("button", { name: "Trust Host and Retry" });
  fireEvent.click(retry);
  expect(status()).toHaveTextContent("Connecting…");
  expect(status()).not.toHaveTextContent("Unknown SSH host key");
  neutral();
  await act(async () => trust.resolve(ok(null)));
  await waitFor(() => expect(api.test).toHaveBeenCalledTimes(2));
  expect(await screen.findByText("Succeeded: ready")).toBeVisible();
});
