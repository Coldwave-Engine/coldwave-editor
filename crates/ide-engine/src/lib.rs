//! The Coldwave engine, as the IDE uses it: the `frost` tool is found, a game project is
//! detected, and the running game is a child process (`frost serve GAME.toml`) that speaks
//! the engine's protocol over its standard streams.
//!
//! The protocol is JSON-RPC 2.0, one object per line. Under `frost serve` time moves only
//! when `game.step` is called, so "playing" is this crate stepping and drawing at a capped
//! rate ([`Session::play`]). The child reads its standard input until it closes, so it
//! cannot outlive this process: when the IDE exits, however it exits, the pipe closes and
//! the server stops.

mod accepted;
mod adding;
mod asked;
pub use asked::{Asked, DOOR_LOG};
mod blame;
mod comparison;
pub use comparison::*;
mod capture;
mod check;
mod children;
mod clips;
mod connection;
mod csharp;
pub use csharp::{NO_CSHARP, csharp_candidates, same_engine, start_game};
mod debug;
mod display;
mod edit_marks;
mod export;
mod eye;
mod fields;
mod frame;
mod fusion;
pub use fusion::{
    EngineFusion, EngineFusionLoop, EngineFusionRoute, EngineFusionSaid, fusion_inspect, fusion_said, read_fusion,
    read_routes,
};
mod fusion_code;
pub use fusion_code::{EngineFusionCode, EngineFusionExport, EngineFusionFunction, fusion_code, read_fusion_code};
mod gone;
mod home_types;
mod integrity;
mod interface;
mod join;
mod join_link;
mod line;
mod moment;
mod named;
mod nil;
mod page;
mod parts;
mod phone;
mod phone_run;
mod physics;
mod placed;
mod play;
mod project;
mod replay;
mod run_file;
mod runs;
mod session;
mod skills;
mod source_note;
pub mod steps;
mod surface;
mod template_look;
mod test;
mod test_result;
mod tool;
mod trial;
mod trial_change;
mod trial_text;
mod tuning;
mod turn;
mod tweak;
mod types;
mod wide;
mod wind;
mod wind_keep;

pub use accepted::accepted_lines;
pub use adding::{Adding, EngineAdded, EngineStarts, START, Start, added_file};
pub use capture::EngineFrameTook;
pub use check::{
    STRIP_PICTURES, check_files, costs, csharp_solution, draw_run, first_picture, read_check, read_costs, recorded_run,
    reference, run_strip, strip_in,
};
pub use children::{Children, child_env, env_allowed};
pub use clips::{EngineClipWritten, clip_line, write_clip};
pub use connection::Connection;
pub use display::{EngineDisplay, EngineDisplayField, EngineDisplaySettings, MOST_FPS, read_display, write_display};
pub use edit_marks::EngineEditMark;
pub use export::{EXPORTS, ExportChoices, ExportSaid, default_export_folder, export, export_folder, read_export};
pub use eye::{EngineEye, EngineFrameView};
pub use fields::EngineLayer;
pub use gone::EngineGone;
pub use home_types::*;
pub use integrity::{ENGINE_SUMS, EngineDamage, damage_words, engine_damage, frost_damage};
pub use interface::EngineUiFocus;
pub use join::{
    HAND_MODES, HandJoin, Join, JoinFiles, can_join, can_join_files, can_token_hands, clear_join_folder, hand_join,
    hand_name, hand_name_fits, hands_have_tokens, joinable, keep_session_tokens_for_tests, mcp_join_args,
    session_token_for_tests, set_hand_mode, set_hand_name,
};
pub use moment::KeptMoment;
pub use nil::{EngineNil, EngineWrote};
pub use page::{read_web_page, read_window_size, write_web_page, write_window_size};
pub use parts::PartStep;
pub use phone::{
    EnginePhone, EnginePhoneButton, EnginePhoneCutout, EnginePhoneEvent, EnginePhoneKind, EnginePhonePhase,
    EnginePhonePlayed, EnginePhoneScreen, EnginePhones, app_of, phase_of, plain_words,
};
pub use phone_run::{
    PhoneStarted, PhoneTarget, PhoneTouch, Press as PhonePress, button_command, emulator_turn, install_in_simulator,
    installs_itself, phones, picture as phone_picture, play as play_on_phone, png_size, press as press_phone,
    show_in_simulator, start_device, stop as stop_phone, touch as phone_touch, turn as turn_phone, turn_commands,
    why_not as phone_why_not,
};
pub use physics::{EngineJoint, EnginePhysics, EnginePoint, EnginePose, EngineVehicle, EngineWheel};
pub use placed::EngineWorldPlace;
pub use play::{play, play_export, play_exported, plays_exports, serving};
pub use project::{
    Coldwave, ColdwaveFrom, ColdwavePlaces, EngineBrokenProject, EngineFolderBelow, EngineProjectFile, MCP_SERVER_NAME,
    broken_project, bundled_frost, choose_project_file, create_project, dev_frost, find_frost, frost_version,
    games_below, mcp_server, project_file, project_file_like, project_files, templates,
};
pub use replay::{Held, held_runs, parse_recording};
pub use session::copies::{
    EngineChangeTested, EngineCopies, EngineCopy, EngineCopyBase, EngineCopyChange, EngineCopyDropped, EngineCopyFile,
    EngineCopyFirst, EngineCopyLanded, EngineCopyMade, EngineCopyRebased, EngineCopyRun, EngineCopyTest,
    EngineCopyTests, EngineLanding, EngineLandingWrote, EngineLandings, EngineLines, EngineTestDiffers, EngineTestHand,
    EngineTestOn, EngineTestSaid, EngineTestStage,
};
pub use session::project_files::{
    EngineProjectChange, EngineProjectLeft, EngineProjectMoved, EngineProjectRef, EngineProjectRefs,
    EngineProjectRemoved, EngineProjectRenamed, EngineProjectRewrote, EngineProjectWrote,
};
pub use session::{
    Before, EngineCopyDiff, EngineCopyGiven, EngineCopyParked, EngineDiffFile, EngineDiffHunk, EngineDiffLine,
    Followed, History, KEPT_FOLDER, Session, Sessions, ThingStep, write_shown,
};
pub use skills::{EngineSkill, EngineSkillFiles, EngineSkillStatus, add_skill, remove_skill, skills};
pub use source_note::{
    EngineBroughtNote, EngineMadeNote, brought_note, credits_text, file_hash, made_note, note_path, write_brought_note,
    write_made_note,
};
pub use steps::EngineStepDone;
pub use template_look::{LOOKS_ENGINE, draw_template_look, shipped_look};
pub use test::{Accepted, NewTest, accept_files, game_runs, read_test, save_test, test_files, test_game, test_name_ok};
pub use test_result::*;
pub use tool::{Ended, ToolRun, note, run_lines};
pub use trial::{
    EngineTrialDecided, Wrote, bring_back as trial_bring_back, changes as trial_changes, copy_game, keep as trial_keep,
    keep_test as trial_keep_test, keep_written as trial_keep_written, put_back as trial_put_back,
    put_back_files as trial_put_back_files,
};
pub use trial_change::{
    Decided as TrialDecided, EngineTrialPlace, keep as trial_keep_change, put_back as trial_put_back_change,
};
pub use trial_text::{EngineTrialCount, EngineTrialText, counts as trial_counts, line_counts, text as trial_text};
pub use tuning::{
    EngineTuning, EngineTuningSet, EngineTuningWritten, EngineTuningWrote, TuningWritten, tuning_moved, tuning_written,
    write_tuning,
};
pub use tweak::{
    add_part, add_thing, copy_name, duplicate_thing, free_name, has_thing, remove_part, remove_thing, write_turn_value,
    write_value,
};
pub use types::*;

