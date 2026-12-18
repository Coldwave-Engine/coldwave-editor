import { tx } from "@/platform/i18n";
import type { DocumentAttachment, DocumentAttachmentOptions } from "@/editor/api";
import type { DocumentManager } from "./document";
import { loadDocumentAttachment } from "./engine";

export async function attachDocument(
  manager: DocumentManager,
  path: string,
  options: DocumentAttachmentOptions = {},
): Promise<DocumentAttachment> {
  const release = manager.retainForConstruction(path);
  const opening = manager.acquire(path);
  try {
    const [model, { attachAcquiredDocument }] = await Promise.all([opening, loadDocumentAttachment()]);
    await manager.whenSettled();
    if (!manager.isCurrent(model)) {
      manager.release(model);
      throw new Error(tx("The project changed while opening the editor"));
    }
    return attachAcquiredDocument(model, options);
  } catch (error) {
    void opening.then((model) => manager.release(model)).catch(() => {});
    throw error;
  } finally {
    release();
  }
}
