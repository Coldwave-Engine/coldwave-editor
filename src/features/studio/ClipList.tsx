/**
 * The Animation layout's Clips pane, under the assets (rest frame 5): the clips on the picture
 * shown, a row each with how many frames it has, how fast it plays and whether it plays once.
 * A press picks a clip, and so do the arrow keys; the + adds one on this picture.
 */
import { useRef } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { Icon } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
import { shownClips, useClips } from "./clipStore";
import { clipBrief } from "./clips";
import own from "./Clips.module.css";

export function ClipList() {
  const tx = useTx();
  const written = useClips((s) => s.written);
  const picture = useClips((s) => s.sheet);
  const picked = useClips((s) => s.picked);
  const file = useClips((s) => s.file);
  const list = useRef<HTMLDivElement>(null);
  const clips = shownClips({ written, sheet: picture });
  const pick = (name: string) => void executeAction("studio.clip.pick", name);
  const sheet = picture ?? tx("no picture");
  return (
    <div className={own.pane} role="region" aria-label={tx("Clips")} data-testid="studio-clip-list">
      <div className={kit.head}>
        <span className={kit.title}>{tx("Clips")}</span>
        {clips.length > 0 && <span className={own.of}>{sheet}</span>}
        <span className={kit.grow} />
        <button
          type="button"
          className={kit.ib}
          title={tx("A new clip on this sheet")}
          aria-label={tx("A new clip on this sheet")}
          disabled={written === null}
          onClick={() => void executeAction("studio.clip.add")}
        >
          <Icon name="plus" />
        </button>
      </div>
      {clips.length === 0 ? (
        <p className={own.listRest}>
          {written === null
            ? tx`Reading ${file}…`
            : written.clips === null
              ? tx`${file} has no [clips] table.`
              : tx("No clips yet")}
        </p>
      ) : (
        <div
          ref={list}
          className={own.list}
          role="listbox"
          aria-label={tx`The clips of ${sheet}`}
          tabIndex={0}
          aria-activedescendant={picked ? `studio-clip-${picked}` : undefined}
          onKeyDown={(e) => {
            const at = clips.findIndex((c) => c.name === picked);
            const to =
              e.key === "ArrowDown"
                ? Math.min(clips.length - 1, at + 1)
                : e.key === "ArrowUp"
                  ? Math.max(0, at - 1)
                  : e.key === "Home"
                    ? 0
                    : e.key === "End"
                      ? clips.length - 1
                      : -1;
            if (to < 0) return;
            e.preventDefault();
            e.stopPropagation();
            pick(clips[to]!.name);
          }}
        >
          {clips.map((clip) => {
            const { frames, fps, once } = clipBrief(clip);
            const says = [
              frames === null ? null : frames === 1 ? tx("1 frame") : tx`${frames} frames`,
              `${fps}/s`,
              once ? tx("once") : null,
            ].filter(Boolean);
            return (
              <div
                key={clip.name}
                id={`studio-clip-${clip.name}`}
                role="option"
                aria-selected={clip.name === picked}
                className={own.row}
                data-clip={clip.name}
                onClick={() => pick(clip.name)}
              >
                <Icon name="image" small className={own.rowIcon} />
                <span className={own.rowName}>{clip.name}</span>
                <span className={own.rowSays}>{says.join(" · ")}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
