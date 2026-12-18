/**
 * The game on a phone: the devices the engine and Xcode list, the last one played on
 * (remembered), and a play there: the device started when it is not running, the game
 * exported for its system with the editor's engine and played (`frost export ios|android
 * --play`), the state it is in said in a line, and the phone's screen shown in place of the
 * game through the Display (phoneScreen.ts). A saved file of the game goes to the phone
 * again, and the line says how long that took. The engine's words are kept: what it refused,
 * and beside it what to install, when the editor knows.
 */
import { Channel } from "@tauri-apps/api/core";
import { create } from "zustand";
import { onEditorEvent } from "@/editor/api";
import {
  call,
  commands,
  type EnginePhone,
  type EnginePhoneEvent,
  type EnginePhonePhase,
  type EnginePhonePlayed,
} from "@/platform/ipc";
import { tx } from "@/platform/i18n";
import { editorService, notifications } from "@/workbench/contributions";
import { errorText, projectFolder, relativeTo } from "./model";
import { closePhoneScreen, openPhoneScreen } from "./phoneScreen";
import { useStudio } from "./store";

/** Where the last device played on is remembered, by its id. */
const LAST = "coldwave.phone.last";

/** The state of a play: the engine's steps, then how it ended. */
export type PhoneStep = EnginePhonePhase | "failed" | "stopped";

export interface PhonePlay {
  /** Which press this is: a newer press replaces this one. */
  id: number;
  phone: EnginePhone;
  step: PhoneStep;
  lines: string[];
  /** The engine's refusal, in its words. */
  refusal: string | null;
  /** The refusal's code, when the engine gave one (`E0517`). */
  code: string | null;
  /** What to do about it, when the editor knows: what to install. */
  plain: string | null;
  /** The engine asked for Android's GameActivity: the person may let it fetch it once. */
  fetch: boolean;
  /** From the press to playing, as the host measured it. */
  ms: number | null;
  /** A play after a save: from the save to playing again. */
  again: boolean;
  /** The device's ids the Display opens it by, once known. */
  udid: string | null;
  serial: string | null;
  /** The device stands on its side, as the editor turned it. */
  side: boolean;
}

interface PhoneState {
  phones: EnginePhone[];
  /** Asking the engine and Xcode for the devices. */
  looking: boolean;
  /** Why a system has none, or the engine could not be asked, in plain words. */
  none: string[];
  last: string | null;
  play: PhonePlay | null;
  /** The phone is shown in place of the game. */
  shown: boolean;
  /** The person let agents touch the phone. */
  agents: boolean;
}

function remembered(): string | null {
  try {
    return localStorage.getItem(LAST);
  } catch {
    return null;
  }
}

export const usePhone = create<PhoneState>(() => ({
  phones: [],
  looking: false,
  none: [],
  last: remembered(),
  play: null,
  shown: false,
  agents: false,
}));

let presses = 0;
let generation = 0;
useStudio.subscribe((s, was) => {
  if (s.project === was.project) return;
  generation++;
  closePhoneScreen();
  usePhone.setState({ phones: [], none: [], play: null, shown: false, agents: false });
});

/** The words of a step, for the state line. */
export function stepWords(play: PhonePlay): string {
  const on = play.phone.name;
  switch (play.step) {
    case "booting":
      return tx`Starting ${on}…`;
    case "building":
      return tx("Building the app…");
    case "installing":
      return tx`Installing on ${on}…`;
    case "starting":
      return tx`Starting the game on ${on}…`;
    case "playing":
      return play.ms === null
        ? tx`Playing on ${on}`
        : play.again
          ? tx`Playing on ${on} · the save reached it in ${seconds(play.ms)}`
          : tx`Playing on ${on} · ${seconds(play.ms)} from the press`;
    case "failed":
      return play.refusal ?? tx`Could not play on ${on}`;
    case "stopped":
      return tx`Stopped on ${on}`;
  }
}

export function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}

/** What a refused play says on the phone's screen, short: the whole refusal is in the line above. */
export function refusedShort(play: Pick<PhonePlay, "code">): string {
  switch (play.code) {
    case "E0517":
      return tx("Can't play: frost is older than the engine's checkout");
    case "E0510":
      return tx("Can't play: this engine has no phone players");
    case "E0500":
    case "E0535":
      return tx("Can't play: a tool for this phone is missing");
    case "E0556":
      return tx("Can't play yet: the game needs Android's GameActivity");
    default:
      return tx("Can't play on this phone");
  }
}

/** A device's kind for a person: simulator, emulator, or phone. */
export function phoneKindWords(phone: EnginePhone): string {
  if (phone.real) return phone.kind === "ios" ? tx("iPhone") : tx("Android phone");
  return phone.kind === "ios" ? tx("iPhone simulator") : tx("Android emulator");
}

