//! The Coldwave engine: the game of the window's project, served by `frost` (see `ide_engine`).
use crate::Host;
use crate::ops::Channel;
use ide_command::command;
use ide_core::{IdeError, IdeResult};
use ide_engine::{
    EngineBlame, EngineBlameEntity, EngineBlamePixel, EngineBlameValue, EngineBox, EngineCheck, EngineComponent,
    EngineComponentValues, EngineCosts, EngineDrawn, EngineExportTarget, EngineExported, EngineEye, EngineFrame,
    EngineFrameView, EngineInfo, EngineInputRun, EngineKeys, EngineNewGame, EngineProblem, EngineProfile,
    EngineReference, EngineReload, EngineRunEnd, EngineRunEvent, EngineRunKind, EngineSound, EngineStatus, EngineStep,
    EngineStepDone, EngineSwitched, EngineTemplate, EngineTest, EngineThingEdit, EngineTrialChange, EngineTrialFrames,
    EngineValue, Session, ToolRun,
};
use std::path::{Path, PathBuf};

pub mod page;
pub mod phone;
pub mod pictures;
pub mod projects;
use std::sync::Arc;

pub mod clips;
pub mod connections;
pub mod copies;
pub mod csharp;
pub mod edits_after;
pub mod files;
pub mod fix;
pub mod hands;
pub mod interface;
pub mod listed;
pub mod make;
mod mcp;
pub(crate) use mcp::{is_offered_mcp_server, keep_offered_mcp_server_on, offer_mcp_server, withhold_mcp_server};
pub mod own_copy;
pub mod project_files;
mod session;
use session::{find_frost, with};
pub mod skills;
pub mod sources;
pub mod trial_files;
pub mod trial_text;
pub mod tuning;
mod tuning_step;
pub mod unwritable;
use files::steps_of;
#[cfg(all(test, unix))]
mod breaks;
pub mod landing;
pub mod physics;
#[cfg(test)]
mod sun_hour;

/// Whether the window's folder is a game, which engine is in use (`frost_path` is the setting;
/// empty means the one shipped in the app, then the others `ide_engine::find_frost` tries),
/// what it says its version is, and whether the game is running.
#[command(trust = always)]
pub async fn engine_status(host: &Host, window: &str, frost_path: Option<String>) -> IdeResult<EngineStatus> {
    let session = host.engine.get(host.owner_window(window));
    let root = host.project(window).ok().map(|project| project.root.clone());
    // The first question of a launch: a server an earlier run left behind is ended here.
    host.engine.attach(&host.data_dir);
    host.blocking(move || {
        let project = root.as_deref().and_then(ide_engine::project_file);
        let session = session::of_project(session, project.as_deref());
        let places = ide_engine::ColdwavePlaces::here();
        let looked = ide_engine::find_frost(frost_path.as_deref(), &places);
        // Only the engine inside the app is checked, and only when Settings names none.
        let damaged = frost_path
            .as_deref()
            .is_none_or(|set| set.trim().is_empty())
            .then(|| places.app.as_deref().and_then(ide_engine::frost_damage))
            .flatten();
        // A running game keeps the engine it started with, whatever the setting says now.
        let frost = match &session {
            Some(session) => Ok(session.frost.clone()),
            None => looked.as_ref().map(|frost| frost.file.clone()).map_err(Clone::clone),
        };
        let frost_from =
            looked.ok().filter(|found| frost.as_ref().is_ok_and(|file| *file == found.file)).map(|frost| frost.from);
        Ok(EngineStatus {
            project: project.map(|file| file.to_string_lossy().into_owned()),
            frost_problem: frost.as_ref().err().map(|e| e.message.clone()),
            frost_from,
            frost_version: frost.as_ref().ok().and_then(|file| ide_engine::frost_version(file)),
            hands_share_a_file: frost
                .as_ref()
                .is_ok_and(|file| ide_engine::can_join(file) && !ide_engine::can_token_hands(file)),
            frost: frost.ok().map(|file| file.to_string_lossy().into_owned()),
            running: session.is_some(),
            playing: session.is_some_and(|session| session.is_playing()),
            damaged,
        })
    })
    .await
}

/// Starts serving the window's game (replacing a running one) and describes it.
#[command(trust = trusted)]
pub async fn engine_start(host: &Host, window: &str, frost_path: Option<String>) -> IdeResult<EngineInfo> {
    host.require_trust(window)?;
    host.engine.attach(&host.data_dir);
    let root = host.project(window)?.root.clone();
    let owner = host.owner_window(window).to_owned();
    host.engine.stop_game(&owner);
    let kept = kept_copy(host, &root);
    let started = host
        .blocking(move || {
            let project = ide_engine::project_file(&root)
                .ok_or_else(|| IdeError::not_found("This folder is not a Coldwave game: it holds no project file"))?;
            let session = ide_engine::start_game(&find_frost(frost_path.as_deref())?, &project)?;
            // Before anything has moved the game: its scripts are loaded with the names of
            // their locals, and a breakpoint or a script's error stops at its line. An
            // engine without a debugger refuses, and the game runs as it did.
            let _ = session.debug_attach();
            let info = session.info()?;
            // What the person has now is what later changes are tried against.
            if !kept.is_dir() {
                ide_engine::copy_game(&root, &kept)?;
            }
            Ok((session, info))
        })
        .await
        .inspect_err(|e| tracing::warn!(error = %e.message, "the engine did not start the project's game"))?;
    tracing::info!(project = %started.0.project.display(), "the engine serves the project's game");
    // The project may have closed while the server started; its game must not stay behind.
    host.project(window)?;
    host.engine.insert(&owner, started.0);
    Ok(started.1)
}

/// Where the kept copy of the game in `root` is. It stays from one run of the app to the next.
fn kept_copy(host: &Host, root: &Path) -> PathBuf {
    use std::hash::{Hash, Hasher};
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    root.hash(&mut hasher);
    host.data_dir.join(ide_engine::KEPT_FOLDER).join(format!("{:016x}", hasher.finish()))
}

/// The files that differ from the game as it was last kept: the change on trial. Empty
/// when nothing changed, and for a game that has never started here.
#[command(trust = always)]
pub async fn engine_trial_changes(host: &Host, window: &str) -> IdeResult<Vec<EngineTrialChange>> {
    let root = host.project(window)?.root.clone();
    let kept = kept_copy(host, &root);
    host.blocking(move || Ok(if kept.is_dir() { ide_engine::trial_changes(&root, &kept) } else { Vec::new() })).await
}

/// Serves the game as it was last kept beside the running one, brought to the same step
/// with the same recorded input, and returns both pictures.
#[command(trust = trusted)]
pub async fn engine_trial_begin(host: &Host, window: &str, frost_path: Option<String>) -> IdeResult<EngineTrialFrames> {
    host.require_trust(window)?;
    let owner = host.owner_window(window).to_owned();
    let after = host.engine.require(&owner)?;
    let root = host.project(window)?.root.clone();
    let kept = kept_copy(host, &root);
    host.engine.stop_before(&owner);
    let session = host
        .blocking(move || {
            // The kept copy keeps no note of its own: it is read with the game's project file.
            let project = ide_engine::project_file_like(&kept, &root)
                .ok_or_else(|| IdeError::not_found("There is no kept copy of this game to compare with"))?;
            Session::start(&find_frost(frost_path.as_deref())?, &project)
        })
        .await?;
    host.project(window)?;
    let before = host.engine.insert_before(&owner, session);
    host.blocking(move || {
        // The game on disk is played again from its start too, so both sides are whole
        // games under the one record, not one game that changed halfway.
        let history = after.history()?;
        let shown = after.seek(u32::try_from(history.step).unwrap_or(u32::MAX))?;
        let kept = before.session.follow(&after.history()?, &mut before.followed.lock())?;
        Ok(EngineTrialFrames { before: kept, after: shown })
    })
    .await
}

/// Brings the kept game to where the running one stands now, and returns its picture.
#[command(trust = trusted)]
pub async fn engine_trial_follow(host: &Host, window: &str) -> IdeResult<EngineFrame> {
    let owner = host.owner_window(window);
    let (after, before) = (host.engine.require(owner)?, host.engine.before(owner)?);
    host.blocking(move || before.session.follow(&after.history()?, &mut before.followed.lock())).await
}

/// A command that only reads the game (`ide_engine::READ_COMMANDS`), asked of the kept game served
/// beside the running one while the two are compared: where the two runs part, and where a thing
/// stands in the kept one. Refused when nothing is compared.
#[command(trust = always)]
pub async fn engine_trial_read(host: &Host, window: &str, method: String, params: String) -> IdeResult<String> {
    let before = host.engine.before(host.owner_window(window))?;
    host.blocking(move || before.session.read(&method, &params)).await
}

/// Stops serving the kept game. The change stays on trial. Returns whether it was served.
#[command(trust = always)]
pub async fn engine_trial_end(host: &Host, window: &str) -> IdeResult<bool> {
    Ok(host.engine.stop_before(host.owner_window(window)))
}

