/**
 * A sun's Time of day, the Inspector's first section on the thing that holds the time of day
 * (the world frame's sky, W6; skySource.ts): the hour it is turned for, which scrubs, where the
 * sun stands in the sky, and the scene's lamps, which come on after sundown. Scrubbing is a preview: the
 * engine draws the sun so in the running game and nothing is written until Keep, which writes
 * its Transform's and its Light's lines as one change; Put back sets the game back.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import clsx from "clsx";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { Icon as KitIcon } from "@/ui/kit/Icon";
import kit from "@/ui/kit/Kit.module.css";
import look from "./PartLook.module.css";
import { showPart, usePartFolds } from "./parts";
import { useStudio } from "./store";
import { useSunPreview } from "./sunPreview";
import { LAMPS_FOLLOW_IN_GAME, readLamps, useLamps } from "./skySource";
import { clockOf, hourOf, MINUTE, typedHour } from "./timeOfDay";
import { anglesOf } from "./turn3d";
import { turnOf } from "./project3d";
import { TURN_FIELDS } from "./partRows";
import own from "./SunHour.module.css";
import styles from "./Studio.module.css";

/** The section's own fold, beside the parts'. */
const FOLD = "Time of day";

/** The picked thing's turn in degrees as the game has it now; null without one. */
function useAngles() {
  return useStudio((s) => {
    const fields = s.values.find((c) => c.component === "Transform")?.fields;
    const [x, y, z, w] = TURN_FIELDS.map((name) => {
      const value = fields?.find((f) => f.name === name)?.value;
      return value?.kind === "number" ? value.value : null;
    });
    const turn = turnOf(x ?? null, y ?? null, z ?? null, w ?? null);
    return turn ? JSON.stringify(anglesOf(turn)) : null;
  });
}

const preview = (hour: number) => void executeAction("studio.sun.hour", ((hour % 24) + 24) % 24);

export function SunHour() {
  const tx = useTx();
  const open = usePartFolds((s) => s.chosen[FOLD] ?? true);
  const said = useAngles();
  const angles = said ? (JSON.parse(said) as { x: number; y: number; z: number }) : null;
  const previewing = useSunPreview((s) => s.preview);
  const lamps = useLamps((s) => s.lamps);
  const things = useStudio((s) => s.entities.length);
  // Which things are lamps, asked again when the things change.
  useEffect(() => {
    void readLamps();
  }, [things]);
  const count = lamps?.length ?? 0;
  const hour = previewing?.hour ?? (angles ? hourOf(angles) : null);
  const shown = hour === null ? "" : clockOf(hour);
  const [draft, setDraft] = useState<string | null>(null);
  const drag = useRef<{ x: number; start: number; moved: boolean } | null>(null);
  const up = angles ? -angles.x : null;
  const round = angles ? ((Math.round(angles.y) % 360) + 360) % 360 : null;
  const high = up === null ? "" : up.toFixed(1);

  const typed = () => {
    if (draft === null) return;
    const at = typedHour(draft);
    setDraft(null);
    if (at !== null) preview(at);
  };
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") typed();
    else if (e.key === "Escape") {
      setDraft(null);
      if (previewing) void executeAction("studio.sun.putBack");
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      const by = (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 15 : 1) * MINUTE;
      setDraft(null);
      preview((hour ?? 12) + by);
    }
  };
  // Drawn along, a pixel is a minute; with Shift, a quarter of an hour.
  const scrub = {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      drag.current = { x: e.clientX, start: hour ?? 12, moved: false };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const d = drag.current;
      if (!d) return;
      const dx = e.clientX - d.x;
      if (!d.moved && Math.abs(dx) < 3) return;
      d.moved = true;
      preview(d.start + Math.round(dx) * (e.shiftKey ? 15 : 1) * MINUTE);
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => {
      if (drag.current?.moved) e.preventDefault();
      drag.current = null;
      e.currentTarget.releasePointerCapture(e.pointerId);
    },
  };

  return (
    <section className={clsx(styles.part, look.endOf)} aria-label={tx("Time of day")}>
      <div className={styles.partHead}>
        <button
          type="button"
          className={clsx(styles.partFold, look.fold)}
          aria-expanded={open}
          onClick={() => showPart(FOLD, !open)}
        >
          <KitIcon name={open ? "cd" : "cr"} className={styles.partChevron} />
          {tx("Time of day")}
        </button>
        {!open && shown && <span className={styles.partSum}>{shown}</span>}
      </div>
      {open && (
        <div className={styles.partBody}>
          <div className={styles.kv}>
            <label
              className={clsx(styles.kvName, styles.fieldScrub)}
              htmlFor="studio-time-of-day"
              title={tx("Drag to change the hour: a minute a pixel, with Shift a quarter of an hour")}
              {...scrub}
            >
              {tx("Time")}
            </label>
            <span className={styles.kvValue}>
              <span className={styles.num}>
                <input
                  id="studio-time-of-day"
                  className={styles.numInput}
                  value={draft ?? shown}
                  placeholder={tx("turned by hand")}
                  spellCheck={false}
                  autoComplete="off"
                  aria-label={tx("Time of day")}
                  onChange={(e) => setDraft(e.target.value)}
                  onBlur={typed}
                  onKeyDown={key}
                />
              </span>
            </span>
          </div>
          {up !== null && round !== null && (
            <div className={styles.kv}>
              <span className={styles.kvName}>{tx("Sun")}</span>
              <span className={clsx(styles.kvValue, kit.mn, own.value)} data-testid="studio-sun-stands">
                {tx`${high}° up, ${round}°`}
              </span>
            </div>
          )}
          {lamps !== null && (
            <div className={styles.kv}>
              <span className={styles.kvName}>{tx("Lamps")}</span>
              <span
                className={clsx(styles.kvValue, own.value)}
                data-testid="studio-sun-lamps"
                // In the played game each lamp stays as written until the engine has a rule for it.
                data-lamps={count}
                title={[
                  count === 1 ? tx("1 lamp") : tx`${count} lamps`,
                  LAMPS_FOLLOW_IN_GAME
                    ? ""
                    : tx("In the preview. The played game keeps each lamp as its scene writes it."),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              >
                {/* The frame's words, on one line; how many lamps is the row's title. */}
                {count === 0 ? tx("none in this scene") : tx("on, as the sun goes down")}
              </span>
            </div>
          )}
          <p className={own.note}>
            {previewing
              ? tx("A preview: the engine draws the sun so, and nothing is written until Keep.")
              : count > 0
                ? tx("Scrub the time: the sun follows, and the lamps come on after sundown.")
                : tx("Scrub the time: the sun's turn, colour and strength follow.")}
          </p>
          {previewing && (
            <div className={own.actions}>
              <button
                type="button"
                className={clsx(kit.btn, kit.quiet)}
                onClick={() => void executeAction("studio.sun.putBack")}
              >
                {tx("Put back")}
              </button>
              <button
                type="button"
                className={clsx(kit.btn, kit.forward)}
                onClick={() => void executeAction("studio.sun.keep")}
              >
                {tx("Keep")}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
