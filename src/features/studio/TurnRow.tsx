/**
 * A 3D thing's turn in the docked Inspector: three angles in degrees, each in the kit's number
 * box with its letter, which drags it. They are the angles a scene file writes (`turn = { x,
 * y, z }`: x pitches, y yaws, z rolls), worked out from the four numbers the engine keeps and
 * back (`turn3d`); the game and its file hold the four.
 */
import { useRef, useState, type PointerEvent } from "react";
import clsx from "clsx";
import { useShallow } from "zustand/react/shallow";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { OWN_KEYS, scrubValue } from "./model";
import { TURN_FIELDS } from "./partRows";
import { turnOf } from "./project3d";
import { useStudio } from "./store";
import { anglesOf, shownAngle, type Angles } from "./turn3d";
import { TURN_KEY } from "./turnEdit";
import { changedKey, setByHand, useTweaks } from "./tweaks";
import look from "./PartLook.module.css";
import rows from "./Studio.module.css";
import { thingById } from "./thingIndex";

const AXES: readonly (keyof Angles)[] = ["x", "y", "z"];

/** A turn is set by the action an agent or a shortcut would run. */
const setAngle = (axis: keyof Angles, degrees: number) => executeAction("studio.setTurn", { axis, degrees });

/** Whether the picked thing's turn stands as a hand set it: its boxes are marked as any set value's. */
function useTurned(): boolean {
  const thing = useStudio((s) => {
    const picked = thingById(s.entities, s.selection);
    return picked ? (picked.name ?? picked.id) : null;
  });
  const now = useStudio(
    useShallow((s) => {
      const part = s.values.find((c) => c.component === "Transform");
      return TURN_FIELDS.map((f) => part?.fields.find((v) => v.name === f)?.value);
    }),
  );
  return useTweaks(
    (s) => thing !== null && TURN_FIELDS.some((f, i) => setByHand(s, changedKey(thing, "Transform", f), now[i])),
  );
}

function AngleBox({ axis, degrees, changed }: { axis: keyof Angles; degrees: number; changed: boolean }) {
  const tx = useTx();
  // In degrees with their sign, as the frame shows a turn.
  const shown = `${shownAngle(degrees)}°`;
  const fresh = { base: shown, draft: shown, touched: false, invalid: false };
  const [edit, setEdit] = useState(fresh);
  const [focused, setFocused] = useState(false);
  // The game's turn wins whenever it changes, except over text being typed or a box that has the keyboard.
  if (edit.base !== shown && !edit.touched && !focused) setEdit(fresh);
  const discarded = useRef(false);
  const drag = useRef<{ x: number; start: number; moved: boolean } | null>(null);
  // One write to the game at a time while the letter is dragged; the newest angle waits its turn.
  const writing = useRef<{ busy: boolean; next: number | null }>({ busy: false, next: null });
  const write = (to: number) => {
    const w = writing.current;
    if (w.busy) {
      w.next = to;
      return;
    }
    w.busy = true;
    void (async () => {
      let sending: number | null = to;
      while (sending !== null) {
        // oxlint-disable-next-line no-await-in-loop -- sends only the latest wanted value, after the one before has landed
        await setAngle(axis, sending);
        sending = w.next;
        w.next = null;
      }
      w.busy = false;
    })();
  };
  const commit = () => {
    if (discarded.current) {
      discarded.current = false;
      return;
    }
    if (!edit.touched) return setEdit(fresh);
    // The sign is how an angle is shown: typed with or without it.
    const draft = edit.draft.trim().replace(/°$/, "").trim();
    const typed = draft === "" ? NaN : Number(draft);
    if (!Number.isFinite(typed)) return setEdit({ ...edit, invalid: true });
    setEdit({ ...edit, touched: false, invalid: false });
    if (`${shownAngle(typed)}°` !== shown) void setAngle(axis, typed);
    else setEdit(fresh);
  };
  const label = tx`Transform turn ${axis}`;
  const end = (e: PointerEvent<HTMLElement>) => {
    if (!drag.current) return;
    if (drag.current.moved) e.preventDefault();
    drag.current = null;
    e.currentTarget.releasePointerCapture(e.pointerId);
  };
  return (
    <span className={rows.kvOne}>
      <span className={rows.fieldEdit}>
        <span
          className={clsx(rows.num, edit.invalid && rows.numInvalid, changed && look.set)}
          data-field={`turn_${axis}`}
          data-changed={changed || undefined}
        >
          <i
            className={clsx(rows.numMark, rows.fieldScrub)}
            title={tx`Degrees about ${axis}: drag to change`}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              drag.current = { x: e.clientX, start: degrees, moved: false };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              const d = drag.current;
              if (!d) return;
              const dx = e.clientX - d.x;
              if (!d.moved && Math.abs(dx) < 3) return;
              d.moved = true;
              // A degree a pixel; a tenth with Shift held.
              write(scrubValue("float", d.start, dx * 10, e.shiftKey));
            }}
            onPointerUp={end}
            onPointerCancel={end}
          >
            {axis.toUpperCase()}
          </i>
          <input
            className={rows.numInput}
            value={edit.draft}
            inputMode="decimal"
            spellCheck={false}
            autoComplete="off"
            aria-label={label}
            aria-invalid={edit.invalid || undefined}
            {...{ [OWN_KEYS]: edit.touched || undefined }}
            data-studio-field
            onChange={(e) => {
              discarded.current = false;
              setEdit({ ...edit, draft: e.target.value, touched: true, invalid: false });
            }}
            onFocus={() => {
              discarded.current = false;
              setFocused(true);
            }}
            onBlur={() => {
              setFocused(false);
              commit();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") commit();
              else if (e.key === "Escape") {
                discarded.current = true;
                setEdit(fresh);
              }
            }}
          />
        </span>
      </span>
    </span>
  );
}

/** The three boxes of the Turn row, and under them what the engine said when it refused a turn. */
export function TurnBoxes() {
  const turn = useStudio(
    useShallow((s) => {
      const part = s.values.find((c) => c.component === "Transform");
      const [x, y, z, w] = TURN_FIELDS.map((name) => {
        const value = part?.fields.find((f) => f.name === name)?.value;
        return value?.kind === "number" ? value.value : null;
      });
      return turnOf(x ?? null, y ?? null, z ?? null, w ?? null);
    }),
  );
  const refused = useStudio((s) => (s.refused?.field === TURN_KEY ? s.refused.message : null));
  const changed = useTurned();
  if (!turn) return null;
  const angles = anglesOf(turn);
  return (
    <>
      {AXES.map((axis) => (
        <AngleBox key={axis} axis={axis} degrees={angles[axis]} changed={changed} />
      ))}
      {refused && (
        <p role="alert" className={rows.kvProblem}>
          {refused}
        </p>
      )}
    </>
  );
}