/**
 * The Display's id of the device a play goes to, among the targets it discovered: an iPhone
 * simulator by its UDID, an Android emulator by its serial. A phone in a hand has none: its
 * screen is on the phone.
 */
export function displayTargetOf(
  play: Pick<PhonePlay, "udid" | "serial">,
  targets: { id: string; ready: boolean }[],
): string | null {
  const found = targets.find(
    (t) =>
      t.ready &&
      ((play.udid !== null && t.id === `ios:${play.udid}`) ||
        (play.serial !== null && t.id.startsWith("android:") && t.id.endsWith(`:${play.serial}`))),
  );
  return found?.id ?? null;
}

/** Asks the engine and Xcode which devices there are. */
export async function findPhones(): Promise<void> {
  const mine = generation;
  usePhone.setState({ looking: true });
  try {
    const found = await call(commands.enginePhones());
    if (mine !== generation) return;
    const none = [found.engine, found.ios, found.android].filter((said): said is string => !!said);
    usePhone.setState({ phones: found.phones, none });
  } catch (e) {
    if (mine === generation) usePhone.setState({ phones: [], none: [errorText(e)] });
  } finally {
    if (mine === generation) usePhone.setState({ looking: false });
  }
}

/** The device an action's argument names (its id), else the last one played on. */
export function phoneOf(arg: unknown): EnginePhone | null {
  const { phones, last, play } = usePhone.getState();
  const id = typeof arg === "string" ? arg : (last ?? play?.phone.id ?? null);
  return phones.find((p) => p.id === id) ?? (play?.phone.id === id ? play.phone : null);
}

function update(id: number, change: Partial<PhonePlay>) {
  const play = usePhone.getState().play;
  if (play?.id === id) usePhone.setState({ play: { ...play, ...change } });
}

/**
 * Plays the game on `phone` (left out: the last one), shown in place of the game. `fetch`
 * lets the engine fetch Android's GameActivity once. `again`: after a save.
 */
export async function playOnPhone(phone: EnginePhone | null, options: { fetch?: boolean; again?: boolean } = {}) {
  if (!phone) {
    await findPhones();
    usePhone.setState({ shown: true });
    return;
  }
  const mine = generation;
  const id = ++presses;
  const before = usePhone.getState().play;
  // The same device: by its id, or an emulator started by the play before, now named by its serial.
  const same = before?.phone.id === phone.id || (!!phone.serial && before?.serial === phone.serial);
  if (!same) closePhoneScreen();
  try {
    localStorage.setItem(LAST, phone.id);
  } catch {
    // Remembered for this run only.
  }
  usePhone.setState({
    last: phone.id,
    shown: true,
    agents: false,
    play: {
      id,
      phone,
      step: phone.ready ? "building" : "booting",
      lines: [],
      refusal: null,
      code: null,
      plain: null,
      fetch: false,
      ms: null,
      again: !!options.again,
      udid: same ? (before?.udid ?? null) : null,
      serial: same ? (before?.serial ?? null) : null,
      side: same ? (before?.side ?? false) : false,
    },
  });
  const channel = new Channel<EnginePhoneEvent>();
  channel.onmessage = (event) => {
    if (mine !== generation) return;
    const play = usePhone.getState().play;
    if (play?.id !== id) return;
    if (event.kind === "phase") update(id, { step: event.phase });
    else if (event.kind === "line") update(id, { lines: [...play.lines, event.text].slice(-200) });
    else update(id, { udid: event.udid, serial: event.serial });
  };
  let played: EnginePhonePlayed;
  try {
    played = await call(commands.enginePhonePlay(phone, !!options.fetch, channel));
  } catch (e) {
    if (mine === generation) update(id, { step: "failed", refusal: errorText(e) });
    return;
  }
  if (mine !== generation || usePhone.getState().play?.id !== id) return;
  const refusal = played.end.refusal?.message ?? null;
  update(id, {
    step: played.playing ? "playing" : played.end.stopped ? "stopped" : "failed",
    refusal: played.playing ? null : (refusal ?? (played.end.stopped ? null : tx("The engine did not play the game."))),
    code: played.playing ? null : (played.end.refusal?.code ?? null),
    plain: played.plain,
    fetch: played.fetch,
    ms: played.ms,
  });
  if (played.playing) {
    // The app was installed and started again: the screen is opened afresh on it.
    closePhoneScreen();
    void openPhoneScreen();
    // The device has started: the engine now says its screen.
    if (!phone.screen || !phone.ready) void findPhones().then(() => refreshPlayedPhone(id));
  }
}

