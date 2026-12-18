/**
 * The phone's own bar (phoneDock.ts says where it stands): a surface beside the phone with the
 * kit's floating edge and shadow, standing up beside an upright phone and lying flat over or
 * under one on its side, turning with it. It is quiet until the pointer is over the phone or the phone has the keys, and stays
 * while its device menu is open. Esc or a click outside closes that menu and does nothing else
 * (the click is spent, so it never touches the phone), and the keys go back where they were.
 * Its grip, or its empty space, drags it to the phone's other side; an arrow key on the grip
 * does the same.
 */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { executeAction } from "@/platform/actions";
import { tx, useTx } from "@/platform/i18n";
import { shortcutLabel } from "@/platform/keymap";
import { Menu, tooltipAttrs, type MenuItem } from "@/ui";
import type { PhonePlay } from "./phone";
import { agentsWhy, barState, barVertical, edgeNear, type BarEdge } from "./phoneDock";
import { phoneMenu, PhoneMark } from "./PhoneMenu";
import styles from "./PhoneBar.module.css";

export type BarPressId = "play" | "rotate" | "home" | "back" | "screenshot";

export interface BarPress {
  id: BarPressId;
  /** The action it runs, and that action's words: its help and its name to a reader. */
  action: string;
  arg?: unknown;
  words: string;
  /** Why it cannot be pressed now, or null. */
  why: string | null;
}

/** An iPhone takes no Rotate, Home or Back from the editor; each says why (as the host does). */
function iphoneWhy(play: PhonePlay, press: "rotate" | "home" | "back"): string | null {
  if (play.phone.kind !== "ios") return null;
  if (press === "back") return tx("An iPhone has no Back button: a game's own way back is on its screen.");
  if (play.phone.real) return tx("The iPhone is in your hand: turn it and press its Home there.");
  return press === "rotate"
    ? tx("The iPhone simulator is turned in the Simulator app (⌘← ⌘→): Xcode lets no other program turn it.")
    : tx("The iPhone simulator's Home is in the Simulator app (⇧⌘H): Xcode lets no other program press it.");
}

/** The bar's presses for `play`, in their order, each with the action it runs and why not. */
export function barPresses(play: PhonePlay): BarPress[] {
  const going = play.step !== "failed" && play.step !== "stopped";
  const notPlaying = play.step === "playing" ? null : tx("The game is not playing on the phone.");
  const press = (pressed: Omit<BarPress, "why"> & { id: "rotate" | "home" | "back" }): BarPress => ({
    ...pressed,
    why: notPlaying ?? iphoneWhy(play, pressed.id),
  });
  return [
    going
      ? { id: "play", action: "studio.phone.stop", words: tx("Stop the game on the phone"), why: null }
      : {
          id: "play",
          action: "studio.phone.play",
          arg: play.phone.id,
          words: tx`Play on ${play.phone.name}`,
          why: null,
        },
    press({ id: "rotate", action: "studio.phone.rotate", words: tx("Rotate the phone") }),
    press({ id: "home", action: "studio.phone.home", words: tx("Go home on the phone") }),
    press({ id: "back", action: "studio.phone.back", words: tx("Go back on the phone") }),
    {
      id: "screenshot",
      action: "studio.phone.screenshot",
      words: tx("Keep a screenshot of the phone"),
      why:
        notPlaying ??
        (play.phone.real && play.phone.kind === "ios"
          ? tx("The iPhone in your hand shows its screen there: the editor cannot take it yet.")
          : null),
    },
  ];
}

/** A press's help: its words, and why it is dimmed under them. */
function help(words: string, why: string | null, action?: string) {
  return tooltipAttrs(
    why ? { title: words, description: why } : words,
    action ? shortcutLabel(action) : undefined,
    true,
  );
}

const ARROWS: Record<string, BarEdge> = { ArrowUp: "top", ArrowDown: "bottom", ArrowLeft: "left", ArrowRight: "right" };

/** Where the device menu opens from the bar, away from the phone where there is room. */
const MENU_PLACE = { top: "bottom-start", bottom: "top-start", left: "right-start", right: "left-start" } as const;

