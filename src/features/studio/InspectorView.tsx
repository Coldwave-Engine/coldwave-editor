import { executeAction } from "@/platform/actions";
import { Fragment, useState } from "react";
import { T } from "@/ui";
import { useTx } from "@/platform/i18n";
import type { EngineComponent, EngineComponentValues } from "@/platform/ipc";
import { GameCard } from "./GameCard";
import { gamesOwn, plainName, shortCard } from "./groups";
import { AskedOf, Field, typeOf } from "./InspectorField";
import { DockedHead, thingNamed, Whereabouts } from "./InspectorHead";
import { DockedPart } from "./InspectorPart";
import { skySourceOf } from "./skySource";
import { SunHour } from "./SunHour";
import { AddPart } from "./PartControls";
import { usePartFolds } from "./parts";
import { ReadInspector } from "./ReadOnly";
import { useOnlyRead } from "./onlyRead";
import { useUnopened } from "./Unopened";
import { NodeSays, useNode } from "./NodeSays";
import { NotRunning } from "./NotRunning";
import { useStudio } from "./store";
import { useThingRows } from "./ThingsList";
import { useWhy } from "./why";
import { is3D } from "./space";
import { FlatParts } from "./InspectorFlat";
import { WhyAnswer } from "./WhyAnswer";
import { WhyCard } from "./WhyCard";
import styles from "./Studio.module.css";
import { placed } from "./placeNames";

/** The docked inspector: the picked thing, or what to do to pick one. */
export function InspectorView() {
  const phase = useStudio((s) => s.phase);
  const selection = useStudio((s) => s.selection);
  // Opened only to read: the game itself, as its project file writes it.
  const unopened = useUnopened() !== null;
  const unrun = useOnlyRead() || unopened;
  if (unrun && phase !== "ready") return <ReadInspector />;
  if (phase !== "ready") return <NotRunning />;
  // Nothing picked: the game itself, its head and its tuning numbers (rest frame 4).
  if (!selection) return <GameCard />;
  return (
    <div className={styles.inspector}>
      <ThingValues />
    </div>
  );
}

/**
 * The picked thing: what it is called, where it is written, and its values as fields made
 * from the game's own schemas. Docked it shows everything; as the card in the picture
 * (`compact`) it shows what the game itself declares, and the engine's parts on request.
 */
