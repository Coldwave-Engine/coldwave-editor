import { parseDocument, serializeDocument, DocumentError } from "./core.mjs";
import { diffScenes } from "./transactions.mjs";

export async function restoreReviewedRecord({
  adapter,
  recovery,
  record,
  resolveRecovery,
  onReserved,
  prepareScene = (scene) => scene,
}) {
  const recovered = parseDocument(record.draftText);
  const current = adapter.snapshot();
  if (recovered.documentId !== current.document.documentId || record.documentId !== recovered.documentId)
    throw new DocumentError("wrong-document", "Export this recovery copy as a separate drawing");
  const reservation = await recovery.reserve(
    {
      documentId: recovered.documentId,
      draftText: record.draftText,
      generation: current.generation,
      version: current.version,
      frameId: current.frameId,
      pending: true,
    },
    record.revision,
  );
  onReserved?.(reservation);
  const scene = prepareScene(recovered.scene);
  await adapter.commit(
    [...diffScenes(current.document.scene, scene), { op: "provenance", provenance: recovered.provenance }],
    {
      base: { generation: current.generation, version: current.version },
      transactionId: `recovery:${crypto.randomUUID()}`,
    },
  );
  const committed = adapter.snapshot();
  await recovery.complete(
    {
      documentId: committed.document.documentId,
      draftText: serializeDocument(committed.document),
      generation: committed.generation,
      version: committed.version,
      frameId: committed.frameId,
      pending: false,
    },
    reservation.revision,
  );
  await resolveRecovery({ generation: committed.generation, version: committed.version });
  adapter.setBlocked(false);
  return committed;
}
