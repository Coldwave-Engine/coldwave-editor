//! What a host may add to one session's MCP servers: for a game's engine server joined by its
//! own join file (`frost mcp --join-file F`), which hand in the game the session is (`--tag`), the
//! name it joins by (`--who`), the mode it starts in (`--mode`) and the join file it uses
//! (`--join-file`, one beside the file it has: the conversation's own, which holds its hand's token). Nothing else: an adjust that names another
//! server, a server not joined by file, or a value the engine would not take is refused and the
//! server is passed as it was. With no adjust registered, the servers are passed unchanged.

use serde_json::Value;
use std::path::{Path, PathBuf};

/// The modes the engine's hands take (`frost mcp --mode`).
const MODES: &[&str] = &["plan", "ask", "trial", "free"];

/// One session's additions to the engine's MCP server named `server`.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct McpAdjust {
    /// The MCP server's name, as the session is given it.
    pub server: String,
    /// The hand's tag: the conversation's id, so the editor finds its hand.
    pub tag: Option<String>,
    /// The mode the hand starts in: plan, ask, trial or free.
    pub mode: Option<String>,
    /// The name the hand joins by, in place of the one the agent's client says.
    pub who: Option<String>,
    /// Another join file in the same folder as the one the server has (the conversation's own).
    pub join_file: Option<PathBuf>,
}

impl McpAdjust {
    /// The hand of the session `tag` on the engine's server `server`.
    pub fn tag(server: &str, tag: &str) -> Self {
        Self { server: server.to_owned(), tag: Some(tag.to_owned()), ..Self::default() }
    }
}

/// Why an adjust was refused, in words that name no path and no token.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Refused {
    NotJoinedByFile,
    AlreadySaid,
    Mode,
    Tag,
    Who,
    JoinFile,
}

/// Applies `adjusts` to the session's servers (ACP `mcpServers` entries). A server no adjust
/// names is left byte for byte; an adjust that names no server of the session does nothing.
pub(crate) fn apply(servers: &mut [Value], adjusts: &[McpAdjust]) {
    for adjust in adjusts {
        let Some(server) = servers.iter_mut().find(|s| s.get("name").and_then(Value::as_str) == Some(&adjust.server))
        else {
            continue;
        };
        if let Err(why) = adjust_one(server, adjust) {
            tracing::warn!(server = %adjust.server, ?why, "an MCP adjust was refused; the server is passed as it was");
        }
    }
}

fn adjust_one(server: &mut Value, adjust: &McpAdjust) -> Result<(), Refused> {
    let args: Vec<String> = server
        .get("args")
        .and_then(Value::as_array)
        .ok_or(Refused::NotJoinedByFile)?
        .iter()
        .map(|a| a.as_str().map(str::to_owned).ok_or(Refused::NotJoinedByFile))
        .collect::<Result<_, _>>()?;
    // Only the engine's own server joined by its file: `frost mcp --join-file F`, a stdio server.
    let at = args.iter().position(|a| a == "--join-file").ok_or(Refused::NotJoinedByFile)?;
    if server.get("command").and_then(Value::as_str).is_none() || args.first().map(String::as_str) != Some("mcp") {
        return Err(Refused::NotJoinedByFile);
    }
    let has = args.get(at + 1).ok_or(Refused::NotJoinedByFile)?;
    if args.iter().any(|a| a == "--mode" || a == "--tag" || a == "--who") {
        return Err(Refused::AlreadySaid);
    }
    if adjust.mode.as_deref().is_some_and(|m| !MODES.contains(&m)) {
        return Err(Refused::Mode);
    }
    let fits =
        |t: &str| (1..=128).contains(&t.len()) && t.chars().all(|c| c.is_ascii_alphanumeric() || "-_.:".contains(c));
    if adjust.tag.as_deref().is_some_and(|t| !fits(t)) {
        return Err(Refused::Tag);
    }
    // A name the engine takes (64 characters at most), one word of a command line.
    let named = |w: &str| {
        (1..=64).contains(&w.chars().count())
            && w.trim() == w
            && !w.starts_with('-')
            && !w.chars().any(char::is_control)
    };
    if adjust.who.as_deref().is_some_and(|w| !named(w)) {
        return Err(Refused::Who);
    }
    let file = match &adjust.join_file {
        Some(file) if !beside(file, Path::new(has)) => return Err(Refused::JoinFile),
        Some(file) => Some(file.to_string_lossy().into_owned()),
        None => None,
    };
    let mut out = args;
    if let Some(file) = file {
        out[at + 1] = file;
    }
    if let Some(mode) = &adjust.mode {
        out.extend(["--mode".to_owned(), mode.clone()]);
    }
    if let Some(tag) = &adjust.tag {
        out.extend(["--tag".to_owned(), tag.clone()]);
    }
    if let Some(who) = &adjust.who {
        out.extend(["--who".to_owned(), who.clone()]);
    }
    server["args"] = Value::from(out);
    Ok(())
}

