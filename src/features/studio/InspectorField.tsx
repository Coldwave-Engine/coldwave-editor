/**
 * One value of the picked thing, set as its kind asks: a number that scrubs, a text, a switch,
 * a colour, a choice, a slider, a map of several lines. The card in the picture and the docked
 * Inspector's rows are both made of it. With it, what a row asks of "Why?" and whether a
 * value stands as a hand set it.
 */
import { executeAction } from "@/platform/actions";
import {
  createContext,
  memo,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import clsx from "clsx";
import { useShallow } from "zustand/react/shallow";
import { showContextMenu, T } from "@/ui";
import { useTx } from "@/platform/i18n";
import { call, commands, type EngineValue } from "@/platform/ipc";
import {
  ENTITY_ROLE,
  fieldKind,
  shownText,
  hexToColor,
  OWN_KEYS,
  parseField,
  projectPath,
  sameValue,
  scrubValue,
  controlOf,
  type FieldKind,
  type Reach,
} from "./model";
import { whenLeft } from "./focus";
import { useUnwritable } from "./unwritable";
import { WhoChanged } from "./WhoChanged";
import { useChangedBy } from "./changedBy";
import { plainName } from "./groups";
import { Choice, ImageValue, Tick } from "./PartLook";
import { choicesOf } from "./partRows";
import { changedKey, setByHand, useTweaks } from "./tweaks";
import { is3D } from "./space";
import { usePick } from "./pick";
import { useStudio } from "./store";
import { useWhy } from "./why";
import { WhyCard } from "./WhyCard";
import look from "./PartLook.module.css";
import styles from "./Studio.module.css";
import { placed } from "./placeNames";
import { sameData } from "./settled";
import { thingById, thingNamed } from "./thingIndex";

/** The picked thing's name, for a "Why?" answer hung under one of its rows. */
export const AskedOf = createContext("");

/** Whether "Why?" was asked about one of these fields of the picked thing. */
export function useAsked(component: string, fields: readonly string[]): boolean {
  return useWhy(
    (s) =>
      s.ask?.kind === "value" &&
      s.ask.entity === useStudio.getState().selection &&
      s.ask.component === component &&
      fields.includes(s.ask.field),
  );
}

/** Whether a value of these fields of the picked thing stands as a hand set it: its "Why?" stays seen. */
export function useChanged(component: string, fields: readonly string[]): boolean {
  const thing = useStudio((s) => {
    const picked = thingById(s.entities, s.selection);
    return picked ? (picked.name ?? picked.id) : null;
  });
  const now = useStudio(
    useShallow((s) => {
      const part = s.values.find((c) => c.component === component);
      return fields.map((f) => part?.fields.find((v) => v.name === f)?.value);
    }),
  );
  return useTweaks(
    (s) => thing !== null && fields.some((f, i) => setByHand(s, changedKey(thing, component, f), now[i])),
  );
}

export function typeOf(value: EngineValue): string {
  if (value.kind === "bool") return "bool";
  if (value.kind === "int") return "i32";
  return value.kind === "number" ? "f32" : "str";
}

/** A field edit is a command like any other: it runs the action an agent or a shortcut would. */
const setField = (component: string, field: string, value?: EngineValue, now = false) =>
  executeAction("studio.setField", { component, field, value, now });

/** One write to the game at a time while a field is dragged; the newest value waits its turn. */
function useLatestWrite(component: string, name: string) {
  const state = useRef<{ busy: boolean; next: EngineValue | null }>({ busy: false, next: null });
  return (value: EngineValue) => {
    const s = state.current;
    if (s.busy) {
      s.next = value;
      return;
    }
    s.busy = true;
    void (async () => {
      let sending: EngineValue | null = value;
      while (sending) {
        // oxlint-disable-next-line no-await-in-loop -- sends only the latest wanted value, after the one before has landed
        await setField(component, name, sending);
        sending = s.next;
        s.next = null;
      }
      s.busy = false;
    })();
  };
}

/**
 * A field, drawn again only when what it shows changed: a row of a part whose one field was
 * edited does not draw its other fields. Its value is the one held while unchanged
 * (`sharedValues.ts`); a reach, bounds or words worked out anew are compared as data.
 */
export const Field = memo(FieldRow, (a, b) =>
  (Object.keys({ ...a, ...b }) as (keyof FieldProps)[]).every((key) =>
    key === "range" || key === "bounds" || key === "among" ? sameData(a[key], b[key]) : Object.is(a[key], b[key]),
  ),
);

type FieldProps = Parameters<typeof FieldRow>[0];

function FieldRow({
  component,
  name,
  value,
  ty,
  role,
  range,
  layout = "card",
  mark,
  among,
  choiceWord,
  inherited = false,
  before,
  after,
  bounds,
  title,
  places,
  unit = "",
  swatchOnly = false,
  quiet = false,
}: {
  component: string;
  name: string;
  value: EngineValue;
  ty: string;
  role: string | null;
  /** The reach the engine declares for it, which decides what it is set with. */
  range: Reach | null;
  /**
   * The card in the picture (its own grid), a row of the docked Inspector (the name in the
   * label column, "Why?" at the row's end), or one half of such a row's pair (the value only).
   */
  layout?: "card" | "row" | "inPair";
  /** In a pair: the letter in the number's box (X, Y), which drags it. */
  mark?: string;
  /** The words a text takes here, where the game and not the engine fixes them (a project's clips). */
  among?: readonly string[];
  /** Words for fixed engine choices, without changing the values sent. */
  choiceWord?: (value: string) => string;
  /** A negative material override means the model’s value; never show it as zero on a slider. */
  inherited?: boolean;
  /** Drawn before the value in a row (the frame a clip shows). */
  before?: ReactNode;
  /** Drawn after the value in a row (a model override's "..."). */
  after?: ReactNode;
  /** A number typed or dragged is held to these two (a model's Rough and Metal, 0 to 1); the row draws no slider for it. */
  bounds?: { min: number; max: number };
  /** The row's name where it is not the field's own ("Strength" for a light's energy). */
  title?: string;
  /** A number shown to this many places (metres to a hundredth), and the unit after it (" m"). */
  places?: number;
  unit?: string;
  /** A colour as the frame's Colour row: the swatch and its six letters, no field to type in. */
  swatchOnly?: boolean;
  /** A row the frame draws with no "Why?" at its end and no way to a thing (an interface node's rows). */
  quiet?: boolean;
}) {
  const tx = useTx();
  const [editModel, setEditModel] = useState(false);
  const id = useId();
  const kind = fieldKind(ty, role, component, name);
  const key = `${component}.${name}`;
  const refused = useStudio((s) => (s.refused?.field === key ? s.refused.message : null));
  const solid = useStudio((s) => is3D(s.components));
  // A 2D place is written to a tenth of a pixel; a 3D one is in metres, and is shown as any number.
  const shown = inherited
    ? tx("From model")
    : places !== undefined && value.kind === "number" && value.value !== null
      ? `${value.value.toFixed(places)}${unit}`
      : shownText(value, kind, solid ? undefined : component, name) +
        (value.kind === "number" || value.kind === "int" ? unit : "");
  // A text that names a thing: the engine says so (an empty one too), or, from an engine that
  // marks no field, it holds the name of a thing in the game. Not a quiet row's: an interface
  // node's event is a word of the game's, whatever thing has that name.
  const links = useStudio(
    (s) =>
      !quiet &&
      kind === "text" &&
      value.kind === "text" &&
      (role === ENTITY_ROLE || (value.value !== "" && thingNamed(s.entities, value.value) !== undefined)),
  );
  const waiting = usePick(
    (s) => s.link?.component === component && s.link.field === name && s.link.entity === useStudio.getState().selection,
  );
  // `sent`: the text last committed, so Enter and the blur after it send once.
  // `touched`: typed into and not yet committed, so the playing game does not write over it.
  // `back`: how many times this value was put back to the file's because its write was refused.
  const back = useUnwritable((s) => s.back[key] ?? 0);
  const fresh = {
    base: shown,
    draft: shown,
    invalid: null as string | null,
    sent: null as string | null,
    touched: false,
    back,
  };
  const [edit, setEdit] = useState(fresh);
  // Where the caret is: a field the person is in shows what they see there, never a value the
  // game moved to under it; it catches up when they leave it.
  const [focused, setFocused] = useState(false);
  // The game's value wins whenever it changes (a step, a reset, a write, the game playing),
  // except over text being typed or a field that has the keyboard; and always when what was
  // set here was put back because the folder would not take it.
  if ((edit.base !== shown && !edit.touched && !focused) || edit.back !== back) setEdit(fresh);
  const { draft, invalid } = edit;
  const write = useLatestWrite(component, name);
  const drag = useRef<{ x: number; start: number; moved: boolean } | null>(null);

  // Escape threw the typed text away; the blur that may follow it must not send that text.
  const discarded = useRef(false);
  // The text last sent, known at once: Enter and a blur can both arrive before the field is
  // drawn again, and the second must see the first's send, which `edit` does not hold yet.
  // With the count of puts back it was sent under: put back since, the same text is sent again.
  const sentNow = useRef<{ text: string; back: number } | null>(null);

  const commit = (now = false) => {
    if (discarded.current) {
      discarded.current = false;
      return;
    }
    // Nothing typed since the last send: what is shown is the game's, maybe an older value of
    // it. It is never sent back; the field takes the game's value as it is now.
    if (!edit.touched) {
      setEdit(fresh);
      if (now) void setField(component, name, undefined, true);
      return;
    }
    // The unit is how the number is shown, not part of it: typed with or without it.
    const typed = unit && draft.trim().endsWith(unit.trim()) ? draft.trim().slice(0, -unit.trim().length) : draft;
    const parsed = parseField(ty, typed, role, value.kind === "int" || value.kind === "number" ? value.value : null);
    if (!parsed.ok) {
      setEdit({ ...edit, invalid: parsed.message });
      return;
    }
    const sentAlready = sentNow.current?.text === draft && sentNow.current.back === edit.back;
    if (edit.sent === draft || sentAlready || (sameValue(parsed.value, value) && !refused)) {
      setEdit({ ...edit, invalid: null, touched: false });
      if (now) void setField(component, name, undefined, true);
      return;
    }
    setEditModel(false);
    sentNow.current = { text: draft, back: edit.back };
    setEdit({ ...edit, invalid: null, sent: draft, touched: false });
    void setField(component, name, heldTo(parsed.value), now);
  };
  const hold = (n: number) => (bounds ? Math.min(bounds.max, Math.max(bounds.min, n)) : n);
  const heldTo = (v: EngineValue): EngineValue =>
    bounds && (v.kind === "int" || v.kind === "number") && v.value !== null ? { ...v, value: hold(v.value) } : v;
  const problem = invalid ? tx(invalid) : refused;
  const label = `${component} ${name}`;
  const scrubs =
    (kind === "int" || kind === "float" || kind === "unit") && (value.kind === "int" || value.kind === "number");

  const number = value.kind === "int" || value.kind === "number" ? (value.value ?? 0) : 0;
  const control = scrubs && !inherited ? controlOf(kind, range) : "field";
  const [low, high] = [range?.min ?? 0, range?.max ?? 1];

  const scrubStart = (e: PointerEvent<HTMLElement>) => {
    if (!scrubs || inherited || e.button !== 0 || value.value === null) return;
    drag.current = { x: e.clientX, start: value.value, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const scrubMove = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || !scrubs) return;
    const dx = e.clientX - d.x;
    if (!d.moved && Math.abs(dx) < 3) return;
    d.moved = true;
    const next = hold(scrubValue(kind === "int" ? "int" : "float", d.start, dx, e.shiftKey));
    write(kind === "int" ? { kind: "int", value: next } : { kind: "number", value: next });
  };
  const scrubEnd = (e: PointerEvent<HTMLElement>) => {
    if (!drag.current) return;
    // A press that never moved is a click on the label: it focuses the field as usual.
    if (drag.current.moved) e.preventDefault();
    drag.current = null;
    e.currentTarget.releasePointerCapture(e.pointerId);
  };

  const docked = layout !== "card";
  const scrub = {
    onPointerDown: scrubStart,
    onPointerMove: scrubMove,
    onPointerUp: scrubEnd,
    onPointerCancel: scrubEnd,
  };
  const menu = (e: MouseEvent) => {
    // Text being typed keeps the menu every text field has.
    if ((e.target as Element).closest("input, textarea") || kind === "unknown") return;
    e.preventDefault();
    const arg = { component, field: name };
    showContextMenu(e, [
      { kind: "action", action: "studio.why.value", arg, label: tx("Why?") },
      { kind: "separator" },
      { kind: "action", action: "studio.field.copy", arg, label: tx("Copy") },
      { kind: "action", action: "studio.field.paste", arg, label: tx("Paste") },
      { kind: "separator" },
      { kind: "action", action: "studio.field.reset", arg, label: tx("Reset") },
    ]);
  };
  const nameLabel = (
    <label
      className={clsx(docked ? styles.kvName : styles.fieldName, scrubs && !inherited && styles.fieldScrub)}
      htmlFor={kind === "bool" ? undefined : id}
      title={
        inherited ? tx("Type a number from 0 to 1 to override the model") : scrubs ? tx`${ty}: drag to change` : ty
      }
      {...scrub}
    >
      {title ?? plainName(name)}
    </label>
  );
  const changed = useChanged(component, [name]);
  // An agent's write is said until a person sets the value: then it stands as theirs.
  const wrote = useChangedBy(component, [name]);
  const by = layout === "row" && !changed ? wrote : null;
  const held = value.kind === "text" ? value.value : null;
  const choices =
    !docked || kind !== "text" || held === null
      ? null
      : among
        ? among.includes(held) || held === ""
          ? among
          : [...among, held]
        : choicesOf(component, name, held, solid);
  const input =
    control === "choice" || (kind === "color" && (layout === "inPair" || swatchOnly)) ? null : (
      <input
        id={id}
        className={clsx(
          docked && scrubs ? styles.numInput : styles.input,
          docked && !scrubs && styles.inputDocked,
          !(docked && scrubs) && inputStyle(kind),
          problem && styles.inputInvalid,
        )}
        value={draft}
        title={inherited ? tx("Type a number from 0 to 1 to override the model") : undefined}
        readOnly={kind === "unknown"}
        inputMode={kind === "int" || kind === "float" || kind === "unit" ? "decimal" : "text"}
        spellCheck={false}
        autoComplete="off"
        aria-label={label}
        aria-invalid={problem ? true : undefined}
        {...{ [OWN_KEYS]: edit.touched || undefined }}
        data-studio-field
        aria-describedby={problem ? `${id}-problem` : undefined}
        onChange={(e) => {
          discarded.current = false;
          sentNow.current = null;
          setEdit({ ...edit, draft: e.target.value, sent: null, touched: true });
        }}
        onFocus={() => {
          discarded.current = false;
          setFocused(true);
        }}
        onBlur={(e) => {
          setFocused(false);
          // Left by the person, not taken for a moment by the conversation coming up (focus.ts).
          if (kind !== "unknown") whenLeft(e.currentTarget, () => commit());
        }}
        onKeyDown={(e) => {
          if (kind === "unknown") return;
          if (e.key === "Enter") commit(e.metaKey || e.ctrlKey);
          else if (e.key === "Escape") {
            discarded.current = true;
            setEdit(fresh);
          }
        }}
      />
    );
  const editor =
    inherited && !editModel ? (
      <Choice
        label={label}
        value=""
        choices={["", "override"]}
        word={(v) => (v === "" ? tx("From model") : tx("Set a value…"))}
        changed={false}
        onPick={(v) => setEditModel(v === "override")}
      />
    ) : kind === "bool" ? (
      <span className={styles.neutralCheck}>
        {mark && (
          <span className={styles.boolMark} aria-hidden>
            {mark}
          </span>
        )}
        <Tick label={label} value={value} set={(on) => void setField(component, name, { kind: "bool", value: on })} />
      </span>
    ) : docked && kind === "image" ? (
      <ImageValue of={component} name={shown} label={label} />
    ) : choices ? (
      <Choice
        label={label}
        value={shown}
        choices={choices}
        word={choiceWord}
        changed={changed}
        onPick={(value) => void setField(component, name, { kind: "text", value })}
      />
    ) : (
      <span className={clsx(styles.fieldEdit, links && styles.fieldLinks)}>
        {kind === "color" && !input && !swatchOnly && <span className={look.tintMark}>{mark}</span>}
        {kind === "color" && (
          <Swatch
            hex={shown}
            label={label}
            className={swatchOnly ? look.colour : input ? undefined : look.tint}
            onPick={(color) => write({ kind: "int", value: color })}
          />
        )}
        {kind === "color" && swatchOnly && <span className={look.hex}>{shown.replace("#", "")}</span>}
        {kind === "unit" && value.kind === "number" && (
          <input
            type="range"
            className={styles.range}
            min={0}
            max={1}
            step={0.01}
            value={Math.min(1, Math.max(0, value.value ?? 0))}
            aria-label={tx`${label} slider`}
            onChange={(e) => write({ kind: "number", value: Number(e.target.value) })}
          />
        )}
        {control === "choice" && (
          <span className={styles.choice} role="radiogroup" aria-label={label}>
            {Array.from({ length: high - low + 1 }, (_, i) => low + i).map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={n === number}
                className={styles.choiceOne}
                onClick={() => write({ kind: "int", value: n })}
              >
                {n}
              </button>
            ))}
          </span>
        )}
        {control === "slider" && kind !== "unit" && (
          <input
            type="range"
            className={styles.range}
            min={low}
            max={high}
            step={range?.step ?? (kind === "int" ? 1 : (high - low) / 200)}
            value={Math.min(high, Math.max(low, number))}
            aria-label={tx`${label} slider`}
            onChange={(e) => {
              const next = Number(e.target.value);
              write(kind === "int" ? { kind: "int", value: Math.round(next) } : { kind: "number", value: next });
            }}
          />
        )}
        {kind === "lines" ? (
          <textarea
            id={id}
            className={clsx(styles.input, styles.lines, problem && styles.inputInvalid)}
            rows={Math.min(12, Math.max(3, draft.split("\n").length))}
            wrap="off"
            value={draft}
            spellCheck={false}
            autoComplete="off"
            aria-label={label}
            aria-invalid={problem ? true : undefined}
            {...{ [OWN_KEYS]: edit.touched || undefined }}
            data-studio-field
            aria-describedby={problem ? `${id}-problem` : undefined}
            onFocus={() => {
              discarded.current = false;
              setFocused(true);
            }}
            onChange={(e) => {
              discarded.current = false;
              sentNow.current = null;
              setEdit({ ...edit, draft: e.target.value, sent: null, touched: true });
            }}
            onBlur={(e) => {
              setFocused(false);
              whenLeft(e.currentTarget, () => commit());
            }}
            onKeyDown={(e) => {
              // Enter is a new row of the map; the field is sent when it is left.
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) commit(true);
              else if (e.key === "Escape") {
                discarded.current = true;
                setEdit(fresh);
              }
            }}
          />
        ) : docked && scrubs && input ? (
          // A number in its box; in a pair the letter before it drags it, as the row's name does.
          <span
            className={clsx(styles.num, problem && styles.numInvalid, changed && look.set)}
            data-field={name}
            data-changed={changed || undefined}
          >
            {mark && (
              <i
                className={clsx(styles.numMark, styles.fieldScrub, layout === "row" && look.unit)}
                title={tx`${ty}: drag to change`}
                {...scrub}
              >
                {mark}
              </i>
            )}
            {input}
          </span>
        ) : (
          input
        )}
        {links && (
          // The field names another thing: a press on that thing in the picture fills it.
          <button
            type="button"
            className={styles.fieldPick}
            aria-pressed={waiting}
            aria-label={tx`Fill ${label} by pressing a thing in the game`}
            onClick={() => void executeAction("studio.field.link", { component, field: name })}
            onKeyDown={(e) => {
              if (e.key !== "Escape" || !waiting) return;
              e.stopPropagation();
              void executeAction("studio.field.link");
            }}
          >
            {waiting ? <T>Cancel</T> : <T>Pick</T>}
          </button>
        )}
        {kind === "image" && !docked && <ImagePreview name={shown} />}
      </span>
    );
  const asks = kind !== "unknown" && kind !== "lines" && !quiet;
  const thing = useContext(AskedOf);
  const answered = useAsked(component, [name]) && layout === "row";
  const whyWord = (
    // The one door to "Why?" that is seen: a quiet word at the row's end.
    <button
      type="button"
      className={docked ? styles.kvWhy : styles.fieldWhy}
      data-changed={(docked && changed) || undefined}
      aria-expanded={docked ? answered : undefined}
      aria-label={tx`Why is ${label} so?`}
      onClick={() => void executeAction("studio.why.value", { component, field: name })}
    >
      <T>Why?</T>
    </button>
  );
  const problemLine = problem && (
    <p id={`${id}-problem`} role="alert" className={docked ? styles.kvProblem : styles.fieldProblem}>
      {problem}
    </p>
  );

  if (layout === "inPair") {
    return (
      <>
        <span
          className={kind === "bool" || kind === "color" ? look.loose : styles.kvOne}
          data-field={scrubs ? undefined : name}
          onContextMenu={menu}
        >
          {editor}
        </span>
        {problemLine}
      </>
    );
  }
  if (layout === "row") {
    return (
      <>
        <div
          className={clsx(styles.kv, kind === "lines" && styles.kvTall)}
          data-by-row={by ? name : undefined}
          data-row={name}
          onContextMenu={menu}
        >
          {nameLabel}
          <span className={styles.kvValue}>
            {before}
            {editor}
            {after}
            {problemLine}
            <WhoChanged by={by} />
          </span>
          {asks ? whyWord : kind === "lines" ? null : <span />}
        </div>
        {answered && <WhyCard thing={thing} under row={plainName(name)} />}
      </>
    );
  }
  return (
    <div className={clsx(styles.field, kind === "lines" && styles.fieldTall)} onContextMenu={menu}>
      {nameLabel}
      {editor}
      {asks && whyWord}
      {problemLine}
    </div>
  );
}

