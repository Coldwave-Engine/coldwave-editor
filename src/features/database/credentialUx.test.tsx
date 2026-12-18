import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DatabaseDialogs } from "./Dialogs";
import { useDatabase } from "./store";
import type { DataSource } from "@/platform/ipc";

const api = vi.hoisted(() => ({ password: vi.fn(), ssh: vi.fn() }));
vi.mock("@/platform/ipc", async (original) => ({
  ...(await original<object>()),
  commands: { dbSetPassword: api.password, dbSetSshSecret: api.ssh },
}));
const ok = { status: "ok" as const, data: null };
const source: DataSource = {
  id: "one",
  name: "Commerce",
  driver: "postgres",
  user: "fixture",
  ssh: { auth: "password" },
};
function deferred() {
  let resolve!: (value: typeof ok) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<typeof ok>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
beforeEach(() => {
  vi.resetAllMocks();
  useDatabase.setState(useDatabase.getInitialState(), true);
  api.password.mockResolvedValue(ok);
  api.ssh.mockResolvedValue(ok);
});

describe.each(["password", "sshSecret"] as const)("%s prompt", (kind) => {
  const write = () => (kind === "password" ? api.password : api.ssh);
  const show = (resolve = vi.fn(), stillCurrent = () => true, dataSource = source) => {
    useDatabase.setState({
      dialog:
        kind === "password"
          ? { kind, source: dataSource, resolve, stillCurrent }
          : { kind, source: dataSource, resolve, stillCurrent, prompt: "SSH password required" },
    });
    return resolve;
  };
  const enterSecret = () => {
    const input = screen.getByLabelText("Password:");
    fireEvent.change(input, { target: { value: "fictional-secret" } });
    return input;
  };
  it("announces pending save and prevents duplicate Enter submissions", async () => {
    const pending = deferred();
    write().mockReturnValue(pending.promise);
    const resolve = show();
    render(<DatabaseDialogs />);
    const input = enterSecret();
    act(() => {
      fireEvent.keyDown(input, { key: "Enter" });
      fireEvent.keyDown(input, { key: "Enter" });
    });
    expect(write()).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Connect" })).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Saving credentials…");
    expect(screen.getByRole("checkbox", { name: "Save password" })).toBeDisabled();
    await act(async () => pending.resolve(ok));
    expect(resolve).toHaveBeenCalledWith(true);
  });
  it("retains masked credentials and save preference after failure and permits retry", async () => {
    const pending = deferred();
    write().mockReturnValueOnce(pending.promise);
    const resolve = show();
    render(<DatabaseDialogs />);
    const input = enterSecret();
    fireEvent.click(screen.getByRole("checkbox", { name: "Save password" }));
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await act(async () => pending.reject(new Error("Remote failure containing fictional-secret")));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Could not save credentials. Check the connection and try again.",
    );
    expect(screen.getByRole("alert")).not.toHaveTextContent("fictional-secret");
    expect(input).toHaveAttribute("type", "password");
    expect(input).toHaveValue("fictional-secret");
    expect(screen.getByRole("checkbox", { name: "Save password" })).toBeChecked();
    expect(resolve).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Connect" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(resolve).toHaveBeenCalledWith(true));
    expect(write()).toHaveBeenLastCalledWith("one", "fictional-secret", true);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it.each(["success", "failure"] as const)(
    "ignores late %s after cancellation without closing a newer prompt",
    async (outcome) => {
      const pending = deferred();
      write().mockReturnValueOnce(pending.promise);
      const resolve = show();
      render(<DatabaseDialogs />);
      enterSecret();
      fireEvent.click(screen.getByRole("button", { name: "Connect" }));
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      const newer = vi.fn();
      act(() => {
        show(newer, () => true, { ...source, id: "two", name: "Other" });
      });
      await act(async () => {
        if (outcome === "success") pending.resolve(ok);
        else pending.reject(new Error("Connection lost after cancel"));
      });
      expect(resolve).toHaveBeenCalledTimes(1);
      expect(resolve).toHaveBeenCalledWith(false);
      expect(newer).not.toHaveBeenCalled();
      expect(screen.getByRole("dialog")).toBeVisible();
    },
  );
  it("refuses a late success after the connection scope changes", async () => {
    let current = true;
    const pending = deferred();
    write().mockReturnValueOnce(pending.promise);
    const resolve = show(vi.fn(), () => current);
    render(<DatabaseDialogs />);
    enterSecret();
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    current = false;
    await act(async () => pending.resolve(ok));
    expect(resolve).toHaveBeenCalledWith(false);
    expect(resolve).not.toHaveBeenCalledWith(true);
  });
  it("does not dispatch credentials when its scope is already stale", () => {
    const resolve = show(vi.fn(), () => false);
    render(<DatabaseDialogs />);
    enterSecret();
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(write()).not.toHaveBeenCalled();
    expect(resolve).toHaveBeenCalledWith(false);
  });
});
