/** The actions of the game on a phone: the device menu's rows, the phone's view and its bar's presses. */
import type { StudioAction } from "./actions";
import { PROJECT_CONTEXT } from "./model";
import { setBarEdge } from "./phoneDock";
import {
  allowAgents,
  findPhones,
  openInSimulator,
  phoneOf,
  playOnPhone,
  pressPhone,
  rotatePhone,
  screenshotPhone,
  showPhone,
  stopPhone,
  usePhone,
} from "./phone";

export function phoneActions(): StudioAction[] {
  return [
    {
      id: "studio.phone.play",
      title: "Play on a phone",
      sentence: "Play on a phone",
      description:
        "Exports the game for the phone's system with the editor's engine and plays it there: an iPhone simulator, an Android emulator (each started when it is not running) or a phone plugged in. Its screen stands in place of the game. Argument: the device's id (left out: the last one played on).",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: ({ arg }) => playOnPhone(phoneOf(arg)),
    },
    {
      id: "studio.phone.fetch",
      title: "Let the engine fetch what it needs once, and play",
      sentence: "Let the engine fetch what it needs once, and play",
      description:
        "Plays on the same Android device again, letting the engine fetch Android's GameActivity once (`--fetch`).",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => playOnPhone(usePhone.getState().play?.phone ?? null, { fetch: true }),
    },
    {
      id: "studio.phone.stop",
      title: "Stop the game on the phone",
      sentence: "Stop the game on the phone",
      description: "Ends the game on its phone, and the simulator or emulator when the play started it.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => stopPhone(),
    },
    {
      id: "studio.phone.view",
      title: "Show the phone",
      sentence: "Show the phone",
      description: "The phone's screen in place of the game, or the game again.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => showPhone(),
    },
    {
      id: "studio.phone.find",
      title: "Look for phones again",
      sentence: "Look for phones again",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => findPhones(),
    },
    {
      id: "studio.phone.agents",
      title: "Let agents play the phone",
      description:
        "Lets the editor's agents tap and swipe on the phone the game plays on, until you touch it yourself. Argument: true or false.",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: ({ arg }) => allowAgents(arg === true),
    },
    {
      id: "studio.phone.simulator",
      title: "Show the simulator in its own window",
      sentence: "Show the simulator in its own window",
      description: "Shows the iPhone simulator the game plays on in the Simulator app, to play it there by hand.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => openInSimulator(),
    },
    {
      id: "studio.phone.rotate",
      title: "Rotate the phone",
      sentence: "Rotate the phone",
      description:
        "Turns the phone the game plays on to stand on its side, or upright again. An Android emulator or phone turns; an iPhone is turned in the Simulator app or in the hand. Argument (left out: the other way): side or upright.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: ({ arg }) => rotatePhone(arg === "side" ? true : arg === "upright" ? false : undefined),
    },
    {
      id: "studio.phone.home",
      title: "Go home on the phone",
      sentence: "Go home on the phone",
      description: "Presses the system's Home on the phone the game plays on (Android).",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => pressPhone("home"),
    },
    {
      id: "studio.phone.back",
      title: "Go back on the phone",
      sentence: "Go back on the phone",
      description: "Presses Back on the phone the game plays on (Android): the game hears the system's back.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => pressPhone("back"),
    },
    {
      id: "studio.phone.screenshot",
      title: "Keep a screenshot of the phone",
      sentence: "Keep a screenshot of the phone",
      description: "Keeps the phone's screen as a picture in the game's export/screenshots, named after the device.",
      category: "Game",
      when: PROJECT_CONTEXT,
      run: () => screenshotPhone(),
    },
    {
      id: "studio.phone.bar",
      title: "Move the phone's bar",
      description:
        "Puts the phone's bar at an edge of the phone: along the top or the foot, or up its left or right side. Argument: top, bottom, left or right.",
      category: "Game",
      when: PROJECT_CONTEXT,
      hidden: true,
      run: ({ arg }) => setBarEdge(arg),
    },
  ];
}