/// Every command of the engine that only looks at the game (`frost protocol` marks them
/// `[read, read-only]`); [`Session::read`] refuses any other. An engine that lacks one
/// answers E0412.
pub const READ_COMMANDS: &[&str] = &[
    "game.info",
    "game.check",
    "input.keys",
    "input.history",
    "world.entities",
    "world.get",
    "world.components",
    "world.query",
    "world.series",
    // The world's revision: whether the list of things still holds, in a line.
    "world.revision",
    "script.state",
    "save.list",
    "frame.capture",
    // How far the graphics device is with the game's pipelines: the first picture waits for them.
    "game.warm",
    // What is drawn at a pixel, as the engine itself answers it: in a 3D game each hit says
    // where in the world the press landed.
    "frame.at",
    // How big the frame is and what it shows, from the camera or from an eye: it draws nothing
    // and costs nothing, which is what the editor asks to learn whether the engine knows an eye.
    "frame.view",
    // The world's checksum: what a test of "looking changes nothing" compares.
    "world.checksum",
    // How the frame is drawn: the passes of the frame graph as it runs. It draws nothing.
    "render.passes",
    "events.read",
    "events.since",
    "audio.requests",
    "script.reloads",
    "profile.frame",
    "profile.frames",
    "profile.steps",
    // The engine's profiler (newer engines): the frames kept summed up for a reader, the
    // spikes it caught with their causes, and the scripts' work as a tree. Measured, never
    // part of the game.
    "profile.summary",
    "profile.spikes",
    "profile.flame",
    // Two versions of the game on the same recorded steps, and the levers the engine knows,
    // ranked, and one copy's change held to the same game and faster: the engine plays them
    // apart from the person's game, which they never move.
    "profile.ab",
    "optimize.levers",
    "optimize.try",
    "physics.read",
    // The game's interface as it is laid out now: every node's box, what it is and its value,
    // and which has the focus.
    "ui.tree",
    // Who is in the game (the person, the agents that joined it), what each did last, and
    // every change each made (the latest the engine keeps).
    "session.hands",
    "session.writes",
    // A hand's mode, set by the editor alone (the engine refuses it from any other connection):
    // what a planning agent may do. It changes no game, only what a hand may change.
    "session.mode",
    // What names go at a place of a script, and every place a name is used: read from the
    // game's files as they are (or a buffer not yet saved), changing nothing.
    "script.complete",
    "graph.uses",
    // A page or one entry of the engine's reference, as `frost reference NAME` prints it: what a
    // script's hover links to.
    "reference.read",
    // Where a stretch of steps spent the scripts' work, by line, and its time: the gutter's bars
    // in Code. An engine from before it answers E0412.
    "profile.flame",
    // The files the game loads, and what the cook makes of one (an atlas's page and frames, a
    // model's parts): what the Assets tab lists and opens.
    "assets.sources",
    // One file's source note, its hash now, and whether it changed since it came.
    "assets.from",
    "assets.cooked",
    // A model alone, apart from the served game; its world and step stay untouched.
    "assets.picture",
];
