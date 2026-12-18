import { executeAction } from "@/platform/actions";
import { Fragment, memo, useContext, useState, type ReactNode } from "react";
import clsx from "clsx";
import { T } from "@/ui";
import { Icon as KitIcon } from "@/ui/kit/Icon";
import { useTx } from "@/platform/i18n";
import type { EngineComponent, EngineComponentValues } from "@/platform/ipc";
import { projectFolder, relativeTo } from "./model";
import { WhoChanged } from "./WhoChanged";
import { useChangedBy } from "./changedBy";
import { isAtlas, useCooked } from "./assetsCooked";
import { ClipPlaying, useProjectClips } from "./ClipPlaying";
import { plainName } from "./groups";
import { AskedOf, Field, typeOf, useAsked, useChanged } from "./InspectorField";
import { LightKind, ModelRows, reaches, TurnDial } from "./InspectorSolid";
import { DrawsIn, MATERIAL_FIELDS, MeshMaterial } from "./MeshMaterial";
import { TintsRows } from "./TintsRows";
import { RemovePart } from "./PartControls";
import { PartSum, Reading, RowHead, useRested } from "./PartLook";
import { defaultLook, lookField } from "./lookRows";
import { pairName, reachOf, rowsOf, unitOf, writtenBy } from "./partRows";
import { showPart, usePartFolds } from "./parts";
import { useStudio } from "./store";
import { WhyCard } from "./WhyCard";
import { useRecordedHere } from "./recordedHere";
import look from "./PartLook.module.css";
import { TurnBoxes } from "./TurnRow";
import { sameDrawn } from "./sameDrawn";
import styles from "./Studio.module.css";
import { placed } from "./placeNames";

interface PartProps {
  values: EngineComponentValues;
  schema: EngineComponent | undefined;
  /** The game's own part: open until folded by hand, as the place is; the engine's others are folded. */
  own: boolean;
  /** Its name as the frame says it ("Animation" for a Clip); the engine's in plain words when not given. */
  title?: string;
  /** Fields another section shows (a flat sprite's size and layer, in the place). */
  without?: readonly string[];
}

/**
 * One part of the picked thing in the docked Inspector: a head that folds it (folded, it
 * says its values in brief), says where the game declares a part of its own, and takes it
 * off; under it a row a field, or a pair, with the name in the label column. Drawn again
 * only when its own values change (the values keep what did not change, `sharedValues.ts`):
 * an edit in one part does not draw the thing's other parts.
 */
export const DockedPart = memo(
  PartRows,
  (a: PartProps, b: PartProps) =>
    a.values === b.values &&
    a.schema === b.schema &&
    a.own === b.own &&
    a.title === b.title &&
    (a.without ?? []).join() === (b.without ?? []).join(),
);

