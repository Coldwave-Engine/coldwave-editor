/**
 * The phone in place of the game: the device's shape as the engine gives it (its corners, its
 * island or camera cutout), the live picture of its screen from the Display inside it, the
 * safe area as the player said it, and over it one line of where the play is: starting the
 * device, building, installing, starting, playing (with how long it took), or why not in the
 * engine's words and what to install. A press on the screen is a finger on the device. The
 * phone's own bar (PhoneBar.tsx) floats at an edge of the device with its presses.
 */
import { useEffect, useRef, useState } from "react";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { T } from "@/ui";
import { Icon } from "@/ui/kit/Icon";
import type { EnginePhoneScreen } from "@/platform/ipc";
import { refusedShort, stepWords, usePhone, type PhonePlay } from "./phone";
import { touchPhoneScreen, usePhoneScreen } from "./phoneScreen";
import { PhoneBar } from "./PhoneBar";
import { barEdge, usePhoneBar } from "./phoneDock";
import { PhoneMark } from "./PhoneMenu";
import styles from "./PhoneView.module.css";

/** `safe area [l, t, r, b] in W by H`, as a phone's player prints it when it starts. */
export function safeAreaOf(lines: string[]): { inset: number[]; w: number; h: number } | null {
  for (const line of [...lines].reverse()) {
    const m = /safe area \[(\d+), (\d+), (\d+), (\d+)\] in (\d+) by (\d+)/.exec(line);
    if (m) return { inset: m.slice(1, 5).map(Number), w: Number(m[5]), h: Number(m[6]) };
  }
  return null;
}

/** The device's corner radius and cutout, as fractions of the frame drawn at `w` by `h`. */
export function shapeOf(screen: EnginePhoneScreen | null, w: number, h: number) {
  if (!screen) return { corner: 0.06, cutout: null };
  const landscape = w > h;
  const short = Math.min(screen.w, screen.h);
  const corner = screen.corner ? screen.corner / short : 0.04;
  const c = screen.cutout;
  if (!c) return { corner, cutout: null };
  // The engine gives an island no size (its shape is the system's): it is drawn as a pill at
  // the top centre, the left on its side; a camera's cutout is drawn where the engine says.
  const box =
    c.kind === "island" || c.x === null || c.y === null || c.w === null || c.h === null
      ? { x: 0.345, y: 0.014, w: 0.31, h: 0.042 }
      : { x: c.x / screen.w, y: c.y / screen.h, w: c.w / screen.w, h: c.h / screen.h };
  const cutout = landscape ? { x: box.y, y: box.x, w: box.h, h: box.w } : box;
  return { corner, cutout: { ...cutout, island: c.kind === "island" } };
}

/** The phone stands on its side: its picture is wider than tall, else the editor turned it. */
export function isLandscape(play: PhonePlay, picture: { width: number; height: number } | null): boolean {
  if (picture) return picture.width > picture.height;
  const screen = play.phone.screen;
  return screen ? screen.w > screen.h !== play.side : play.side;
}

/** Which way the phone turned, for the 200 ms after it turns, while the phone and its bar turn together. */
function useTurning(landscape: boolean): "side" | "upright" | null {
  const [turning, setTurning] = useState<"side" | "upright" | null>(null);
  const was = useRef(landscape);
  useEffect(() => {
    if (was.current === landscape) return;
    was.current = landscape;
    setTurning(landscape ? "side" : "upright");
    const done = setTimeout(() => setTurning(null), 220);
    return () => clearTimeout(done);
  }, [landscape]);
  return turning;
}

