//! Each conversation is its own hand in the game: its agent's engine server is tagged by the
//! conversation's id and joins by a join file of its own (ide_engine::hand_join). Where the
//! engine gives each hand a token, that file holds the hand's token and never the session's,
//! whose file stays with the editor: the engine itself holds every connection that came by the
//! hand's token to reads while the conversation is in Plans only, and the host says each change
//! of mode to the engine on the game's own streams (`session.mode`). With an engine from
//! before, a planning conversation joins by the engine's read-only file, as it did. Where the
//! engine gives each hand a token, the hand joins by the name the editor said for its
//! conversation (`--who`; the editor shows the harness and model beside it).

use std::path::Path;

use ide_agent::McpAdjust;
use ide_command::command;
use ide_core::{IdeError, IdeResult};

use crate::Host;

/// What the conversation `task`'s session adds to the engine's server, in the game of `root`.
pub(crate) fn session_adjust(root: &Path, task: &str) -> Vec<McpAdjust> {
    let game = ide_engine::project_file(root);
    let hand = game.as_deref().map(|game| ide_engine::hand_join(game, task)).unwrap_or_default();
    let who = game.as_deref().and_then(|game| ide_engine::hand_name(game, task));
    vec![McpAdjust {
        mode: hand.mode,
        join_file: hand.join_file,
        who,
        ..McpAdjust::tag(ide_engine::MCP_SERVER_NAME, task)
    }]
}

/// The editor says the mode the conversation `task`'s hand holds in the game: the engine is told
/// at once for a hand that holds a token of its own, and its agent's engine server joins in it
/// whenever its session starts; with `who`, the name it joins by from then on.
#[command(trust = always)]
pub async fn engine_hand_mode(
    host: &Host,
    window: &str,
    task: String,
    mode: String,
    who: Option<String>,
) -> IdeResult<()> {
    // Said by a window with a project open, whose conversations these are.
    host.project(window)?;
    // The engine is told on the game's own streams: never on a command's thread.
    host.blocking(move || {
        if let Some(who) = who.filter(|who| !ide_engine::set_hand_name(&task, who)) {
            return Err(IdeError::invalid(format!("{who:?} is not a name the engine takes for a hand")));
        }
        if ide_engine::set_hand_mode(&task, &mode) {
            Ok(())
        } else {
            Err(IdeError::invalid(format!("{mode} is not a mode of the engine's hands")))
        }
    })
    .await
}