function PartRows({ values, schema, own, title, without = [] }: PartProps) {
  const tx = useTx();
  const component = values.component;
  // Open at rest as the frame has them: the place, a light, and the game's own parts.
  const open = usePartFolds(
    (s) => s.chosen[component] ?? (component === "Transform" || component === "Light" || (own && !defaultLook(values))),
  );
  const toggle = () => showPart(component, !open);
  const rested = useRested();
  const declared = schema?.declared;
  // Where the game declares it, as the head says a thing's place: the file in the game's folder, the line from 1.
  const project = useStudio((s) => s.project);
  const declaredAt = declared
    ? `${(project && relativeTo(projectFolder(project), declared.file)) ?? declared.file.split(/[\\/]/).pop()}:${declared.line + 1}`
    : null;
  // A thing's clip is one of the project's: picked from them, with the frame it shows before the choice.
  const clips = useProjectClips(component === "Clip" && open);
  const fieldOf = (name: string) => schema?.fields.find((s) => s.name === name);
  const text = (name: string) => {
    const held = values.fields.find((f) => f.name === name)?.value;
    return held?.kind === "text" ? (held.value ?? "") : "";
  };
  // A sprite that draws an atlas shows one of its frames: picked from the frames the cook lists.
  const atlas = useCooked(component === "Sprite" && open && isAtlas(text("image")) ? text("image") : null);
  const atlasFrames = atlas && atlas !== "refused" && atlas.frames ? atlas.frames.map((f) => f.name) : null;
  // A 3D thing's place and size are metres, shown to a hundredth as the depth frame shows them.
  const solid = component === "Transform" && values.fields.some((f) => f.name === "z");
  const light = component === "Light" && !declared;
  const LIGHT: Record<string, FieldAs> = {
    color: { title: tx("Colour"), swatchOnly: true },
    energy: { title: tx("Strength"), places: 2 },
    range: { places: 2, unit: " m" },
  };
  const field = (name: string, layout: "row" | "inPair", mark?: string, as: FieldAs = {}) => {
    const f = values.fields.find((f) => f.name === name)!;
    const declaredField = fieldOf(name);
    if (writtenBy(component, name)) return <Reading key={name} component={component} name={name} value={f.value} />;
    return (
      <Field
        key={name}
        component={component}
        name={name}
        value={f.value}
        ty={declaredField?.ty ?? typeOf(f.value)}
        role={declaredField?.role ?? null}
        range={declaredField?.range ?? reachOf(component, name)}
        layout={layout}
        mark={mark}
        among={
          clips && name === "name"
            ? clips.map((c) => c.name)
            : atlasFrames && name === "frame"
              ? atlasFrames
              : undefined
        }
        before={clips && name === "name" ? <ClipPlaying clips={clips} /> : undefined}
        places={solid ? 2 : undefined}
        {...as}
      />
    );
  };
  // A model's material is a group of its own under it, as the depth frame draws it.
  const model = component === "Mesh" && !declared;
  const section = (
    <section
      className={clsx(styles.part, look.endOf)}
      aria-label={component === "Tint" ? tx("Colour multiplier") : component}
      {...rested}
    >
      <div className={styles.partHead}>
        <button type="button" className={clsx(styles.partFold, look.fold)} aria-expanded={open} onClick={toggle}>
          <KitIcon name={open ? "cd" : "cr"} className={styles.partChevron} />
          {component === "Tint" ? tx("Colour multiplier") : (title ?? plainName(component))}
        </button>
        {!open && values.fields.length > 0 && (
          <span className={styles.partSum}>
            <PartSum values={values} schema={schema} />
          </span>
        )}
        <span className={look.end}>
          {open && declared && (
            // A part the game declares opens where it is declared.
            <button
              type="button"
              className={styles.partAt}
              title={tx("Show in Code")}
              onClick={() => void executeAction("studio.component.open", { component })}
            >
              {declaredAt}
            </button>
          )}
          <RemovePart component={component} />
        </span>
      </div>
      {open && (
        <div className={styles.partBody}>
          {values.fields.length === 0 && (
            <p className={styles.partEmpty}>
              <T>Marker: no fields</T>
            </p>
          )}
          {component === "Tints" && !declared && <TintsRows list={text("list")} />}
          {rowsOf(values)
            .filter(
              (row) =>
                !("name" in row && without.includes(row.name)) &&
                !("names" in row && row.names.every((n) => without.includes(n))),
            )
            .map((row) =>
              model && row.kind === "one" && MATERIAL_FIELDS.includes(row.name) ? null : row.kind === "one" ? (
                light && row.name === "kind" ? (
                  <LightKind key="kind" held={text("kind")} />
                ) : light && row.name === "range" && !reaches(text("kind")) ? null : light && row.name in LIGHT ? (
                  field(row.name, "row", undefined, LIGHT[row.name])
                ) : component === "Mesh" && row.name === "file" && !declared ? (
                  <Fragment key="file">
                    {field("file", "row")}
                    <ModelRows file={text("file") || null} />
                  </Fragment>
                ) : (
                  field(row.name, "row", unitOf(component, row.name), lookField(component, row.name))
                )
              ) : row.kind === "head" ? (
                <RowHead key={row.title} title={row.title} />
              ) : row.kind === "turn" ? (
                <PairRow key="turn" component={component} title={tx("Turn")} names={[...row.names]} mark={<TurnDial />}>
                  <TurnBoxes />
                </PairRow>
              ) : (
                <PairRow
                  key={row.names[0]}
                  component={component}
                  title={pairName(component, row.names[0]!)}
                  names={row.names}
                >
                  {row.names.map((name, i) => field(name, "inPair", row.marks[i]))}
                </PairRow>
              ),
            )}
          {solid && <DrawsIn />}
        </div>
      )}
    </section>
  );
  return model ? (
    <>
      {section}
      <MeshMaterial values={values} schema={schema} />
    </>
  ) : (
    section
  );
}

