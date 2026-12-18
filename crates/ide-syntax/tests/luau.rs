//! Valid Luau is not checked against the Lua grammar.

use ide_core::{CancellationToken, LanguageId};
use ide_language::{Syntax, SyntaxCache};
use ide_syntax::{Snapshot, StructureError, StructureService};
use std::sync::Arc;

const SCRIPT: &str = "local a = true\nlocal v = if a then 1 else 2\nlocal x = 0\nx += 1\n";

#[test]
fn luau_has_no_syntax_diagnostics_and_lua_still_has() {
    let service = StructureService::new(Arc::new(SyntaxCache::new(Arc::new(Syntax::new()))));
    let none = CancellationToken::new();
    let snap = |language: &'static LanguageId| Snapshot { doc: None, version: 1, language, text: SCRIPT };

    let luau: &'static LanguageId = Box::leak(Box::new(LanguageId("luau".into())));
    assert!(!service.support(luau).tree, "the editor asks for syntax errors only where a tree exists");
    assert_eq!(service.syntax_errors(&snap(luau), &none), Err(StructureError::Unsupported));

    // The same text as Lua is what used to be reported on game scripts.
    let lua: &'static LanguageId = Box::leak(Box::new(LanguageId("lua".into())));
    assert!(!service.syntax_errors(&snap(lua), &none).unwrap().errors.is_empty());
}
