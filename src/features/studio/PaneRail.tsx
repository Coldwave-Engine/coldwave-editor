/**
 * The left column folded to a rail, under 1180 wide: three marks (the things, the layers,
 * the assets and tiles); a press slides that view of the column over the picture, and a
 * press anywhere else, or Escape, puts it away.
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { Icon, type IconName } from "./Icon";
import { useNarrow, type Fly } from "./narrow";
import { SceneView } from "./SceneView";
import kit from "@/ui/kit/Kit.module.css";
import look from "./PaneRail.module.css";

const MARKS: [Fly, IconName, string][] = [
  ["things", "thing", "Things"],
  ["layers", "layers", "Layers"],
  ["assets", "image", "Assets and tiles"],
];

export function PaneRail() {
  const tx = useTx();
  const fly = useNarrow((s) => s.fly);
  const out = useRef<HTMLDivElement>(null);
  const flyRef = useRef<HTMLDivElement>(null);
  // How far over the window's foot the transport begins: a window under 760 (make frame 10) slides
  // the pane over the picture alone, the transport, the timeline and the dock in reach under it.
  const [foot, setFoot] = useState(0);
  useLayoutEffect(() => {
    if (!fly) return;
    const measure = () => {
      const box = flyRef.current?.offsetParent?.getBoundingClientRect();
      const transport = [...document.querySelectorAll<HTMLElement>("[data-transport]")].find((t) => t.offsetWidth > 0);
      if (box && transport) setFoot(Math.max(0, box.bottom - transport.getBoundingClientRect().top));
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [fly]);
  // A press outside the slid pane and the rail, or Escape, puts it away.
  useEffect(() => {
    if (!fly) return;
    const away = (e: Event) => {
      const inside = e.target instanceof Node && out.current?.contains(e.target);
      if (e instanceof KeyboardEvent) {
        if (e.key !== "Escape") return;
        // Escape puts the pane away and nothing else: the pick stays, the focus is back on the mark.
        e.preventDefault();
        e.stopPropagation();
        const mark = out.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
        void executeAction("studio.rail.close").then(() => mark?.focus({ preventScroll: true }));
      } else if (!inside) void executeAction("studio.rail.close");
    };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", away, true);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("keydown", away, true);
    };
  }, [fly]);
  return (
    <div ref={out} className={look.wrap} data-testid="studio-rail">
      <div className={look.rail} role="toolbar" aria-label={tx("Panes")} aria-orientation="vertical">
        {MARKS.map(([view, icon, name]) => (
          <button
            key={view}
            type="button"
            className={kit.ib}
            aria-label={tx(name)}
            title={tx(name)}
            aria-pressed={fly === view}
            onClick={() => void executeAction(`studio.rail.${view}`)}
          >
            <Icon name={icon} />
          </button>
        ))}
      </div>
      {fly && (
        <div
          ref={flyRef}
          className={look.fly}
          role="dialog"
          aria-label={tx(MARKS.find(([v]) => v === fly)![2])}
          style={{ "--fly-foot": `${foot}px` } as CSSProperties}
        >
          <SceneView view={fly} />
        </div>
      )}
    </div>
  );
}