/** How a field of a light is drawn, as the frame names and shows it. */
type FieldAs = Pick<Parameters<typeof Field>[0], "title" | "places" | "unit" | "swatchOnly">;

/**
 * Two numbers on one row: the row's name, the two, and "Why?" at its end, which asks about
 * the one last given the keyboard (the first until then). Drawn again only when one of its
 * fields would show something new (sameDrawn.ts): an edit of x draws the Position row, not
 * the part's other rows.
 */
export const PairRow = memo(
  PairRowParts,
  (a, b) =>
    a.component === b.component &&
    a.title === b.title &&
    a.quiet === b.quiet &&
    a.names.join() === b.names.join() &&
    sameDrawn(a.mark, b.mark) &&
    sameDrawn(a.children, b.children),
);

function PairRowParts({
  component,
  title,
  names,
  children,
  mark,
  quiet = false,
}: {
  component: string;
  /** The row's name: "Position", "Size". */
  title: string;
  names: string[];
  children: ReactNode;
  /** Drawn at the end of the name's column (the dial beside Turn). */
  mark?: ReactNode;
  /** No "Why?" at its end, as the frame draws an interface node's rows. */
  quiet?: boolean;
}) {
  const tx = useTx();
  const [asked, setAsked] = useState(names[0]!);
  const label = `${component} ${asked}`;
  const changed = useChanged(component, names);
  const wrote = useChangedBy(component, names);
  const by = changed ? null : wrote;
  const thing = useContext(AskedOf);
  const answered = useAsked(component, names);
  // Where a failing test says the run differs, what the recording has for this value (T3).
  const recorded = useRecordedHere(component, names);
  return (
    <>
      <div
        className={styles.kv}
        data-by-row={by?.field}
        onFocus={(e) => {
          const name = (e.target as HTMLElement).closest<HTMLElement>("[data-field]")?.dataset.field;
          if (name && names.includes(name)) setAsked(name);
        }}
      >
        <span className={clsx(styles.kvName, mark && look.marked)}>
          {title}
          {mark}
        </span>
        <span className={clsx(styles.kvValue, names.length > 2 && look.three)}>
          {children}
          <WhoChanged by={by} />
        </span>
        {quiet ? (
          <span />
        ) : (
          <button
            type="button"
            className={styles.kvWhy}
            data-changed={changed || undefined}
            aria-expanded={answered}
            aria-label={tx`Why is ${label} so?`}
            onClick={() => void executeAction("studio.why.value", { component, field: asked })}
          >
            <T>Why?</T>
          </button>
        )}
      </div>
      {recorded !== null && (
        <p className={look.recorded} data-testid="studio-recorded-here">
          {tx("the recording has")} <span>{recorded}</span> {tx("here")}
        </p>
      )}
      {answered && <WhyCard thing={thing} under row={title} pair />}
    </>
  );
}

// Labels the count names this file's parts by in a production build (placeNames.ts).
placed({ PairRow });
