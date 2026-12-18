/** Window requests from the built-in MCP server, answered through window-scoped IPC. */
import { tx } from "@/platform/i18n";
import { invokeLocal } from "@/platform/tauriCore";
import { insightService } from "@/workbench/insightService";
import { useProject } from "@/platform/project";
import { create } from "zustand";
import { executeActionOrThrow } from "@/platform/actions";
import { call, commands, type McpUiRequest } from "@/platform/ipc";
import { editorService } from "@/workbench/contributions";

type Confirm = Extract<McpUiRequest, { type: "confirm" }> & { id: number; error?: string };
export const useMcpConfirms = create<{ queue: Confirm[] }>(() => ({ queue: [] }));
export type Respond = (id: number, allow: boolean, error?: string) => Promise<void>;
const respond: Respond = async (id, allow, error) => {
  await call(commands.mcpRespond(id, allow, error ?? null));
};
const sending = new Set<number>();
const insightRequests = new Map<number, AbortController>();
export function dropConfirm(id: number) {
  insightRequests.get(id)?.abort();
  insightRequests.delete(id);
  sending.delete(id);
  useMcpConfirms.setState((s) => ({ queue: s.queue.filter((c) => c.id !== id) }));
}
export function answerConfirm(c: Confirm, allow: boolean, send: Respond = respond) {
  dropConfirm(c.id);
  sending.add(c.id);
  void send(c.id, allow).then(
    () => sending.delete(c.id),
    (error: unknown) => {
      if (!sending.delete(c.id)) return;
      useMcpConfirms.setState((s) => ({ queue: [{ ...c, error: String(error) }, ...s.queue] }));
    },
  );
}
export function denyAll(send: Respond = respond) {
  for (const request of insightRequests.values()) request.abort();
  insightRequests.clear();
  const queue = useMcpConfirms.getState().queue;
  useMcpConfirms.setState({ queue: [] });
  sending.clear();
  for (const c of queue) void send(c.id, false).catch(() => {});
}
export async function handleMcpRequest(
  id: number,
  request:
    | McpUiRequest
    | { type: "insight"; project: string; projectSessionId: string; method: string; params: string },
  send: Respond = respond,
  editor = editorService,
) {
  if (request.type === "insight") {
    const abort = new AbortController();
    insightRequests.set(id, abort);
    let data: string | null = null;
    let error: string | null = null;
    try {
      if (
        useProject.getState().opening ||
        useProject.getState().project?.root !== request.project ||
        !request.projectSessionId ||
        useProject.getState().project?.sessionId !== request.projectSessionId
      )
        throw new Error(tx("Insight project changed"));
      data = JSON.stringify(await insightService()(request.method, JSON.parse(request.params), abort.signal));
      if (new TextEncoder().encode(data).length > 1024 * 1024) {
        data = null;
        throw new Error(tx("Insight response exceeds the size limit"));
      }
    } catch (e) {
      data = null;
      error = String(e).slice(0, 1000);
    } finally {
      insightRequests.delete(id);
    }
    if (!abort.signal.aborted) await invokeLocal("mcp_respond_data", { id, data, error });
    return;
  }
  if (request.type === "confirm") {
    useMcpConfirms.setState((s) =>
      s.queue.some((c) => c.id === id) ? s : { queue: [...s.queue, { ...request, id }] },
    );
    return;
  }
  if (request.type === "runConfiguration") {
    // A run configuration an agent started: a Run tool window tab, as if the user pressed Run.
    try {
      await executeActionOrThrow("run.mcpStart", request.config);
      await send(id, true);
    } catch (error) {
      await send(id, false, error instanceof Error ? error.message : String(error)).catch(() => {});
    }
    return;
  }
  if (request.type === "agentRun") {
    // The Run tool window starts it in the agent tab; the answer says whether it started.
    try {
      const { name, command, cwd, env } = request;
      await executeActionOrThrow("run.agentStart", { name, command, cwd, env });
      await send(id, true);
    } catch (error) {
      await send(id, false, error instanceof Error ? error.message : String(error)).catch(() => {});
    }
    return;
  }
  try {
    await editor().openFile(request.path, {
      selection: request.line != null ? { line: request.line - 1, col: (request.column ?? 1) - 1 } : undefined,
      focus: true,
    });
    await send(id, true);
  } catch (error) {
    await send(id, false, String(error)).catch(() => {});
  }
}