/// Keeps the files on disk as the game: every change, or only those to `paths` (absolute,
/// or relative to the game's folder). Keeping everything ends the comparison.
#[command(trust = trusted)]
pub async fn engine_trial_keep(host: &Host, window: &str, paths: Option<Vec<String>>) -> IdeResult<()> {
    host.require_trust(window)?;
    let root = host.project(window)?.root.clone();
    let kept = kept_copy(host, &root);
    if paths.is_none() {
        host.engine.stop_before(host.owner_window(window));
    }
    host.blocking(move || {
        if !kept.is_dir() {
            return Ok(());
        }
        let paths = paths.map(|paths| {
            paths
                .iter()
                .map(|path| {
                    Path::new(path).strip_prefix(&root).unwrap_or(Path::new(path)).to_string_lossy().replace('\\', "/")
                })
                .collect::<Vec<_>>()
        });
        if paths.is_none() {
            // A kept change is the game now; an older rejected one no longer fits it.
            let _ = std::fs::remove_dir_all(rejected_copy(&kept));
            // Keeping is a step like any other: it can be undone, the change is then on trial again.
            let changed: Vec<String> = ide_engine::trial_changes(&root, &kept).into_iter().map(|c| c.path).collect();
            if !changed.is_empty() {
                unwritable::check_kept(&kept, &changed)?;
                ide_engine::steps::record(&root, &kept, &steps_of(&kept), "kept", &changed)?;
            }
        }
        ide_engine::trial_keep(&root, &kept, paths.as_deref())
    })
    .await
}

/// Ends the trial the other way: the files on disk become the kept game again. Returns
/// the paths written or removed, relative to the game's folder.
#[command(trust = trusted)]
pub async fn engine_trial_discard(host: &Host, window: &str) -> IdeResult<Vec<String>> {
    host.require_trust(window)?;
    let root = host.project(window)?.root.clone();
    let kept = kept_copy(host, &root);
    host.engine.stop_before(host.owner_window(window));
    host.blocking(move || {
        if kept.is_dir() {
            let changed: Vec<String> = ide_engine::trial_changes(&root, &kept).into_iter().map(|c| c.path).collect();
            if !changed.is_empty() {
                unwritable::check(&root, &changed)?;
                ide_engine::steps::record(&root, &kept, &steps_of(&kept), "putBack", &changed)?;
            }
        }
        ide_engine::trial_put_back(&root, &kept, &rejected_copy(&kept))
    })
    .await
}

/// The first picture of the game in the folder `path`, one nobody has opened here yet, as
/// a `data:` URL: the engine runs it for half a second with no window. Nothing for a
/// folder that is not trusted (a game's scripts run to draw it) or is not a game.
#[command(trust = always)]
pub async fn engine_first_picture(host: &Host, frost_path: Option<String>, path: String) -> IdeResult<Option<String>> {
    use base64::Engine as _;
    use std::hash::{Hash, Hasher};
    let root = PathBuf::from(path);
    if !host.trust.trusted(&root).unwrap_or(false) {
        return Ok(None);
    }
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    root.hash(&mut hasher);
    let out = host.data_dir.join("engine-first").join(format!("{:016x}.png", hasher.finish()));
    host.blocking(move || {
        let Some(project) = ide_engine::project_file(&root) else { return Ok(None) };
        std::fs::create_dir_all(out.parent().unwrap_or(Path::new("")))?;
        let drawn = ide_engine::first_picture(&find_frost(frost_path.as_deref())?, &project, &out);
        let bytes = std::fs::read(&out);
        let _ = std::fs::remove_file(&out);
        drawn?;
        Ok(Some(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes?))))
    })
    .await
}

/// Writes a value the person set in the running game back to where the thing is written:
/// the table `[name]` of the scene file `scene` (relative to the game's folder). The kept
/// copy gets the same edit, so the person's own tweak is never on trial. Returns the number
/// of the undoable step this made, and 0 when the thing has no table there (a script makes
/// it) or the value runs over several lines.
///
/// With `turn` (the whole turn of a 3D thing, when the value is one of its four numbers) a
/// scene that writes the turn in degrees keeps that form: the first of the four writes the
/// degrees of the whole turn, and the others find them written and answer that same step.
#[command(trust = trusted)]
// The command's arguments are its parameters on the wire: the value and where it goes.
#[allow(clippy::too_many_arguments)]
pub async fn engine_keep_value(
    host: &Host,
    window: &str,
    scene: String,
    name: String,
    component: String,
    field: String,
    value: EngineValue,
    turn: Option<[f64; 4]>,
) -> IdeResult<u32> {
    host.require_trust(window)?;
    let root = host.project(window)?.root.clone();
    let kept = kept_copy(host, &root);
    let inside = Path::new(&scene);
    if inside.is_absolute() || inside.components().any(|part| !matches!(part, std::path::Component::Normal(_))) {
        return Err(IdeError::invalid(format!("{scene} is not a file of this game")));
    }
    host.blocking(move || {
        let edit = |file: &Path| -> IdeResult<bool> {
            let Ok(text) = std::fs::read_to_string(file) else { return Ok(false) };
            // One of the four numbers of a 3D thing's turn comes with the whole turn: a scene
            // that writes it in degrees keeps them.
            let new = match turn {
                Some(whole) if component == "Transform" => {
                    ide_engine::write_turn_value(&text, &name, &field, &value, whole)
                }
                _ => ide_engine::write_value(&text, &name, &component, &field, &value),
            };
            match new {
                Some(new) if new != text => std::fs::write(file, new).map(|()| true).map_err(Into::into),
                Some(_) => Ok(true),
                None => Ok(false),
            }
        };
        let steps = steps_of(&kept);
        unwritable::check(&root, std::slice::from_ref(&scene))?;
        let step = ide_engine::steps::record(&root, &kept, &steps, "value", std::slice::from_ref(&scene))?;
        let before = std::fs::read(root.join(&scene)).ok();
        let written = edit(&root.join(&scene))?;
        if written {
            // Best effort: a kept copy that cannot take the edit shows it as a change on trial.
            let _ = edit(&kept.join(&scene));
        }
        // A value written as it already stood is no step to undo.
        if !written || std::fs::read(root.join(&scene)).ok() == before {
            ide_engine::steps::forget(&steps, step)?;
            // The others of a turn's four find the degrees written: theirs is the step on top, that
            // wrote them. Numbers are never given twice, so it is that step's, not a count.
            return Ok(if written { ide_engine::steps::top(&steps) } else { 0 });
        }
        Ok(step)
    })
    .await
}

/// Beside a kept copy: the files the last "Not this one" threw out.
fn rejected_copy(kept: &Path) -> PathBuf {
    kept.with_extension("rejected")
}

/// Takes the thing named `name` out of the scene file `scene`, or (with `copy`) writes a
/// copy of it after it, moved to `at` when given. The kept copy gets the same edit: what the
/// person does by hand is theirs, never on trial. One undoable step, on the same stack as
/// values and decisions; returns its number and the copy's name, and step 0 when the thing
/// has no table there (a script makes it).
///
/// With `entity` (the thing in the running game) the game shows the change at once: the
/// thing is taken out of it, or its like is made in it, before the file is written. The file
/// stays the truth: a write that fails takes the live change back, and a game that refuses
/// the live change (`live` false) is loaded again from the file as before.
#[command(trust = trusted)]
pub async fn engine_edit_thing(
    host: &Host,
    window: &str,
    scene: String,
    name: String,
    copy: bool,
    at: Option<(f64, f64)>,
    entity: Option<String>,
) -> IdeResult<EngineThingEdit> {
    host.require_trust(window)?;
    let running = entity.and_then(|entity| Some((host.engine.get(host.owner_window(window))?, entity)));
    let root = host.project(window)?.root.clone();
    let kept = kept_copy(host, &root);
    let inside = Path::new(&scene);
    if inside.is_absolute() || inside.components().any(|part| !matches!(part, std::path::Component::Normal(_))) {
        return Err(IdeError::invalid(format!("{scene} is not a file of this game")));
    }
    host.blocking(move || {
        let none = EngineThingEdit { step: 0, name: String::new(), live: false };
        let Ok(text) = std::fs::read_to_string(root.join(&scene)) else { return Ok(none) };
        let made = if copy { ide_engine::copy_name(&text, &name) } else { String::new() };
        let edit = |text: &str| -> Option<String> {
            if !copy {
                return ide_engine::remove_thing(text, &name);
            }
            let mut new = ide_engine::duplicate_thing(text, &name, &made)?;
            if let Some((x, y)) = at {
                for (field, value) in [("x", x), ("y", y)] {
                    // A copy with no place written stays where the original is.
                    if let Some(moved) =
                        ide_engine::write_value(&new, &made, "Transform", field, &EngineValue::Number(value))
                    {
                        new = moved;
                    }
                }
            }
            Some(new)
        };
        let Some(new) = edit(&text) else { return Ok(none) };
        let steps = steps_of(&kept);
        unwritable::check(&root, std::slice::from_ref(&scene))?;
        let step = ide_engine::steps::record(&root, &kept, &steps, "thing", std::slice::from_ref(&scene))?;
        let shown = running
            .as_ref()
            .and_then(|(session, entity)| Some((session, session.show_thing_edit(entity, &name, &made, copy, at)?)));
        if let Err(e) =
            ide_engine::write_shown(&root.join(&scene), &new, shown.as_ref().map(|(s, step)| (s.as_ref(), step)))
        {
            let _ = ide_engine::steps::forget(&steps, step);
            return Err(e);
        }
        let live = shown.is_some();
        if let Some((session, shown)) = shown {
            session.remember_thing(step, shown);
        }
        // Best effort: a kept copy that cannot take the edit shows it as a change on trial.
        if let Some(new) = std::fs::read_to_string(kept.join(&scene)).ok().and_then(|text| edit(&text)) {
            let _ = std::fs::write(kept.join(&scene), new);
        }
        Ok(EngineThingEdit { step, name: made, live })
    })
    .await
}

