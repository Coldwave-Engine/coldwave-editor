/**
 * The card at a pixel the Why? tool pressed (depth frame 4): what the engine says is there, the
 * thing's line in its scene and its group, the material and model part when the engine names
 * them, and the pass that drew it among the frame's passes. It stands beside the pixel, 18 to its
 * right (or its left near the picture's edge), its head 40 over it. In 3D what the ray met by a
 * body's collider is said as the nearest body under the pixel, not as what the picture shows.
 */
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { Icon } from "@/ui/kit/Icon";
import { thingNamed } from "./InspectorHead";
import { closePixel, passWords, usePixelCard } from "./pixelAsk";
import { usePlaced } from "./Rulers";
import { is3D } from "./space";
import { useStudio } from "./store";
import { useThingRows } from "./ThingsList";
import { writtenAt } from "./thingTree";
import { Words } from "./Words";
import { pixelFront } from "./pixelDrawn";
import { usePixelSurface } from "./pixelSurface";
import { PixelLighting } from "./PixelLighting";
import own from "./PixelCard.module.css";

const WIDTH = 340;
/** Half the ring's box: the ring of 7 and its ticks out to 13, with room for the halo. */
const RING = 15;

/** The colour of a pixel of the picture on screen, as "#rrggbb"; null when it cannot be read. */
function useColour(pic: RefObject<HTMLDivElement | null>, at: { x: number; y: number } | null): string | null {
  const picture = useStudio((s) => s.picture);
  const [colour, setColour] = useState<string | null>(null);
  useEffect(() => {
    // Read once the picture on screen is drawn, after this render.
    const frame = requestAnimationFrame(() => {
      const shown = pic.current?.querySelector("img, canvas");
      const pen = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
      if (!at || !picture || !shown || !pen) return setColour(null);
      pen.canvas.width = picture.width;
      pen.canvas.height = picture.height;
      try {
        pen.drawImage(shown as CanvasImageSource, 0, 0, picture.width, picture.height);
        const [r, g, b] = pen.getImageData(at.x, at.y, 1, 1).data;
        setColour(`#${[r, g, b].map((v) => (v ?? 0).toString(16).padStart(2, "0")).join("")}`);
      } catch {
        setColour(null);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [pic, at, picture]);
  return colour;
}

export function PixelCard({
  stage,
  pic,
}: {
  stage: RefObject<HTMLDivElement | null>;
  pic: RefObject<HTMLDivElement | null>;
}) {
  const tx = useTx();
  const at = usePixelCard((s) => s.at);
  const hits = usePixelCard((s) => s.hits);
  const drawn = usePixelCard((s) => s.drawn);
  const passes = usePixelCard((s) => s.passes);
  const step = usePixelCard((s) => s.step);
  const surface = usePixelSurface(drawn, step);
  const problem = usePixelCard((s) => s.problem);
  const picture = useStudio((s) => s.picture);
  const solid = useStudio((s) => is3D(s.components));
  const entities = useStudio((s) => s.entities);
  const rows = useThingRows();
  const placed = usePlaced(stage, pic);
  const colour = useColour(pic, at);
  const card = useRef<HTMLDivElement>(null);
  const [tall, setTall] = useState(0);
  useLayoutEffect(
    () => setTall(card.current?.offsetHeight ?? 0),
    [hits, drawn, passes, problem, surface?.mesh, surface?.material],
  );
  // Esc puts it away, as the frame's close says.
  useEffect(() => {
    if (!at) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && closePixel();
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [at]);
  if (!at || !hits || !picture || !placed) return null;
  const sx = placed.left + ((at.x + 0.5) * placed.width) / picture.width;
  const sy = placed.top + ((at.y + 0.5) * placed.height) / picture.height;
  let left = sx + 18;
  if (left + WIDTH > placed.stageWidth - 8) left = sx - 18 - WIDTH;
  const top = Math.max(8, Math.min(sy - 40, placed.stageHeight - tall - 8));
  const front = pixelFront(hits, solid ? drawn : undefined);
  const name = front ? (front.name ?? thingNamed(rows, entities, front.entity).name) : null;
  // A body met by its collider is the nearest body under the pixel; a mesh or a 2D thing is what is there.
  const body = solid && front?.kind === "Collider";
  const thing = front ? entities.find((e) => e.id === front.entity) : undefined;
  const written = writtenAt(thing);
  const group = front ? thingNamed(rows, entities, front.entity).group : null;
  const words = front && passWords(front, passes);
  return (
    <>
      {/* The pixel asked about, ringed as the frame rings it: a ring of 7 on a dark halo, four ticks. */}
      <svg
        className={own.ring}
        data-testid="studio-pixel-ring"
        aria-hidden="true"
        width={RING * 2}
        height={RING * 2}
        viewBox={`${-RING} ${-RING} ${RING * 2} ${RING * 2}`}
        style={{ left: sx - RING, top: sy - RING }}
      >
        <circle className={own.halo} r="7" />
        <circle className={own.line} r="7" />
        <path className={own.line} d="M-13 0h4M9 0h4M0 -13v4M0 9v4" />
      </svg>
      <div
        ref={card}
        className={own.card}
        role="dialog"
        aria-label={tx("What is at this pixel")}
        data-testid="studio-pixel-card"
        style={{
          left: Math.round(left),
          top: Math.round(top),
          width: WIDTH,
          // Never more than half the picture: the rest scrolls, and the picture stays seen.
          maxHeight: Math.max(0, Math.min(placed.stageHeight - 16, Math.max(240, placed.stageHeight / 2))),
        }}
      >
        <div className={own.head}>
          <span className={own.title}>
            {colour && <span className={own.swatch} style={{ background: colour }} data-swatch={colour} />}
            {!front ? (
              solid && drawn !== undefined ? (
                tx("No triangle is drawn at this pixel")
              ) : solid ? (
                tx("The ray through this pixel meets nothing")
              ) : (
                tx("Nothing is drawn at this pixel")
              )
            ) : body ? (
              <Words text={tx`Nearest body here is \`${name}\``} />
            ) : (
              <Words text={tx`This pixel is \`${name}\``} />
            )}
          </span>
          <span className={own.where}>{`${at.x}, ${at.y} · ${tx`step ${step}`}`}</span>
          <button
            type="button"
            className={own.close}
            aria-label={tx("Close")}
            title={tx("Close  Esc")}
            onClick={closePixel}
          >
            <Icon name="x" small />
          </button>
        </div>
        {problem && <div className={own.row}>{problem}</div>}
        {solid && drawn === null && hits[0]?.kind === "Collider" && (
          <div className={own.row} data-row="nearest-body">
            <span className={own.label}>{tx("Body")}</span>
            <span>{tx`Nearest body here is ${hits[0].name ?? hits[0].entity}`}</span>
          </div>
        )}
        {front && (
          <>
            <div className={own.row} data-row="thing">
              <span className={own.label}>{tx("Thing")}</span>
              <span>
                {written ? (
                  <button
                    type="button"
                    className={own.link}
                    title={tx("Show in Code")}
                    onClick={() => void executeAction("studio.why.open", written)}
                  >
                    {`${written.file}:${written.line}`}
                  </button>
                ) : (
                  <span className={own.quiet}>{tx("made while the game ran")}</span>
                )}
                {group && <span className={own.quiet}> {group}</span>}
              </span>
            </div>
            {(surface?.mesh || (front.part && (front.part.mesh || front.part.primitive !== null))) && (
              <div className={own.row} data-row="mesh">
                <span className={own.label}>{tx("Mesh")}</span>
                <span className={own.mono}>
                  {surface?.mesh ||
                    [front.part?.mesh, front.part?.primitive != null ? tx`primitive ${front.part.primitive}` : null]
                      .filter(Boolean)
                      .join(" · ")}
                </span>
              </div>
            )}
            {(front.part?.material ?? front.material) && (
              <div className={own.row} data-row="material">
                <span className={own.label}>{tx("Material")}</span>
                <span className={own.mono}>{surface?.material || (front.part?.material ?? front.material)}</span>
              </div>
            )}
            {front.pass && (
              <div className={own.row} data-row="passes">
                <span className={own.label}>{tx("Passes")}</span>
                <span>
                  {words?.into && `${tx`in ${words.into}`}, `}
                  <b>{front.pass}</b> {tx`drew ${name ?? front.entity}`}
                  {words && words.after.length > 0 && `, ${tx`after ${words.after.join(", ")}`}`}
                  {words &&
                    words.after.length === 0 &&
                    words.before.length > 0 &&
                    `, ${tx`before ${words.before.join(", ")}`}`}
                  {"."}
                </span>
              </div>
            )}
            {solid && drawn && <PixelLighting drawn={drawn} />}
          </>
        )}
      </div>
    </>
  );
}
