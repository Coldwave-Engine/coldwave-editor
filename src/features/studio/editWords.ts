/**
 * What one of the person's edits by hand was, in words, for the Edits lane and the dock line
 * (time frame 4): from the command this window made it by, as the host keeps it.
 */
import type { EngineEditMark } from "@/platform/ipc";
import type { useTx } from "@/platform/i18n";

type Tx = ReturnType<typeof useTx>;

/** A value as the engine was sent it, said shortly: 112.0 as 112, a word as it is. */
function valueWords(json: string | null): string {
  if (json === null) return "";
  try {
    const value: unknown = JSON.parse(json);
    if (typeof value === "number") return String(value);
    if (typeof value === "string") return value;
    return json;
  } catch {
    return json;
  }
}

/** What an edit was, without who made it: "hero speed 48", "made bat". */
export function editWords(edit: EngineEditMark, tx: Tx): string {
  const thing = edit.thing ?? "";
  const part = edit.part ?? "";
  switch (edit.madeBy) {
    case "world.set":
      return `${thing} ${edit.field ?? part} ${valueWords(edit.value)}`.trim();
    case "world.spawn":
      return tx`made ${thing}`;
    case "world.despawn":
      return tx`took out ${thing}`;
    case "world.insert":
      return tx`${part} put on ${thing}`;
    case "world.remove":
      return tx`${part} taken off ${thing}`;
    default:
      return tx("an edit by hand");
  }
}
