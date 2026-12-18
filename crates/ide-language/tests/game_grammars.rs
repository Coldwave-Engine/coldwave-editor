//! The installable app's grammars (`game-grammars`, which `pnpm release:build` turns on): only those a
//! game's files are written in, and a file in another language is read with no tree, never refused.
#![cfg(feature = "game-grammars")]

use ide_core::LanguageId;
use ide_language::{Syntax, bundler_aliases};
use std::path::Path;

#[test]
fn only_the_grammars_of_a_games_files_are_bundled() {
    assert_eq!(Syntax::grammar_names().collect::<Vec<_>>(), ["python", "csharp", "json", "toml", "markdown"]);
}

#[test]
fn a_file_in_another_language_is_read_with_no_tree() {
    let syntax = Syntax::new();
    let rust = LanguageId::new("rust");
    assert!(!syntax.supports(&rust));
    assert!(syntax.outline(&rust, "fn main() {}\n").is_empty());
    assert!(syntax.supports(&LanguageId::new("python")));
    assert!(!syntax.outline(&LanguageId::new("python"), "def jump():\n    pass\n").is_empty());
    // A game has no bundler: none is read, and the TypeScript grammar is not there to read one.
    assert!(bundler_aliases("export default { resolve: { alias: { '@': './src' } } }", Path::new("/p")).is_empty());
}
