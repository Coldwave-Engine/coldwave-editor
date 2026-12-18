# The installable app

    pnpm release:build --engine coldwave-0.5.0-r556-macos-arm64.tar.gz --bundles app,dmg

builds `target/release/bundle/macos/Coldwave.app` and
`target/release/bundle/dmg/Coldwave_<version>_aarch64.dmg` on an Apple silicon Mac, with that
release of the engine inside. A cold build takes 20 to 45 minutes and about 7 GB of
`target/release`. Run one at a time. The app is signed ad hoc: it runs on the Mac that built
it. For other people a maintainer signs it with their own Developer ID and has Apple notarise
it (below, Signing it for other people).

## What the command does

1. Takes the engine from `--engine`: the archive the engine's `scripts/release` makes
   (`coldwave-VERSION-SYSTEM.tar.gz`), checked against the `.sha256` beside it and unpacked
   into `target/engine-release`, or the folder it unpacks to; every file of it is checked
   against its `SHA256SUMS` before anything is built, and a file that differs stops the build.
   Without `--engine` it finds the engine the way the gate does: `FROST_BIN`, else
   `git config verify.frost`, else `frost` on `PATH`. It must be a release build of the engine
   for this machine. The command prints the version it took.
2. Stages it as `target/bundled-engine/engine`. When that `frost` stands in the engine's
   release folder (what the engine repository's `scripts/release` makes: `frost` with
   `players/` and `templates/` beside it), the whole folder is staged, and the installed
   app can export a game. A bare `frost` is staged alone, and the command says that the app
   will not export.
3. Runs the bundler with `src-tauri/tauri.release.conf.json` on top of the usual
   configuration. That file names the program `coldwave`, puts the staged engine in the app's
   resources (`Contents/Resources/engine` on macOS), signs ad hoc (`signingIdentity: "-"`: no certificate,
   no account, nothing notarized), narrows the document types to game files and folders,
   sets our copyright line and puts `LICENSE`, `NOTICE` and `THIRD_PARTY_LICENSES.md` in
   the app's resources, where upstream's notice travels with every copy. It also lists the
   app icon with its compiled catalogue, `icons/Assets.car` (below).
   The program is built without its symbol table (`CARGO_PROFILE_RELEASE_STRIP=true`: a
   logged backtrace of the packaged app shows addresses, not names) and the frontend
   without source maps (`COLDWAVE_SOURCEMAPS=0`, read by `vite.config.ts`).
4. Lays the disk image out without asking Finder to arrange a window (`CI=true`), then writes it
   again with LZMA (`hdiutil convert -format ULMO`, `lzmaImage` in scripts/release-sign.ts), which
   every macOS the app runs on opens. Measured on 11 Dec 2026 with the r488 release inside: 108.3 MiB
   with the bundler's zlib, 82.1 MiB with LZMA.
5. Builds the program with only the grammars a game's files are written in (`game-grammars`,
   ide-language's feature: Python, C#, JSON, TOML and Markdown; a file in another language opens
   with no tree). Measured on 11 Dec 2026: the program 204.1 MB to 161.3 MB, the installed app
   276.5 MiB to 235.7 MiB, the LZMA image 82.1 MiB to 79.6 MiB (the grammars' tables compress well).

## The app icon

`python3 scripts/branding/make_icons.py` draws it from the Coldwave logo kit's Horizon O (the O
cut by the horizon: a heavy arc above the line, a light arc below, the blade between) into
`scripts/branding/icons`. The kit draws the mark in three cuts, each for a range of sizes, and
every image takes the cut drawn for its size: the small cut up to 58 px, the mid cut up to 206 px,
the full cut above (`cut_for`; the `-small` and `-mid` sources beside each full one). The branding step
copies those into `src-tauri/icons`. Run it after changing the shapes or the palette in it,
then `./coldwave branding`. It needs the app's own `tauri icon` (`./coldwave install`) and
Xcode 26 or later for `actool`; it fetches nothing.