/// Makes a new thing in the scene file `scene`, standing at `at` in the world: an empty one
/// (a place and nothing else), or with `image` a sprite of that picture (a path in the game's
/// folder) at its own size. It is named from `stem` (the picture's name, or "thing"), made
/// free in the scene ("thing_2"), and written at the scene's end; the kept copy gets the same
/// edit. One undoable step, on the same stack as values and decisions: undone, the thing is
/// taken out again. Returns the step and the name; step 0 when the scene cannot be read.
///
/// The running game shows it at once (`live`), made under its name; a game that refuses it
/// is loaded again from the file. A write that fails takes it out of the game again.
#[command(trust = trusted)]
pub async fn engine_add_thing(
    host: &Host,
    window: &str,
    scene: String,
    stem: String,
    image: Option<String>,
    at: (f64, f64),
) -> IdeResult<EngineThingEdit> {
    host.require_trust(window)?;
    let session = host.engine.get(host.owner_window(window));
    let root = host.project(window)?.root.clone();
    let kept = kept_copy(host, &root);
    let inside = Path::new(&scene);
    if inside.is_absolute() || inside.components().any(|part| !matches!(part, std::path::Component::Normal(_))) {
        return Err(IdeError::invalid(format!("{scene} is not a file of this game")));
    }
    host.blocking(move || {
        let none = EngineThingEdit { step: 0, name: String::new(), live: false };
        let Ok(text) = std::fs::read_to_string(root.join(&scene)) else { return Ok(none) };
        let name = ide_engine::free_name(&text, &stem);
        let (x, y) = at;
        let place = vec![("x", EngineValue::Number(x)), ("y", EngineValue::Number(y))];
        let mut parts = vec![("Transform", place)];
        let mut live_parts = serde_json::json!({ "Transform": { "x": x, "y": y } });
        if let Some(image) = &image {
            parts.push(("Sprite", vec![("image", EngineValue::Text(image.clone()))]));
            live_parts["Sprite"] = serde_json::json!({ "image": image });
        }
        let edit = |text: &str| ide_engine::add_thing(text, &name, &parts);
        let Some(new) = edit(&text) else { return Ok(none) };
        let steps = steps_of(&kept);
        unwritable::check(&root, std::slice::from_ref(&scene))?;
        let step = ide_engine::steps::record(&root, &kept, &steps, "thing", std::slice::from_ref(&scene))?;
        let shown = session.as_ref().and_then(|session| Some((session, session.show_new_thing(&name, &live_parts)?)));
        if let Err(e) =
            ide_engine::write_shown(&root.join(&scene), &new, shown.as_ref().map(|(s, step)| (s.as_ref(), step)))
        {
            let _ = ide_engine::steps::forget(&steps, step);
            return Err(e);
        }
        let live = shown.is_some();
        if let Some((session, shown)) = shown {
            session.remember_thing(step, shown);
        }
        // Best effort: a kept copy that cannot take the edit shows it as a change on trial.
        if let Some(new) = std::fs::read_to_string(kept.join(&scene)).ok().and_then(|text| edit(&text)) {
            let _ = std::fs::write(kept.join(&scene), new);
        }
        Ok(EngineThingEdit { step, name, live })
    })
    .await
}

/// Gives the thing named `name` the part `component` with every field at its default
/// (`add`), or takes that part off it: one line of the scene file `scene` where the thing is
/// written, and the same edit to the kept copy (what the person does by hand is theirs, never
/// on trial). One undoable step, on the same stack as values, things and decisions; returns
/// its number, and 0 when the scene has no line for it (a script makes the thing, another
/// scene writes it, or the part is written over several lines).
///
/// The running game has it first: the part is put on the living thing or taken off (an older
/// engine, which cannot, makes the thing again under its name). What the engine refuses is
/// its error, in its words; nothing is written then, and nothing in the game has changed.
/// The file stays the truth: a write that fails takes the live change back.
#[command(trust = trusted)]
pub async fn engine_edit_part(
    host: &Host,
    window: &str,
    scene: String,
    name: String,
    component: String,
    add: bool,
) -> IdeResult<u32> {
    host.require_trust(window)?;
    let session = host.engine.require(host.owner_window(window))?;
    let root = host.project(window)?.root.clone();
    let kept = kept_copy(host, &root);
    let inside = Path::new(&scene);
    if inside.is_absolute() || inside.components().any(|part| !matches!(part, std::path::Component::Normal(_))) {
        return Err(IdeError::invalid(format!("{scene} is not a file of this game")));
    }
    host.blocking(move || {
        let edit = |text: &str| -> Option<String> {
            if add {
                ide_engine::add_part(text, &name, &component)
            } else {
                ide_engine::remove_part(text, &name, &component)
            }
        };
        let Ok(text) = std::fs::read_to_string(root.join(&scene)) else { return Ok(0) };
        let Some(new) = edit(&text) else { return Ok(0) };
        // The file is ahead of the game (it was not loaded again since it changed).
        if new == text {
            return Err(IdeError::invalid(format!("{scene} already writes {component} for {name}")));
        }
        let shown = session.show_part_edit(&name, &component, add)?;
        let steps = steps_of(&kept);
        unwritable::check(&root, std::slice::from_ref(&scene))?;
        let step = ide_engine::steps::record(&root, &kept, &steps, "thing", std::slice::from_ref(&scene))?;
        if let Err(e) = std::fs::write(root.join(&scene), new) {
            let _ = session.move_part(&shown, !add);
            let _ = ide_engine::steps::forget(&steps, step);
            return Err(e.into());
        }
        session.remember_part(step, shown);
        // Best effort: a kept copy that cannot take the edit shows it as a change on trial.
        if let Some(new) = std::fs::read_to_string(kept.join(&scene)).ok().and_then(|text| edit(&text)) {
            let _ = std::fs::write(kept.join(&scene), new);
        }
        Ok(step)
    })
    .await
}

/// How many steps of this game can be undone and redone, and which step an undo would take.
#[command(trust = always)]
pub async fn engine_steps(host: &Host, window: &str) -> IdeResult<EngineStepDone> {
    let kept = kept_copy(host, &host.project(window)?.root);
    host.blocking(move || Ok(ide_engine::steps::next_undo(&steps_of(&kept)))).await
}

/// Does the last undone step again: a value set by hand, a change kept, a change put back.
#[command(trust = trusted)]
pub async fn engine_trial_redo(host: &Host, window: &str) -> IdeResult<EngineStepDone> {
    host.require_trust(window)?;
    let root = host.project(window)?.root.clone();
    let kept = kept_copy(host, &root);
    host.engine.stop_before(host.owner_window(window));
    let session = host.engine.get(host.owner_window(window));
    host.blocking(move || {
        let mut done = files::redo(session.as_ref(), &root, &kept)?;
        // A copy or a removal the running game was shown is moved in it too, where it stands.
        if done.kind.as_deref() == Some("thing") {
            done.live = session.is_some_and(|session| session.move_thing_step(done.step, false));
        }
        Ok(done)
    })
    .await
}

/// Undoes the last step, whichever it was: a value set by hand goes back in its scene, a
/// kept change is on trial again, a change put back is on disk and on trial again.
#[command(trust = trusted)]
pub async fn engine_trial_undo(host: &Host, window: &str) -> IdeResult<EngineStepDone> {
    host.require_trust(window)?;
    let root = host.project(window)?.root.clone();
    let kept = kept_copy(host, &root);
    host.engine.stop_before(host.owner_window(window));
    let session = host.engine.get(host.owner_window(window));
    host.blocking(move || {
        let mut done = files::undo(session.as_ref(), &root, &kept)?;
        // A copy or a removal the running game was shown is moved in it too, where it stands.
        if done.kind.as_deref() == Some("thing") {
            done.live = session.is_some_and(|session| session.move_thing_step(done.step, true));
        }
        Ok(done)
    })
    .await
}

/// Moves the window's running game to the engine at `frost_path` (the one Settings now names):
/// the new engine is started and played the input the game was given, to the step it stood
/// at. When its world there has the checksum the old one had, the session goes on there;
/// when not, the new engine's game is put back to its start, since it is another game.
#[command(trust = trusted)]
pub async fn engine_switch(host: &Host, window: &str, frost_path: Option<String>) -> IdeResult<EngineSwitched> {
    host.require_trust(window)?;
    host.engine.attach(&host.data_dir);
    let root = host.project(window)?.root.clone();
    let owner = host.owner_window(window).to_owned();
    let old = host.engine.require(&owner)?;
    let switched = host
        .blocking(move || {
            let history = old.history()?;
            let before = old.info()?;
            let project = ide_engine::project_file(&root)
                .ok_or_else(|| IdeError::not_found("This folder is not a Coldwave game: it holds no project file"))?;
            let session = Session::start(&find_frost(frost_path.as_deref())?, &project)?;
            let _ = session.debug_attach();
            session.follow(&history, &mut ide_engine::Followed::default())?;
            let after = session.info()?;
            let same = after.step == before.step && after.checksum == before.checksum;
            let info = if same {
                after.clone()
            } else {
                session.reset()?;
                session.info()?
            };
            Ok((
                session,
                EngineSwitched { info, step: before.step, same, before: before.checksum, after: after.checksum },
            ))
        })
        .await?;
    host.project(window)?;
    host.engine.stop_game(&owner);
    host.engine.insert(&owner, switched.0);
    Ok(switched.1)
}

/// Stops the window's game when it serves `game` (its project file, as the start returned it);
/// a stop for a game the window no longer serves is a no-op. Returns whether one was stopped.
#[command(trust = always)]
pub async fn engine_stop(host: &Host, window: &str, game: String) -> IdeResult<bool> {
    Ok(host.engine.stop_game_of(host.owner_window(window), Path::new(&game)))
}

