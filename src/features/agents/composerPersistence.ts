import type { ComposerDraft } from "./composerModel";
import { validAgentContextReference } from "@/workbench/agentContext";

const prefix = "openidea.agents.composers.v1:";
const MAX_BYTES = 512 * 1024;
// Conversation IDs URI-encode five components of up to 4096 characters each.
const MAX_CONVERSATION_KEY = 192 * 1024;

export function readComposerDrafts(scope: string): Map<string, ComposerDraft> {
  try {
    const text = localStorage.getItem(prefix + scope);
    if (!text || text.length > MAX_BYTES) return new Map();
    const value: unknown = JSON.parse(text);
    if (!Array.isArray(value) || value.length > 32) return new Map();
    const entries: [string, ComposerDraft][] = [];
    for (const entry of value) {
      if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== "string") continue;
      if (entry[0].length > (entry[0].startsWith("conversation:") ? MAX_CONVERSATION_KEY : 256)) continue;
      const d = entry[1] as (Partial<ComposerDraft> & { imagesOmitted?: boolean }) | null;
      if (
        !d ||
        typeof d.text !== "string" ||
        d.text.length > 65536 ||
        !Array.isArray(d.references) ||
        d.references.length > 16 ||
        !d.references.every(validAgentContextReference) ||
        d.references.filter((r) => r.kind === "recipient").length > 1 ||
        typeof d.requestId !== "string" ||
        !d.requestId ||
        d.requestId.length > 160
      )
        continue;
      const files = Array.isArray(d.files)
        ? d.files
            .filter(
              (f) =>
                f &&
                typeof f.path === "string" &&
                typeof f.rel === "string" &&
                f.path.length < 4096 &&
                f.rel.length < 4096,
            )
            .slice(0, 64)
            .map(({ path, rel, attached }) => ({ path, rel, ...(attached === true ? { attached: true } : {}) }))
        : [];
      entries.push([
        entry[0],
        {
          text: d.text,
          files,
          images: [],
          references: d.references.map(({ providerId, id, kind, label, token, uri, text, root }) => ({
            providerId,
            id,
            kind,
            label,
            token,
            ...(uri ? { uri } : {}),
            text,
            root,
          })),
          requestId: d.imagesOmitted ? crypto.randomUUID() : d.requestId,
          ...(typeof d.routeId === "string" && d.routeId.length < 160 ? { routeId: d.routeId } : {}),
        },
      ]);
    }
    return new Map(entries);
  } catch {
    return new Map();
  }
}

/** Only bounded draft text and reference metadata. Image bytes never enter this store. */
export function writeComposerDrafts(scope: string, drafts: ReadonlyMap<string, ComposerDraft>) {
  try {
    const previous = drafts.get("home:previous");
    const candidates = [...drafts].filter(([id]) => id !== "home:previous");
    if (previous) candidates.push(["home:previous", previous]);
    const entries = candidates
      .filter(
        ([id, d]) =>
          id === "home:previous" || d.text || d.routeId || d.references?.length || d.files.some((f) => f.attached),
      )
      .slice(-32)
      .map(([id, d]) => [
        id,
        {
          text: d.text,
          files: d.files,
          references: d.references ?? [],
          requestId: d.requestId ?? "",
          ...(d.images.length ? { imagesOmitted: true } : {}),
          ...(d.routeId ? { routeId: d.routeId } : {}),
        },
      ]);
    const text = JSON.stringify(entries);
    if (text.length <= MAX_BYTES) localStorage.setItem(prefix + scope, text);
    else localStorage.removeItem(prefix + scope);
  } catch {
    /* Storage can be unavailable; the in-memory draft remains intact. */
  }
}
