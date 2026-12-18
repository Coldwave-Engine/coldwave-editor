import clsx from "clsx";
import { tx } from "@/platform/i18n";
import { listNavigate } from "@/ui/List";
import type { BrowserSnapshot } from "./types";
import styles from "./Browser.module.css";

export function PageElements({
  nodes,
  selectedRef,
  onSelect,
}: {
  nodes: BrowserSnapshot["nodes"];
  selectedRef: string | null;
  onSelect: (elementRef: string) => void;
}) {
  const selectedIndex = nodes.findIndex((node) => node.elementRef === selectedRef);
  const tabIndex = Math.max(0, selectedIndex);
  return (
    <div
      className={styles.nodes}
      role="listbox"
      aria-label={tx("Page elements")}
      onKeyDown={(event) => {
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        const options = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="option"]'));
        const active = options.findIndex((option) => option === event.target);
        if (active < 0) return;
        const next = listNavigate(event.key, { items: nodes, active });
        if (next === null) return;
        event.preventDefault();
        options[next]?.focus();
        options[next]?.scrollIntoView({ block: "nearest" });
      }}
    >
      {nodes.map((node, index) => (
        <button
          type="button"
          key={node.elementRef}
          role="option"
          tabIndex={index === tabIndex ? 0 : -1}
          aria-selected={selectedRef === node.elementRef}
          className={clsx(styles.node, selectedRef === node.elementRef && styles.selected)}
          onFocus={() => {
            if (selectedRef !== node.elementRef) onSelect(node.elementRef);
          }}
          onClick={() => {
            if (selectedRef !== node.elementRef) onSelect(node.elementRef);
          }}
        >
          <span>{node.role || node.tag}</span>
          <strong>{node.name || node.text || node.tag}</strong>
        </button>
      ))}
    </div>
  );
}