| Platform                                                          | File                                                                 | How it is drawn                                                                                                                                                                                                                                                                                                                              |
| ----------------------------------------------------------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| macOS 11 and later                                                | `Assets.car`, compiled from `scripts/branding/app-icon/AppIcon.icon` | The bundler sets `CFBundleIconName` from it, and macOS draws the icon from it. macOS 26 and later use its layers: the ink gradient as the icon's fill, the two arcs and the blade above it (the full cut), and the system draws the shape, its edge and its light. Earlier releases use the flat images `actool` renders from the same file. |
| macOS fallback, and the Dock and app switcher of `pnpm tauri dev` | `icon.icns` (`app-icon/macos-grid.svg`)                              | Apple's grid: the 824 point continuous-corner square centred on 1024, with its shadow. Each size drawn from its cut and packed by `iconutil`, which keeps every shade of the gradient. The bundle names it as `CFBundleIconFile`; a development build sets it as its icon while it runs.                                                     |
| Windows and Linux                                                 | `icon.ico`, the PNGs, the Store logos (`app-icon/plate.svg`)         | The same square nearly filling its canvas, as nothing frames it there, each size from its cut; the `.ico` is packed from them. The bundlers there take only these (the Linux bundler only `.png` files), so they pass over `Assets.car`.                                                                                                     |

The catalogue is committed compiled rather than compiled by the bundler: the bundler's own
compile needs the same Xcode on every machine that builds, and fails with some.
`scripts/test_app_icon.py` (a fork tool test) holds the shapes on their grids, the sources
to what the script writes, and every file the bundle names to one the branding step brings.

## How the app finds the engine

`ide_engine::find_frost` looks in this order and takes the first:

1. the path in Settings › Engine, when one is set (it must exist; a wrong one is said, and
   nothing else is tried);
2. the engine that came with the app (`ide_engine::bundled_frost`: `engine/frost` in the app's
   resources);
3. in a development build only, the one the checkout names: `FROST_BIN`, else
   `git config verify.frost` (the same two the gate reads), so `pnpm tauri dev` works with no
   setting;
4. the first `frost` on `PATH`.

When there is none, the game's place says "The engine is not ready", where it looked, and
offers "Choose the engine…", which sets the path and tries again at once. The start
screen's foot, the status bar and Settings › Engine say which engine is in use: its
version (`frost --version`, read by `ide_engine::frost_version` and nobody else) and where it
was found.

## What the app starts by itself

One child process at launch: the person's login shell, once (`/bin/zsh -ilc` printing the
environment). The app reads the environment a terminal would have, so it finds git and
the person's `PATH` when started from the Dock. It runs the shell profile and nothing
else: no agent, no network. After a game opens, the engine (`frost serve`) is the only
other child. An agent's own program starts when the person first turns to the
conversation, not before.

## A build that can be driven

The automation bridge is in debug builds only. To drive a packaged app while checking it:

    pnpm release:build --automation --bundles app,dmg

This is the same app with the bridge in it (the `automation` feature of `src-tauri`). It
listens on localhost for anything that connects. It is for a check on your own machine and
is never handed out, and `scripts/release-sign.ts` refuses it a real signature (a rehearsal
signs it, so the hardened runtime can be driven). What is measured and
shipped is the build without the flag. With `--hidden` as well its windows open hidden, so a
check on a machine others are using shows nothing on the screen: the page runs and the bridge
reads and drives it, and a native screenshot comes back empty. Such a build also has an identifier
of its own, `com.joydle.coldwave.check`, with its own data: the app lets one copy run per
identifier and hands a second launch to the first, which then shows its window, so a check
launched beside someone's copy of the app would have shown theirs (it did, on 11 Dec 2026).
Before launching one, see that no other copy with that identifier runs.

