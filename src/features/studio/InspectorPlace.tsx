/**
 * A flat game's place, as the docked Inspector's frame has it: one Transform section with
 * Position, Size, Turn, Scale, Pivot and Layer. The engine keeps these in several parts (r289:
 * `Transform` holds x and y; `Rotation` the turn, `Scale` and `Pivot` their two each; the part
 * that draws the thing its size and layer), so each row reads the part that holds it. A part the
 * thing does not have yet is shown at the engine's default, quiet (there is nothing to ask Why?
 * of), and setting it gives the thing the part first (`studio.setField`). In a game that names
 * its layers the Layer row is a choice of those names and then the number ("actors ▾  # 3"):
 * a name picked writes its number; a game that names none has the number alone.
 */
import clsx from "clsx";
import type { ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { useTx } from "@/platform/i18n";
import type { EngineComponent, EngineComponentValues, EngineValue } from "@/platform/ipc";
import { Icon as KitIcon } from "@/ui/kit/Icon";
import { executeAction } from "@/platform/actions";
import { Field, typeOf, useChanged } from "./InspectorField";
import { PairRow } from "./InspectorPart";
import { DRAWERS, layerChoices, layerName, layerNames } from "./layerNames";
import { Choice } from "./PartLook";
import { showPart, usePartFolds } from "./parts";
import look from "./PartLook.module.css";
import { useStudio } from "./store";
import styles from "./Studio.module.css";

/** The drawing part whose size and layer the place shows, and which of its fields it takes. */
export function placeDrawer(values: readonly EngineComponentValues[]): { part: string; fields: string[] } | null {
  for (const part of DRAWERS) {
    const held = values.find((c) => c.component === part);
    if (!held) continue;
    const number = (name: string) => {
      const v = held.fields.find((f) => f.name === name)?.value;
      return v && (v.kind === "number" || v.kind === "int") ? (v.value ?? 0) : null;
    };
    const [w, h] = [number("w"), number("h")];
    // A sprite of 0 by 0 is its picture's own size: no size of its own to show.
    const sized = w !== null && h !== null && (part !== "Sprite" || w !== 0 || h !== 0);
    const fields = [...(sized ? ["w", "h"] : []), ...(number("layer") !== null ? ["layer"] : [])];
    return { part, fields };
  }
  return null;
}

export function FlatPlace({
  values,
  components,
}: {
  values: readonly EngineComponentValues[];
  components: readonly EngineComponent[];
}) {
  const tx = useTx();
  const open = usePartFolds((s) => s.chosen.Transform ?? true);
  const drawer = placeDrawer(values);
  const angle = held("Rotation", "angle");
  const turn =
    angle && (angle.value.kind === "number" || angle.value.kind === "int") ? Number(angle.value.value ?? 0) : 0;
  function held(part: string, name: string): { value: EngineValue; ty: string; has: boolean } | null {
    const schema = components.find((c) => c.name === part)?.fields.find((f) => f.name === name);
    const own = values.find((c) => c.component === part)?.fields.find((f) => f.name === name)?.value;
    const value = own ?? schema?.default;
    if (!value) return null;
    return { value, ty: schema?.ty ?? typeOf(value), has: own !== undefined };
  }
  const row = (
    part: string,
    title: string,
    names: readonly string[],
    marks: readonly string[],
    after?: ReactNode,
    before?: ReactNode,
  ) => {
    const fields = names.map((name) => held(part, name));
    if (fields.some((f) => f === null)) return null;
    const has = fields.every((f) => f!.has);
    return (
      <PairRow key={`${part}.${names[0]}`} component={part} title={title} names={[...names]} quiet={!has}>
        {before}
        {names.map((name, i) => (
          <Field
            key={name}
            component={part}
            name={name}
            value={fields[i]!.value}
            ty={fields[i]!.ty}
            role={null}
            range={null}
            layout="inPair"
            mark={marks[i]}
          />
        ))}
        {after}
      </PairRow>
    );
  };
  return (
    <section className={clsx(styles.part, look.endOf)} aria-label="Transform" data-place="flat">
      <div className={styles.partHead}>
        <button
          type="button"
          className={clsx(styles.partFold, look.fold)}
          aria-expanded={open}
          onClick={() => showPart("Transform", !open)}
        >
          <KitIcon name={open ? "cd" : "cr"} className={styles.partChevron} />
          {tx("Transform")}
        </button>
        {!open && <span className={styles.partSum}>{tx("position, size, turn, scale, pivot, layer")}</span>}
      </div>
      {open && (
        <div className={styles.partBody}>
          {row("Transform", tx("Position"), ["x", "y"], ["X", "Y"])}
          {drawer?.fields.includes("w") && row(drawer.part, tx("Size"), ["w", "h"], ["W", "H"])}
          {row("Rotation", tx("Turn"), ["angle"], ["°"], <TurnDial degrees={turn} />)}
          {row("Scale", tx("Scale"), ["x", "y"], ["X", "Y"])}
          {row("Pivot", tx("Pivot"), ["x", "y"], ["X", "Y"])}
          {drawer?.fields.includes("layer") &&
            row(drawer.part, tx("Layer"), ["layer"], ["#"], undefined, <LayerChoice part={drawer.part} />)}
        </div>
      )}
    </section>
  );
}

/**
 * The layer as a choice of the game's names for its layers, before the number: nothing in a
 * game that names none, or from an engine that says no names. The engine keeps the number, so
 * a name picked is written as its number (`studio.setField`, as the number's own field writes
 * it); a layer with no name says so, and stays what it is.
 */
function LayerChoice({ part }: { part: string }) {
  const tx = useTx();
  const names = useStudio(useShallow((s) => layerNames(s.components, part)));
  const number = useStudio((s) => {
    const value = s.values.find((c) => c.component === part)?.fields.find((f) => f.name === "layer")?.value;
    return value?.kind === "int" ? value.value : null;
  });
  const changed = useChanged(part, ["layer"]);
  if (names.length === 0 || number === null) return null;
  return (
    <Choice
      label={tx("Layer name")}
      value={String(number)}
      choices={layerChoices(names, number).map(String)}
      word={(of) => layerName(names, Number(of)) ?? tx("no name")}
      changed={changed}
      onPick={(of) =>
        void executeAction("studio.setField", {
          component: part,
          field: "layer",
          value: { kind: "int", value: Number(of) },
        })
      }
    />
  );
}

/**
 * The dial at the end of Turn, as the frame's: its hand at the thing's turn, anticlockwise from
 * the right as the engine turns a flat thing (`Rotation.angle`, degrees). It only shows: the
 * field and the picture's T are where a turn is made.
 */
function TurnDial({ degrees }: { degrees: number }) {
  const at = (-degrees * Math.PI) / 180;
  return (
    <svg
      className={look.flatDial}
      viewBox="0 0 22 22"
      aria-hidden="true"
      data-testid="studio-turn-dial"
      data-degrees={degrees}
    >
      <circle cx="11" cy="11" r="9.5" fill="none" stroke="currentColor" />
      <path
        d={`M11 11L${(11 + 8 * Math.cos(at)).toFixed(2)} ${(11 + 8 * Math.sin(at)).toFixed(2)}`}
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <circle cx="11" cy="11" r="1.5" fill="currentColor" />
    </svg>
  );
}