ide_command::domain!(engine_hands: engine_hand_mode);

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_conversation_is_tagged_and_joins_in_its_mode() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("game.toml"), "scene = \"demo.toml\"\n").unwrap();
        let task = "hands-test-task";
        let adjust = session_adjust(dir.path(), task);
        assert_eq!(adjust, vec![McpAdjust::tag(ide_engine::MCP_SERVER_NAME, task)]);
        ide_engine::set_hand_mode(task, "ask");
        assert_eq!(session_adjust(dir.path(), task)[0].mode.as_deref(), Some("ask"));
        // A game that is not running gives no hand a token: no name is said for it.
        assert!(ide_engine::set_hand_name(task, "Frost"));
        assert_eq!(session_adjust(dir.path(), task)[0].who, None);
    }

    /// The engine's server as a conversation's session is given it: the offered definition
    /// with the conversation's adjust, as ide-agent applies it (mcp_adjust::apply).
    fn given(frost: &Path, root: &Path, task: &str) -> Vec<String> {
        let places = ide_engine::ColdwavePlaces::default();
        let offered = ide_engine::mcp_server(root, frost.to_str(), &places).expect("the engine's server is offered");
        let mut args = offered.args;
        let adjust = session_adjust(root, task).remove(0);
        let at = args.iter().position(|arg| arg == "--join-file").expect("joined by file") + 1;
        if let Some(file) = adjust.join_file {
            // ide-agent takes another join file only from the folder of the one offered, or of the
            // file it points at where it is offered by a link kept from run to run (join_link.rs).
            let offered = Path::new(&args[at]);
            let offered = std::fs::read_link(offered).unwrap_or_else(|_| offered.to_path_buf());
            assert_eq!(file.parent(), offered.parent(), "the adjust would be refused");
            args[at] = file.to_string_lossy().into_owned();
        }
        args.extend(["--mode".to_owned(), adjust.mode.expect("its mode"), "--tag".to_owned(), adjust.tag.unwrap()]);
        args.extend(adjust.who.into_iter().flat_map(|who| ["--who".to_owned(), who]));
        args
    }

    /// Against the real engine (`FROST_BIN`), one that gives each hand a token: nothing a
    /// conversation's agent is given (the offered server, its own arguments, the files they
    /// name and every file beside them) names the session's own join file or holds its token,
    /// whether the conversation asks or plans, and after the game started again.
    #[test]
    fn nothing_a_conversation_is_given_holds_the_sessions_own_token() {
        let Some(frost) = std::env::var_os("FROST_BIN").map(std::path::PathBuf::from) else {
            eprintln!("SKIPPED: no `frost` tool named (set FROST_BIN)");
            return;
        };
        assert!(ide_engine::can_token_hands(&frost), "the pinned engine gives each hand a token (r182 on)");
        let dir = tempfile::tempdir().unwrap();
        let root = std::fs::canonicalize(dir.path()).unwrap();
        let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("../ide-engine/tests/fixtures/first-2d");
        for name in ["game.toml", "demo.toml", "demo.luau"] {
            std::fs::copy(fixture.join(name), root.join(name)).unwrap();
        }
        let game = root.join("game.toml");
        let (asks, plans) = ("hands-config-asks", "hands-config-plans");
        assert!(ide_engine::set_hand_mode(asks, "ask") && ide_engine::set_hand_mode(plans, "plan"));
        assert!(ide_engine::set_hand_name(asks, "Frost"));
        // The session's file is gone once the game has started: its token is what the door read
        // for tests before deleting it.
        ide_engine::keep_session_tokens_for_tests();
        for round in ["the game on screen", "the game started again"] {
            let session = ide_engine::Session::start(&frost, &game).unwrap();
            let files = ide_engine::joinable(&game).and_then(|join| join.files).expect("the session's join files");
            assert!(ide_engine::hands_have_tokens(&game), "{round}");
            // The engine gives each hand a token: the hand joins by the name the editor said.
            assert_eq!(session_adjust(&root, asks)[0].who.as_deref(), Some("Frost"), "{round}");
            assert!(!files.session.exists(), "{round}: the session's own join file is on the disk");
            let token = ide_engine::session_token_for_tests(&game).expect("the session's token");
            let token = token.as_str();
            let sessions = files.session.to_string_lossy().into_owned();
            let offered =
                ide_engine::mcp_server(&root, frost.to_str(), &ide_engine::ColdwavePlaces::default()).unwrap();
            let mut said = vec![serde_json::to_string(&offered).unwrap()];
            said.extend([given(&frost, &root, asks), given(&frost, &root, plans)].map(|args| args.join("\n")));
            for config in &said {
                assert!(!config.contains(&sessions), "{round}: an agent is given the session's file: {config}");
                assert!(!config.contains(token), "{round}: an agent is given the session's token: {config}");
            }
            // Every file an agent is pointed at, and every file beside those.
            let named = given(&frost, &root, asks);
            let folder =
                Path::new(&named[named.iter().position(|a| a == "--join-file").unwrap() + 1]).parent().unwrap();
            assert_ne!(folder, files.session.parent().unwrap(), "{round}");
            let mut read = 0;
            for file in std::fs::read_dir(folder).unwrap().filter_map(|entry| Some(entry.ok()?.path())) {
                if file.is_file() {
                    let text = std::fs::read_to_string(&file).unwrap_or_default();
                    assert!(!text.contains(token), "{round}: {} holds the session's token", file.display());
                    read += 1;
                }
            }
            assert!(read >= 3, "{round}: the offered file and each conversation's own were read, {read} files");
            drop(session);
        }
    }
}