export function ThingValues({ compact = false }: { compact?: boolean }) {
  const selection = useStudio((s) => s.selection);
  const values = useStudio((s) => s.values);
  const components = useStudio((s) => s.components);
  const rows = useThingRows();
  const entities = useStudio((s) => s.entities);
  const tx = useTx();
  const [open, setOpen] = useState<string[]>([]);
  // "Why?" answers where the values were, for the thing it was asked about.
  const asked = useWhy((s) => (s.ask !== null && s.ask.entity === selection ? s.ask : null));
  const why = asked !== null;
  const chosen = usePartFolds((s) => s.chosen);
  // A node of the interface shows what the frame shows of one, in place of its parts.
  const node = useNode(selection);
  if (!selection) return null;
  const schemaOf = (name: string) => components.find((s) => s.name === name);
  const named = thingNamed(rows, entities, selection);
  // A flat game's thing is shown as the frame draws it: its place whole, its parts in the person's words.
  const flat = !is3D(components) && values.some((c) => c.component === "Transform");
  const header = (
    <>
      <div className={styles.subject} title={selection}>
        <span className={styles.subjectName}>{named.name}</span>
        <Whereabouts group={named.group} />
      </div>
    </>
  );
  // An engine that says where components are declared says which are the game's own.
  const declaredParts = components.some((c) => c.declared)
    ? new Set(components.filter((c) => c.declared).map((c) => c.name))
    : null;
  // A value asked about hangs its answer under its row while that row is shown.
  const askedRowShown =
    asked?.kind === "value" &&
    values.some((c) => c.component === asked.component && c.fields.some((f) => f.name === asked.field)) &&
    (chosen[asked.component] ?? (asked.component === "Transform" || gamesOwn(asked.component, declaredParts)));
  if (!compact) {
    return (
      <AskedOf.Provider value={named.name}>
        <DockedHead selection={selection} />
        {/* A question that is not about a row shown (the thing itself, a pixel, a part folded) is answered at the top. */}
        {why && !askedRowShown && <WhyCard thing={named.name} />}
        {node ? (
          <NodeSays entity={selection} />
        ) : (
          <>
            {/* The thing that holds the time of day has it first, above its parts (the world frame's sky). */}
            {skySourceOf(selection, values)?.kind === "sun-light" && <SunHour />}
            {flat ? (
              <FlatParts values={values} components={components} declaredParts={declaredParts} />
            ) : (
              values.map((c) => (
                <DockedPart
                  key={c.component}
                  values={c}
                  schema={schemaOf(c.component)}
                  own={gamesOwn(c.component, declaredParts)}
                />
              ))
            )}
            <AddPart />
          </>
        )}
      </AskedOf.Provider>
    );
  }
  if (why) {
    return (
      <>
        {header}
        <WhyAnswer />
      </>
    );
  }
  // A 3D thing's card says where it is as the docked Inspector does (D10): Position X, Y and Z,
  // its Turn and its Size, never a flat X and Y.
  const place3d = is3D(components) ? values.find((c) => c.component === "Transform") : undefined;
  const short = shortCard(place3d ? values.filter((c) => c !== place3d) : values, declaredParts);
  const part = (name: string) => values.find((c) => c.component === name)!;
  return (
    <>
      {header}
      {place3d && (
        <div data-testid="studio-card-place3d">
          <DockedPart values={place3d} schema={schemaOf("Transform")} own title={tx("Place")} />
        </div>
      )}
      {short.place.length > 0 && (
        <section className={styles.component} aria-label={tx("Place")}>
          {short.place.map(([component, name]) => (
            <SchemaField
              key={`${component}.${name}`}
              values={part(component)}
              schema={schemaOf(component)}
              name={name}
            />
          ))}
        </section>
      )}
      {short.own.map((name) => (
        <ComponentCard key={name} values={part(name)} schema={schemaOf(name)} bare={false} />
      ))}
      {short.lines.length > 0 && (
        <div className={styles.parts}>
          {short.lines.map(({ component, says }) =>
            part(component).fields.length === 0 ? (
              <span key={component} className={styles.partLine}>
                {plainName(component)}
              </span>
            ) : (
              <Fragment key={component}>
                <div className={styles.partRow}>
                  <button
                    type="button"
                    className={styles.partLine}
                    aria-expanded={open.includes(component)}
                    onClick={() =>
                      setOpen(open.includes(component) ? open.filter((o) => o !== component) : [...open, component])
                    }
                  >
                    {plainName(component)}
                    {says && <span className={styles.partSays}> · {says}</span>}
                  </button>
                  {component === "Tilemap" && (
                    <button
                      type="button"
                      className={styles.partDoes}
                      data-testid="studio-paint-tiles"
                      onClick={() => void executeAction("studio.tiles.paint")}
                    >
                      <T>Paint</T>
                    </button>
                  )}
                </div>
                {open.includes(component) && (
                  <ComponentCard values={part(component)} schema={schemaOf(component)} bare />
                )}
              </Fragment>
            ),
          )}
        </div>
      )}
    </>
  );
}

/** One field of a part, typed as the game's schema says. */
function SchemaField({
  values,
  schema,
  name,
}: {
  values: EngineComponentValues;
  schema: EngineComponent | undefined;
  name: string;
}) {
  const f = values.fields.find((f) => f.name === name);
  const declared = schema?.fields.find((s) => s.name === name);
  if (!f) return null;
  return (
    <Field
      component={values.component}
      name={f.name}
      value={f.value}
      ty={declared?.ty ?? typeOf(f.value)}
      role={declared?.role ?? null}
      range={declared?.range ?? null}
    />
  );
}

function ComponentCard({
  values,
  schema,
  bare,
}: {
  values: EngineComponentValues;
  schema: EngineComponent | undefined;
  /** The only part shown: its name would say what the heading already says. */
  bare: boolean;
}) {
  const tx = useTx();
  return (
    <section className={styles.component} aria-label={values.component}>
      {!bare && (
        <h3 className={styles.componentName}>
          {schema?.declared ? (
            // A component the game declares opens where it is declared.
            <button
              type="button"
              className={styles.componentLink}
              title={tx("Show in Code")}
              onClick={() => void executeAction("studio.component.open", { component: values.component })}
            >
              {plainName(values.component)}
            </button>
          ) : (
            plainName(values.component)
          )}
        </h3>
      )}
      {values.fields.length === 0 && (
        <p className={styles.marker}>
          <T>Marker: no fields</T>
        </p>
      )}
      {values.fields.map((f) => (
        <SchemaField key={f.name} values={values} schema={schema} name={f.name} />
      ))}
    </section>
  );
}

// Labels the count names this file's parts by in a production build (placeNames.ts).
placed({ ThingValues });