export function PhoneBar({
  play,
  touch,
  agents,
  edge,
  landscape,
}: {
  play: PhonePlay;
  touch: boolean;
  agents: boolean;
  /** Where it stands: beside an upright phone, over or under one on its side (phoneDock.ts). */
  edge: BarEdge;
  landscape: boolean;
}) {
  const say = useTx();
  const vertical = barVertical(edge);
  const [menu, setMenu] = useState(false);
  const [dragging, setDragging] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  const chip = useRef<HTMLButtonElement>(null);
  const state = barState(play);
  const agentsNot = agentsWhy(play, touch);

  // A click outside the bar's menu closes it and is spent: it presses nothing and touches no phone.
  useEffect(() => {
    if (!menu) return;
    const outside = (e: Event) => {
      const target = e.target as Element | null;
      if (!target || target.closest("[data-popup]") || chip.current?.contains(target)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.type === "pointerdown") {
        setMenu(false);
        // The rest of this press is spent with it.
        const spend = (later: Event) => {
          later.preventDefault();
          later.stopPropagation();
        };
        for (const type of ["mousedown", "pointerup", "mouseup", "click"])
          window.addEventListener(type, spend, { capture: true, once: true });
        setTimeout(() => {
          for (const type of ["mousedown", "pointerup", "mouseup", "click"])
            window.removeEventListener(type, spend, { capture: true });
        }, 600);
      }
    };
    window.addEventListener("pointerdown", outside, true);
    return () => window.removeEventListener("pointerdown", outside, true);
  }, [menu]);

  /** Drags the bar: it snaps to the side of the phone the pointer is on, and stays there. */
  const drag = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    const fromGrip = (e.target as Element).closest("[data-grip]");
    if (!fromGrip && e.target !== bar.current) return;
    const phone = bar.current?.parentElement?.querySelector("[data-phone-device]");
    if (!phone) return;
    e.preventDefault();
    const start = { x: e.clientX, y: e.clientY };
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 4) return;
      moved = true;
      setDragging(true);
      const near = edgeNear({ x: ev.clientX, y: ev.clientY }, phone.getBoundingClientRect(), landscape);
      if (near !== edge) void executeAction("studio.phone.bar", near);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setDragging(false);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const items: MenuItem[] = [
    ...phoneMenu(say),
    { kind: "separator" },
    { kind: "action", action: "studio.phone.find", icon: null },
  ];

  return (
    <div
      ref={bar}
      className={styles.bar}
      role="toolbar"
      aria-label={say("The phone's bar")}
      aria-orientation={vertical ? "vertical" : "horizontal"}
      data-edge={edge}
      data-held={menu || dragging || undefined}
      data-dragging={dragging || undefined}
      onPointerDown={drag}
    >
      <button
        type="button"
        className={styles.grip}
        data-grip=""
        aria-label={say("Move the phone's bar: drag it to the phone's other side, or press an arrow key")}
        {...help(
          say("Move the phone's bar"),
          say("Drag it to the phone's other side; it stays there, each way the phone stands."),
        )}
        onKeyDown={(e) => {
          const to = ARROWS[e.key];
          // Beside an upright phone it goes left or right; by one on its side, up or down.
          if (!to || barVertical(to) !== vertical) return;
          e.preventDefault();
          void executeAction("studio.phone.bar", to);
        }}
      >
        <Grip vertical={vertical} />
      </button>
      <button
        ref={chip}
        type="button"
        className={styles.device}
        aria-haspopup="menu"
        aria-expanded={menu}
        aria-label={say`The phone: ${play.phone.name}. Choose another`}
        {...help(say`${play.phone.name}: choose another phone`, null)}
        onClick={() => setMenu((open) => !open)}
      >
        <PhoneMark />
        {!vertical && <span className={styles.name}>{play.phone.name}</span>}
        {!vertical && <Chevron />}
      </button>
      <Menu
        open={menu}
        onClose={() => setMenu(false)}
        anchor={chip}
        placement={MENU_PLACE[edge]}
        items={items}
        aria-label={say("Phones")}
      />
      <span className={styles.gap} aria-hidden="true" />
      {barPresses(play).map((press) => (
        <Press key={press.id} press={press} />
      ))}
      <span className={styles.gap} aria-hidden="true" />
      <label className={styles.agents} {...help(say("Let agents play the phone"), agentsNot)}>
        <input
          type="checkbox"
          className={styles.switch}
          checked={agents}
          aria-label={say("Let agents play the phone")}
          aria-disabled={agentsNot ? true : undefined}
          onClick={(e) => agentsNot && e.preventDefault()}
          onChange={(e) => {
            if (!agentsNot) void executeAction("studio.phone.agents", e.currentTarget.checked);
          }}
        />
        {!vertical && <span className={styles.agentsWords}>{say("Agents")}</span>}
      </label>
      <span className={styles.state} data-tone={state.tone} {...help(state.words, null)}>
        <span className={styles.dot} aria-hidden="true" />
        <span className={vertical ? styles.hidden : styles.stateWords}>{state.words}</span>
      </span>
    </div>
  );
}