#[command(trust = always)]
pub async fn engine_info(host: &Host, window: &str) -> IdeResult<EngineInfo> {
    with(host, window, |session| session.info()).await
}

#[command(trust = always)]
pub async fn engine_components(host: &Host, window: &str) -> IdeResult<Vec<EngineComponent>> {
    with(host, window, |session| session.components()).await
}

/// The components `entity` (an id or a scene name) has, with their field values.
#[command(trust = always)]
pub async fn engine_entity(host: &Host, window: &str, entity: String) -> IdeResult<Vec<EngineComponentValues>> {
    with(host, window, move |session| session.entity(&entity)).await
}

#[command(trust = always)]
pub async fn engine_profile(host: &Host, window: &str) -> IdeResult<EngineProfile> {
    with(host, window, |session| session.profile()).await
}

#[command(trust = always)]
pub async fn engine_reloads(host: &Host, window: &str) -> IdeResult<Vec<EngineReload>> {
    with(host, window, |session| session.reloads()).await
}

/// Where the running game last refused a command, when the engine named the place (a
/// script that failed at a step): its code, file and line as fields.
#[command(trust = always)]
pub async fn engine_refusal(host: &Host, window: &str) -> IdeResult<Option<EngineProblem>> {
    with(host, window, |session| Ok(session.refusal())).await
}

/// What the game's scripts printed and its warnings, after line number `after`.
#[command(trust = always)]
pub async fn engine_said(host: &Host, window: &str, after: u32) -> IdeResult<ide_engine::EngineSaid> {
    with(host, window, move |session| session.said(after)).await
}

/// Whether the debugger holds a script at a line, and where.
#[command(trust = always)]
pub async fn engine_debug_state(host: &Host, window: &str) -> IdeResult<ide_engine::EngineDebugState> {
    with(host, window, |session| session.debug_state()).await
}

/// Makes `lines` (counted from 1) the breakpoints of a file of the game.
#[command(trust = trusted)]
pub async fn engine_debug_breakpoints(
    host: &Host,
    window: &str,
    file: String,
    lines: Vec<u32>,
) -> IdeResult<Vec<ide_engine::EngineDebugLine>> {
    host.require_trust(window)?;
    with(host, window, move |session| session.debug_breakpoints(Path::new(&file), &lines)).await
}

/// The functions the stopped script is in, the innermost first.
#[command(trust = always)]
pub async fn engine_debug_stack(host: &Host, window: &str) -> IdeResult<Vec<ide_engine::EngineDebugFrame>> {
    with(host, window, |session| session.debug_stack()).await
}

/// The values one function of the stopped script can see.
#[command(trust = always)]
pub async fn engine_debug_scope(host: &Host, window: &str, frame: u32) -> IdeResult<ide_engine::EngineDebugScope> {
    with(host, window, move |session| session.debug_scope(frame)).await
}

/// The entries of a table among those values.
#[command(trust = always)]
pub async fn engine_debug_expand(
    host: &Host,
    window: &str,
    reference: u32,
) -> IdeResult<Vec<ide_engine::EngineDebugValue>> {
    with(host, window, move |session| session.debug_expand(reference)).await
}

/// Runs a text of Luau where the stopped script stands, in one function of its stack: a
/// watch, or a question. It may change the game, as a script can.
#[command(trust = trusted)]
pub async fn engine_debug_evaluate(
    host: &Host,
    window: &str,
    text: String,
    frame: u32,
) -> IdeResult<ide_engine::EngineDebugEvaluated> {
    host.require_trust(window)?;
    with(host, window, move |session| session.debug_evaluate(&text, frame)).await
}

/// Runs the stopped script to its next line: `over`, `into` or `out`.
#[command(trust = trusted)]
pub async fn engine_debug_step(host: &Host, window: &str, kind: String) -> IdeResult<ide_engine::EngineDebugState> {
    host.require_trust(window)?;
    with(host, window, move |session| session.debug_step(&kind)).await
}

/// Lets the stopped step finish.
#[command(trust = trusted)]
pub async fn engine_debug_continue(host: &Host, window: &str) -> IdeResult<ide_engine::EngineDebugState> {
    host.require_trust(window)?;
    with(host, window, |session| session.debug_continue()).await
}

/// What the engine finds wrong in the game's files as they are on disk now. A game that
/// is not running (one the engine refused to start) is checked by the tool itself.
#[command(trust = always)]
pub async fn engine_check(host: &Host, window: &str, frost_path: Option<String>) -> IdeResult<EngineCheck> {
    if let Some(session) = host.engine.get(host.owner_window(window)) {
        return host.blocking(move || session.check()).await;
    }
    host.require_trust(window)?;
    let root = host.project(window)?.root.clone();
    host.blocking(move || {
        let project = ide_engine::project_file(&root)
            .ok_or_else(|| IdeError::not_found("This folder is not a Coldwave game: it holds no project file"))?;
        ide_engine::check_files(&find_frost(frost_path.as_deref())?, &project)
    })
    .await
}

/// What the game's files cost a player who downloads them, as the engine counts them
/// (`frost check --costs`): by kind, the largest, and the known savings. `None` from an engine
/// that does not count them, or for a game that does not load.
#[command(trust = trusted)]
pub async fn engine_costs(host: &Host, window: &str, frost_path: Option<String>) -> IdeResult<Option<EngineCosts>> {
    host.require_trust(window)?;
    let root = host.project(window)?.root.clone();
    host.blocking(move || ide_engine::costs(&find_frost(frost_path.as_deref())?, &game_project(&root)?)).await
}

/// What the game's scripts can call: the engine's API and this game's components, as the
/// tool writes them. Needs no running game.
#[command(trust = always)]
pub async fn engine_reference(host: &Host, window: &str, frost_path: Option<String>) -> IdeResult<EngineReference> {
    host.require_trust(window)?;
    let root = host.project(window)?.root.clone();
    host.blocking(move || {
        let project = ide_engine::project_file(&root)
            .ok_or_else(|| IdeError::not_found("This folder is not a Coldwave game: it holds no project file"))?;
        ide_engine::reference(&find_frost(frost_path.as_deref())?, &project)
    })
    .await
}

/// The game's key map and the engine's key names, for keyboard play in the Display.
#[command(trust = always)]
pub async fn engine_keys(host: &Host, window: &str) -> IdeResult<EngineKeys> {
    with(host, window, |session| session.keys()).await
}

/// What the game asked to be heard from step `since` on; nothing here plays it.
#[command(trust = always)]
pub async fn engine_audio(host: &Host, window: &str, since: Option<u32>) -> IdeResult<Vec<EngineSound>> {
    with(host, window, move |session| session.audio(since)).await
}

