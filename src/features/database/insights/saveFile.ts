import { invokeLocal } from "@/platform/tauriCore";
import type { InsightArtifact } from "./export";
/** The desktop picker returns a desktop path, even in a remote project. */
export async function saveInsightArtifact(
  artifact: InsightArtifact,
  format: "csv" | "svg" | "png",
  current: () => boolean,
) {
  if (!current()) return;
  const { save } = await import("@/platform/dialog");
  if (!current()) return;
  const path = await save({
    defaultPath: artifact.filename,
    filters: [{ name: format.toUpperCase(), extensions: [format] }],
  });
  if (!path || !current()) return;
  const data = Array.from(atob(artifact.base64), (c) => c.charCodeAt(0));
  try {
    await invokeLocal("fs_create_file_bytes", { path, data });
  } catch (error) {
    if (error && typeof error === "object" && "message" in error && typeof error.message === "string")
      throw new Error(error.message, { cause: error });
    throw error;
  }
}
