import { Channel } from "@tauri-apps/api/core";
import { call, commands } from "@/platform/ipc";
import type { DisplayAgentPort } from "./displayAgentHost";

/** Requires the official regenerated bindings for the new Rust commands. */
export function displayAgentPort(): DisplayAgentPort {
  return {
    resume(grant, receive) {
      const events = new Channel<string>();
      events.onmessage = receive;
      return call(
        commands.displayAgentResume(grant.sessionId, grant.expectedSession, grant.scopeEpoch, grant.intent, events),
      );
    },
    async revoke(sessionId, intent) {
      await call(commands.displayAgentRevoke(sessionId, intent));
    },
  };
}
