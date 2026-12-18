//! A served game: the child process, its one protocol connection, and the loop that plays it.

mod sessions;
pub use sessions::Sessions;
mod words;
use crate::named::Names;
use crate::replay::Held;
use crate::wind::{self, Wind};
use crate::{
    Children, Connection, EngineCheck, EngineComponent, EngineComponentValues, EngineDeclared, EngineEvent, EngineEye,
    EngineFieldValue, EngineFrame, EngineInfo, EngineKeyBinding, EngineKeyName, EngineKeys, EngineNil, EnginePointer,
    EngineProblem, EngineProfile, EngineReload, EngineSound, EngineSpan, EngineStep, EngineValue, READ_COMMANDS,
};
use ide_core::{IdeError, IdeResult, error::ErrorKind};
use parking_lot::Mutex;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::io::{BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
mod capture_at;
pub(crate) mod copies;
mod copies_diff;
mod copies_keep;
mod played;
pub use copies_diff::{EngineCopyDiff, EngineDiffFile, EngineDiffHunk, EngineDiffLine};
pub use copies_keep::{EngineCopyGiven, EngineCopyParked};
mod files;
pub(crate) mod project_files;

/// The engine's fixed step rate; playing keeps real time by stepping this often.
pub(crate) const STEPS_PER_SECOND: u32 = 60;
/// How long a server has to stop after its input closes, before it is ended.
/// The most steps made at once to catch up: a quarter of a second of the game. A picture
/// slower than a step costs no steps, the next makes them; only a longer stall (a long
/// command, a sleeping machine) is not made up, and the game does not fast-forward after it.
const CATCH_UP: f64 = 0.25;

/// How many steps to make now, of `owed` since playing started with `done` made, at `rate`
/// times real time, and what counts as made after them. Slower than one step a picture, some
/// pictures show the same step.
fn steps_owed(owed: u64, done: u64, rate: f64) -> (u32, u64) {
    let most = ((f64::from(STEPS_PER_SECOND) * CATCH_UP * rate.max(1.0)) as u64).max(1);
    let steps = owed.saturating_sub(done).min(most) as u32;
    let steps = if rate >= 1.0 { steps.max(1) } else { steps };
    let done = if rate >= 1.0 { owed.max(done + 1) } else { done + u64::from(steps) };
    (steps, done)
}

const STOP_GRACE: Duration = Duration::from_millis(500);
/// How much of the server's error output is kept to explain why it stopped.
const STDERR_KEPT: usize = 4096;

/// One game being served.
pub struct Session {
    pub(crate) conn: Arc<crate::line::Line>,
    child: Mutex<Option<Child>>,
    stderr: Arc<Mutex<String>>,
    playing: Mutex<Option<Arc<AtomicBool>>>,
    /// Pictures are wanted: off while nothing shows them, and the game still runs.
    drawing: Arc<AtomicBool>,
    /// The playing game's last picture, until the window has taken it.
    handed: Arc<played::Handed>,
    /// What going back along the played game needs: the tape of a drag, and the keyframes.
    pub(crate) wind: Arc<Mutex<Wind>>,
    /// Whether a debugger is attached: only then can a script be held at a line.
    pub(crate) debugging: Arc<AtomicBool>,
    /// Whether a breakpoint is set (in any script): then the game is played live, never along a kept run.
    pub(crate) breaking: Arc<AtomicBool>,
    /// The breakpoints set, by script, for `breaking`.
    pub(crate) breakpoints: Mutex<std::collections::HashMap<String, usize>>,
    /// Loop: on or off, and the game's checksum at each lap's end (`runs.rs`).
    pub(crate) looping: Arc<crate::runs::Looping>,
    /// Where this child is written down, once the window owns it.
    children: Mutex<Option<Arc<Children>>>,
    /// The scene the person chose to work in; none is the one the project starts with.
    pub(crate) scene: Arc<Mutex<Option<String>>>,
    /// Whether a paused picture is drawn with the physics over it (colliders, joints, contacts).
    pub(crate) overlay: AtomicBool,
    /// The thing steps this running game was shown (a copy made, a thing taken out), by the
    /// step's number: what undoing or redoing one does to the game as it runs.
    things: Mutex<HashMap<u32, ThingStep>>,
    /// The same for a part put on a thing or taken off it.
    pub(crate) parts: Mutex<HashMap<u32, crate::parts::PartStep>>,
    /// A name for this run of the engine alone, made when first asked (`project_files.rs`).
    pub(crate) run_name: OnceLock<String>,
    /// What `frost protocol` lists for this engine, asked the first time it is needed: which
    /// commands it has is read from here, never from its version.
    commands: OnceLock<String>,
    /// Where others (the person's agent) can join this game, once the server has said so.
    join: Arc<Mutex<Option<crate::join::Join>>>,
    pub project: PathBuf,
    pub frost: PathBuf,
    /// A run played from the game's start, kept to be saved as a test (`keep_run`).
    pub(crate) kept_run: Mutex<Option<crate::runs::KeptRun>>,
    /// The game's parts as the engine last listed them (`world.components`): a thing's values
    /// are put in their order without the list being asked again for every thing.
    schema: Mutex<Option<Arc<Vec<EngineComponent>>>>,
    /// The names of the things in the last whole list (`named.rs`): a write by hand names its
    /// thing without the list being read again.
    pub(crate) names: Mutex<Option<Arc<Names>>>,
}

impl Session {
    /// Starts `frost serve` for `project` (its `game.toml`) and checks that the game loaded.
    /// The server reads its standard input until it closes, so it stops when this process
    /// does, whatever the reason.
    pub fn start(frost: &Path, project: &Path) -> IdeResult<Self> {
        let mut command = Command::new(frost);
        // Its own group, so stopping reaches whatever it started; and no secret of ours.
        ide_core::process::own_group(crate::children::limit_env(&mut command));
        command.arg("serve");
        // One game for the person and the agent: the agent's MCP server joins it, when the engine can.
        let (files, joining) = crate::join::serve_args(frost, &mut command);
        command.arg(project).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
        if let Some(dir) = project.parent() {
            command.current_dir(dir);
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        }
        let mut child = command
            .spawn()
            .map_err(|e| IdeError::unavailable(format!("Cannot start the engine tool {}: {e}", frost.display())))?;
        let (stdin, stdout) = (child.stdin.take().expect("piped"), child.stdout.take().expect("piped"));
        let stderr = Arc::new(Mutex::new(String::new()));
        let hands = crate::join::can_token_hands(frost);
        let join = Arc::new(Mutex::new(files.map(|files| crate::join::open_files(project, files, hands))));
        if let Some(mut pipe) = child.stderr.take() {
            let kept = stderr.clone();
            let (told, served) = (join.clone(), project.to_path_buf());
            std::thread::spawn(move || {
                let mut chunk = [0u8; 1024];
                // The first line says where the game can be joined; it carries the token, so
                // it is never kept with what the server says about itself.
                let mut first: Option<String> = joining.then(String::new);
                while let Ok(n @ 1..) = pipe.read(&mut chunk) {
                    let mut text = String::from_utf8_lossy(&chunk[..n]).into_owned();
                    if let Some(line) = first.as_mut() {
                        line.push_str(&text);
                        let Some(end) = line.find('\n') else { continue };
                        let rest = line.split_off(end + 1);
                        if let Some((address, token)) = crate::join::listening(line) {
                            crate::join::told(&told, &served, &address, &token);
                            text = rest;
                        } else {
                            text = std::mem::take(line) + &rest;
                        }
                        first = None;
                    }
                    let mut kept = kept.lock();
                    kept.push_str(&text);
                    if kept.len() > STDERR_KEPT {
                        let cut = kept.ceil_char_boundary(kept.len() - STDERR_KEPT);
                        kept.drain(..cut);
                    }
                }
            });
        }
        let session = Self {
            conn: Arc::new(crate::line::Line::new(Connection::new(BufReader::new(stdout), stdin))),
            child: Mutex::new(Some(child)),
            stderr,
            playing: Mutex::new(None),
            drawing: Arc::new(AtomicBool::new(true)),
            handed: Arc::default(),
            debugging: Arc::new(AtomicBool::new(false)),
            breaking: Arc::new(AtomicBool::new(false)),
            breakpoints: Mutex::new(std::collections::HashMap::new()),
            looping: Arc::default(),
            wind: Arc::default(),
            children: Mutex::new(None),
            scene: Arc::new(Mutex::new(None)),
            overlay: AtomicBool::new(false),
            things: Mutex::new(HashMap::new()),
            parts: Mutex::new(HashMap::new()),
            run_name: OnceLock::new(),
            commands: OnceLock::new(),
            join,
            project: project.to_path_buf(),
            frost: frost.to_path_buf(),
            kept_run: Mutex::new(None),
            schema: Mutex::new(None),
            names: Mutex::new(None),
        };
        session.info()?;
        // Pictures are asked fast and timed of an engine that can make them so.
        session.conn.lock().asks = crate::capture::Asks::of(session.protocol());
        // The person says who they are on their own connection, so their writes are theirs
        // and an agent's are the agent's, also in a game no agent can join.
        if session.has_command("session.hello") {
            let _ = session.call("session.hello", json!({ "who": "You", "kind": "person" }));
        }
        session.keep_blame();
        // Each conversation's hand is given its own token on these streams, never the session's.
        crate::join::serving_on(project, &session.conn);
        Ok(session)
    }

    /// A session over an existing connection, with no process behind it.
    pub fn over(conn: Connection, project: &Path) -> Self {
        Self {
            conn: Arc::new(crate::line::Line::new(conn)),
            child: Mutex::new(None),
            stderr: Arc::default(),
            playing: Mutex::new(None),
            drawing: Arc::new(AtomicBool::new(true)),
            handed: Arc::default(),
            debugging: Arc::new(AtomicBool::new(false)),
            breaking: Arc::new(AtomicBool::new(false)),
            breakpoints: Mutex::new(std::collections::HashMap::new()),
            looping: Arc::default(),
            wind: Arc::default(),
            children: Mutex::new(None),
            scene: Arc::new(Mutex::new(None)),
            overlay: AtomicBool::new(false),
            things: Mutex::new(HashMap::new()),
            parts: Mutex::new(HashMap::new()),
            run_name: OnceLock::new(),
            commands: OnceLock::new(),
            join: Arc::default(),
            project: project.to_path_buf(),
            frost: PathBuf::new(),
            kept_run: Mutex::new(None),
            schema: Mutex::new(None),
            names: Mutex::new(None),
        }
    }

    /// Whether this engine has the command `name`, as `frost protocol` lists them (one a line,
    /// its name first). An engine that cannot say has none of the newer ones.
    pub(crate) fn has_command(&self, name: &str) -> bool {
        crate::blame::listed(self.protocol(), name)
    }

    pub(crate) fn protocol(&self) -> &str {
        self.commands.get_or_init(|| {
            let mut ask = Command::new(&self.frost);
            crate::children::limit_env(&mut ask).arg("protocol").stdin(Stdio::null()).stderr(Stdio::null());
            match ask.output() {
                Ok(said) if said.status.success() => String::from_utf8_lossy(&said.stdout).into_owned(),
                _ => String::new(),
            }
        })
    }

    /// Test helper: this engine lists these commands, as `frost protocol` would (one a line).
    #[cfg(test)]
    pub(crate) fn listing(&self, protocol: &str) {
        let _ = self.commands.set(protocol.to_owned());
    }

    pub(crate) fn call(&self, method: &str, params: Value) -> IdeResult<Value> {
        let mut conn = self.conn.lock();
        let result = conn.call(method, params.clone());
        // A change made to the running game by hand is in no tape: no keyframe from before it holds.
        if result.is_ok() && wind::EDITS.contains(&method) {
            wind::edited(&mut conn, &self.wind, Some((method, &params)));
        }
        drop(conn);
        result.map_err(|e| self.explained(e))
    }

    /// Adds what the server wrote before it went away (a project that does not load says why there).
    pub(crate) fn explained(&self, error: IdeError) -> IdeError {
        if error.kind != ErrorKind::Unavailable {
            return error;
        }
        // The server writes its reason just before it exits; give that a moment to arrive.
        std::thread::sleep(Duration::from_millis(50));
        // Its words, without the line a failed start ends with for programs to read.
        let said = crate::check::last_words(&self.stderr.lock());
        if said.is_empty() { error } else { IdeError::unavailable(said) }
    }

    /// Runs one of [`READ_COMMANDS`] with `params` (a JSON object as text) and returns the
    /// result as JSON text.
    pub fn read(&self, method: &str, params: &str) -> IdeResult<String> {
        only_reads(method)?;
        let mut params: Value = if params.trim().is_empty() {
            json!({})
        } else {
            serde_json::from_str(params).map_err(|e| IdeError::invalid(format!("The parameters are not JSON: {e}")))?
        };
        // What is asked of the picture is asked of the one on screen: from the editor's own eye
        // while it looks from one, unless the question names an eye itself.
        if method.starts_with("frame.")
            && params.get("eye").is_none()
            && let Some(eye) = self.conn.lock().eye.as_ref()
        {
            crate::eye::put_eye(&mut params, eye);
        }
        Ok(self.call(method, params)?.to_string())
    }

    /// Every command asked of the engine so far, by name, with its answers' bytes and time.
    pub fn asked(&self) -> Vec<(String, crate::Asked)> {
        self.conn.lock().asked.all()
    }

    /// One command's count so far.
    pub fn asked_of(&self, method: &str) -> crate::Asked {
        self.conn.lock().asked.of(method)
    }

    pub fn info(&self) -> IdeResult<EngineInfo> {
        let mut info: EngineInfo = parse(self.call("game.info", json!({}))?)?;
        info.scene = info.scene.filter(|scene| !scene.is_empty()).or_else(|| self.scene());
        Ok(EngineInfo { starts: self.starts(), ..info })
    }

    pub fn step(&self, steps: u32) -> IdeResult<EngineStep> {
        let mut conn = self.conn.lock();
        // Along the run kept past where the game stands, when there is one: the same keys.
        let (debugging, breaking) = (self.debugging.load(Ordering::Relaxed), self.breaking.load(Ordering::Relaxed));
        match wind::play_along(&mut conn, &self.wind, steps, debugging, breaking, false) {
            Ok(Some((step, _))) => {
                let said = conn.call("game.info", json!({}));
                drop(conn);
                let said = said.map_err(|e| self.explained(e))?;
                return Ok(EngineStep {
                    step: step as u32,
                    checksum: said["checksum"].as_str().unwrap_or_default().to_owned(),
                });
            }
            Ok(None) => {}
            Err(e) => {
                drop(conn);
                return Err(self.explained(e));
            }
        }
        wind::first_key(&mut conn, &self.wind);
        let result = conn.call("game.step", json!({ "steps": steps }));
        if let Ok(said) = &result {
            wind::moved_on(&mut conn, &self.wind, said);
        }
        drop(conn);
        parse(result.map_err(|e| self.explained(e))?)
    }

    /// Loads the game again from its files: step 0, in the scene being worked in.
    pub fn reset(&self) -> IdeResult<EngineStep> {
        // The engine forgets every snapshot when a game starts again.
        self.wind.lock().start_again();
        let scene = self.scene.lock().clone();
        let mut conn = self.conn.lock();
        let result = (|| {
            let at = conn.call("game.reset", json!({}))?;
            parse(match &scene {
                Some(name) => conn.call("scene.load", json!({ "name": name }))?,
                None => at,
            })
        })();
        drop(conn);
        self.forget_parts();
        self.keep_blame();
        result.map_err(|e| self.explained(e))
    }

    /// Starts the scene `name` (one `game.info` lists) at step 0, and stays in it through
    /// restarts and seeks until another is chosen. A paused game; the picture is its first.
    pub fn load_scene(&self, name: &str) -> IdeResult<EngineFrame> {
        self.pause();
        wind::forget(&mut self.conn.lock(), &self.wind);
        self.call("scene.load", json!({ "name": name }))?;
        self.forget_parts();
        *self.scene.lock() = Some(name.to_owned());
        self.keep_blame();
        self.capture()
    }

    /// The scene chosen with [`Session::load_scene`], when one was.
    pub fn scene(&self) -> Option<String> {
        self.scene.lock().clone()
    }

    /// The input the engine recorded since the game's start, and where the game stands.
    pub fn history(&self) -> IdeResult<History> {
        let history = self.call("input.history", json!({}))?;
        Ok(History {
            held: crate::replay::parse_recording(history["recording"].as_str().unwrap_or_default())?,
            step: history["step"].as_u64().unwrap_or_default(),
            seed: history["seed"].clone(),
            scene: self.scene(),
        })
    }

    /// Brings this game to where another one stands, with that game's recorded input: on
    /// from where the last call left it when the record only grew, from the start
    /// otherwise. Returns the picture there. `done` is this game's place in the record.
    pub fn follow(&self, history: &History, done: &mut Followed) -> IdeResult<EngineFrame> {
        self.wind.lock().tape = None;
        let mut conn = self.conn.lock();
        let result = (|| {
            let goes_on = done.seed.as_ref() == Some(&history.seed)
                && done.scene == history.scene
                && history.step >= done.at
                && history.held.starts_with(&done.applied);
            if !goes_on {
                conn.call("game.reset", json!({ "seed": history.seed }))?;
                // The game before the change may not have the scene: it then shows its first.
                if let Some(name) = &history.scene {
                    let _ = conn.call("scene.load", json!({ "name": name }));
                }
                *done = Followed {
                    seed: Some(history.seed.clone()),
                    scene: history.scene.clone(),
                    at: 0,
                    applied: Vec::new(),
                };
            }
            for h in history.held.iter().skip(done.applied.len()).filter(|h| h.step < history.step) {
                if h.step > done.at {
                    conn.call("game.step", json!({ "steps": h.step - done.at }))?;
                    done.at = h.step;
                }
                conn.call("input.set", json!({ "player": h.player, "action": h.action, "value": h.value }))?;
                done.applied.push(h.clone());
            }
            if history.step > done.at {
                conn.call("game.step", json!({ "steps": history.step - done.at }))?;
                done.at = history.step;
            }
            capture(&mut conn, 0, self.overlay.load(Ordering::Relaxed))
        })();
        drop(conn);
        result.map_err(|e| self.explained(e))
    }

    pub fn set_input(&self, player: u32, action: &str, value: f64) -> IdeResult<()> {
        // A key of the game pressed while the rail is dragged ends the drag where it stands.
        wind::let_go(&mut self.conn.lock(), &self.wind);
        self.call("input.set", json!({ "player": player, "action": action, "value": value })).map(drop)
    }

    pub fn components(&self) -> IdeResult<Vec<EngineComponent>> {
        self.listed_parts().map(|parts| parts.to_vec())
    }

    /// Asks the engine its parts and keeps the list.
    fn listed_parts(&self) -> IdeResult<Arc<Vec<EngineComponent>>> {
        let listed = self.call("world.components", json!({}))?["components"].take();
        let components = listed.as_array().map(Vec::as_slice).unwrap_or_default();
        let folder = self.project.parent().unwrap_or(Path::new(""));
        let parts: Vec<EngineComponent> = components
            .iter()
            .map(|component| EngineComponent {
                name: text(&component["name"]),
                fields: component["fields"]
                    .as_array()
                    .map(Vec::as_slice)
                    .unwrap_or_default()
                    .iter()
                    .map(crate::fields::field_of)
                    .collect(),
                declared: component["declared"]["file"].as_str().map(|file| EngineDeclared {
                    file: folder.join(file).to_string_lossy().into_owned(),
                    line: component["declared"]["line"].as_u64().map_or(0, |line| line.saturating_sub(1) as u32),
                }),
                about: component["about"].as_str().filter(|about| !about.trim().is_empty()).map(str::to_owned),
            })
            .collect();
        let parts = Arc::new(parts);
        *self.schema.lock() = Some(parts.clone());
        Ok(parts)
    }

    /// The parts as last listed, asked when they were not yet.
    fn known_parts(&self) -> IdeResult<Arc<Vec<EngineComponent>>> {
        let known = self.schema.lock().clone();
        known.map_or_else(|| self.listed_parts(), Ok)
    }

    /// The list of parts is asked again before it is next needed: the game was loaded again.
    pub(crate) fn forget_parts(&self) {
        *self.schema.lock() = None;
        *self.names.lock() = None;
    }

    /// Every component `entity` has, with its field values, in the order the game declares them.
    /// An entity the game does not have is the engine's error (`E0414`).
    ///
    /// The list of parts is the one last asked, not asked again for each thing (it is 38 KB and
    /// was most of the cost of a thing's values); a thing that has a part or a field the list
    /// does not know (the game's file changed and the engine took it in) has it asked again.
    pub fn entity(&self, entity: &str) -> IdeResult<Vec<EngineComponentValues>> {
        let got = self.call("world.get", json!({ "entity": entity }))?;
        let has = &got["components"];
        let mut parts = self.known_parts()?;
        if !knows(&parts, has) {
            parts = self.listed_parts()?;
        }
        Ok(parts
            .iter()
            .filter_map(|component| {
                let values = has.get(&component.name)?;
                let fields = component
                    .fields
                    .iter()
                    .filter_map(|field| {
                        let value = values.get(&field.name)?;
                        Some(EngineFieldValue { name: field.name.clone(), value: EngineValue::from_json(value) })
                    })
                    .collect();
                Some(EngineComponentValues { component: component.name.clone(), fields })
            })
            .collect())
    }

    /// Every component of `entity` as the engine gives it: what `spawn` takes to make its like.
    pub fn components_of(&self, entity: &str) -> IdeResult<Value> {
        Ok(self.call("world.get", json!({ "entity": entity }))?["components"].take())
    }

    /// Makes an entity in the running game (no file is written); the engine's id for it.
    /// A refused spawn leaves the world as it was.
    pub fn spawn(&self, name: Option<&str>, components: &Value) -> IdeResult<String> {
        let mut params = json!({ "components": components });
        if let Some(name) = name {
            params["name"] = json!(name);
        }
        let made = self.call("world.spawn", params)?;
        made["entity"]
            .as_str()
            .map(str::to_owned)
            .ok_or_else(|| IdeError::new(ErrorKind::Protocol, "The engine's reply names no entity".to_owned()))
    }

    /// Takes an entity out of the running game (no file is written).
    pub fn despawn(&self, entity: &str) -> IdeResult<()> {
        self.call("world.despawn", json!({ "entity": entity })).map(drop)
    }

    /// Shows an edit of a thing in the running game before its scene file has it: `entity`
    /// is taken out, or (with `copy`) its like is made under the name `made`, at `at` when
    /// given. Nothing when the game refuses, and then nothing in it has changed.
    pub fn show_thing_edit(
        &self,
        entity: &str,
        name: &str,
        made: &str,
        copy: bool,
        at: Option<(f64, f64)>,
    ) -> Option<ThingStep> {
        let mut parts = self.components_of(entity).ok()?;
        if !copy {
            self.despawn(entity).ok()?;
            return Some(ThingStep { copy, name: name.to_owned(), parts });
        }
        if let (Some((x, y)), Some(place)) = (at, parts.get_mut("Transform").and_then(Value::as_object_mut)) {
            place.insert("x".to_owned(), x.into());
            place.insert("y".to_owned(), y.into());
        }
        self.spawn(Some(made), &parts).ok()?;
        Some(ThingStep { copy, name: made.to_owned(), parts })
    }

    /// Shows a new thing named `name`, made of `parts`, in the running game before its scene
    /// file has it: a step like a copy's (undone, it is taken out). Nothing when the game
    /// refuses it, and then nothing in it has changed.
    pub fn show_new_thing(&self, name: &str, parts: &Value) -> Option<ThingStep> {
        self.spawn(Some(name), parts).ok()?;
        Some(ThingStep { copy: true, name: name.to_owned(), parts: parts.clone() })
    }

    /// Puts the thing of a step in the running game (`there`) or takes it out, by its name.
    pub fn put_thing(&self, step: &ThingStep, there: bool) -> IdeResult<()> {
        if there {
            return self.spawn(Some(&step.name), &step.parts).map(drop);
        }
        let entity = self.entities()?.into_iter().find(|e| e.name.as_deref() == Some(step.name.as_str()));
        let entity = entity.ok_or_else(|| IdeError::not_found(format!("The game has no {}", step.name)))?;
        self.despawn(&entity.id)
    }

    /// Takes a shown thing step back: as the game was before `show_thing_edit`.
    pub fn take_back(&self, step: &ThingStep) -> IdeResult<()> {
        self.put_thing(step, !step.copy)
    }

    pub fn remember_thing(&self, number: u32, step: ThingStep) {
        self.things.lock().insert(number, step);
    }

    /// Undoes (`undone`) or does again the thing step `number` in the running game, when it
    /// was shown here. False when it was not, or the game refused: load it from its files.
    pub fn move_thing_step(&self, number: u32, undone: bool) -> bool {
        if let Some(step) = self.part_step(number) {
            return self.move_part(&step, step.added != undone).is_ok();
        }
        let Some(step) = self.things.lock().get(&number).cloned() else { return false };
        self.put_thing(&step, step.copy != undone).is_ok()
    }

    /// Swaps one script's code while the game runs. A script that does not load is an
    /// error whose message names the file and line; the old code keeps running.
    pub fn reload(&self, name: &str, source: &str) -> IdeResult<EngineStep> {
        let step = self.call("script.reload", json!({ "name": name, "source": source }))?["step"].as_u64();
        wind::reloaded_back(&mut self.conn.lock(), &self.wind);
        self.wind.lock().reloaded();
        Ok(EngineStep { step: step.unwrap_or_default() as u32, checksum: String::new() })
    }

    pub fn reloads(&self) -> IdeResult<Vec<EngineReload>> {
        parse(self.call("script.reloads", json!({}))?["reloads"].take())
    }

    /// What the engine last refused, when it named the place: a script that failed at a
    /// step. The file is made absolute and the line 0-based.
    pub fn refusal(&self) -> Option<EngineProblem> {
        refusal(&self.conn.lock(), &self.project)
    }

    /// Checks the game's files as they are on disk, without touching the running game.
    /// Files are made absolute and lines 0-based.
    pub fn check(&self) -> IdeResult<EngineCheck> {
        let got = self.call("game.check", json!({}))?;
        let folder = self.project.parent().unwrap_or(Path::new(""));
        Ok(crate::check::check_from(&got, folder))
    }

    /// The keys the project binds to its input actions, and every key name with the code
    /// a browser reports for it. An engine without the read refuses it (`E0412`).
    pub fn keys(&self) -> IdeResult<EngineKeys> {
        let got = self.call("input.keys", json!({}))?;
        let list = |value: &Value| value.as_array().cloned().unwrap_or_default();
        let name = |value: &Value| value.as_str().map(str::to_owned);
        Ok(EngineKeys {
            keys: list(&got["keys"])
                .iter()
                .map(|key| EngineKeyBinding {
                    action: text(&key["action"]),
                    player: key["player"].as_u64().unwrap_or_default() as u32,
                    key: name(&key["key"]),
                    negative: name(&key["negative"]),
                    positive: name(&key["positive"]),
                })
                .collect(),
            names: list(&got["names"])
                .iter()
                .map(|key| EngineKeyName { name: text(&key["name"]), code: text(&key["code"]) })
                .collect(),
            pointer: got["pointer"]["x"].as_str().zip(got["pointer"]["y"].as_str()).map(|(x, y)| EnginePointer {
                player: got["pointer"]["player"].as_u64().unwrap_or_default() as u32,
                x: x.to_owned(),
                y: y.to_owned(),
            }),
        })
    }

    /// What the game asked to be heard from step `since` on (nothing plays it here).
    pub fn audio(&self, since: Option<u32>) -> IdeResult<Vec<EngineSound>> {
        let params = since.map_or_else(|| json!({}), |since| json!({ "since": since }));
        let got = self.call("audio.requests", params)?;
        Ok(got["requests"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default()
            .iter()
            .map(|request| EngineSound {
                step: request["step"].as_u64().unwrap_or_default() as u32,
                request: text(&request["request"]),
                name: request["name"].as_str().map(str::to_owned),
                volume: request["volume"].as_f64(),
                pitch: request["pitch"].as_f64(),
                pan: request["pan"].as_f64(),
                seconds: request["seconds"].as_f64(),
            })
            .collect())
    }

    /// A sound file of this game, as bytes, to be heard in the editor: only one the engine
    /// lists as the game's (`audio.requests` says `sounds`), read from the game's folder.
    pub fn sound_file(&self, name: &str) -> IdeResult<Vec<u8>> {
        let listed = self.call("audio.requests", json!({ "since": u32::MAX }))?;
        let known = listed["sounds"].as_array().is_some_and(|all| all.iter().any(|sound| sound.as_str() == Some(name)));
        if !known {
            return Err(IdeError::not_found(format!("The game lists no sound named {name}")));
        }
        let folder = self.project.parent().unwrap_or(Path::new(""));
        let file = folder.join(name).canonicalize()?;
        if !file.starts_with(folder.canonicalize()?) {
            return Err(IdeError::invalid(format!("{name} is outside the game's folder")));
        }
        Ok(std::fs::read(file)?)
    }

    /// The engine's last finished frame that drew a picture, with its draw count: the engine
    /// keeps it apart from the frames of requests that only read or step, so it is the same
    /// whoever asked what since, until another picture is drawn.
    pub fn profile(&self) -> IdeResult<EngineProfile> {
        let got = self.call("profile.frame", json!({}))?;
        // The engine names fields in snake_case; the UI's types are camelCase.
        let spans = got["spans"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default()
            .iter()
            .map(|span| EngineSpan {
                name: text(&span["name"]),
                count: span["count"].as_u64().unwrap_or_default() as u32,
                total_ms: span["total_ms"].as_f64().unwrap_or_default(),
                max_ms: span["max_ms"].as_f64().unwrap_or_default(),
            })
            .collect();
        let counters = got["counters"].as_array().map(Vec::as_slice).unwrap_or_default();
        let draws = counters.iter().find(|c| c["name"] == "draw_calls").and_then(|c| c["value"].as_u64());
        Ok(EngineProfile {
            frame: got["frame"].as_u64().unwrap_or_default() as u32,
            total_ms: got["total_ms"].as_f64().unwrap_or_default(),
            spans,
            draws: draws.map(|n| u32::try_from(n).unwrap_or(u32::MAX)),
        })
    }

    /// Draws the game as it is now.
    pub fn capture(&self) -> IdeResult<EngineFrame> {
        capture(&mut self.conn.lock(), 0, self.overlay.load(Ordering::Relaxed)).map_err(|e| self.explained(e))
    }

    /// Draws the game as it is now from `eye`, for this picture alone (the eye kept, and the
    /// next picture, are as they were); from the eye kept, or the game's camera, when none.
    pub fn capture_from(&self, eye: Option<&EngineEye>) -> IdeResult<EngineFrame> {
        let Some(eye) = eye else { return self.capture() };
        let mut conn = self.conn.lock();
        let kept = conn.eye.replace(eye.clone());
        let drawn = capture(&mut conn, 0, self.overlay.load(Ordering::Relaxed));
        conn.eye = kept;
        drop(conn);
        drawn.map_err(|e| self.explained(e))
    }

    /// Draws paused pictures with the physics over them, or plainly again, and draws one now.
    /// A playing game is always drawn plainly: the overlay is for looking, not for playing.
    pub fn set_overlay(&self, on: bool) -> IdeResult<EngineFrame> {
        self.overlay.store(on, Ordering::Relaxed);
        self.capture()
    }

    pub fn is_playing(&self) -> bool {
        self.playing.lock().as_ref().is_some_and(|on| on.load(Ordering::Relaxed))
    }

    /// Runs the game by the clock, `rate` times as fast as real time (1 is sixty steps a
    /// second): steps and draws `fps` times a second (1 to 60) and
    /// hands each picture to `sink`, until [`Self::pause`] or an error, which is sent as
    /// [`EngineEvent::Stopped`].
    pub fn play(&self, fps: u32, rate: f64, sink: impl Fn(EngineEvent) + Send + 'static) {
        self.pause();
        // Played, the picture is the camera's own: a wider view is for looking about while paused.
        self.conn.lock().wide = None;
        self.conn.lock().eye = None;
        // Playing goes on from where the game stands, along the run kept past it when there is
        // one (the same keys, the scripts as they are now); a key pressed ends that run there.
        let wind = self.wind.clone();
        let on = Arc::new(AtomicBool::new(true));
        *self.playing.lock() = Some(on.clone());
        let conn = self.conn.clone();
        let project = self.project.clone();
        let drawing = self.drawing.clone();
        let handed = self.handed.clone();
        handed.start();
        let debugging = self.debugging.clone();
        let breaking = self.breaking.clone();
        let (looping, winder) = (self.looping.clone(), self.winder());
        let fps = fps.clamp(1, STEPS_PER_SECOND);
        let rate = if rate.is_finite() { rate.clamp(0.1, 8.0) } else { 1.0 };
        let period = Duration::from_secs_f64(1.0 / f64::from(fps));
        std::thread::spawn(move || {
            // Steps owed are counted in sixtieths, so 24 pictures a second still run 60 steps.
            let (started, mut done) = (Instant::now(), 0u64);
            let mut next = Instant::now();
            while on.load(Ordering::Relaxed) {
                let owed = (started.elapsed().as_secs_f64() * f64::from(STEPS_PER_SECOND) * rate) as u64;
                let steps;
                (steps, done) = steps_owed(owed, done, rate);
                if steps == 0 {
                    std::thread::sleep(period);
                    next = Instant::now();
                    continue;
                }
                let frame = {
                    let mut conn = conn.lock();
                    if !on.load(Ordering::Relaxed) {
                        break;
                    }
                    let wrap = looping.on.load(Ordering::Relaxed);
                    wind::first_key(&mut conn, &wind);
                    let along = wind::play_along(
                        &mut conn,
                        &wind,
                        steps,
                        debugging.load(Ordering::Relaxed),
                        breaking.load(Ordering::Relaxed),
                        wrap,
                    );
                    let along = crate::runs::lap(&mut conn, along, wrap, &looping, &winder);
                    // Nobody is looking: the game goes on and no picture is drawn or sent.
                    let frame = match along {
                        Err(e) => Err(e),
                        Ok(Some((_, kept))) => {
                            if drawing.load(Ordering::Relaxed) && handed.free() {
                                capture(&mut conn, 0, false).map(|mut frame| {
                                    frame.kept_to = Some(kept as u32).filter(|kept| *kept > frame.step);
                                    frame.keyframes = Some(wind::keyframes(&wind));
                                    (Some(frame), None)
                                })
                            } else {
                                Ok((None, None))
                            }
                        }
                        // Live: no run kept past the picture, which says so with the moments kept.
                        Ok(None) if drawing.load(Ordering::Relaxed) && handed.free() => {
                            let sum = played::summed(done.saturating_sub(u64::from(steps)), done);
                            played::capture(&mut conn, steps, sum).map(|(frame, said)| {
                                (Some(EngineFrame { keyframes: Some(wind::keyframes(&wind)), ..frame }), said)
                            })
                        }
                        Ok(None) => {
                            let sum = played::summed(done.saturating_sub(u64::from(steps)), done);
                            played::step(&mut conn, steps, sum).map(|said| (None, Some(said)))
                        }
                    };
                    let frame = frame.map(|(frame, said)| {
                        if let Some(said) = said {
                            wind::moved_on(&mut conn, &wind, &said);
                        }
                        frame
                    });
                    frame.map_err(|e| (e, refusal(&conn, &project)))
                };
                match frame {
                    Ok(Some(frame)) => {
                        handed.sent();
                        sink(EngineEvent::Frame(frame));
                    }
                    Ok(None) => {}
                    Err((e, problem)) => {
                        on.store(false, Ordering::Relaxed);
                        // A script the debugger holds at a line is not a failed step: the
                        // game goes on from there.
                        let held = debugging
                            .load(Ordering::Relaxed)
                            .then(|| conn.lock().call("debug.state", json!({})).ok())
                            .flatten();
                        if held.is_some_and(|state| state["state"].as_str() == Some("paused")) {
                            sink(EngineEvent::Paused);
                        } else {
                            sink(EngineEvent::Stopped { message: e.message, problem });
                        }
                        break;
                    }
                }
                if wind::run_finished(&wind) {
                    on.store(false, Ordering::Relaxed);
                    sink(EngineEvent::Paused);
                    break;
                }
                next += period;
                match next.checked_duration_since(Instant::now()) {
                    Some(wait) => std::thread::sleep(wait),
                    None => next = Instant::now(),
                }
            }
        });
    }

    /// The window took the playing game's last picture: the next may be sent ([`played::Handed`]).
    pub fn taken(&self) {
        self.handed.taken();
    }

    /// Whether a playing game draws and sends pictures. Off, it only steps: for a Display
    /// that is hidden or a window in the background.
    pub fn show(&self, shown: bool) {
        self.drawing.store(shown, Ordering::Relaxed);
    }

    /// The server's process id, when a process is behind this session.
    pub fn pid(&self) -> Option<u32> {
        self.child.lock().as_ref().map(Child::id)
    }

    /// Stops playing. A picture being drawn is finished first.
    pub fn pause(&self) {
        if let Some(on) = self.playing.lock().take() {
            on.store(false, Ordering::Relaxed);
        }
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        self.pause();
        if let Some(join) = self.join.lock().take() {
            crate::join::close(&self.project, &join);
        }
        if let Some(mut child) = self.child.lock().take() {
            let pid = child.id();
            // The server stops when its input ends; one still there after the grace is
            // ended with everything it started.
            self.conn.lock().close_input();
            let until = Instant::now() + STOP_GRACE;
            let mut gone = false;
            while !gone && Instant::now() < until {
                gone = matches!(child.try_wait(), Ok(Some(_)));
                if !gone {
                    std::thread::sleep(Duration::from_millis(10));
                }
            }
            if !gone {
                ide_core::process::kill_tree(&mut child);
            }
            if let Some(children) = self.children.lock().take() {
                children.forget(pid);
            }
        }
    }
}

/// Steps `steps` times (0: not at all) and draws. The picture stays in the base64 text the
/// engine sent: the channel to the UI is JSON, and text is the smallest form it carries.
pub(crate) fn capture(conn: &mut Connection, steps: u32, overlay: bool) -> IdeResult<EngineFrame> {
    stepped_capture(conn, steps, overlay).map(|(frame, _)| frame)
}

/// [`capture`], and what the engine said of the steps it took.
pub(crate) fn stepped_capture(
    conn: &mut Connection,
    steps: u32,
    overlay: bool,
) -> IdeResult<(EngineFrame, Option<Value>)> {
    let started = Instant::now();
    let stepped = if steps > 0 { Some(conn.call("game.step", json!({ "steps": steps }))?) } else { None };
    let (step_ms, capturing) = (started.elapsed().as_secs_f64() * 1000.0, Instant::now());
    let how = crate::capture::how(overlay, conn.wide.as_ref(), conn.eye.as_ref(), conn.asks);
    let mut drawn = conn.call("frame.capture", how)?;
    let capture_ms = capturing.elapsed().as_secs_f64() * 1000.0;
    let step = match &stepped {
        Some(stepped) => stepped["step"].as_u64(),
        None => conn.call("game.info", json!({}))?["step"].as_u64(),
    };
    let png = match drawn["png"].take() {
        Value::String(png) => png,
        _ => return Err(IdeError::new(ErrorKind::Protocol, "The engine drew no picture")),
    };
    let view = played::view(conn, &drawn["view"]);
    let frame = EngineFrame {
        step: step.unwrap_or_default() as u32,
        width: drawn["width"].as_u64().unwrap_or_default() as u32,
        height: drawn["height"].as_u64().unwrap_or_default() as u32,
        png,
        ms: started.elapsed().as_secs_f64() * 1000.0,
        sent_at: SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs_f64() * 1000.0).unwrap_or_default(),
        view,
        view_projection: crate::capture::matrix_of(&drawn["view_projection"]),
        wound: None,
        kept_to: None,
        keyframes: None,
        took: Some(took(step_ms, capture_ms, &drawn["took"])),
        same: None,
        rgba: None,
    };
    Ok((frame, stepped))
}

/// Where the engine's side of a picture's time went: the step and the capture as timed here,
/// and the capture's parts as the engine timed them, when it did.
pub(crate) fn took(step: f64, capture: f64, said: &Value) -> crate::capture::EngineFrameTook {
    let parts = crate::capture::took_of(said);
    let part = |i: usize| parts.map(|parts| parts[i]);
    crate::capture::EngineFrameTook { step, capture, draw: part(0), read: part(1), encode: part(2), text: part(3) }
}

/// Whether the listed parts name every part and field a thing's values (`world.get`'s
/// `components`) have: a list from before the game's file changed does not.
fn knows(parts: &[EngineComponent], has: &Value) -> bool {
    let Some(has) = has.as_object() else { return true };
    has.iter().all(|(name, values)| {
        parts.iter().find(|part| part.name == *name).is_some_and(|part| {
            values
                .as_object()
                .is_none_or(|values| values.keys().all(|field| part.fields.iter().any(|f| f.name == *field)))
        })
    })
}

/// A view record of the engine (`{left, bottom, right, top}`); none when it is not one.
pub(crate) fn view_of(said: &Value) -> Option<crate::types::EngineView> {
    let side = |name: &str| said[name].as_f64();
    Some(crate::types::EngineView {
        left: side("left")?,
        bottom: side("bottom")?,
        right: side("right")?,
        top: side("top")?,
    })
}

pub(crate) fn parse<T: serde::de::DeserializeOwned>(value: Value) -> IdeResult<T> {
    serde_json::from_value(value)
        .map_err(|e| IdeError::new(ErrorKind::Protocol, format!("The engine's reply has an unexpected shape: {e}")))
}

fn text(value: &Value) -> String {
    value.as_str().unwrap_or_default().to_owned()
}

/// A game's recorded input: every value held from a step on, the seed and the step it is at.
#[derive(Clone, Debug, PartialEq)]
pub struct History {
    pub held: Vec<Held>,
    pub step: u64,
    pub seed: Value,
    /// The scene the game was put in by hand, when it was.
    pub scene: Option<String>,
}

/// How far a game that follows another one's record has come.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Followed {
    seed: Option<Value>,
    scene: Option<String>,
    at: u64,
    applied: Vec<Held>,
}

/// The game as it was before the change on trial, served from the kept copy.
pub struct Before {
    pub session: Session,
    pub followed: Mutex<Followed>,
}

/// In the app's data folder: the kept copy of each game, which outlives a run of the app so
/// that what changed while it was closed is on trial when the game is opened again.
pub const KEPT_FOLDER: &str = "engine-kept";

/// A copy made of a thing, or a thing taken out, as the running game was shown it.
#[derive(Clone, Debug)]
pub struct ThingStep {
    /// A copy was made; else the thing was taken out.
    pub copy: bool,
    /// The copy's name, or the name of the thing taken out.
    pub name: String,
    /// What it is made of, as `spawn` takes it.
    pub parts: Value,
}

/// Writes a scene file whose edit the running game already shows. The file is the truth:
/// when it cannot be written the game is put back as it was, and the error is the write's.
pub fn write_shown(file: &Path, text: &str, shown: Option<(&Session, &ThingStep)>) -> IdeResult<()> {
    std::fs::write(file, text).map_err(|e| {
        if let Some((session, step)) = shown {
            let _ = session.take_back(step);
        }
        e.into()
    })
}

/// The connection's last refusal as a problem of `project`: its file absolute, its line 0-based.
fn refusal(conn: &Connection, project: &Path) -> Option<EngineProblem> {
    let fields = conn.refusal()?;
    let folder = project.parent().unwrap_or(Path::new(""));
    Some(EngineProblem {
        file: fields["file"].as_str().map(|file| folder.join(file).to_string_lossy().into_owned()),
        line: fields["line"].as_u64().map(|line| line.saturating_sub(1) as u32),
        message: text(&fields["message"]),
        code: fields["code"].as_str().map(str::to_owned),
        error: true,
        entity: fields["entity"].as_str().map(str::to_owned),
        nil: EngineNil::of(&fields["nil"], folder),
    })
}

/// The host's own allowlist for [`Session::read`] (`engine_read`, and `engine_trial_read` of the
/// kept game): a command not in [`READ_COMMANDS`] is refused before the engine is asked anything.
pub(crate) fn only_reads(method: &str) -> IdeResult<()> {
    if READ_COMMANDS.contains(&method) {
        Ok(())
    } else {
        Err(IdeError::invalid(format!("{method} is not a command that only reads the game")))
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_command_that_writes_is_refused_before_the_engine_is_asked() {
        for writes in
            ["world.set", "world.spawn", "world.despawn", "game.seek", "game.step", "tuning.set", "script.reload"]
        {
            let refused = super::only_reads(writes).unwrap_err();
            assert_eq!(refused.message, format!("{writes} is not a command that only reads the game"));
        }
        for reads in ["world.query", "world.series", "world.entities", "game.info"] {
            assert!(super::only_reads(reads).is_ok(), "{reads}");
        }
    }

    use super::*;

    #[test]
    fn a_list_of_parts_is_asked_again_only_for_a_part_or_a_field_it_does_not_know() {
        let part = |name: &str, fields: &[&str]| EngineComponent {
            name: name.to_owned(),
            fields: fields
                .iter()
                .map(|field| crate::EngineField {
                    name: (*field).to_owned(),
                    ty: "f32".to_owned(),
                    default: EngineValue::from_json(&json!(0.0)),
                    role: None,
                    range: None,
                    names: Vec::new(),
                })
                .collect(),
            declared: None,
            about: None,
        };
        let parts = [part("Transform", &["x", "y"]), part("Lamp", &["glow"])];
        assert!(knows(&parts, &json!({ "Transform": { "x": 1.0, "y": 2.0 }, "Lamp": { "glow": 0.5 } })));
        // A thing with fewer parts, or fewer fields, is known.
        assert!(knows(&parts, &json!({ "Transform": { "x": 1.0 } })));
        assert!(knows(&parts, &json!({})));
        // The game's file gained a part, or a part gained a field: the list is from before.
        assert!(!knows(&parts, &json!({ "Transform": { "x": 1.0 }, "Car": { "lane": 2 } })));
        assert!(!knows(&parts, &json!({ "Lamp": { "glow": 0.5, "colour": 3 } })));
    }

    #[test]
    fn a_slow_picture_costs_no_steps_and_a_long_stall_is_not_made_up() {
        // On time: one step a picture at sixty pictures a second.
        assert_eq!(steps_owed(61, 60, 1.0), (1, 61));
        // A picture that took 40 ms: the next makes the steps it owes.
        assert_eq!(steps_owed(63, 60, 1.0), (3, 63));
        // A picture 200 ms late is still made up.
        assert_eq!(steps_owed(72, 60, 1.0), (12, 72));
        // A stall of two seconds: a quarter of a second is made, the rest is not.
        assert_eq!(steps_owed(180, 60, 1.0), (15, 180));
        // Four times as fast: four times as many at most.
        assert_eq!(steps_owed(300, 60, 4.0), (60, 300));
        // Slower than real time, a picture may make no step and nothing is skipped.
        assert_eq!(steps_owed(60, 60, 0.5), (0, 60));
        assert_eq!(steps_owed(70, 60, 0.5), (10, 70));
    }
}
