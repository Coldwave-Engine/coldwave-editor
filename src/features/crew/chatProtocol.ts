import type { CrewChatRequest, CrewChatScope, CrewChatSelection } from "@/bindings";
import { tx } from "@/platform/i18n";

export const CREW_CHAT = "crew.native";
export const CREW_AGENT = "crew-native";
let origin = "";
/** The Crew server set in Settings; empty while Crew is not connected. */
export const crewOrigin = () => origin;
export function setCrewOrigin(value: string) {
  origin = value;
}
export const notConnected = () => tx("Not connected: set a server in Settings");
export type ChatScope = CrewChatScope;
export type ChatSelection = CrewChatSelection;
export type ChatOperation = CrewChatRequest;
export type Attempt = { text: string; clientId: string };
export interface ChatBackend {
  request(scope: ChatScope, operation: ChatOperation, signal: AbortSignal): Promise<unknown>;
  valid(scope: ChatScope): boolean;
  owner?(): unknown;
  subscribe(listener: () => void): () => void;
  attempt(key: string): Attempt | undefined;
  saveAttempt(key: string, attempt?: Attempt): void;
}
export const row = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
export const identifier = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_.-]{1,128}$/.test(value) && value !== "." && value !== "..";
export function text(value: unknown, limit = 262144): string {
  if (value == null) return "";
  if (typeof value !== "string" || value.length > limit) throw invalid();
  return value;
}
export const invalid = () => new Error(tx("Crew returned an invalid response."));
export const denied = () => new Error(origin ? tx("Crew access changed. Reconnect your account.") : notConnected());
export class CrewChatError extends Error {
  constructor(public status: number) {
    super(
      [401, 403].includes(status)
        ? tx("Crew access changed. Reconnect your account.")
        : tx("Crew could not complete the request. Try again."),
    );
  }
}
