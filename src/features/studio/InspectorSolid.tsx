/**
 * What only a 3D thing has in the docked Inspector, as the depth frame draws it: the kinds a
 * light can be, the parts the cook makes of a model, and the dial beside Turn.
 */
import { Fragment } from "react";
import { ModelPaint } from "./ModelPaint";
import clsx from "clsx";
import { useShallow } from "zustand/react/shallow";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import kit from "@/ui/kit/Kit.module.css";
import { useModelParts } from "./modelParts";
import { TURN_FIELDS } from "./partRows";
import { turnOf } from "./project3d";
import { useStudio } from "./store";
import { anglesOf, shownAngle } from "./turn3d";
import look from "./PartLook.module.css";
import styles from "./Studio.module.css";

/** The kinds of light the engine draws (its reference, r185): any other word a file holds is shown too. */
const KINDS = ["sun", "point", "ambient"] as const;

/** A light with no reach of its own: the sun and the ambient light are everywhere. */
export const reaches = (kind: string) => kind !== "sun" && kind !== "ambient";

/** The Kind row of a light: its kinds side by side, the one it is pressed. */
export function LightKind({ held }: { held: string }) {
  const tx = useTx();
  const names: Record<string, string> = { sun: tx("Sun"), point: tx("Point"), ambient: tx("Ambient") };
  const kinds = (KINDS as readonly string[]).includes(held) || held === "" ? KINDS : [...KINDS, held];
  return (
    <div className={styles.kv} data-row="kind">
      <span className={styles.kvName}>{tx("Kind")}</span>
      <span className={styles.kvValue}>
        <span className={clsx(kit.modes, look.kinds)} role="group" aria-label={tx("Kind of light")}>
          {kinds.map((kind) => (
            <button
              key={kind}
              type="button"
              aria-pressed={kind === held}
              onClick={() =>
                void executeAction("studio.setField", {
                  component: "Light",
                  field: "kind",
                  value: { kind: "text", value: kind },
                })
              }
            >
              {names[kind] ?? kind}
            </button>
          ))}
        </span>
      </span>
      <span />
    </div>
  );
}

/** Under a model's file: each part the cook makes of it, by its mesh, with its material and triangles. */
export function ModelRows({ file }: { file: string | null }) {
  const tx = useTx();
  const parts = useModelParts(file);
  if (!parts) return null;
  return parts.map((part) => {
    const triangles = part.triangles;
    return (
      <Fragment key={part.part}>
        <div className={styles.kv} data-model-part={part.part}>
          <span className={styles.kvName} title={part.mesh}>
            {part.mesh}
          </span>
          <span className={look.partSays}>
            {part.material} · {triangles === 1 ? tx("1 triangle") : tx`${triangles} triangles`}
          </span>
          <span />
        </div>
        <div className={look.modelPaint}>
          <ModelPaint paint={part.paint} />
        </div>
      </Fragment>
    );
  });
}

/** The dial beside Turn: its hand at the thing's yaw, as the frame's. */
export function TurnDial() {
  const yaw = useStudio(
    useShallow((s) => {
      const part = s.values.find((c) => c.component === "Transform");
      const [x, y, z, w] = TURN_FIELDS.map((name) => {
        const value = part?.fields.find((f) => f.name === name)?.value;
        return value?.kind === "number" ? value.value : null;
      });
      const turn = turnOf(x ?? null, y ?? null, z ?? null, w ?? null);
      return turn ? anglesOf(turn).y : null;
    }),
  );
  if (yaw === null) return null;
  const at = (-yaw * Math.PI) / 180;
  return (
    <svg
      className={look.dial}
      viewBox="0 0 22 22"
      aria-hidden="true"
      data-testid="studio-turn-dial"
      data-degrees={shownAngle(yaw)}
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
