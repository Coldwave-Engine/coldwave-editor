import type { AgentImage } from "@/bindings";
import { useChromeFilter } from "@/workbench/chromeFilter";
import { ImageStrip } from "../ImageStrip";
import styles from "../Session.module.css";

/**
 * The pictures a tool gave back, under its row. A layout the chrome filter marks `framed` draws
 * a row as its frame does, with nothing under it, so there the strip is left out.
 */
export function ToolImages({ images }: { images: AgentImage[] }) {
  const framed = useChromeFilter((state) => state.filter?.framed === true);
  if (framed || images.length === 0) return null;
  return (
    <div className={styles.toolImages}>
      <ImageStrip images={images} />
    </div>
  );
}
