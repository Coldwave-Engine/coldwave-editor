/** H6: hold the last frame from the click, then carry its one picture into the ready window. */
import { executeAction } from "@/platform/actions";
import { useProject } from "@/platform/project";
import { onDeparture, takeDeparture, type Departure } from "@/platform/travel";
import { hidePictureCopies, holdWindow, pictureSource } from "./arrivalFrames";
import styles from "./Arrival.module.css";

const TRAVEL_MS = 420;
const EASE = "cubic-bezier(0.2, 0, 0, 1)";
const WAITS_MS = 6000;
const still = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const gamePicture = '#root [data-stage] [role="img"][data-step]';
const frontPicture = '#root [data-testid="start-stage"]';
type Held = NonNullable<ReturnType<typeof holdWindow>>;

function travel(from: Departure, target: HTMLElement, held: Held, back: boolean, done: () => void): () => void {
  const to = target.getBoundingClientRect();
  const animations: Animation[] = [];
  const shown = document.createElement(from.src ? "img" : "div");
  if (from.src) (shown as HTMLImageElement).src = from.src;
  shown.setAttribute("aria-hidden", "true");
  shown.dataset.travel = back ? "back" : "in";
  shown.className = styles.picture!;
  Object.assign(shown.style, {
    left: `${to.x}px`,
    top: `${to.y}px`,
    width: `${to.width}px`,
    height: `${to.height}px`,
  });
  const reveal = hidePictureCopies(target, document.getElementById("root")!);
  held.lift();
  const outline = document.createElement("div");
  outline.className = styles.frame!;
  outline.dataset.travelFrame = "";
  outline.setAttribute("aria-hidden", "true");
  Object.assign(outline.style, {
    left: `${to.x}px`,
    top: `${to.y}px`,
    width: `${to.width}px`,
    height: `${to.height}px`,
  });
  document.body.append(outline, shown);
  const box = (r: { x: number; y: number; width: number; height: number }, round: number) => ({
    left: `${r.x}px`,
    top: `${r.y}px`,
    width: `${r.width}px`,
    height: `${r.height}px`,
    borderRadius: `${round}px`,
  });
  const timing = { duration: TRAVEL_MS, easing: EASE };
  const flight = shown.animate([box(from, back ? 0 : 4), box(to, back ? 4 : 0)], timing);
  animations.push(flight, held.cover.animate([{ opacity: 1 }, { opacity: 0 }], timing));
  // These columns have remained behind the held window from the click: none was shown then hidden.
  const scope = back ? held.cover : document.getElementById("root")!;
  const anchor = back ? "data-travel-anchor" : "data-anchor";
  const transport = back ? "data-travel-transport" : "data-transport";
  for (const [where, offset] of [
    [`[${anchor}="left"]`, "translateX(-28px)"],
    [`[${anchor}="right"]`, "translateX(28px)"],
    [`footer:has([${transport}])`, "translateY(18px)"],
  ] as const)
    scope.querySelectorAll<HTMLElement>(where).forEach((part) => {
      const frames = [
        { opacity: 0, transform: offset },
        { opacity: 1, transform: "none" },
      ];
      animations.push(part.animate(back ? frames.reverse() : frames, timing));
    });
  let cleaned = false;
  const clean = () => {
    if (cleaned) return;
    cleaned = true;
    animations.forEach((animation) => animation.cancel());
    shown.remove();
    outline.remove();
    held.cover.remove();
    reveal();
  };
  void flight.finished.then(() => {
    clean();
    done();
  }, clean);
  return clean;
}

/** Both directions share the same wait and cleanup, including failed and superseded openings. */
export function installArrival(): () => void {
  let frame = 0;
  let cleanup: (() => void) | undefined;
  const cancel = () => {
    cancelAnimationFrame(frame);
    cleanup?.();
    cleanup = undefined;
  };
  const begin = (from: Departure, source: Element, back = false) => {
    cancel();
    if (still() || typeof Element.prototype.animate !== "function") return;
    const held = holdWindow(source);
    if (!held) return; // Without a held frame, never hide already visible columns.
    cleanup = () => held.cover.remove();
    const left = performance.now();
    let previous: DOMRect | null = null;
    const look = () => {
      const target = document.querySelector<HTMLElement>(back ? frontPicture : gamePicture);
      const to = target?.getBoundingClientRect();
      if (
        target &&
        to?.width &&
        to.height &&
        previous &&
        ["x", "y", "width", "height"].every((key) => to[key as keyof DOMRect] === previous![key as keyof DOMRect])
      ) {
        cleanup = travel(from, target, held, back, () => {
          cleanup = undefined;
        });
        return;
      }
      previous = to ?? null;
      if (performance.now() - left < WAITS_MS) frame = requestAnimationFrame(look);
      else cancel(); // Reveal the editor's waiting/error state; never start a late flight over it.
    };
    frame = requestAnimationFrame(look);
  };
  const off = onDeparture(() => {
    const from = takeDeparture(WAITS_MS);
    if (from) begin(from, from.element);
    else cancel();
  });
  const projectOff = useProject.subscribe((s, was) => {
    if (!was.project || s.project || s.lightEdit) return;
    const source = document.querySelector<HTMLElement>(gamePicture);
    // Closing by the existing action/menu keeps this game at the front, even if another was pinned.
    void executeAction("start.front", { game: was.project.root });
    if (!source) {
      cancel();
      return;
    }
    const at = source.getBoundingClientRect();
    begin(
      {
        x: at.x,
        y: at.y,
        width: at.width,
        height: at.height,
        src: pictureSource(source),
        at: performance.now(),
        element: source,
      },
      source,
      true,
    );
  });
  return () => {
    cancel();
    takeDeparture(-1);
    off();
    projectOff();
  };
}