/// A sound file the running game lists, as a `data:` URL, for the editor to play: what the
/// game asks to hear is heard as a preview while it plays.
#[command(trust = always)]
pub async fn engine_sound(host: &Host, window: &str, name: String) -> IdeResult<String> {
    use base64::Engine as _;
    let kind = if name.to_ascii_lowercase().ends_with(".ogg") { "audio/ogg" } else { "audio/wav" };
    let bytes = with(host, window, move |session| session.sound_file(&name)).await?;
    Ok(format!("data:{kind};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
}

/// Starts or stops the game keeping who writes each value and who makes each thing. It
/// changes nothing in the game: every step and picture is the same with it on.
#[command(trust = always)]
pub async fn engine_blame(host: &Host, window: &str, on: bool) -> IdeResult<EngineBlame> {
    with(host, window, move |session| session.blame(on)).await
}

/// Why a field of a thing holds its value: who wrote it last, and the runs of writes before.
#[command(trust = always)]
pub async fn engine_blame_value(
    host: &Host,
    window: &str,
    entity: String,
    component: String,
    field: String,
    history: u32,
) -> IdeResult<EngineBlameValue> {
    with(host, window, move |session| session.blame_value(&entity, &component, &field, history.min(32))).await
}

/// Who made a thing: a line of a scene file or of a script, and in which step.
#[command(trust = always)]
pub async fn engine_blame_entity(host: &Host, window: &str, entity: String) -> IdeResult<EngineBlameEntity> {
    with(host, window, move |session| session.blame_entity(&entity)).await
}

/// What is drawn at a pixel of the frame, the one in front first (x from the left, y from the top).
#[command(trust = always)]
pub async fn engine_blame_pixel(host: &Host, window: &str, x: u32, y: u32) -> IdeResult<EngineBlamePixel> {
    with(host, window, move |session| session.blame_pixel(x, y)).await
}

/// What a press at a pixel of the frame picks: the things drawn there in the order presses go
/// through them, the one in front first and whatever fills the whole frame last (x from the
/// left, y from the top, in a frame `width` by `height`). `null` when this engine cannot say
/// without a cost to the game. In a 3D game, `eye` asks it of that eye's picture (its pixels,
/// at its size) for this question alone. Never changes the game.
#[command(trust = always)]
pub async fn engine_pick(
    host: &Host,
    window: &str,
    x: u32,
    y: u32,
    width: u32,
    height: u32,
    eye: Option<EngineEye>,
) -> IdeResult<Option<Vec<EngineDrawn>>> {
    with(host, window, move |session| session.pick_from(x, y, width, height, eye.as_ref())).await
}

/// Where things are drawn in a box of the frame (x from the left, y from the top): each thing drawing
/// something touching it, in front first, with its box; `null` when this engine does not say. `eye` asks
/// it of that eye's picture; `entities`, of those things alone (null from an engine that cannot).
#[allow(clippy::too_many_arguments)]
#[command(trust = always)]
pub async fn engine_boxes(
    host: &Host,
    window: &str,
    x: u32,
    y: u32,
    width: u32,
    height: u32,
    eye: Option<EngineEye>,
    entities: Option<Vec<String>>,
) -> IdeResult<Option<Vec<EngineBox>>> {
    with(host, window, move |session| session.boxes_from(x, y, width, height, eye.as_ref(), entities.as_deref())).await
}

/// What each player held since the game's start: every action held at one value from a
/// step until the step it changed, or still held. Never changes the game.
#[command(trust = always)]
pub async fn engine_input(host: &Host, window: &str) -> IdeResult<Vec<EngineInputRun>> {
    with(host, window, move |session| session.input_runs()).await
}

/// Any command of the engine that only reads the game (`ide_engine::READ_COMMANDS`):
/// `params` is a JSON object as text, and so is the result.
#[command(trust = always)]
pub async fn engine_read(host: &Host, window: &str, method: String, params: String) -> IdeResult<String> {
    with(host, window, move |session| session.read(&method, &params)).await
}

#[command(trust = trusted)]
pub async fn engine_step(host: &Host, window: &str, steps: u32) -> IdeResult<EngineStep> {
    with(host, window, move |session| session.step(steps.clamp(1, 3600))).await
}

/// Loads the game again from its files: step 0, the scene as written.
#[command(trust = trusted)]
pub async fn engine_reset(host: &Host, window: &str) -> IdeResult<EngineStep> {
    with(host, window, |session| session.reset()).await
}

/// Starts the scene `name` (one of the game's own, as `engine_info` lists them) at step 0.
/// The game stays in it through restarts and seeks. Returns its first picture.
#[command(trust = trusted)]
pub async fn engine_scene(host: &Host, window: &str, name: String) -> IdeResult<EngineFrame> {
    with(host, window, move |session| session.load_scene(&name)).await
}

/// The game as it was at `step`, replayed from its start with the recorded input; what came
/// after is gone. Returns the picture of that moment.
#[command(trust = trusted)]
pub async fn engine_seek(host: &Host, window: &str, step: u32) -> IdeResult<EngineFrame> {
    with(host, window, move |session| session.seek(step)).await
}

/// The game at `step` of the run the project records: where a failing test first differs.
#[command(trust = trusted)]
pub async fn engine_seek_recorded(host: &Host, window: &str, step: u32) -> IdeResult<EngineFrame> {
    with(host, window, move |session| session.seek_recorded(step)).await
}

/// Reads a saved run, loads it onto the existing tape, or keeps it for Save the test.
#[command(trust = trusted)]
pub async fn engine_run_file(host: &Host, window: &str, path: String, mode: String) -> IdeResult<String> {
    with(host, window, move |session| session.run_file(&path, &mode)).await
}

/// The game's own test (`frost test`): whether every recorded run still comes to what its project
/// file records, and where one first differs when the engine can say. With `accept` (a run's
/// project file), the person's Accept of that one run, and never a change on trial; with `take`
/// too, its kept pictures that changed are written over (an engine that holds them back).
#[command(trust = trusted)]
pub async fn engine_test(
    host: &Host,
    window: &str,
    frost_path: Option<String>,
    accept: Option<String>,
    take: Option<bool>,
) -> IdeResult<EngineTest> {
    host.require_trust(window)?;
    let root = host.project(window)?.root.clone();
    let kept = kept_copy(host, &root);
    host.blocking(move || {
        let project = ide_engine::project_file(&root)
            .ok_or_else(|| IdeError::not_found("This folder is not a Coldwave game: it holds no project file"))?;
        if let Some(run) = &accept {
            unwritable::check_folder(&root).and_then(|()| unwritable::check(&root, std::slice::from_ref(run)))?;
        }
        let (frost, take) = (find_frost(frost_path.as_deref())?, take == Some(true));
        ide_engine::test_game(&frost, &project, accept.as_deref(), take, &kept)
    })
    .await
}

/// Keeps the run played since the start, to save as a test; says its steps. One changed by hand is refused.
#[command(trust = trusted)]
pub async fn engine_keep_run(host: &Host, window: &str) -> IdeResult<u32> {
    with(host, window, |session| session.keep_run()).await
}

/// Saves the kept run as the test `name`, with a picture at each step of `shots` and the end; answers
/// the tests run again. The files it writes are the person's: kept as written, never on trial.
#[command(trust = trusted)]
pub async fn engine_save_test(host: &Host, window: &str, name: String, shots: Vec<u32>) -> IdeResult<EngineTest> {
    host.require_trust(window)?;
    let root = host.project(window)?.root.clone();
    let kept = kept_copy(host, &root);
    let test = name.clone();
    let tested = with(host, window, move |session| session.save_test(&name, &shots)).await?;
    host.blocking(move || ide_engine::trial_keep_test(&root, &kept, &test).map(drop)).await?;
    Ok(tested)
}

/// Loop on or off: playing goes along the run kept, again from its start each time it ends. On is
/// told to the engine only where it can be true, a run kept past the moment on screen.
#[command(trust = trusted)]
pub async fn engine_set_loop(host: &Host, window: &str, on: bool) -> IdeResult<()> {
    with(host, window, move |session| if on { session.loop_when_kept().map(|_| ()) } else { session.set_loop(false) })
        .await
}

/// Lets go of the kept run without saving it.
#[command(trust = trusted)]
pub async fn engine_drop_run(host: &Host, window: &str) -> IdeResult<()> {
    with(host, window, |session| session.drop_run()).await
}

/// The game at `step` while the rail is dragged, its picture; what came after stays until `engine_seek`.
#[command(trust = trusted)]
pub async fn engine_scrub(host: &Host, window: &str, step: u32) -> IdeResult<EngineFrame> {
    with(host, window, move |session| session.scrub(step)).await
}

/// False once this game did not come back the same from a kept moment (it keeps something
/// where that does not reach): going back in it plays it again from its start when that happens.
#[command(trust = trusted)]
pub async fn engine_winds_quickly(host: &Host, window: &str) -> IdeResult<bool> {
    with(host, window, |session| Ok(session.winds_quickly())).await
}

#[command(trust = outside_restricted)]
pub async fn engine_set_input(host: &Host, window: &str, player: u32, action: String, value: f64) -> IdeResult<()> {
    with(host, window, move |session| session.set_input(player, &action, value)).await
}

/// Writes one field of one component of one entity in the running game (not its files).
#[command(trust = trusted)]
pub async fn engine_set(
    host: &Host,
    window: &str,
    entity: String,
    component: String,
    field: String,
    value: EngineValue,
) -> IdeResult<()> {
    with(host, window, move |session| session.set(&entity, &component, &field, &value)).await
}

/// Swaps the code of script `name` in the running game. A script that does not load is an
/// error naming its line; the game keeps running the old code.
#[command(trust = trusted)]
pub async fn engine_reload(host: &Host, window: &str, name: String, source: String) -> IdeResult<EngineStep> {
    with(host, window, move |session| session.reload(&name, &source)).await
}

/// One picture of the game as it is now: in a 3D game from `eye` (at its picture's size) for
/// this picture alone, else from the eye kept or the game's camera.
#[command(trust = always)]
pub async fn engine_capture(host: &Host, window: &str, eye: Option<EngineEye>) -> IdeResult<EngineFrame> {
    with(host, window, move |session| session.capture_from(eye.as_ref())).await
}

/// A picture at `step`, or none when the engine does not list capture at a step.
#[command(trust = always)]
pub async fn engine_capture_at(host: &Host, window: &str, step: u32) -> IdeResult<Option<EngineFrame>> {
    with(host, window, move |session| session.capture_at(step)).await
}

/// How big the picture is and what it shows (`frame.view`), from `eye` when named, else the
/// eye kept or the game's camera. Draws nothing; never changes the game.
#[command(trust = always)]
pub async fn engine_frame_view(host: &Host, window: &str, eye: Option<EngineEye>) -> IdeResult<EngineFrameView> {
    with(host, window, move |session| session.frame_view(eye.as_ref())).await
}

/// Draws paused pictures with the physics over them (every collider, joint and contact),
/// or plainly again, and returns the picture as it is now.
#[command(trust = always)]
pub async fn engine_overlay(host: &Host, window: &str, on: bool) -> IdeResult<EngineFrame> {
    with(host, window, move |session| session.set_overlay(on)).await
}

/// Draws paused pictures of a 3D game, and asks its picks and boxes, from an eye of the
/// editor's own (the game's camera again when absent), and returns the picture as it is now.
/// The game's own camera is not moved and nothing of the game is changed; an engine from
/// before r188 refuses an eye (E0413), and the picture stays the camera's. The eye's picture
/// size, when it has one, comes with it to every picture, pick and box (r191 on).
#[command(trust = always)]
pub async fn engine_eye(host: &Host, window: &str, eye: Option<EngineEye>) -> IdeResult<EngineFrame> {
    with(host, window, move |session| session.set_eye(eye)).await
}

/// Runs the game by the clock, `rate` times as fast as real time (1 when absent), sending
/// `fps` pictures a second to `on_event`, as bytes (`pictures::sent`), until `engine_pause`, or
/// until the engine refuses a step (sent as `stopped`). With no project too: the landing's game.
#[command(trust = outside_restricted)]
pub async fn engine_play(
    host: &Host,
    window: &str,
    fps: u32,
    rate: Option<f64>,
    on_event: Channel<Vec<u8>>,
) -> IdeResult<()> {
    let session = host.engine.require(host.owner_window(window))?;
    session.play(fps, rate.unwrap_or(1.0), move |event| drop(on_event.send(pictures::sent(event))));
    Ok(())
}

/// Whether the playing game's pictures are wanted: off while the Display is hidden or the
/// window is in the background, and the game goes on without drawing.
#[command(trust = always)]
pub async fn engine_show(host: &Host, window: &str, shown: bool) -> IdeResult<()> {
    if let Some(session) = host.engine.get(host.owner_window(window)) {
        session.show(shown);
    }
    Ok(())
}

#[command(trust = always)]
pub async fn engine_pause(host: &Host, window: &str) -> IdeResult<()> {
    if let Some(session) = host.engine.get(host.owner_window(window)) {
        session.pause();
    }
    Ok(())
}

/// The templates the engine in use makes a new game from, as it lists them (`frost new --list`):
/// each one's name and its line about it. `blank` is the empty game.
#[command(trust = always)]
pub async fn engine_templates(host: &Host, frost_path: Option<String>) -> IdeResult<Vec<EngineTemplate>> {
    host.blocking(move || ide_engine::templates(&find_frost(frost_path.as_deref())?)).await
}

/// Has the engine make a game from `template` in the folder `dir` (`frost new`), which must be
/// empty or not there yet, and says where it is and what its project file names.
#[command(trust = always)]
pub async fn engine_create_project(
    host: &Host,
    frost_path: Option<String>,
    template: String,
    dir: PathBuf,
) -> IdeResult<EngineNewGame> {
    host.blocking(move || ide_engine::create_project(&find_frost(frost_path.as_deref())?, &template, &dir)).await
}

/// The project file of the window's game, refusing a folder that is not one.
fn game_project(root: &Path) -> IdeResult<PathBuf> {
    ide_engine::project_file(root)
        .ok_or_else(|| IdeError::not_found("This folder is not a Coldwave game: it holds no project file"))
}

/// Runs `go` as the window's run of the tool of `kind`, on a blocking thread, ending the
/// one of that kind before it. `go` is given the run, to be stopped by, and the record of
/// started processes.
async fn tool_run<T: Send + 'static>(
    host: &Host,
    window: &str,
    kind: EngineRunKind,
    go: impl FnOnce(&ToolRun, Option<&Arc<ide_engine::Children>>) -> IdeResult<T> + Send + 'static,
) -> IdeResult<T> {
    host.engine.attach(&host.data_dir);
    let owner = host.owner_window(window).to_owned();
    let run = host.engine.begin_run(&owner, kind);
    let children = host.engine.children();
    let doing = run.clone();
    let done = host.blocking(move || go(&doing, children.as_ref())).await;
    host.engine.end_run(&owner, kind, &run);
    done
}

/// Exports the window's game for `target` through the engine tool: into the folder the
/// person chose, or one of its own inside it (`ide_engine::export_folder`), or when none
/// was chosen into the game's `export/web` or `export/desktop`. With `any_engine` the tool
/// takes players of another engine than its own, as the person asked after it refused
/// them; with `slim` it builds the players with only what the game uses, with `recording`
/// a recording kept in a file of its own goes along. `on_event` gets the folder, then each
/// line the tool prints. Returns when the tool
/// has ended, by itself or by `engine_run_stop`.
#[command(trust = trusted)]
#[allow(clippy::too_many_arguments)]
pub async fn engine_export(
    host: &Host,
    window: &str,
    frost_path: Option<String>,
    target: EngineExportTarget,
    folder: Option<PathBuf>,
    any_engine: bool,
    slim: bool,
    recording: bool,
    on_event: Channel<EngineRunEvent>,
) -> IdeResult<EngineExported> {
    host.require_trust(window)?;
    let root = host.project(window)?.root.clone();
    let owner = host.owner_window(window).to_owned();
    let exported = tool_run(host, window, EngineRunKind::Export, move |run, children| {
        let project = game_project(&root)?;
        let frost = find_frost(frost_path.as_deref())?;
        let chosen = folder.unwrap_or_else(|| ide_engine::default_export_folder(&project, target));
        let (out, held) = ide_engine::export_folder(&chosen, &project, target)?;
        let _ = on_event.send(EngineRunEvent::Folder { folder: out.to_string_lossy().into_owned(), held });
        let mut lines = Vec::new();
        let choices = ide_engine::ExportChoices { any_engine, slim, recording };
        let ended = ide_engine::export(&frost, &project, target, &out, choices, children, run, |text| {
            let _ = on_event.send(EngineRunEvent::Line { text: text.clone() });
            lines.push(text);
        })?;
        let said = ide_engine::read_export(&lines, target, &out);
        Ok(EngineExported {
            target,
            folder: out.to_string_lossy().into_owned(),
            end: ended.end(run, &lines, "export"),
            exported: said.exported && ended.ok(),
            groups: said.groups,
            warnings: said.warnings,
            player: said.player.as_ref().map(|player| player.to_string_lossy().into_owned()),
        })
    })
    .await?;
    // What plays it: the player for this computer, the folder for the web.
    let plays = match exported.target {
        EngineExportTarget::Desktop => exported.player.clone(),
        EngineExportTarget::Web => Some(exported.folder.clone()),
    };
    host.engine.note_exported(&owner, exported.target, plays.filter(|_| exported.exported).map(PathBuf::from));
    Ok(exported)
}

/// Plays the window's game in the engine's own window (`frost dev GAME.toml`), or with `web`
/// exports it for the web and serves it to a browser (`--web`; the address comes as
/// `serving`). Saved scripts are swapped in by the engine. Returns when the window is
/// closed, the tool ends, or `engine_run_stop` ends it.
#[command(trust = trusted)]
pub async fn engine_dev(
    host: &Host,
    window: &str,
    frost_path: Option<String>,
    web: bool,
    on_event: Channel<EngineRunEvent>,
) -> IdeResult<EngineRunEnd> {
    host.require_trust(window)?;
    let root = host.project(window)?.root.clone();
    let kind = if web { EngineRunKind::Browser } else { EngineRunKind::Window };
    tool_run(host, window, kind, move |run, children| {
        let project = game_project(&root)?;
        let frost = find_frost(frost_path.as_deref())?;
        let mut lines = Vec::new();
        let ended = ide_engine::play(&frost, &project, web, children, run, |text| {
            if let Some(url) = ide_engine::serving(&text) {
                let _ = on_event.send(EngineRunEvent::Serving { url });
            }
            let _ = on_event.send(EngineRunEvent::Line { text: text.clone() });
            lines.push(text);
        })?;
        Ok(ended.end(run, &lines, "dev"))
    })
    .await
}

/// Plays the window's last export for `target`. For this computer it starts the player
/// the export wrote, from its folder. For the web the engine serves the exported folder as
/// it is (`frost play DIR`; the address comes as `serving`); an engine without that command
/// (`ide_engine::plays_exports`) exports the game afresh and serves that (`frost dev --web`).
/// Returns when it has ended, by itself or by `engine_run_stop`.
#[command(trust = trusted)]
pub async fn engine_play_exported(
    host: &Host,
    window: &str,
    frost_path: Option<String>,
    target: EngineExportTarget,
    on_event: Channel<EngineRunEvent>,
) -> IdeResult<EngineRunEnd> {
    host.require_trust(window)?;
    let owner = host.owner_window(window).to_owned();
    let made = host.engine.exported(&owner, target).filter(|made| made.exists()).ok_or_else(|| {
        IdeError::not_found(match target {
            EngineExportTarget::Desktop => "Export the game for this computer first: there is no player to start",
            EngineExportTarget::Web => "Export the game for the web first: there is no exported folder to play",
        })
    })?;
    let root = host.project(window)?.root.clone();
    let kind = match target {
        EngineExportTarget::Desktop => EngineRunKind::Exported,
        EngineExportTarget::Web => EngineRunKind::Browser,
    };
    tool_run(host, window, kind, move |run, children| {
        let mut lines = Vec::new();
        let on_line = |text: String| {
            if let Some(url) = ide_engine::serving(&text) {
                let _ = on_event.send(EngineRunEvent::Serving { url });
            }
            let _ = on_event.send(EngineRunEvent::Line { text: text.clone() });
            lines.push(text);
        };
        if target == EngineExportTarget::Desktop {
            let ended = ide_engine::play_exported(&made, children, run, on_line)?;
            return Ok(ended.end(run, &lines, "player"));
        }
        let frost = find_frost(frost_path.as_deref())?;
        if ide_engine::plays_exports(&frost) {
            let ended = ide_engine::play_export(&frost, &made, children, run, on_line)?;
            return Ok(ended.end(run, &lines, "play"));
        }
        let project = game_project(&root)?;
        let ended = ide_engine::play(&frost, &project, true, children, run, on_line)?;
        Ok(ended.end(run, &lines, "dev"))
    })
    .await
}

/// Ends the window's run of the tool of `kind`, when one is running. Returns whether one was.
#[command(trust = always)]
pub async fn engine_run_stop(host: &Host, window: &str, kind: EngineRunKind) -> IdeResult<bool> {
    Ok(host.engine.stop_run(host.owner_window(window), kind))
}

ide_command::domain!(
    engine: engine_audio,
    engine_sound,
    engine_blame,
    engine_blame_value,
    engine_blame_entity,
    engine_blame_pixel,
    engine_pick,
    engine_boxes,
    engine_input,
    engine_capture,
    engine_capture_at,
    engine_frame_view,
    engine_overlay,
    engine_eye,
    engine_check,
    engine_seek_recorded,
    engine_run_file,
    engine_test,
    engine_save_test,
    engine_keep_run,
    engine_drop_run,
    engine_set_loop,
    engine_debug_breakpoints,
    engine_debug_continue,
    engine_debug_evaluate,
    engine_debug_expand,
    engine_debug_scope,
    engine_debug_stack,
    engine_debug_state,
    engine_debug_step,
    engine_reference,
    engine_said,
    engine_refusal,
    engine_components,
    engine_create_project,
    engine_entity,
    engine_add_thing,
    engine_edit_part,
    engine_edit_thing,
    engine_info,
    engine_first_picture,
    engine_keep_value,
    engine_keys,
    engine_pause,
    engine_play,
    engine_profile,
    engine_read,
    engine_reload,
    engine_reloads,
    engine_reset,
        engine_scene,
    engine_scrub,
    engine_seek,
    engine_set,
    engine_set_input,
    engine_show,
    engine_start,
    engine_status,
    engine_step,
    engine_stop,
    engine_templates,
    engine_winds_quickly,
    engine_trial_begin,
    engine_trial_changes,
    engine_trial_discard,
    engine_trial_end,
    engine_trial_follow,
    engine_trial_read,
    engine_trial_keep,
    engine_trial_undo,
    engine_trial_redo,
    engine_steps,
    engine_export,
    engine_switch,
    engine_costs,
    engine_dev,
    engine_play_exported,
    engine_run_stop
);

#[cfg(test)]
mod lamps_test;

#[cfg(test)]
mod tests {
    use crate::ops::agent::{agent_mcp_list, agent_mcp_save, agent_mcp_set_enabled, session_mcp_servers};
    use crate::ops::project::settings_set;
    use crate::{Host, HostConfig};
    use ide_agent::{McpScope, McpServer, McpServerInput};
    use ide_core::NullSink;
    use ide_core::settings::McpTransport;
    use ide_workspace::SettingsScope;
    use std::path::{Path, PathBuf};
    use std::sync::Arc;

    const ID: &str = "workspace::coldwave";

    /// A host with one trusted project open in window `main`, and a file standing in for `frost`
    /// named in the settings.
    pub(super) fn open(base: &Path) -> (Arc<Host>, PathBuf, String) {
        let root = dunce::canonicalize(base).unwrap().join("project");
        std::fs::create_dir_all(&root).unwrap();
        let host = Arc::new(Host::new(HostConfig {
            config_dir: base.join("config"),
            data_dir: base.join("data"),
            local_data_dir: base.join("data"),
            languages: Arc::new(ide_language::LanguageRegistry::load(None).unwrap()),
            syntax: Arc::default(),
            sink_for: Box::new(|_| Arc::new(NullSink)),
            owner: |w| w,
            runtime: tokio::runtime::Handle::current(),
            project_environment: false,
        }));
        host.trust.decide(&root, true, false).unwrap();
        host.open_project("main", &root).unwrap();
        let frost = base.join("frost-tool");
        std::fs::write(&frost, "").unwrap();
        let frost = frost.to_string_lossy().into_owned();
        set_frost(&host, &frost);
        (host, root, frost)
    }

    pub(super) fn set_frost(host: &Arc<Host>, frost: &str) {
        let value = serde_json::to_string(frost).unwrap();
        settings_set(host, "main", SettingsScope::Global, "plugins.coldwave-engine.frostPath".into(), value).unwrap();
    }

    pub(super) fn make_game(root: &Path) {
        std::fs::write(root.join("game.toml"), "scene = \"demo.toml\"\n").unwrap();
    }

    fn find<'a>(list: &'a [McpServer], id: &str) -> Option<&'a McpServer> {
        list.iter().find(|s| s.id == id)
    }

    fn for_sessions(host: &Host) -> Vec<McpServer> {
        let project = host.project("main").unwrap();
        session_mcp_servers(&project.settings, &host.mcp_approvals, &host.agent_secrets, &project.root)
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn the_engine_setting_is_kept_for_an_id_that_is_no_installed_plugin() {
        let tmp = tempfile::tempdir().unwrap();
        let (host, _root, frost) = open(tmp.path());
        let own = |host: &Host| host.project("main").unwrap().settings.effective().plugins["coldwave-engine"].clone();
        assert_eq!(own(&host)["frostPath"], frost.as_str());
        for (key, value) in [("frameRate", "24"), ("startOnOpen", "false")] {
            let key = format!("plugins.coldwave-engine.{key}");
            settings_set(&host, "main", SettingsScope::Global, key, value.into()).unwrap();
        }
        let project = host.project("main").unwrap();
        assert_eq!(project.settings.reload().plugins["coldwave-engine"], own(&host));
        assert_eq!(own(&host)["frameRate"], 24);
        assert_eq!(own(&host)["startOnOpen"], false);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_game_is_offered_the_engine_server_and_it_is_on_until_the_person_turns_it_off() {
        let tmp = tempfile::tempdir().unwrap();
        let (host, root, frost) = open(tmp.path());
        assert!(find(&agent_mcp_list(&host, "main").unwrap(), ID).is_none(), "not a game: nothing offered");
        assert!(find(&for_sessions(&host), ID).is_none());

        make_game(&root);
        let list = agent_mcp_list(&host, "main").unwrap();
        let offered = find(&list, ID).expect("offered for a game");
        assert_eq!(offered.scope, McpScope::Workspace);
        assert_eq!(offered.transport, McpTransport::Stdio);
        assert_eq!(offered.command.as_deref(), Some(frost.as_str()));
        assert_eq!(offered.args, ["mcp", root.join("game.toml").to_str().unwrap()]);
        assert!(!offered.unapproved && offered.enabled, "the editor's own door needs no second switch");
        let session = for_sessions(&host);
        let session = find(&session, ID).unwrap();
        assert!(!session.unapproved && session.enabled, "a conversation's agent has it");

        // Turning it on again changes nothing and writes nothing into the project.
        let list = agent_mcp_set_enabled(&host, "main", ID.into(), true).unwrap();
        assert!(find(&list, ID).is_some_and(|s| s.enabled && !s.unapproved));
        assert!(find(&for_sessions(&host), ID).is_some_and(|s| s.enabled && !s.unapproved));
        let written: Vec<_> = std::fs::read_dir(&root).unwrap().map(|e| e.unwrap().file_name()).collect();
        assert_eq!(written, ["game.toml"], "nothing was written into the project");

        // Another engine tool is the editor's offer too, as the settings now name it.
        let other = tmp.path().join("other-frost");
        std::fs::write(&other, "").unwrap();
        set_frost(&host, other.to_str().unwrap());
        assert!(find(&for_sessions(&host), ID).is_some_and(|s| s.enabled && !s.unapproved));
        set_frost(&host, &frost);
        assert!(find(&for_sessions(&host), ID).is_some_and(|s| s.enabled));
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn only_a_changed_engine_server_is_stored_in_the_project() {
        let tmp = tempfile::tempdir().unwrap();
        let (host, root, _frost) = open(tmp.path());
        make_game(&root);
        let settings_file = root.join(".coldwave/settings.toml");

        // Saving another workspace server leaves the offered one out of the file.
        let input = McpServerInput {
            id: None,
            name: "mine".into(),
            scope: McpScope::Workspace,
            transport: McpTransport::Stdio,
            enabled: true,
            command: Some("uvx".into()),
            args: vec!["mcp-server-git".into()],
            env: vec![],
            url: None,
            headers: vec![],
            agents: vec![],
        };
        let list = agent_mcp_save(&host, "main", input).unwrap();
        assert!(find(&list, ID).is_some_and(|s| s.enabled && !s.unapproved), "the offered one is on as it was");
        let stored = std::fs::read_to_string(&settings_file).unwrap();
        assert!(stored.contains("mine") && !stored.contains("coldwave"), "{stored}");

        // Switching the offered one off is the user's change: it is stored, and stays off.
        agent_mcp_set_enabled(&host, "main", ID.into(), true).unwrap();
        let list = agent_mcp_set_enabled(&host, "main", ID.into(), false).unwrap();
        assert!(find(&list, ID).is_some_and(|s| !s.enabled));
        assert!(std::fs::read_to_string(&settings_file).unwrap().contains("coldwave"));
        assert!(find(&for_sessions(&host), ID).is_some_and(|s| !s.enabled));
    }

    /// A stand-in for the engine tool of release `release`, in a folder of its own under
    /// `base`: `test` passes; `export desktop` writes a player that says where it played and
    /// `export web` a page, each counted as the engine counts them; `dev --web` and `play`
    /// serve, each at an address of its own, until ended.
    #[cfg(unix)]
    fn stand_in(base: &Path, release: u32) -> String {
        use std::os::unix::fs::PermissionsExt;
        let folder = base.join(format!("frost-r{release}"));
        std::fs::create_dir_all(&folder).unwrap();
        let tool = folder.join("frost");
        let script = r#"#!/bin/sh
case "$1" in
--version) echo "frost 0.0.1 rRELEASE (commit 0, source 0)" ;;
--help) echo "  frost dev GAME.toml --web [--port N]"; [ RELEASE -ge 75 ] && echo "  frost play DIR [--port N]"; true ;;
test) echo "$2: ok: 60 steps to run checksum 1f, 1 shot the same"; echo "tested 1 game: all passed" ;;
export)
  mkdir -p "$5/game"
  echo "exported $3 to $5"
  if [ "$2" = web ]; then
    echo '<html>' > "$5/index.html"
    echo "a browser with WebGPU downloads 7 bytes, 7 with gzip:"
    echo "  index.html                         7           7"
  else
    printf '#!/bin/sh\necho played in "$(pwd -P)"\n' > "$5/pong"; chmod +x "$5/pong"
    echo "the folder is 30 bytes:"
    echo "  pong                              21"
    echo "  game/game.toml                     9"
  fi ;;
