import { displayAgentControl } from "@/workbench/displayAgentControl";
import type { DisplaySession } from "@/platform/ipc";

export interface DisplayAgentGrant {
  sessionId: string;
  expectedSession: string;
  scopeEpoch: number;
  intent: number;
}
export interface DisplayAgentPort {
  resume(grant: DisplayAgentGrant, receive: (event: string) => void): Promise<DisplaySession>;
  revoke(sessionId: string, intent: number): Promise<void>;
}
export type DisplayAgentStatus = "idle" | "granting" | "active" | "stopping";

/** The injected port is the owning view's typed Tauri channel, never a DOM event source. */
export function createDisplayAgentHost(port: DisplayAgentPort, status: (state: DisplayAgentStatus) => void) {
  let generation = 0;
  let owned: string | null = null;
  let disconnect: (() => void) | undefined;
  let revoking: Promise<void> | null = null;
  const detach = () => {
    ++generation;
    disconnect?.();
    disconnect = undefined;
    displayAgentControl.takeover();
    owned = null;
    status("idle");
  };
  const takeover = (nextIntent: () => number): Promise<void> => {
    if (revoking) return revoking;
    if (!owned) {
      displayAgentControl.takeover();
      return Promise.resolve();
    }
    const id = owned;
    ++generation;
    disconnect?.();
    disconnect = undefined;
    displayAgentControl.takeover();
    status("stopping");
    const work = port.revoke(id, nextIntent()).then(() => {
      if (owned === id) {
        owned = null;
        status("idle");
      }
    });
    revoking = work.finally(() => {
      revoking = null;
    });
    return revoking;
  };
  return {
    needsTakeover: () => owned !== null || revoking !== null,
    detach,
    takeover,
    async resume(
      grant: DisplayAgentGrant,
      current: () => boolean,
      apply: (session: DisplaySession) => void,
      nextIntent: () => number,
    ) {
      if (owned || revoking) throw new Error("Take control before requesting another agent lease");
      const mine = ++generation;
      owned = grant.sessionId;
      status("granting");
      let ready = false;
      let receive: (event: unknown) => void = () => {};
      const buffered: unknown[] = [];
      disconnect = displayAgentControl.connect((listener) => {
        receive = listener;
        return () => {
          receive = () => {};
        };
      });
      try {
        const session = await port.resume(grant, (raw) => {
          if (mine !== generation) return;
          if (!current()) {
            void takeover(nextIntent).catch(() => {});
            return;
          }
          let event: unknown;
          try {
            if (raw.length > 4096) throw new Error("Device Preview event too large");
            event = JSON.parse(raw);
          } catch {
            void takeover(nextIntent).catch(() => {});
            return;
          }
          if (ready) receive(event);
          else if (buffered.length < 16) buffered.push(event);
          else void takeover(nextIntent).catch(() => {});
        });
        if (mine !== generation) return;
        if (!current() || session.id !== grant.sessionId || !session.interactive) {
          await takeover(nextIntent);
          return;
        }
        apply(session);
        ready = true;
        status("active");
        buffered.forEach(receive);
        buffered.length = 0;
      } catch (error) {
        if (mine === generation) await takeover(nextIntent);
        throw error;
      }
    },
  };
}
