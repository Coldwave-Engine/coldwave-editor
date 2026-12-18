import { useEffect, useState, useSyncExternalStore, type RefObject } from "react";
import { tx } from "@/platform/i18n";
import { Icon } from "@/ui";
import { displayAgentControl, type DisplayAgentBinding } from "@/workbench/displayAgentControl";
import styles from "./DisplayAgentCursor.module.css";

export function DisplayAgentCursor({
  image,
  container,
  surface,
}: {
  image: RefObject<HTMLImageElement | null>;
  container: RefObject<HTMLDivElement | null>;
  surface: Pick<DisplayAgentBinding, "sessionId" | "geometryRevision" | "width" | "height">;
}) {
  const { binding, activity } = useSyncExternalStore(displayAgentControl.subscribe, displayAgentControl.getSnapshot);
  const [rect, setRect] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  useEffect(() => {
    const node = image.current,
      parent = container.current;
    if (!node || !parent) return;
    const measure = () => {
      const r = node.getBoundingClientRect(),
        p = parent.getBoundingClientRect();
      setRect(
        r.width > 0 && r.height > 0
          ? {
              left: r.left - p.left + parent.scrollLeft - parent.clientLeft,
              top: r.top - p.top + parent.scrollTop - parent.clientTop,
              width: r.width,
              height: r.height,
            }
          : null,
      );
    };
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    observer.observe(parent);
    node.addEventListener("load", measure);
    window.addEventListener("resize", measure);
    parent.addEventListener("scroll", measure);
    measure();
    return () => {
      observer.disconnect();
      node.removeEventListener("load", measure);
      window.removeEventListener("resize", measure);
      parent.removeEventListener("scroll", measure);
    };
  }, [image, container, surface.sessionId, surface.geometryRevision, surface.width, surface.height]);
  if (
    !binding ||
    !activity ||
    !rect ||
    binding.sessionId !== surface.sessionId ||
    binding.geometryRevision !== surface.geometryRevision ||
    binding.width !== surface.width ||
    binding.height !== surface.height
  )
    return null;
  const status =
    activity.phase === "pending"
      ? tx("Agent input pending")
      : activity.phase === "completed"
        ? tx("Agent input completed")
        : tx("Agent input failed");
  const action =
    activity.action === "click"
      ? tx("Click")
      : activity.action === "scroll"
        ? tx("Scroll")
        : activity.action === "text"
          ? tx("Typing")
          : tx("Key");
  return (
    <div className={styles.overlay} style={rect} data-phase={activity.phase}>
      <span role="status" className={styles.status}>
        {status} · {action}
      </span>
      {activity.point && (
        <span
          className={styles.pointer}
          aria-hidden="true"
          style={{ left: activity.point.x * rect.width, top: activity.point.y * rect.height }}
        >
          <Icon name="automation-pointer" size={18} />
          {activity.action === "click" && activity.phase === "completed" && (
            <span key={activity.actionId} className={styles.ripple} />
          )}
        </span>
      )}
    </div>
  );
}
