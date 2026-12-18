//! A game whose scripts are C#, started through the editor's door. The pin is the engine's
//! release with C# (`coldwave-…-csharp/frost`): it plays it as it plays a Luau game. Named a
//! release without C#, the door plays it with the same engine's release with C# beside it,
//! never refused while that one is there; with neither, the test fails with the pin named.

mod common;
use common::{frost, rectangle_game, skip};
use std::path::Path;

const GAME_CS: &str = "using Coldwave;\n\n[State]\npublic struct Game\n{\n    public int Steps;\n}\n\npublic static class Main\n{\n    public static void Step(float dt, ref Game game)\n    {\n        game.Steps += 1;\n    }\n}\n";

#[test]
fn a_csharp_game_is_played_by_the_same_engine_with_csharp_beside_it() {
    let Some(frost) = frost() else {
        eprintln!("SKIPPED: no `frost` tool found (set FROST_BIN)");
        return;
    };
    let folder = frost.parent().and_then(Path::file_name).and_then(|n| n.to_str()).unwrap_or("");
    let dir = tempfile::tempdir().unwrap();
    let project = csharp_game(dir.path());
    if folder.ends_with("-csharp") {
        // The pin itself plays C#: through the door with no other engine looked for.
        let session = ide_engine::start_game(&frost, &project).unwrap();
        assert_eq!(session.frost, frost);
        assert_eq!(session.info().unwrap().step, 0);
        return;
    }
    let beside =
        frost.parent().and_then(Path::parent).map(|release| release.join(format!("{folder}-csharp")).join("frost"));
    let Some(beside) = beside.filter(|b| b.is_file()) else {
        return skip(format!("{} has no release with C# beside it", frost.display()));
    };
    // The plain engine refuses it, in its words.
    let refused = ide_engine::Session::start(&frost, &project).err().expect("a release without C# refuses a C# game");
    assert!(refused.message.contains("E0482"), "{}", refused.message);
    // Through the door it is played, by the release with C#.
    let session = ide_engine::start_game(&frost, &project).unwrap();
    assert_eq!(std::fs::canonicalize(&session.frost).unwrap(), std::fs::canonicalize(&beside).unwrap());
    assert_eq!(session.info().unwrap().step, 0);
}

/// The rectangle game with its one script in C#, in `dir`; its project file.
fn csharp_game(dir: &Path) -> std::path::PathBuf {
    let project = rectangle_game(dir);
    let text = std::fs::read_to_string(&project).unwrap();
    std::fs::write(&project, text.replace("scripts = [\"demo.luau\"]", "scripts = [\"Game.cs\"]")).unwrap();
    std::fs::write(dir.join("Game.cs"), GAME_CS).unwrap();
    project
}
