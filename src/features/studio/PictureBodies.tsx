/**
 * Bodies and zones, a switch of the picture's eye: the shapes the engine collides outlined over
 * the picture, the zones it watches (its sensors) dashed and named, and each joint as a dotted
 * line between the two points it holds. All of it is the engine's own answer (`physics.read`,
 * in world units), placed where the engine says the picture shows the world; it is read again
 * with each picture shown, one read at a time, and goes when the switch is off. A 3D game's
 * cars and joints are the same switch's, drawn by `PictureCars`.
 */
import { useEffect, useState, type RefObject } from "react";
import { useTx } from "@/platform/i18n";
import { onShown } from "./frames";
import { usePlaced, useShownView } from "./Rulers";
import { useStudio } from "./store";
import { readBodies, shapePath, useEye } from "./switches";
import styles from "./Eye.module.css";

/** The newest answer of `read` while `on`: asked with each picture shown, never two at once. */
export function useEachPicture<T>(on: boolean, read: () => Promise<T>): T | null {
  const [said, setSaid] = useState<T | null>(null);
  useEffect(() => {
    if (!on) return;
    let live = true;
    let reading = false;
    let again = false;
    const ask = () => {
      if (reading) {
        again = true;
        return;
      }
      reading = true;
      void read()
        .then((got) => live && setSaid(got))
        .catch(() => live && setSaid(null))
        .finally(() => {
          reading = false;
          if (live && again) {
            again = false;
            ask();
          }
        });
    };
    ask();
    const stop = onShown(ask);
    return () => {
      live = false;
      stop();
    };
  }, [on, read]);
  return on ? said : null;
}

export function PictureBodies({
  stage,
  pic,
}: {
  stage: RefObject<HTMLDivElement | null>;
  pic: RefObject<HTMLDivElement | null>;
}) {
  const tx = useTx();
  const on = useEye((s) => s.bodies);
  const bodies = useEachPicture(on, readBodies);
  const placed = usePlaced(stage, pic);
  const view = useShownView(on);
  const names = useStudio((s) => s.entities);
  if (!on || !bodies || !placed || !view) return null;
  const { left, right, top, bottom } = view;
  if (left === null || right === null || top === null || bottom === null || right === left || top === bottom)
    return null;
  const sx = placed.width / (right - left);
  const sy = placed.height / (top - bottom);
  const at = ([x, y]: [number, number]): [number, number] => [(x - left) * sx, (top - y) * sy];
  const nameOf = (id: string) => names.find((e) => e.id === id)?.name ?? id;
  const solid = bodies.shapes.filter((s) => !s.sensor);
  const zones = bodies.shapes.filter((s) => s.sensor);
  return (
    <svg
      className={styles.bodies}
      style={{ left: placed.left, top: placed.top, width: placed.width, height: placed.height }}
      viewBox={`0 0 ${placed.width} ${placed.height}`}
      aria-hidden="true"
      data-testid="studio-bodies"
    >
      <g className={styles.body}>
        {solid.map((s, i) => (
          <path key={`${s.entity}:${i}`} d={shapePath(s, at, sx)} data-entity={s.entity} data-body={s.body} />
        ))}
      </g>
      <g className={styles.zone}>
        {zones.map((s, i) => (
          <path key={`${s.entity}:${i}`} d={shapePath(s, at, sx)} data-entity={s.entity} />
        ))}
      </g>
      <g className={styles.zoneName}>
        {zones.map((s, i) => {
          const corners = s.points.map(at);
          const x = Math.min(...corners.map((p) => p[0])) - s.radius * sx;
          const y = Math.min(...corners.map((p) => p[1])) - s.radius * sx;
          const name = nameOf(s.entity);
          return (
            <text key={`${s.entity}:${i}`} x={x + 3} y={y - 4}>
              {tx`zone: ${name}`}
            </text>
          );
        })}
      </g>
      <g className={styles.joint}>
        {bodies.joints.map((j, i) => {
          const [[x1, y1], [x2, y2]] = [at(j.a), at(j.b)];
          return <path key={`${j.entity}:${i}`} d={`M${x1} ${y1}L${x2} ${y2}`} data-entity={j.entity} />;
        })}
      </g>
    </svg>
  );
}
