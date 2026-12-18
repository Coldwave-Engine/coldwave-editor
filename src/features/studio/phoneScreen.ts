/**
 * The phone's screen in the editor, through the Display: the simulator or emulator the game
 * plays on is found among the Display's targets, opened as the window's live preview session
 * (one a project, so it takes the place of a Device Preview of the same project), its pictures
 * streamed here, and a click or a drag on them sent to the device as a tap or a swipe. An
 * Android emulator takes touch; the Display gives an iPhone simulator's picture only.
 */
import { Channel } from "@tauri-apps/api/core";
import { create } from "zustand";
import {
  call,
  commands,
  nextRequestId,
  type DisplayFrame,
  type DisplayInput,
  type DisplaySession,
  type RequestId,
} from "@/platform/ipc";
import { tx } from "@/platform/i18n";
import { useProject } from "@/platform/project";
import { errorText } from "./model";
import { allowAgents, displayTargetOf, usePhone } from "./phone";

interface ScreenState {
  session: DisplaySession | null;
  /** The last picture, as a data URL, with its size in the device's pixels. */
  picture: { url: string; width: number; height: number; geometry: number } | null;
  /** Why the screen is not shown: a phone in a hand, the Display could not open it. */
  note: string | null;
}

export const usePhoneScreen = create<ScreenState>(() => ({ session: null, picture: null, note: null }));

let opened = 0;
let stream: RequestId | undefined;
let intent = 0;

/** Closes the Display session of the phone's screen. */
export function closePhoneScreen() {
  opened++;
  const { session } = usePhoneScreen.getState();
  if (stream !== undefined) void commands.cancelRequest(stream).catch(() => {});
  stream = undefined;
  usePhoneScreen.setState({ session: null, picture: null, note: null });
  if (session) void commands.displayClose(session.id).catch(() => {});
}

/** Opens the phone the game plays on in the Display and streams its screen here. */
export async function openPhoneScreen(tried = 0): Promise<void> {
  let retries = tried;
  const play = usePhone.getState().play;
  const expected = useProject.getState().project?.sessionId;
  if (!play) return;
  if (!expected) {
    usePhoneScreen.setState({ note: tx("Reopen the project to show the phone's screen.") });
    return;
  }
  if (play.phone.real) {
    usePhoneScreen.setState({ note: tx("The game plays on the phone in your hand: its screen is there.") });
    return;
  }
  const mine = ++opened;
  const current = () => mine === opened;
  try {
    const found = await call(commands.displaySimulators(nextRequestId()));
    const target = displayTargetOf(play, found.targets);
    if (!current()) return;
    if (!target) {
      // A device that was busy a moment (it turned, it restarted the game) is looked for again, twice.
      if (retries < 2 && usePhone.getState().play?.step === "playing") {
        setTimeout(() => current() && void openPhoneScreen(retries + 1), 1500);
        return;
      }
      usePhoneScreen.setState({ note: tx("The Display did not find this device's screen. Show it again.") });
      return;
    }
    let session = await call(commands.displayOpenSimulator(target, expected, nextRequestId()));
    if (!current()) {
      void commands.displayClose(session.id).catch(() => {});
      return;
    }
    // An emulator takes taps and swipes from the start: it is the game's own screen.
    if (session.simulator === "android") session = await call(commands.displayMode(session.id, true, ++intent));
    usePhoneScreen.setState({ session, note: null });
    const request = nextRequestId();
    stream = request;
    const channel = new Channel<DisplayFrame>();
    channel.onmessage = (frame) => {
      if (!current() || frame.sessionId !== session.id) return;
      const data = frame.png ? `data:image/png;base64,${frame.png}` : `data:image/jpeg;base64,${frame.jpeg}`;
      usePhoneScreen.setState({
        picture: { url: data, width: frame.width, height: frame.height, geometry: frame.geometryRevision },
      });
      void call(commands.displayAck(session.id, frame.sequence)).catch(() => {});
    };
    void call(commands.displayStream(session.id, request, channel)).catch((e: unknown) => {
      if (!current()) return;
      // A device that was busy a moment (an install, a restart of the game) is asked again, twice.
      if (retries < 2 && usePhone.getState().play?.step === "playing") {
        retries++;
        setTimeout(() => current() && void openPhoneScreen(retries), 1000);
        return;
      }
      usePhoneScreen.setState({ note: tx`The phone's screen stopped: ${errorText(e)}` });
    });
  } catch (e) {
    if (current())
      usePhoneScreen.setState({ note: tx`The Display could not open the phone's screen: ${errorText(e)}` });
  }
}

/**
 * A press on the phone's screen at fractions of its width and height, and where it was let
 * go: a tap when it barely moved, else a swipe. The person's touch takes back the agents' leave.
 */
export async function touchPhoneScreen(from: { x: number; y: number }, to: { x: number; y: number }) {
  const { session, picture } = usePhoneScreen.getState();
  void allowAgents(false);
  if (!session?.interactive || !picture) return;
  const dx = (to.x - from.x) * picture.width;
  const dy = (to.y - from.y) * picture.height;
  const clamp = (v: number) => Math.max(-600, Math.min(600, v));
  const input: DisplayInput =
    Math.hypot(dx, dy) < 12
      ? { type: "click", x: from.x, y: from.y }
      : { type: "scroll", x: from.x, y: from.y, deltaX: clamp(-dx), deltaY: clamp(-dy) };
  try {
    await call(commands.displayInput(session.id, session.controlEpoch, picture.geometry, input));
  } catch {
    // The device changed under the touch (it turned, it restarted): the next picture shows it.
  }
}
