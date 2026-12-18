# The game on a phone

A person plays the open game on an iPhone simulator, an Android emulator or a phone plugged
in, from the editor, and sees and touches the phone's screen in place of the game. An agent
does the same through the editor's tools. This page is the first slice;
the engine's phone streaming is what comes after.

## For a person

- **The device menu** is the lower part of the target's menu in the title bar (Desktop or
  Web, where the game goes; `PhoneMenu.tsx`), so the bar keeps the frame's controls where they
  stand. The menu holds only the choice of device, as Desktop and Web are a choice above it;
  showing the phone, stopping it and looking again are in the phone's view and the command
  search. The devices are asked for as a game opens and each time the menu opens. It lists what the engine lists (`frost devices --json`: emulators made
  and running, phones plugged in, booted simulators, each with its screen once it runs) and
  the iPhone simulators of the newest iOS Xcode has (`xcrun simctl list devices available
  --json`), the last one played on ticked (kept in the window's storage), a phone in a hand
  said as "iPhone" or "Android phone". A system with none says why: Xcode is not installed,
  the SDK has no emulator made, and what to do.
- **A row plays there** (`studio.phone.play`, argument: the device's id). The simulator or
  emulator is started when it is not running (an emulator with no window of its own: its
  screen is the editor's), the game is exported for the phone's system with the editor's
  engine into the game's `export/ios` or `export/android` with `--play`, and the phone stands
  in place of the game (`PhoneView.tsx`). With another simulator booted too, the export is
  made without `--play` and the editor installs and starts the app in the chosen one itself,
  since the engine plays in "the booted" simulator.
- **The state line** follows the engine's own lines (`ide_engine::phase_of`): starting the
  device, building the app, installing, playing, with the time from the press as the host
  measured it. A refusal is the engine's sentence, with what to install beside it when the
  editor knows (`ide_engine::plain_words`: Xcode and its iOS platform, the Android SDK and NDK,
  a frost with phone players, Rust's target). When the engine stops for Android's
  GameActivity (`E0556`) the line offers **Fetch it and play**, which runs the export again
  with `--fetch`: nothing is fetched unasked.
- **The screen** comes through the Display (`phoneScreen.ts`): the device is found among the
  Display's simulator targets, opened as the project's live preview session (one a project,
  so it takes the place of a Device Preview of the same project), and its pictures streamed.
  An Android emulator takes a press as a tap and a drag as a swipe (the Display's `click` and
  `scroll`, which it sends with `adb shell input`). The Display gives an iPhone simulator's
  picture only: the view says so and offers **Open in the Simulator app**.
- **The device's shape** is drawn from the engine's screen (`frost devices --json`'s `screen`:
  its corner radius, an island or a camera cutout, from engine r465). The safe area is drawn
  dashed where a player printed it (`safe area [l, t, r, b] in W by H`), else the edge under
  the cutout the engine gave. The engine gives an island no size, so it is drawn as the
  system's pill at the top.
- **The phone's bar** (`PhoneBar.tsx`) floats at an edge of the phone, out of the
  way and in reach: the device (its name, and a menu of the others with Look for phones again),
  Play or Stop, Rotate, Home, Back, Screenshot, **Let agents play** as a switch, and a dot in the
  state's colour with the state line's words said short (Playing · 9.4 s, Building…). It turns
  with the phone, as a simulator's tools do: beside an upright phone it stands up, at its right
  by default, the device at its top and the state at its foot (the name and the words in their
  help); over or under a phone on its side it lies flat, above it by default. A Rotate turns the
  phone and the bar together in 200 ms. Dragged by its grip (or its empty space) to the phone's
  other side it snaps there, and the side is remembered for each way the phone stands
  (`phoneDock.ts`): a turn changes which way the bar lies, never the side chosen. An arrow key
  on the grip does the same. It is quiet until the pointer is over the phone or the phone has
  the keys, and stays while its menu is open. Esc or a click outside closes that menu and
  nothing else: the click is spent, so it never touches the phone, and the keys go back where
  they were. Every press runs the action of the same words
  that the command search runs and the phone's agent tools mirror:

  | Press           | Action                                   | Android emulator or phone                                                                                                                                                                                                                                                                                         | iPhone simulator                                                               | iPhone in a hand                   |
  | --------------- | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ---------------------------------- |
  | Play / Stop     | `studio.phone.play`, `studio.phone.stop` | plays there again / stops (as above)                                                                                                                                                                                                                                                                              | the same                                                                       | the same                           |
  | Rotate          | `studio.phone.rotate`                    | auto-rotate off, then on its side or upright (`settings put system user_rotation 1`/`0`), and an emulator's sensor held that way (`emu sensor set acceleration`) so a game that follows the sensor turns too; put back as it was on Stop. A phone in a hand turns a game that follows the sensor only in the hand | dimmed: the Simulator app turns it (⌘← ⌘→); Xcode gives no other program a way | dimmed                             |
  | Home            | `studio.phone.home`                      | `input keyevent KEYCODE_HOME`                                                                                                                                                                                                                                                                                     | dimmed: the Simulator app's ⇧⌘H; no other program can press it                 | dimmed                             |
  | Back            | `studio.phone.back`                      | `input keyevent KEYCODE_BACK`                                                                                                                                                                                                                                                                                     | dimmed: an iPhone has no Back                                                  | dimmed                             |
  | Screenshot      | `studio.phone.screenshot`                | the screen (`adb exec-out screencap -p`) kept as `export/screenshots/<device> <n>.png`                                                                                                                                                                                                                            | the same, through `simctl io screenshot`                                       | dimmed: its screen is on the phone |
  | Let agents play | `studio.phone.agents`                    | while the screen is shown here and takes touch                                                                                                                                                                                                                                                                    | dimmed: the simulator takes no touch from the editor yet                       | dimmed                             |

  A dimmed press says why in its help; nothing is pretended. A press the device refuses all the
  same is said in a notice, in the door's words.

- **Save → device**: a file of the game saved while it plays on a phone (not one under
  `export/`) plays it there again; the line says how long from the save.
- **Stop** ends the game on the device, and stops the simulator or emulator only when the
  play started it, by its own UDID or serial (and the emulator's own pid): never by name.

The pinned engine of the gate (r556) has no phone players: a play with it is refused with
`E0510`, which the line words as "choose a frost built in a Coldwave checkout, or a download
made with phone players". A frost built in a checkout builds the players there the first time.

## For an agent

The editor's own MCP tools (`crates/ide-host/src/mcp/phone.rs`), beside the rest of the
editor's tools:

| Tool            | What it does                                                                                                                                            | Rule                                                                                                                                                               |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `phone_devices` | The devices, as the person's menu lists them, and why a system has none                                                                                 | read                                                                                                                                                               |
| `phone_play`    | Plays the game on a device by its id or name, as the menu does; answers whether it plays, the seconds it took, the engine's refusal and what to install | write: a trusted project                                                                                                                                           |
| `phone_picture` | The phone's screen now, written as a PNG under the editor's data folder; answers its path, width and height                                             | read, only while the game plays on a phone                                                                                                                         |
| `phone_touch`   | A tap at `x`, `y` (fractions of the screen), or with `to_x`, `to_y` and `ms` a swipe                                                                    | write, and only while the person has ticked **Let agents play** in the phone's view; their own touch on the screen takes that back. Not on an iPhone simulator yet |
| `phone_rotate`  | On its side, or upright (`to`: `side` or `upright`; left out, the other way), as the bar's Rotate                                                       | write, with the same leave as a touch; Android only, and an iPhone's refusal says why                                                                              |
| `phone_home`    | Presses Home, as the bar's Home                                                                                                                         | write, with the same leave as a touch; Android only                                                                                                                |
| `phone_back`    | Presses Back, as the bar's Back                                                                                                                         | write, with the same leave as a touch; Android only (an iPhone has no Back)                                                                                        |
| `phone_stop`    | Ends the game there, and the device when the play started it                                                                                            | write                                                                                                                                                              |

The grant follows the Display's own rule for agent input: control is the person's to give,
in the view that shows the device, and a human touch revokes it. No tool grants it. Rotate, Home
and Back are input to the game as a touch is, so they ask the same leave. The bar's Screenshot
is `phone_picture`'s twin: both take the screen the same way, the person's kept with the game
and the agent's written under the editor's data folder for it to read.

## Measured on 7 Dec 2026

One run on a busy 14-core Mac, the 2D fixture of the engine (`fixtures/2d`)
with a frost built in an engine checkout at r466, times as the line says them (the host's, from the
press to the engine's `playing`):

|                                                                  | iPhone 17 simulator, iOS 27.2                                                            | Android emulator, API 36                                   |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| First play: the device started, the player built in the checkout | 70.6 s (player built, simulator running); 38.2 s (simulator booted, player built before) | 71.0 s (emulator started, player built)                    |
| A press again, the device running, the player built              | 10.8 s                                                                                   | 11.3 s; 11.7 s with the emulator started from its snapshot |
| A saved script, to the game playing it on the device             | 8.3 s and 10.8 s                                                                         | 10.6 s and 11.0 s                                          |

A save goes to the device as a whole export and install; the engine's file swapped into a
running player is what brings it under a second.

## What is not here yet

- **Keys for the bar's presses** (the Simulator app's ⌘→, ⇧⌘H, ⌘S while the phone has the keys):
  each press's help shows its key once one is bound in the keymaps.
- **Rotate and Home on an iPhone simulator**: Xcode gives no program but the Simulator app a way
  to turn it or press Home; they will come over the engine's link with its touch.

- **Touch on an iPhone simulator.** The Display's iOS provider is capture only; the touch
  will come over the engine's link (`input.touch`), not through the system.
- **A phone's screen** (a real iPhone or Android phone) is not shown: the Display opens
  simulators and emulators only. The play itself works on a phone (`--device`).
- **Several device sizes at once with their safe areas**, **store pictures**,
  **profiling on the device**.
- **Streaming** of the phone's screen as video and a file swapped in place without a new
  export (`export --dev`, `file.put`, `frost dev --device`, the H.264
  stream). Until then save → device is a whole export and install.
- A simulator or emulator the play started is not stopped when the editor quits or restarts:
  Stop does it, and after a restart the editor no longer knows it started it.
- A play an agent starts is not shown in the person's view (the view follows the person's
  own plays); the agent's picture and touches are of the same device.