dev) echo "serving http://127.0.0.1:4321/"; sleep 30 ;;
play) echo "serving http://127.0.0.1:5555/"; sleep 30 ;;
esac
"#;
        std::fs::write(&tool, script.replace("RELEASE", &release.to_string())).unwrap();
        std::fs::set_permissions(&tool, std::fs::Permissions::from_mode(0o755)).unwrap();
        tool.to_string_lossy().into_owned()
    }

    /// Runs `go` until the address it serves the game at is said, then stops it; that address.
    #[cfg(unix)]
    async fn served_at<F>(
        host: &Arc<Host>,
        go: impl FnOnce(Arc<Host>, super::Channel<super::EngineRunEvent>) -> F,
    ) -> String
    where
        F: std::future::Future<Output = ide_core::IdeResult<super::EngineRunEnd>> + Send + 'static,
    {
        use super::*;
        let (served, url) = tokio::sync::oneshot::channel();
        let served = parking_lot::Mutex::new(Some(served));
        let channel = Channel::new(move |event: EngineRunEvent| {
            if let EngineRunEvent::Serving { url } = event
                && let Some(served) = served.lock().take()
            {
                let _ = served.send(url);
            }
        });
        let playing = tokio::spawn(go(host.clone(), channel));
        let url = url.await.unwrap();
        assert!(engine_run_stop(host, "main", EngineRunKind::Browser).await.unwrap());
        let ended = tokio::time::timeout(std::time::Duration::from_secs(10), playing).await.unwrap().unwrap().unwrap();
        assert!(ended.stopped && ended.refusal.is_none());
        // Nothing of the kind is left to stop.
        assert!(!engine_run_stop(host, "main", EngineRunKind::Browser).await.unwrap());
        url
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_folder_with_two_project_files_opens_with_the_one_chosen_from_then_on() {
        use super::*;
        use crate::ops::engine::projects::{engine_choose_project_file, engine_project_files};
        let tmp = tempfile::tempdir().unwrap();
        let (host, root, frost) = open(tmp.path());
        make_game(&root);
        std::fs::write(root.join("game3d.toml"), "scene = \"room.toml\"\nspace = \"3d\"\n").unwrap();
        let path = root.to_string_lossy().into_owned();

        let listed = engine_project_files(&host, path.clone()).await.unwrap();
        let names: Vec<&str> = listed.files.iter().map(|f| f.file.as_str()).collect();
        assert_eq!((names, listed.open.as_deref()), (vec!["game.toml", "game3d.toml"], Some("game.toml")));

        engine_choose_project_file(&host, "main", "game3d.toml".into()).await.unwrap();
        assert_eq!(engine_project_files(&host, path).await.unwrap().open.as_deref(), Some("game3d.toml"));
        // The window's game is the chosen file's from now on, for every door command.
        let status = engine_status(&host, "main", Some(frost)).await.unwrap();
        assert!(status.project.unwrap().ends_with("game3d.toml"));
        assert!(engine_choose_project_file(&host, "main", "room.toml".into()).await.is_err());
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn the_windows_size_is_set_in_the_project_file_as_a_step_undone_like_any() {
        use super::*;
        use crate::ops::engine::page::{engine_set_window_size, engine_window_size};
        let tmp = tempfile::tempdir().unwrap();
        let (host, root, _) = open(tmp.path());
        make_game(&root);
        let size = engine_window_size(&host, "main").await.unwrap();
        assert_eq!((size.width, size.height, size.written), (960, 540, false));
        assert!(engine_set_window_size(&host, "main", Some(320), Some(180)).await.unwrap() > 0);
        assert!(std::fs::read_to_string(root.join("game.toml")).unwrap().contains("[window]\nsize = [320, 180]\n"));
        assert!(engine_set_window_size(&host, "main", Some(0), Some(180)).await.is_err());
        assert!(engine_set_window_size(&host, "main", Some(320), None).await.is_err());
        engine_trial_undo(&host, "main").await.unwrap();
        assert!(!engine_window_size(&host, "main").await.unwrap().written);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn the_page_of_the_web_export_is_set_in_the_project_file_as_a_step_undone_like_any() {
        use super::*;
        use crate::ops::engine::page::{engine_set_web_page, engine_web_page};
        use ide_engine::EngineWebField;
        let tmp = tempfile::tempdir().unwrap();
        let (host, root, _) = open(tmp.path());
        make_game(&root);
        assert_eq!(engine_web_page(&host, "main").await.unwrap().line, None);

        let step = engine_set_web_page(&host, "main", EngineWebField::Title, Some("Ballast".into())).await.unwrap();
        assert!(step > 0);
        let step = engine_set_web_page(&host, "main", EngineWebField::Accent, Some("#ffec27".into())).await.unwrap();
        assert!(step > 0);
        assert_eq!(
            std::fs::read_to_string(root.join("game.toml")).unwrap(),
            "scene = \"demo.toml\"\n\n[web]\ntitle = \"Ballast\"\naccent = 0xffec27\n"
        );
        let page = engine_web_page(&host, "main").await.unwrap();
        assert_eq!((page.title.as_deref(), page.accent, page.line), (Some("Ballast"), Some(0xffec27), Some(3)));
        // The same value again is no step; one the engine would not take is refused.
        assert_eq!(engine_set_web_page(&host, "main", EngineWebField::Accent, Some("ffec27".into())).await.unwrap(), 0);
        assert!(engine_set_web_page(&host, "main", EngineWebField::Loader, Some("fancy".into())).await.is_err());

        // Undone like a value kept by hand: the accent is the engine's own again.
        engine_trial_undo(&host, "main").await.unwrap();
        assert_eq!(engine_web_page(&host, "main").await.unwrap().accent, None);
    }

    #[cfg(unix)]
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_game_is_tested_exported_into_its_export_folder_and_its_player_started() {
        use super::*;
        let tmp = tempfile::tempdir().unwrap();
        let (host, root, _) = open(tmp.path());
        make_game(&root);
        let frost = stand_in(tmp.path(), 75);
        let heard = Arc::new(parking_lot::Mutex::new(Vec::new()));
        let channel = || {
            let heard = heard.clone();
            Channel::new(move |event: EngineRunEvent| heard.lock().push(event))
        };

        heard.lock().clear();
        let exported = engine_export(
            &host,
            "main",
            Some(frost.clone()),
            EngineExportTarget::Desktop,
            None,
            false,
            false,
            false,
            channel(),
        )
        .await
        .unwrap();
        let folder = root.join("export/desktop");
        assert!(exported.exported, "{exported:?}");
        assert_eq!(exported.folder, folder.to_string_lossy());
        assert_eq!(exported.player.as_deref(), Some(folder.join("pong").to_string_lossy().as_ref()));
        assert_eq!(exported.groups[0].bytes, 30);
        // The folder comes first, then every line, as the tool printed them.
        let heard_now = heard.lock().clone();
        assert_eq!(heard_now[0], EngineRunEvent::Folder { folder: folder.to_string_lossy().into_owned(), held: false });
        assert_eq!(heard_now.len(), 1 + 4);

        // The player it wrote is started from its folder.
        heard.lock().clear();
        let played = engine_play_exported(&host, "main", Some(frost.clone()), EngineExportTarget::Desktop, channel())
            .await
            .unwrap();
        assert_eq!(played.code, Some(0));
        let real = dunce::canonicalize(&folder).unwrap();
        assert_eq!(*heard.lock(), [EngineRunEvent::Line { text: format!("played in {}", real.display()) }]);
    }

    #[cfg(unix)]
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn the_game_is_served_to_a_browser_and_its_web_export_as_it_is_by_an_engine_that_can() {
        use super::*;
        let tmp = tempfile::tempdir().unwrap();
        let (host, root, _) = open(tmp.path());
        make_game(&root);
        let (frost, before) = (stand_in(tmp.path(), 75), stand_in(tmp.path(), 72));
        // The game, exported for the web afresh by the engine as it serves it.
        let url = served_at(&host, |host, on| {
            let frost = frost.clone();
            async move { engine_dev(&host, "main", Some(frost), true, on).await }
        })
        .await;
        assert_eq!(url, "http://127.0.0.1:4321/");

        // Before an export for the web there is nothing exported to play.
        let none =
            engine_play_exported(&host, "main", Some(frost.clone()), EngineExportTarget::Web, Channel::new(|_| {}))
                .await
                .unwrap_err();
        assert!(none.message.starts_with("Export the game for the web first"), "{}", none.message);
        let exported = engine_export(
            &host,
            "main",
            Some(frost.clone()),
            EngineExportTarget::Web,
            None,
            false,
            false,
            false,
            Channel::new(|_| {}),
        )
        .await
        .unwrap();
        assert!(exported.exported && exported.player.is_none());

        // An engine whose help lists `frost play` serves the exported folder, from where it is.
        let url = served_at(&host, |host, on| {
            let frost = frost.clone();
            async move { engine_play_exported(&host, "main", Some(frost), EngineExportTarget::Web, on).await }
        })
        .await;
        assert_eq!(url, "http://127.0.0.1:5555/");
        // One without it plays the game as `frost dev --web` exports it.
        let url = served_at(&host, |host, on| async move {
            engine_play_exported(&host, "main", Some(before), EngineExportTarget::Web, on).await
        })
        .await;
        assert_eq!(url, "http://127.0.0.1:4321/");
    }
}
