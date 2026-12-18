/** The existing Material group: shader, tint and the model look overrides answered by r251. */
import { executeAction } from "@/platform/actions";
import { useModelParts } from "./modelParts";
import { MaterialReset } from "./MaterialReset";
import clsx from "clsx";
import { useStudio } from "./store";
import { useTx } from "@/platform/i18n";
import { Icon as KitIcon } from "@/ui/kit/Icon";
import type { EngineComponent, EngineComponentValues } from "@/platform/ipc";
import { drawsIn } from "./drawsIn";
import { Field, typeOf } from "./InspectorField";
import { usePasses } from "./passes";
import { showPart, usePartFolds } from "./parts";
import { shaderValue } from "./lookRows";
import { useRested } from "./PartLook";
import look from "./PartLook.module.css";
import styles from "./Studio.module.css";

/** The Mesh's fields the Material group shows, out of the Mesh's own rows. */
export const MATERIAL_FIELDS = ["material", "tint", "p0", "p1", "p2", "p3", "roughness", "metallic", "blend"];

/** The fold of the Material group, kept as a part's is (its own name: a thing may have a Material part too). */
const FOLD = "Mesh material";

/** "Draws in": the passes the picked thing is drawn in; nothing for one that draws in none, or an engine that does not say. */
export function DrawsIn() {
  const tx = useTx();
  const values = useStudio((s) => s.values);
  const passes = usePasses((s) => s.list);
  const names = passes ? drawsIn(values, passes) : [];
  if (names.length === 0) return null;
  return (
    <div className={styles.kv} data-row="drawsIn">
      <span className={styles.kvName}>{tx("Draws in")}</span>
      <span className={look.partSays}>{names.join(", ")}</span>
      <span />
    </div>
  );
}

/** The Material group of a model: Surface, Tint and, with a material named, the numbers it reads. */
export function MeshMaterial({
  values,
  schema,
}: {
  values: EngineComponentValues;
  schema: EngineComponent | undefined;
}) {
  const tx = useTx();
  const open = usePartFolds((s) => s.chosen[FOLD] ?? true);
  const rested = useRested();
  const of = (name: string) => values.fields.find((f) => f.name === name);
  const material = of("material")?.value;
  const named = material?.kind === "text" && material.value ? material.value : null;
  const tint = of("tint")?.value;
  const fileValue = of("file")?.value;
  const file = fileValue?.kind === "text" ? fileValue.value : null;
  const parts = useModelParts(file);
  const textures = [
    ...new Set(
      (parts ?? []).flatMap((p) =>
        p.paint
          ? [
              p.paint.base_color_texture,
              p.paint.normal_texture,
              p.paint.metallic_roughness_texture,
              p.paint.occlusion_texture,
              p.paint.emissive_texture,
            ].filter((path): path is string => !!path)
          : [],
      ),
    ),
  ];
  const field = (name: string, title?: string, swatchOnly = false) => {
    const f = of(name);
    if (!f) return null;
    const declared = schema?.fields.find((s) => s.name === name);
    const override = name === "roughness" || name === "metallic";
    const inherited = override && f.value.kind === "number" && f.value.value !== null && f.value.value < 0;
    const words: Record<string, string> = { "": tx("From model"), blend: tx("alpha"), opaque: tx("opaque") };
    return (
      <Field
        key={name}
        component="Mesh"
        name={name}
        value={f.value}
        ty={declared?.ty ?? typeOf(f.value)}
        role={declared?.role ?? null}
        range={override ? null : (declared?.range ?? null)}
        bounds={override ? { min: 0, max: 1 } : undefined}
        inherited={inherited}
        choiceWord={name === "blend" ? (value) => words[value] ?? value : undefined}
        layout="row"
        title={title}
        swatchOnly={swatchOnly}
        after={override && !inherited ? <MaterialReset field={name} title={title ?? name} /> : undefined}
      />
    );
  };
  // Folded, it says its surface and, but for white, its tint.
  const hex = tint && (tint.kind === "int" || tint.kind === "number") && tint.value !== null ? tint.value : null;
  const says = [tx("lit"), named, hex !== null && hex !== 0xffffff ? hex.toString(16).padStart(6, "0") : null]
    .filter(Boolean)
    .join(" · ");
  return (
    <section className={clsx(styles.part, look.endOf)} aria-label={tx("Material")} {...rested}>
      <div className={styles.partHead}>
        <button
          type="button"
          className={clsx(styles.partFold, look.fold)}
          aria-expanded={open}
          onClick={() => showPart(FOLD, !open)}
        >
          <KitIcon name={open ? "cd" : "cr"} className={styles.partChevron} />
          {tx("Material")}
        </button>
        {!open && <span className={styles.partSum}>{says}</span>}
      </div>
      {open && (
        <div className={styles.partBody}>
          <div className={styles.kv} data-row="material">
            <span className={styles.kvName}>{tx("Surface")}</span>
            {named ? (
              <button
                type="button"
                className={look.link}
                onClick={() => void executeAction("studio.why.open", { file: named, line: 1 })}
              >
                {tx("lit")} · {named}
              </button>
            ) : (
              <span className={look.partSays}>{tx("lit")}</span>
            )}
            <span />
          </div>
          {textures.length > 0 && (
            <div className={styles.kv} data-row="textures">
              <span className={styles.kvName}>{tx("Textures")}</span>
              <span className={look.textures}>
                {textures.map((path) => {
                  const index = path.slice(1);
                  return (
                    <button
                      key={path}
                      type="button"
                      className={look.link}
                      onClick={() =>
                        void executeAction("studio.viewer.open", { path: path.startsWith("#") ? file : path })
                      }
                    >
                      {path.startsWith("#") ? tx`embedded image ${index}` : path}
                    </button>
                  );
                })}
              </span>
              <span />
            </div>
          )}
          {field("tint", tx("Tint"), true)}
          {field("roughness", tx("Rough"))}
          {field("metallic", tx("Metal"))}
          {field("blend", tx("Blend"))}
          {named && ["p0", "p1", "p2", "p3"].map((name, i) => field(name, shaderValue(i)))}
        </div>
      )}
    </section>
  );
}
