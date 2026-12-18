import type { RunId } from "@/bindings";

export interface RunSessionHandle {
  sessionId: string;
  runId: RunId;
  configId: string;
  name: string;
  status: "starting" | "running" | "stopping" | "finished" | "failed";
  exitCode: number | null;
  httpPort?: number;
}

export interface RunSessionService {
  configurations(): Promise<readonly { id: string; name: string; local: boolean }[]>;
  start(
    configId: string,
    options?: { launchParams?: Readonly<Record<string, string>>; requireLocal?: boolean },
  ): Promise<RunSessionHandle>;
  list(): readonly RunSessionHandle[];
  get(runId: RunId): RunSessionHandle | undefined;
  subscribe(runId: RunId, listener: (session: RunSessionHandle | undefined) => void): () => void;
  stop(runId: RunId): Promise<void>;
}

let service: RunSessionService | undefined;

/** Consumers keep process identity; the Run feature remains its lifecycle owner. */
export function provideRunSessions(value: RunSessionService): () => void {
  service = value;
  return () => {
    if (service === value) service = undefined;
  };
}

export function runSessions(): RunSessionService | undefined {
  return service;
}
