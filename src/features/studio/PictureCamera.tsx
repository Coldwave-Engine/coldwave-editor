/**
 * The camera's frame, a switch of the picture's eye (on at first): while the picture shows a
 * wider part of the world than the game's camera (zoomed out or panned past it), what the
 * player sees is outlined and the rest of the picture is dimmed, as the frame draws it. While
 * the picture is the camera's own there is nothing to frame: its edge is the picture's. Nor in
 * a 3D game, whose camera sees no rectangle of the world.
 */
import type { RefObject } from "react";
import { usePlaced } from "./Rulers";
import { is3D } from "./space";
import { useStudio } from "./store";
import { useEye } from "./switches";
import { useCameraOnPicture, useView } from "./view";
import styles from "./Eye.module.css";

export function PictureCamera({
  stage,
  pic,
}: {
  stage: RefObject<HTMLDivElement | null>;
  pic: RefObject<HTMLDivElement | null>;
}) {
  const on = useEye((s) => s.camera);
  const wide = useView((s) => s.wide);
  const solid = useStudio((s) => is3D(s.components));
  // Only a frame that is drawn follows the camera: a 3D game's, or one with the frame off, is
  // not drawn again with each picture of a camera that moves.
  if (solid || !on || !wide) return null;
  return <CameraFrame stage={stage} pic={pic} />;
}

function CameraFrame({
  stage,
  pic,
}: {
  stage: RefObject<HTMLDivElement | null>;
  pic: RefObject<HTMLDivElement | null>;
}) {
  // Where the camera is on the picture, in percent from its top-left: inside it while wider,
  // partly or wholly past its edge while moved (the dim then covers what of the picture is left).
  const at = useCameraOnPicture();
  const placed = usePlaced(stage, pic);
  if (!at || !placed) return null;
  const [w, h] = [placed.width, placed.height];
  const [x, y, cw, ch] = [(at.left / 100) * w, (at.top / 100) * h, (at.width / 100) * w, (at.height / 100) * h];
  return (
    <svg
      className={styles.camera}
      style={{ left: placed.left, top: placed.top, width: w, height: h }}
      viewBox={`0 0 ${w} ${h}`}
      aria-hidden="true"
      data-testid="studio-camera-frame"
    >
      <path className={styles.cameraDim} d={`M0 0H${w}V${h}H0zM${x} ${y}h${cw}v${ch}h${-cw}z`} />
      <rect className={styles.cameraEdge} x={x - 0.5} y={y - 0.5} width={cw + 1} height={ch + 1} />
    </svg>
  );
}
