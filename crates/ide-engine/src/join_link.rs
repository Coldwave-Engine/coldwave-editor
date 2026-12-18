//! The engine's MCP server is offered to an agent with a join file whose name stays the same
//! from one run of the game to the next, as the engine means it (`frost mcp --join-file`). The
//! editor's own join files are in a folder of each run; the offer names a link that points at
//! this run's file instead, so the server's definition, and the approval a person gave it, hold
//! from one run to the next ("Needs Approval" again).
use crate::join::{Join, mcp_join_args};
use std::path::{Path, PathBuf};

/// The link for `project`'s join file: in a folder for this user alone, by the project's path.
fn link_for(project: &Path) -> PathBuf {
    use std::hash::{Hash, Hasher};
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    project.hash(&mut hasher);
    std::env::temp_dir().join("coldwave-join-links").join(format!("{:016x}.json", hasher.finish()))
}

/// Points `link` at `file`, unless it already does.
#[cfg(unix)]
fn point(link: &Path, file: &Path) -> std::io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    if std::fs::read_link(link).is_ok_and(|now| now == file) {
        return Ok(());
    }
    let dir = link.parent().ok_or_else(|| std::io::Error::other("a link has a folder"))?;
    std::fs::create_dir_all(dir)?;
    std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))?;
    let _ = std::fs::remove_file(link);
    std::os::unix::fs::symlink(file, link)
}

#[cfg(not(unix))]
fn point(_link: &Path, _file: &Path) -> std::io::Result<()> {
    Err(std::io::Error::other("no links here"))
}

/// What the engine's MCP server is offered with for `project`, joined at `join`: the join file
/// by a name that stays the same where the engine writes its own files, else as it was.
pub fn mcp_join_args_kept(project: &Path, join: &Join) -> Vec<String> {
    let mut args = mcp_join_args(join);
    let Some(files) = &join.files else { return args };
    let file = if join.hands { &files.plans } else { &files.session };
    let link = link_for(project);
    if args.len() == 3 && point(&link, file).is_ok() {
        args[2] = link.to_string_lossy().into_owned();
    }
    args
}

#[cfg(all(test, unix))]
mod tests {
    use crate::join::{Join, JoinFiles};

    /// Two runs of a game, each with its own join files: the server is offered the same way, and
    /// its file reads this run's.
    #[test]
    fn the_engines_server_is_offered_the_same_from_one_run_to_the_next() {
        let dir = tempfile::tempdir().unwrap();
        let project = dir.path().join("game.toml");
        let run = |n: u32| {
            let files = JoinFiles {
                session: dir.path().join(format!("{n}-s.json")),
                plans: dir.path().join(format!("{n}-p.json")),
            };
            std::fs::write(&files.plans, format!("{{\"run\": {n}}}")).unwrap();
            Join { address: String::new(), token_file: Default::default(), files: Some(files), hands: true }
        };
        let first = super::mcp_join_args_kept(&project, &run(1));
        let second = super::mcp_join_args_kept(&project, &run(2));
        assert_eq!(first, second);
        assert_eq!(&first[..2], ["mcp", "--join-file"]);
        assert_eq!(std::fs::read_to_string(&first[2]).unwrap(), "{\"run\": 2}");
        // A join with no files of the engine's is offered as it was.
        let old = Join { address: "127.0.0.1:9".into(), token_file: "/t".into(), files: None, hands: false };
        assert_eq!(super::mcp_join_args_kept(&project, &old)[1], "--join");
    }
}