What a person waits for (a key to its letter, a pick to its values, an Inspector edit to the
game's picture, the asset browser) can only be timed on a window that shows: a hidden one
paints no frames and runs its timers once a second. `pnpm measure:editor --engine FROST`
builds such an app with the performance harness's probe in it, under an identifier of its own
(`.measure` after the app's), runs it on the screen with a home folder of its own, times each
of those and the app's memory after ten minutes of play, and prints a table. It is run by a
person at the desk, once, the window in front; `scripts/measure-editor.ts` says the rest.

What can be counted is counted the same way each time, with nothing on the screen, by
`pnpm measure:speed --engine RELEASE` (scripts/measure-speed.ts): it builds the app with the
automation bridge and a counting script put in its page (`src-tauri/src/measure_probe.js`),
every window hidden, under its own identifier (`.measure-hidden` after the app's), starts it
with a home folder of its own, plays a game (Keepfall by default, `--game`), and reports the
launch to the start screen, the template pictures the engine was asked to draw, a playing
game's pictures a second against its steps a second, each picture's age from its step to its
canvas and its bytes, React's commits and the components they rendered a second, the
backend's calls, the page's busy gaps, what an Inspector edit draws again and how long its
picture takes, and each process's memory after one and after `--minutes` minutes of play. Every
time is printed with the machine's load beside it: on a machine busier than its cores the
counts stand and the times are owed a quiet run. Its JSON (`--out`) is kept with a release's proof.

## Running a packaged app without touching your own data

Start the program inside the bundle with another home:

    HOME=/some/empty/folder CFFIXED_USER_HOME=/some/empty/folder \
      /Volumes/Coldwave/Coldwave.app/Contents/MacOS/coldwave

Everything the app writes then lands under that folder: `Library/Application Support`,
`Library/Caches`, `Library/Logs` and `Library/WebKit`, each in
`com.joydle.coldwave`, and new games in `Coldwave/`. Keep the folder's path short:
the socket of the terminal command sits in `Library/Caches` and a socket path has a limit.

## Signing it for other people

Gatekeeper refuses the ad hoc build when it arrives through a browser. Signing and
notarisation are the maintainers' own act, with their own identity: no certificate, key or
password is made, kept or read by anything in this repository. Once per Mac:

1. Install the Developer ID Application certificate in the login keychain (Xcode › Settings ›
   Accounts, or the Apple Developer site). `security find-identity -v -p codesigning` names it:
   `Developer ID Application: NAME (TEAM)`.
2. Store a notarytool profile: `xcrun notarytool store-credentials coldwave --apple-id ADDRESS
   --team-id TEAM` (it asks for an app-specific password and keeps it in the keychain).

For each release:

    pnpm release:build --engine coldwave-VERSION-macos-arm64.tar.gz --bundles app
    COLDWAVE_SIGN_IDENTITY="Developer ID Application: NAME (TEAM)" COLDWAVE_NOTARY_PROFILE=coldwave \
      node scripts/release-sign.ts --app target/release/bundle/macos/Coldwave.app

`scripts/release-sign.ts` signs every program inside the app first (the engine's `frost` and
its players, found by their Mach-O header), then the app, each with the hardened runtime and a
secure timestamp; it checks the app (`codesign --verify --strict --deep`), sends it to Apple's
notary service and staples the ticket to it; then it makes the disk image with LZMA (the app and a link
to Applications), signs, notarises and staples that too, and asks Gatekeeper to assess both as
a download. It writes `target/signed/Coldwave-<version>-<engine revision>-macos-arm64.dmg`.
`--dry-run` prints each command and runs none.

The entitlements, and why each is there:

| Signed                       | Entitlements                                                        | Why                                                                                                       |
| ---------------------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| The app                      | `src-tauri/Entitlements.plist`, as the bundler signs it             | that file says why each is there: wasmtime's plugins, a Safari update's WebKit, the microphone for Make   |
| The engine's programs        | `cs.disable-library-validation`                                     | each may open a game's own compiled library (C# ahead of time, Fusion's), signed by whoever made the game |
| `frost` of a release with C# | the engine's, `cs.allow-jit`, `cs.allow-unsigned-executable-memory` | it runs .NET's runtime, which compiles as it runs                                                         |

`COLDWAVE_SIGN_IDENTITY=-` rehearses all of it on any Mac with no certificate: signed ad hoc,
with the hardened runtime and the same entitlements, and nothing sent to Apple. Run the
rehearsed app once (a game opened, played, a script reloaded, an export) before a maintainer
signs: a missing entitlement shows there as a crash or a refused library, not at Apple.

## What is not there

- **A signed release.** Nobody has signed or notarised one yet: the steps above are written
  and rehearsed ad hoc, not run with a Developer ID.
- **Updates.** `plugins.updater.endpoints` is empty, so the app never looks for one.
- **A plugin marketplace.** None is set by default, so the app does not call upstream's.
- **New games and export, when built from a bare `frost`.** The start screen asks the engine
  to make a game (`frost new`), which reads the templates of the engine's release folder, and
  exporting needs its players; see step 2.
- **A signature on the engine's own programs in the ad hoc build.** `frost` and the players in
  the resources carry the linker's ad hoc signature until `scripts/release-sign.ts` signs them.
- **The terminal command.** Its wrapper is not in the bundle; the menu item that installs it
  has nothing to install.
- **Windows and Linux.** The same command should produce their installers with the engine
  in an `engine` folder beside the program (where the lookup also looks). Nobody has built or run one.