/// Whether `file` is another file in the folder of `has`, the folder the editor keeps join files in.
/// Where `has` is a link (the name the server is offered by, kept from one run of the game to the
/// next), the folder is that of the file it points at: this run's.
fn beside(file: &Path, has: &Path) -> bool {
    let pointed = std::fs::read_link(has).ok().map(|to| match has.parent() {
        Some(dir) if to.is_relative() => dir.join(to),
        _ => to,
    });
    let has = pointed.as_deref().unwrap_or(has);
    file.is_absolute() && file.parent().is_some() && file.parent() == has.parent() && file.file_name().is_some()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn engine(args: &[&str]) -> Value {
        json!({ "name": "coldwave", "command": "/bin/frost", "args": args, "env": [] })
    }

    fn servers() -> Vec<Value> {
        vec![
            engine(&["mcp", "--join-file", "/run/joins/1-session.json"]),
            json!({ "name": "fetch", "command": "uvx", "args": ["mcp-server-fetch"], "env": [] }),
            json!({ "type": "http", "name": "docs", "url": "https://example.com/mcp", "headers": [] }),
        ]
    }

    fn bytes(servers: &[Value]) -> String {
        serde_json::to_string(servers).unwrap()
    }

    #[test]
    fn with_no_adjust_the_servers_are_passed_byte_for_byte() {
        let mut adjusted = servers();
        apply(&mut adjusted, &[]);
        assert_eq!(bytes(&adjusted), bytes(&servers()));
    }

    #[test]
    fn the_engine_server_gains_its_hand_tag_mode_and_the_file_beside_its_own() {
        let mut adjusted = servers();
        let adjust = McpAdjust {
            mode: Some("plan".into()),
            join_file: Some("/run/joins/1-plans.json".into()),
            ..McpAdjust::tag("coldwave", "task-7")
        };
        apply(&mut adjusted, &[adjust]);
        assert_eq!(
            adjusted[0]["args"],
            json!(["mcp", "--join-file", "/run/joins/1-plans.json", "--mode", "plan", "--tag", "task-7"])
        );
        // The other servers are as they were.
        assert_eq!(bytes(&adjusted[1..]), bytes(&servers()[1..]));
    }

    #[test]
    fn the_engine_server_gains_the_name_its_hand_joins_by() {
        let mut adjusted = servers();
        apply(&mut adjusted, &[McpAdjust { who: Some("Frost 2".into()), ..McpAdjust::tag("coldwave", "task-7") }]);
        assert_eq!(
            adjusted[0]["args"],
            json!(["mcp", "--join-file", "/run/joins/1-session.json", "--tag", "task-7", "--who", "Frost 2"])
        );
    }

    #[test]
    fn an_adjust_for_anything_else_is_refused_and_the_server_passed_as_it_was() {
        let refused = |server: Value, adjust: McpAdjust| {
            let mut one = [server.clone()];
            apply(&mut one, &[adjust]);
            assert_eq!(one[0], server);
        };
        // Another server, or the engine's when it is not joined by file.
        refused(servers()[1].clone(), McpAdjust::tag("fetch", "task-7"));
        refused(servers()[2].clone(), McpAdjust::tag("docs", "task-7"));
        refused(engine(&["mcp", "/games/demo/game.toml"]), McpAdjust::tag("coldwave", "task-7"));
        refused(
            engine(&["mcp", "--join", "127.0.0.1:4000", "--token-file", "/run/t"]),
            McpAdjust::tag("coldwave", "t"),
        );
        // A server that already says its hand.
        refused(
            engine(&["mcp", "--join-file", "/run/joins/1.json", "--tag", "x"]),
            McpAdjust::tag("coldwave", "task-7"),
        );
        // A server that already says its name.
        refused(
            engine(&["mcp", "--join-file", "/run/joins/1.json", "--who", "x"]),
            McpAdjust::tag("coldwave", "task-7"),
        );
        // A name the engine would not take, or one a command line would read as an option.
        for who in ["", "--mode", "Frost\nfree", " Frost"] {
            let named = McpAdjust { who: Some(who.into()), ..McpAdjust::tag("coldwave", "task-7") };
            refused(servers()[0].clone(), named);
        }
        refused(servers()[0].clone(), McpAdjust { who: Some("x".repeat(65)), ..McpAdjust::tag("coldwave", "task-7") });
        // A mode the engine has not, a tag that is not a word, a file from another folder.
        let mode = McpAdjust { mode: Some("all".into()), ..McpAdjust::tag("coldwave", "task-7") };
        refused(servers()[0].clone(), mode);
        refused(servers()[0].clone(), McpAdjust::tag("coldwave", "task 7; rm -rf"));
        refused(servers()[0].clone(), McpAdjust::tag("coldwave", ""));
        for file in ["/etc/joins/1-plans.json", "1-plans.json", "/run/joins/../1-plans.json"] {
            let away = McpAdjust { join_file: Some(file.into()), ..McpAdjust::tag("coldwave", "task-7") };
            refused(servers()[0].clone(), away);
        }
    }

    /// The server is offered by a link that keeps its name from one run to the next (ide-engine
    /// join_link.rs): the conversation's own file is beside the file the link points at.
    #[cfg(unix)]
    #[test]
    fn a_server_offered_by_a_link_takes_a_file_beside_the_one_it_points_at() {
        let dir = tempfile::tempdir().unwrap();
        let (run, links) = (dir.path().join("run-7"), dir.path().join("links"));
        std::fs::create_dir_all(&run).unwrap();
        std::fs::create_dir_all(&links).unwrap();
        let (plans, link) = (run.join("7-plans.json"), links.join("game.json"));
        std::fs::write(&plans, "{}").unwrap();
        std::os::unix::fs::symlink(&plans, &link).unwrap();
        let own = run.join("7-session-task.json");
        let mut adjusted = [engine(&["mcp", "--join-file", link.to_str().unwrap()])];
        let adjust = McpAdjust { join_file: Some(own.clone()), ..McpAdjust::tag("coldwave", "task-7") };
        apply(&mut adjusted, &[adjust]);
        assert_eq!(adjusted[0]["args"], json!(["mcp", "--join-file", own.to_str().unwrap(), "--tag", "task-7"]));
        // A file beside the link itself is not this run's: refused.
        let mut beside_link = [engine(&["mcp", "--join-file", link.to_str().unwrap()])];
        let away = McpAdjust { join_file: Some(links.join("other.json")), ..McpAdjust::tag("coldwave", "task-7") };
        apply(&mut beside_link, &[away]);
        assert_eq!(beside_link[0]["args"], json!(["mcp", "--join-file", link.to_str().unwrap()]));
    }

    #[test]
    fn an_adjust_naming_no_server_of_the_session_does_nothing() {
        let mut adjusted = servers();
        apply(&mut adjusted, &[McpAdjust::tag("elsewhere", "task-7")]);
        assert_eq!(bytes(&adjusted), bytes(&servers()));
    }
}
