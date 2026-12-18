import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cancelDocumentRequest,
  dispatchDocumentRequest,
  registerDocumentRequestTarget,
  type DocumentRequestTarget,
} from "./documentRequests";
const disposers: Array<() => void> = [];
afterEach(() => {
  while (disposers.length) disposers.pop()!();
});
function target(
  id: string,
  pluginId = "test.draw",
  request: DocumentRequestTarget["request"] = vi.fn(async () => '{"ok":true}'),
) {
  const value = {
    pluginId,
    view: "drawing",
    target: id,
    frameId: id,
    read: () => ({
      generation: "same-document",
      version: 3,
      text: "{}",
      readOnly: false,
      name: "a.atelier.json",
      dirty: true,
      recoveryRequired: false,
    }),
    request,
  };
  disposers.push(registerDocumentRequestTarget(value));
  return value;
}
describe("bound document requests", () => {
  it("discovers only the caller's targets and preserves exact split identity", async () => {
    const first = target("first"),
      second = target("second");
    target("foreign", "other.draw");
    const found = JSON.parse(await dispatchDocumentRequest("test.draw", "drawing", null, "list", "{}"));
    expect(found.documents.map((d: { target: string }) => d.target)).toEqual(["first", "second"]);
    expect(found.documents.map((d: { documentId: string }) => d.documentId)).toEqual(["first", "second"]);
    await dispatchDocumentRequest("test.draw", "drawing", "second", "read", "{}");
    expect(first.request).not.toHaveBeenCalled();
    expect(second.request).toHaveBeenCalledOnce();
    await expect(dispatchDocumentRequest("test.draw", "drawing", "foreign", "bad", "{}")).rejects.toThrow(
      "unavailable",
    );
    await expect(dispatchDocumentRequest("test.draw", "other", "first", "bad", "{}")).rejects.toThrow("unavailable");
  });
  it("invalidates a closed frame and sends cancellation to its pending call", async () => {
    let signal: AbortSignal | undefined;
    let finish!: (value: string) => void;
    target(
      "closing",
      "test.draw",
      vi.fn((_id: string, _request: string, s: AbortSignal) => {
        signal = s;
        return new Promise<string>((resolve) => {
          finish = resolve;
        });
      }),
    );
    const response = dispatchDocumentRequest("test.draw", "drawing", "closing", "wait", "{}");
    disposers.pop()!();
    expect(signal!.aborted).toBe(true);
    finish("{}");
    await expect(response).rejects.toThrow("cancelled");
    await expect(dispatchDocumentRequest("test.draw", "drawing", "closing", "new", "{}")).rejects.toThrow(
      "unavailable",
    );
  });
  it("cancels requests independently and rejects oversized UTF-8 payloads", async () => {
    let finish!: (value: string) => void;
    let signal: AbortSignal | undefined;
    target(
      "one",
      "test.draw",
      vi.fn((_id: string, _request: string, s: AbortSignal) => {
        signal = s;
        return new Promise<string>((resolve) => {
          finish = resolve;
        });
      }),
    );
    const response = dispatchDocumentRequest("test.draw", "drawing", "one", "cancel", "{}");
    cancelDocumentRequest("cancel");
    expect(signal!.aborted).toBe(true);
    finish("{}");
    await expect(response).rejects.toThrow("cancelled");
    await expect(dispatchDocumentRequest("test.draw", "drawing", null, "large", "文".repeat(400_000))).rejects.toThrow(
      "1 MiB",
    );
  });
});
