/**
 * A finished game playing on the landing before anything is made (home.html, w3): the engine
 * makes a copy of it in a folder of the editor's own and serves it as the window's game; its
 * pictures come as it plays. The keys are the game's while the stage has them, until Esc,
 * and the pointer aims when the game names actions for it. Nothing is written where the
 * person's games are until the game is named and made.
 */
import { Channel } from "@tauri-apps/api/core";
import { create } from "zustand";
import { currentEngineSettings } from "@/platform/engineSettings";
import { pixelsOf, readPlayed } from "@/platform/enginePlayed";
import {
  call,
  commands,
  isTauri,
  type EngineKeyBinding,
  type EngineKeys,
  type EnginePlayTemplate,
  type EngineMadeCheck,
} from "@/platform/ipc";

/** Pictures a second the landing asks for: the stage is small, and nothing else is drawn. */
const FRAME_RATE = 30;

interface Playing {
  /** The finished game playing on the stage, or starting to. */
  template: string | null;
  /** Its last picture, as a URL of its own (`URL.createObjectURL`); null until the first comes. */
  url: string | null;
  /** Its last picture when it came as its pixels (the engine's shared picture), drawn as they are. */
  pixels: ImageData | null;
  step: number;
  /** What the engine said of it once it served it. */
  played: EnginePlayTemplate | null;
  keys: EngineKeys | null;
  /** The keys and the pointer are the game's. */
  keyboard: boolean;
  /** Why it could not be played, or why it stopped: the engine's words. */
  problem: string | null;
  /** What Make it would do after the copy, done against this copy: check and test, timed. */
  checked: EngineMadeCheck | null;
}

const idle: Playing = {
  template: null,
  url: null,
  pixels: null,
  step: 0,
  played: null,
  keys: null,
  keyboard: false,
  problem: null,
  checked: null,
};

export const usePlaying = create<Playing>(() => idle);

/** Sets the stage's state, letting go of a picture it no longer shows. */
function setPlaying(next: Partial<Playing>) {
  const was = usePlaying.getState().url;
  usePlaying.setState(next);
  if (was && usePlaying.getState().url !== was) URL.revokeObjectURL(was);
}

let generation = 0;
/** The names (as the project writes them) of the keys held down. */
const held = new Set<string>();
/** What each action was last told, by `player:action`. */
const sent = new Map<string, number>();

/** Plays `template` on the stage, in place of any other: the window's game is then this one. */
export async function playTemplate(template: string): Promise<void> {
  if (!isTauri() || usePlaying.getState().template === template) return;
  const mine = ++generation;
  held.clear();
  sent.clear();
  setPlaying({ ...idle, template });
  try {
    const played = await call(commands.enginePlayTemplate(currentEngineSettings().frostPath || null, template));
    // Left while the copy was made: its game, served now, is stopped by name (never another's).
    if (mine !== generation) return void stopGame(played.game);
    const keys = await call(commands.engineKeys()).catch(() => null);
    if (mine !== generation) return void stopGame(played.game);
    usePlaying.setState({ played, keys });
    const channel = new Channel<ArrayBuffer>();
    channel.onmessage = (message) => {
      if (mine !== generation) return;
      const { event, picture } = readPlayed(message);
      // A picture the same as the one shown comes with no PNG (`same`): the stage keeps what it shows.
      if (event.kind === "frame" && !picture) usePlaying.setState({ step: event.step });
      else if (event.kind === "frame") setPlaying({ ...shownAs(event, picture!), step: event.step });
      else usePlaying.setState({ keyboard: false, problem: event.kind === "stopped" ? event.message : null });
    };
    // What Make it does after the copy (check, and test when it records a run) runs beside it,
    // against the same copy: what "it passes" and the time it takes stand on.
    void call(commands.enginePlayTemplateTest(currentEngineSettings().frostPath || null, template))
      .then((checked) => mine === generation && usePlaying.setState({ checked }))
      .catch(() => {});
    await call(commands.engineShow(true)).catch(() => {});
    await call(commands.enginePlay(FRAME_RATE, 1, channel));
  } catch (e) {
    // The stage keeps the game it was asked for, and says it does not play: never "playing"
    // while the engine said otherwise.
    if (mine === generation) setPlaying({ ...idle, template, problem: e instanceof Error ? e.message : String(e) });
  }
}

/** Stops the window's game only while it is `game` (the copy's project file): a stop that
 *  reaches the host after a project's game started leaves that one playing. */
