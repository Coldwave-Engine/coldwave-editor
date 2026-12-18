import { useEffect, useId, useRef } from "react";
import { executeActionOrThrow } from "@/platform/actions";
import { tx } from "@/platform/i18n";
import type { DisplayInput } from "@/platform/ipc";
import { useDisplay } from "./displayStore";
import { DisplayAgentCursor } from "./DisplayAgentCursor";
import { displayHelp } from "./displayCapabilities";
import styles from "./AppWindows.module.css";

const run = (id: string, arg?: unknown) => void executeActionOrThrow(id, arg).catch(() => {});
const send = (input: DisplayInput) => run("preview.displayInput", input);
export function WindowPreview({ fit, bezel = true }: { fit: boolean; bezel?: boolean }) {
  const { session, frame } = useDisplay();
  const image = useRef<HTMLImageElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const help = useId();
  useEffect(() => {
    const blur = () => run("preview.displayMode", false);
    window.addEventListener("blur", blur);
    return () => window.removeEventListener("blur", blur);
  }, []);
  const hasFrame = !!frame;
  useEffect(() => {
    const node = image.current;
    if (!node || !session?.interactive) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = node.getBoundingClientRect();
      send({
        type: "scroll",
        x: (event.clientX - rect.left) / rect.width,
        y: (event.clientY - rect.top) / rect.height,
        deltaX: Math.max(-600, Math.min(600, event.deltaX)),
        deltaY: Math.max(-600, Math.min(600, event.deltaY)),
      });
    };
    node.addEventListener("wheel", wheel, { passive: false });
    return () => node.removeEventListener("wheel", wheel);
  }, [session?.interactive, hasFrame]);
  if (!session) return null;
  const interactive = session.interactive;
  return (
    <div
      ref={container}
      className={styles.canvas}
      data-fit={fit}
      data-bezel={!!session.simulator && bezel}
      onPointerDownCapture={() => run("preview.takeDisplayControl")}
      onKeyDownCapture={() => run("preview.takeDisplayControl")}
    >
      <span id={help} className={styles.help}>
        {displayHelp(session)}
      </span>
      {!frame && <p role="status">{tx("Waiting for the app-window frame…")}</p>}
      {frame && (
        <img
          ref={image}
          draggable={false}
          width={frame.width}
          height={frame.height}
          className={styles.frame}
          src={frame.png ? `data:image/png;base64,${frame.png}` : `data:image/jpeg;base64,${frame.jpeg}`}
          alt={session.simulator ? tx("Live simulator preview") : tx("Live app-window preview")}
          tabIndex={interactive ? 0 : undefined}
          aria-describedby={help}
          onClick={(event) => {
            if (!interactive) return;
            event.currentTarget.focus();
            const r = event.currentTarget.getBoundingClientRect();
            send({ type: "click", x: (event.clientX - r.left) / r.width, y: (event.clientY - r.top) / r.height });
          }}
          onKeyDown={(event) => {
            if (
              !interactive ||
              event.metaKey ||
              event.ctrlKey ||
              event.altKey ||
              event.key === "Tab" ||
              event.key === "Escape"
            )
              return;
            if (
              ["Enter", "Backspace", "Delete", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)
            ) {
              event.preventDefault();
              event.stopPropagation();
              send({ type: "key", key: event.key });
            } else if ([...event.key].length === 1) {
              event.preventDefault();
              event.stopPropagation();
              send({ type: "text", text: event.key });
            }
          }}
        />
      )}
      {frame && <DisplayAgentCursor image={image} container={container} surface={frame} />}
    </div>
  );
}
