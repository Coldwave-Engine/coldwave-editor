import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setInvokeRoute } from "@/platform/tauriCore";
import { saveInsightArtifact } from "./saveFile";
const mocks = vi.hoisted(() => ({ save: vi.fn<() => Promise<string | null>>() }));
vi.mock("@/platform/dialog", () => ({ save: mocks.save }));
const local = vi.fn(async () => null);
const remote = vi.fn(async () => null);
const original = Object.getOwnPropertyDescriptor(window, "__TAURI_INTERNALS__");
const artifact = { filename: "insight.csv", mimeType: "text/csv", base64: btoa("region,amount"), rows: 1, page: 1 };
beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window, "__TAURI_INTERNALS__", { configurable: true, value: { invoke: local } });
  setInvokeRoute(remote);
  mocks.save.mockResolvedValue("/Users/person/Desktop/insight.csv");
});
afterEach(() => {
  setInvokeRoute(null);
  if (original) Object.defineProperty(window, "__TAURI_INTERNALS__", original);
  else Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
});
it("writes desktop-picked paths only on the desktop when a remote route is active", async () => {
  await saveInsightArtifact(artifact, "csv", () => true);
  expect(local).toHaveBeenCalledWith(
    "fs_create_file_bytes",
    { path: "/Users/person/Desktop/insight.csv", data: Array.from("region,amount", (c) => c.charCodeAt(0)) },
    undefined,
  );
  expect(remote).not.toHaveBeenCalled();
});
it("does not write after the project changes while the desktop picker is open", async () => {
  let current = true;
  mocks.save.mockImplementation(async () => {
    current = false;
    return "/Users/person/Desktop/insight.csv";
  });
  await saveInsightArtifact(artifact, "csv", () => current);
  expect(local).not.toHaveBeenCalled();
  expect(remote).not.toHaveBeenCalled();
});

it("surfaces local write failures without claiming the export succeeded", async () => {
  local.mockRejectedValueOnce({ kind: "permissionDenied", message: "Desktop write denied" });
  await expect(saveInsightArtifact(artifact, "csv", () => true)).rejects.toThrow("Desktop write denied");
  expect(remote).not.toHaveBeenCalled();
});