function Press({ press }: { press: BarPress }) {
  return (
    <button
      type="button"
      className={styles.press}
      aria-label={press.words}
      aria-disabled={press.why ? true : undefined}
      data-press={press.id}
      {...help(press.words, press.why, press.action)}
      onClick={() => {
        if (!press.why) void executeAction(press.action, press.arg);
      }}
    >
      <Mark id={press.id} going={press.action === "studio.phone.stop"} />
    </button>
  );
}

/** The bar's marks, drawn as the kit draws its icons: a 16 box, one 1.4 line with round ends. */
function Mark({ id, going }: { id: BarPressId; going: boolean }) {
  const paths: Record<BarPressId, string> = {
    play: going ? "M4.6 4.6h6.8v6.8H4.6z" : "M5 3.4l7.6 4.6L5 12.6z",
    // A phone in the middle of two arrows turning round it.
    rotate:
      "M6.4 5.2h3.2c.4 0 .8.4.8.8v4c0 .4-.4.8-.8.8H6.4c-.4 0-.8-.4-.8-.8V6c0-.4.4-.8.8-.8zM2.6 6.6a5.6 5.6 0 0 1 10-2.4M13.4 9.4a5.6 5.6 0 0 1-10 2.4M12.8 1.8v2.6h-2.6M3.2 14.2v-2.6h2.6",
    home: "M2.8 7.4L8 3l5.2 4.4M4.4 6.2v6.6h7.2V6.2M6.8 12.8V9.6h2.4v3.2",
    back: "M6.4 4L2.6 8l3.8 4M3 8h7a3.4 3.4 0 0 1 0 6.8H8.4",
    screenshot:
      "M2.4 5.2v-1.6c0-.7.5-1.2 1.2-1.2h1.6M10.8 2.4h1.6c.7 0 1.2.5 1.2 1.2v1.6M13.6 10.8v1.6c0 .7-.5 1.2-1.2 1.2h-1.6M5.2 13.6H3.6c-.7 0-1.2-.5-1.2-1.2v-1.6M8 6a2 2 0 1 0 0 4a2 2 0 0 0 0-4z",
  };
  return (
    <svg className={styles.mark} viewBox="0 0 16 16" aria-hidden="true" data-icon={id}>
      <path d={paths[id]} />
    </svg>
  );
}

function Grip({ vertical }: { vertical: boolean }) {
  const dots = vertical
    ? "M5.5 6h.1M8 6h.1M10.5 6h.1M5.5 10h.1M8 10h.1M10.5 10h.1"
    : "M6 5.5h.1M6 8h.1M6 10.5h.1M10 5.5h.1M10 8h.1M10 10.5h.1";
  return (
    <svg className={styles.mark} viewBox="0 0 16 16" aria-hidden="true">
      <path d={dots} strokeWidth="2" />
    </svg>
  );
}

function Chevron() {
  return (
    <svg className={styles.chevron} viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4.6 6.4L8 9.8l3.4-3.4" />
    </svg>
  );
}
