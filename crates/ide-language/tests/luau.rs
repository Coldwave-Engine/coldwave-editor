//! Luau (the language of Coldwave game scripts) is its own language, not Lua.

use ide_language::LanguageRegistry;
use std::path::Path;

#[test]
fn a_luau_file_is_luau_with_no_grammar_and_no_server_and_lua_stays_lua() {
    let registry = LanguageRegistry::load(None).unwrap();
    let luau = registry.detect(Path::new("game/pong.luau"), None);
    assert_eq!(luau.0, "luau");
    let config = registry.get(&luau).unwrap();
    assert_eq!(config.name, "Luau");
    assert_eq!(config.tree_sitter, None, "a Lua grammar reports valid Luau as errors");
    assert!(config.language_servers.is_empty(), "a Lua server is not offered for Luau");
    assert_eq!(config.line_comment.as_deref(), Some("--"));
    // The game view's own mode: Lua's would mark an `if` expression or a type as an error.
    assert_eq!(config.ui_mode.as_deref(), Some("Luau"));

    let lua = registry.detect(Path::new("init.lua"), None);
    assert_eq!(lua.0, "lua");
    let config = registry.get(&lua).unwrap();
    assert_eq!(config.tree_sitter.as_deref(), Some("lua"));
    assert!(!config.extensions.iter().any(|e| e == "luau"));
    assert!(config.language_servers.iter().any(|s| s.name == "lua-language-server"));
}