/** Takes the engine's newer word on the played device (its screen, once it runs). */
function refreshPlayedPhone(id: number) {
  const play = usePhone.getState().play;
  if (play?.id !== id) return;
  // By its id; an emulator that was not running has another id now (its serial), and the same name.
  const phones = usePhone.getState().phones;
  const found =
    phones.find((p) => p.id === play.phone.id) ??
    phones.find((p) => p.name === play.phone.name && p.kind === play.phone.kind);
  if (!found) return;
  // The device as the engine names it now: its screen, and its id once it runs (the menu ticks it).
  update(id, { phone: { ...found, screen: found.screen ?? play.phone.screen } });
  if (usePhone.getState().last === play.phone.id) {
    usePhone.setState({ last: found.id });
    try {
      localStorage.setItem(LAST, found.id);
    } catch {
      // Remembered for this run only.
    }
  }
}

/** Ends the game on the phone, and the device when the play started it. */
export async function stopPhone(): Promise<void> {
  const play = usePhone.getState().play;
  closePhoneScreen();
  usePhone.setState({ agents: false, play: play ? { ...play, step: "stopped" } : null });
  await call(commands.enginePhoneStop()).catch(() => false);
}

/** Shows the phone in place of the game, or the game again. */
export function showPhone(open?: boolean) {
  const now = open ?? !usePhone.getState().shown;
  usePhone.setState({ shown: now });
  if (now && !usePhone.getState().phones.length) void findPhones();
}

/** Lets agents touch the phone, or takes that back (the person's own touch does). */
export async function allowAgents(allowed: boolean): Promise<void> {
  if (!allowed && !usePhone.getState().agents) return;
  usePhone.setState({ agents: allowed });
  try {
    const now = await call(commands.enginePhoneAgents(allowed));
    usePhone.setState({ agents: now });
  } catch {
    usePhone.setState({ agents: false });
  }
}

/** The game is playing on a phone: what Rotate, Home, Back and Screenshot go to. */
function playing(): PhonePlay | null {
  const play = usePhone.getState().play;
  return play?.step === "playing" ? play : null;
}

/** A press the device refused, in the engine door's words. */
function refused(title: string, e: unknown) {
  notifications().notify({ level: "warning", title, body: errorText(e), key: "studio.phone.press" });
}

/** Stands the phone on its side, or upright again (`side`; left out: the other way). */
export async function rotatePhone(side?: boolean): Promise<void> {
  const play = playing();
  if (!play) return;
  try {
    const now = await call(commands.enginePhoneTurn(side ?? null));
    update(play.id, { side: now });
  } catch (e) {
    refused(tx("The phone did not turn"), e);
  }
}

/** Presses Home or Back on the phone. */
export async function pressPhone(button: "home" | "back"): Promise<void> {
  if (!playing()) return;
  try {
    await call(commands.enginePhonePress(button));
  } catch (e) {
    refused(button === "home" ? tx("Home was not pressed") : tx("Back was not pressed"), e);
  }
}

/** Keeps the phone's screen with the game, in its `export/screenshots`, and says where. */
export async function screenshotPhone(): Promise<void> {
  if (!playing()) return;
  try {
    const path = await call(commands.enginePhoneScreenshot());
    const project = useStudio.getState().project;
    const shown = (project && relativeTo(projectFolder(project), path)) ?? path;
    notifications().notify({
      level: "info",
      title: tx("The phone's screen is kept"),
      body: shown,
      key: "studio.phone.press",
      actions: [{ label: tx("Open it"), run: () => void editorService().openFile(path) }],
    });
  } catch (e) {
    refused(tx("The phone's screen was not kept"), e);
  }
}

/** Shows the iPhone simulator in the Simulator app, to play it there by hand. */
export async function openInSimulator(): Promise<void> {
  await call(commands.enginePhoneSimulator());
}

/** A saved file of the game, while it plays on a phone: the phone gets the game again. */
export function phoneSaved(path: string) {
  const { play } = usePhone.getState();
  const project = useStudio.getState().project;
  if (!play || play.step !== "playing" || !project) return;
  const inside = relativeTo(projectFolder(project), path);
  if (inside === null || inside.startsWith("export/")) return;
  void playOnPhone(play.phone, { again: true });
}

/** Watches saves while a game plays on a phone, and asks for the devices as a game opens, for its menu. */
export function installPhone(): () => void {
  const offSaves = onEditorEvent((e) => {
    if (e.type === "docSaved") phoneSaved(e.path);
  });
  const offOpen = useStudio.subscribe((s, was) => {
    if (s.project && s.project !== was.project) void findPhones();
  });
  return () => {
    offSaves();
    offOpen();
  };
}
