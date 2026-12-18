/**
 * The `Tints` part in the Inspector (r289): a row for each material of the thing's model, by
 * the name the engine's cook gives it, with its colour when the list has one; picking a colour
 * writes the list as the engine reads it, and × takes a material's tint out. A material the
 * list names that the model has not is a row too: the engine refuses it (E0483), and its
 * words stay beside the field as any refusal does. The list itself stays under the rows.
 */
import { useShallow } from "zustand/react/shallow";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { colorToHex, hexToColor } from "./model";
import { useModelParts } from "./modelParts";
import { useStudio } from "./store";
import { readTints, tintKey, withTint } from "./tints";
import own from "./TintsRows.module.css";
import styles from "./Studio.module.css";

/** The thing's model file, as its `Mesh` part holds it; none without one. */
function useMeshFile(): string | null {
  return useStudio(
    useShallow((s) => {
      const mesh = s.values.find((c) => c.component === "Mesh");
      const file = mesh?.fields.find((f) => f.name === "file")?.value;
      return file?.kind === "text" && file.value ? file.value : null;
    }),
  );
}

export function TintsRows({ list }: { list: string }) {
  const tx = useTx();
  const file = useMeshFile();
  const parts = useModelParts(file);
  const tints = readTints(list);
  // Each material of the model once, in the order its parts are drawn; then any the list names besides.
  const materials: { key: string; name: string }[] = [];
  for (const part of parts ?? []) {
    const key = tintKey(part.material);
    if (!materials.some((m) => m.key === key)) materials.push({ key, name: part.material });
  }
  for (const tint of tints)
    if (!materials.some((m) => m.key === tint.material)) materials.push({ key: tint.material, name: tint.material });
  const write = (key: string, color: number | null) =>
    void executeAction("studio.setField", {
      component: "Tints",
      field: "list",
      value: { kind: "text", value: withTint(list, key, color) },
    });
  if (!file)
    return (
      <p className={styles.partEmpty}>{tx("Tints colour the materials of a thing's Mesh: this thing has none.")}</p>
    );
  return (
    <div role="list" aria-label={tx("Colour by material")}>
      {materials.map(({ key, name }) => {
        const tint = tints.find((t) => t.material === key);
        return (
          <div
            key={key}
            role="listitem"
            className={`${styles.kv} ${own.row}`}
            data-tint={key}
            data-set={tint ? true : undefined}
          >
            <span className={styles.kvName} title={key === name ? name : `${name} (${key})`}>
              {name}
            </span>
            <input
              type="color"
              className={tint ? styles.swatch : `${styles.swatch} ${own.unset}`}
              value={colorToHex(tint?.color ?? 0xffffff)}
              aria-label={tx`${name} colour`}
              data-unset={tint ? undefined : true}
              onChange={(e) => {
                const color = hexToColor(e.target.value);
                if (color !== null) write(key, color);
              }}
            />
            {tint ? (
              <button
                type="button"
                className={own.clear}
                aria-label={tx`No tint for ${name}`}
                onClick={() => write(key, null)}
              >
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
                </svg>
              </button>
            ) : (
              <span />
            )}
          </div>
        );
      })}
    </div>
  );
}