function inputStyle(kind: FieldKind): string | undefined {
  if (kind === "unknown") return styles.inputReadOnly;
  if (kind === "unit") return clsx(styles.inputNumber, styles.inputShort);
  return kind === "text" || kind === "image" ? undefined : styles.inputNumber;
}

/** The picture a field names, small; nothing when the file is missing or is not a picture. */
export function ImagePreview({
  name,
  className = styles.imagePreview,
  testId = "studio-image",
}: {
  name: string;
  className?: string;
  testId?: string;
}) {
  const project = useStudio((s) => s.project);
  const path = project ? projectPath(project, name) : null;
  const [loaded, setLoaded] = useState<{ path: string; url: string } | null>(null);
  useEffect(() => {
    if (!path) return;
    let current = true;
    call(commands.fsReadImage(path))
      .then((url) => current && setLoaded({ path, url }))
      .catch(() => current && setLoaded(null));
    return () => {
      current = false;
    };
  }, [path]);
  if (!path || loaded?.path !== path) return null;
  return <img className={className} src={loaded.url} alt="" draggable={false} data-testid={testId} />;
}

/** The colour itself; pressing it opens the system's colour picker. */
function Swatch({
  hex,
  label,
  className,
  onPick,
}: {
  hex: string;
  label: string;
  className?: string;
  onPick: (color: number) => void;
}) {
  const tx = useTx();
  return (
    <input
      type="color"
      className={clsx(styles.swatch, className)}
      value={hex}
      aria-label={tx`${label} colour`}
      onChange={(e) => {
        const color = hexToColor(e.target.value);
        if (color !== null) onPick(color);
      }}
    />
  );
}

// Labels the count names this file's parts by in a production build (placeNames.ts).
placed({ Field });