async function stopGame(game: string): Promise<void> {
  await call(commands.engineStop(game)).catch(() => {});
}

/** Stops the finished game playing on the stage, if one is. One still being copied is
 *  stopped by `playTemplate` once its copy is served. */
export async function stopPlaying(): Promise<void> {
  const game = usePlaying.getState().played?.game;
  generation++;
  held.clear();
  sent.clear();
  setPlaying(idle);
  if (game && isTauri()) await stopGame(game);
}

/** Gives the keys to the game on the stage, or takes them back (Esc); taking them lets go of every key. */
export function setKeyboard(on: boolean) {
  const { keyboard, keys, played } = usePlaying.getState();
  if (keyboard === on || (on && (!played || !keys?.keys.length))) return;
  if (!on) {
    held.clear();
    send();
  }
  usePlaying.setState({ keyboard: on });
}

/** A key (its `KeyboardEvent.code`) went down or up while the game has the keys. */
export function keyChanged(code: string, down: boolean) {
  const { keyboard, keys } = usePlaying.getState();
  if (!keyboard || !keys) return;
  const name = keys.names.find((k) => k.code === code)?.name;
  if (!name || down === held.has(name)) return;
  if (down) held.add(name);
  else held.delete(name);
  send();
}

/** Where the pointer is over the stage, 0 to 1 across and down: the game's pointer actions are told, -1 to 1 with y up. */
export function pointerMoved(at: { x: number; y: number }) {
  const { keyboard, keys } = usePlaying.getState();
  const pointer = keys?.pointer;
  if (!keyboard || !pointer) return;
  const across = (value: number) => Math.max(-1, Math.min(1, value * 2 - 1));
  tell(pointer.player, pointer.x, across(at.x));
  tell(pointer.player, pointer.y, -across(at.y));
}

/** The keys the engine names a pointer's buttons by, in `PointerEvent.button` order. */
const BUTTONS = ["MouseLeft", "MouseMiddle", "MouseRight"];

/** A pointer button went down or up over the stage while the game has the keys. */
export function pointerPressed(button: number, down: boolean) {
  const name = BUTTONS[button];
  if (!name || !usePlaying.getState().keyboard || down === held.has(name)) return;
  if (down) held.add(name);
  else held.delete(name);
  send();
}

/** What a binding says now: its key held is 1, or its two keys make -1, 0 or 1. */
export function bindingValue(binding: EngineKeyBinding, isHeld: (name: string) => boolean): number {
  if (binding.key) return isHeld(binding.key) ? 1 : 0;
  return (
    (binding.positive && isHeld(binding.positive) ? 1 : 0) - (binding.negative && isHeld(binding.negative) ? 1 : 0)
  );
}

/** Every action's value from the keys held, the strongest binding of each; only a changed one is sent. */
function send() {
  const bindings = usePlaying.getState().keys?.keys ?? [];
  const values = new Map<string, { player: number; action: string; value: number }>();
  for (const binding of bindings) {
    const id = `${binding.player}:${binding.action}`;
    const value = bindingValue(binding, (name) => held.has(name));
    const was = values.get(id);
    if (!was || Math.abs(value) > Math.abs(was.value))
      values.set(id, { player: binding.player, action: binding.action, value });
  }
  for (const { player, action, value } of values.values()) tell(player, action, value);
}

function tell(player: number, action: string, value: number) {
  const id = `${player}:${action}`;
  if (sent.get(id) === value || (!sent.has(id) && value === 0)) return;
  sent.set(id, value);
  void call(commands.engineSetInput(player, action, value)).catch(() => {});
}

/** What the stage is doing, from what the engine answered: playing only once a picture came and nothing stopped it. */
export type StageState = "starting" | "playing" | "stopped";

export function stageState(
  live: (Pick<Playing, "url" | "problem"> & { pixels?: ImageData | null }) | null,
): StageState {
  if (live?.problem) return "stopped";
  return live?.url || live?.pixels ? "playing" : "starting";
}

/** A picture as the stage shows it: its pixels as they came, or its PNG file as a URL of its own. */
function shownAs(frame: { width: number; height: number }, picture: Uint8Array<ArrayBuffer>) {
  const pixels = pixelsOf(frame, picture);
  return pixels
    ? { pixels, url: null }
    : { pixels: null, url: URL.createObjectURL(new Blob([picture], { type: "image/png" })) };
}

export function _resetPlayingForTests() {
  generation++;
  held.clear();
  sent.clear();
  setPlaying(idle);
}