export function PhoneView() {
  const tx = useTx();
  const play = usePhone((s) => s.play);
  const agents = usePhone((s) => s.agents);
  const picture = usePhoneScreen((s) => s.picture);
  const note = usePhoneScreen((s) => s.note);
  const touch = usePhoneScreen((s) => s.session?.interactive ?? false);
  const sides = usePhoneBar();
  // The bar turns with the phone: beside it upright, over or under it on its side.
  const landscape = play ? isLandscape(play, picture) : false;
  const edge = barEdge(sides, landscape);
  const turning = useTurning(landscape);
  return (
    <section className={styles.view} aria-label={tx("The phone")} data-testid="studio-phone-view" data-phone-view="">
      <header className={styles.line} role="status" data-step={play?.step ?? "none"}>
        <PhoneMark />
        <span className={styles.words}>
          {/* A refusal leads with what to do, when the editor knows; the engine's sentence is under Details. */}
          {play?.step === "failed" && play.plain && play.refusal ? (
            play.plain
          ) : play ? (
            stepWords(play)
          ) : (
            <T>Choose a phone in the device menu to play there.</T>
          )}
        </span>
        {play?.fetch && (
          <button type="button" className={styles.act} onClick={() => void executeAction("studio.phone.fetch")}>
            <T>Fetch it and play</T>
          </button>
        )}
        {play && ["failed", "stopped"].includes(play.step) && (
          <button
            type="button"
            className={styles.act}
            onClick={() => void executeAction("studio.phone.play", play.phone.id)}
          >
            <T>Play again</T>
          </button>
        )}
        {play?.step === "failed" && play.plain && play.refusal ? (
          <details className={styles.details}>
            <summary>
              <T>Details</T>
            </summary>
            <span className={styles.sentence}>{play.refusal}</span>
          </details>
        ) : (
          play?.plain && <span className={styles.plain}>{play.plain}</span>
        )}
      </header>
      <div className={styles.stage} data-phone-stage="" data-bar={play ? edge : undefined}>
        {play && (
          <div className={styles.dock} data-turning={turning ?? undefined}>
            <Device play={play} picture={picture} touch={touch} />
            <PhoneBar play={play} touch={touch} agents={agents} edge={edge} landscape={landscape} />
          </div>
        )}
      </div>
      <footer className={styles.foot}>
        {note && <span className={styles.note}>{note}</span>}
        {!note && play?.step === "playing" && play.phone.kind === "ios" && !play.phone.real && (
          <>
            <span className={styles.note}>
              <T>The simulator's picture is live here; touch it in the Simulator app.</T>
            </span>
            <button type="button" className={styles.act} onClick={() => void executeAction("studio.phone.simulator")}>
              <T>Open in the Simulator app</T>
            </button>
          </>
        )}
        <button type="button" className={styles.act} onClick={() => void executeAction("studio.phone.find")}>
          <T>Look for phones again</T>
        </button>
        <button type="button" className={styles.act} onClick={() => void executeAction("studio.phone.view")}>
          <T>Back to the game</T>
        </button>
      </footer>
    </section>
  );
}

function Device({
  play,
  picture,
  touch,
}: {
  play: PhonePlay;
  picture: { url: string; width: number; height: number } | null;
  touch: boolean;
}) {
  const tx = useTx();
  const screenRef = useRef<HTMLDivElement>(null);
  const pressed = useRef<{ x: number; y: number } | null>(null);
  const screen = play.phone.screen;
  // Before the first picture, the device's own size (upright); after, the picture's.
  const w = picture?.width ?? screen?.w ?? 1206;
  const h = picture?.height ?? screen?.h ?? 2622;
  const shape = shapeOf(screen, w, h);
  // The safe area as the player said it; else the edge under the cutout the engine gave.
  const said = safeAreaOf(play.lines);
  const safe = said
    ? {
        left: said.inset[0]! / said.w,
        top: said.inset[1]! / said.h,
        right: said.inset[2]! / said.w,
        bottom: said.inset[3]! / said.h,
      }
    : shape.cutout && !shape.cutout.island
      ? w > h
        ? { left: shape.cutout.x + shape.cutout.w, top: 0, right: 0, bottom: 0 }
        : { left: 0, top: shape.cutout.y + shape.cutout.h, right: 0, bottom: 0 }
      : null;
  const at = (e: React.PointerEvent) => {
    const box = screenRef.current!.getBoundingClientRect();
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    return { x: clamp((e.clientX - box.left) / box.width), y: clamp((e.clientY - box.top) / box.height) };
  };
  return (
    <div
      className={styles.device}
      data-phone-device=""
      style={{ ["--ratio" as string]: (w / h).toFixed(4), ["--corner" as string]: shape.corner.toFixed(4) }}
      data-landscape={w > h || undefined}
      data-kind={play.phone.kind}
    >
      <div
        ref={screenRef}
        className={styles.screen}
        data-touch={touch || undefined}
        aria-label={touch ? tx("The phone's screen: press to touch it") : tx("The phone's screen")}
        role="img"
        onPointerDown={(e) => {
          if (!touch) return;
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // A pointer the system no longer has: the press is still read where it is let go.
          }
          pressed.current = at(e);
        }}
        onPointerUp={(e) => {
          const from = pressed.current;
          pressed.current = null;
          if (from) void touchPhoneScreen(from, at(e));
        }}
      >
        {picture ? (
          <img src={picture.url} alt="" draggable={false} className={styles.picture} />
        ) : (
          <span className={styles.waiting}>
            {/* A refusal is said whole in the line above; the screen only says there is no game on it. */}
            {play.step === "failed" ? (
              <>
                <Icon name="warn" />
                {refusedShort(play)}
              </>
            ) : (
              stepWords(play)
            )}
          </span>
        )}
        {shape.cutout && (
          <span
            className={styles.cutout}
            data-island={shape.cutout.island || undefined}
            style={{
              left: `${shape.cutout.x * 100}%`,
              top: `${shape.cutout.y * 100}%`,
              width: `${shape.cutout.w * 100}%`,
              height: `${shape.cutout.h * 100}%`,
              ["--ih" as string]: shape.cutout.h.toFixed(4),
            }}
          />
        )}
        {safe && (
          <span
            className={styles.safe}
            aria-hidden="true"
            title={tx("The safe area, as the game's player said it")}
            style={{
              left: `${safe.left * 100}%`,
              top: `${safe.top * 100}%`,
              right: `${safe.right * 100}%`,
              bottom: `${safe.bottom * 100}%`,
            }}
          />
        )}
      </div>
    </div>
  );
}
