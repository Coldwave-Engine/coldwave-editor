//! Zero-config Rust code-intelligence engine (`ide-language` + `ide-syntax` Tree-Sitter + compiler JSON bridge),
//! local BM25 + AST-chunk `@codebase` retrieval index, built-in STDIO MCP server (`--mcp-code-intel`),
//! and interactive unified-diff hunk engine.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex, OnceLock, mpsc};
use std::time::{Duration, Instant, UNIX_EPOCH};

use ide_core::{CancellationToken, OutlineItem, Pos, SymbolKind};
use ide_language::{LanguageRegistry, Syntax, SyntaxCache};
use ide_syntax::{Locals, Snapshot, StructureService};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

struct Engine {
    registry: LanguageRegistry,
    syntax: Arc<Syntax>,
    structure: StructureService,
}

fn engine() -> &'static Engine {
    static ENGINE: OnceLock<Engine> = OnceLock::new();
    ENGINE.get_or_init(|| {
        let registry = LanguageRegistry::load(None).unwrap_or_else(|_| LanguageRegistry::from_configs(Vec::new()));
        let syntax = Arc::new(Syntax::with_languages(&registry.all()));
        let cache = Arc::new(SyntaxCache::new(syntax.clone()));
        let structure = StructureService::new(cache);
        Engine { registry, syntax, structure }
    })
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSymbol {
    pub name: String,
    pub qualified_name: String,
    pub kind: String,
    pub glyph: &'static str,
    pub rel_path: String,
    /// 1-based start line.
    pub line: u32,
    /// 1-based end line.
    pub end_line: u32,
    pub detail: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SymbolOccurrence {
    pub rel_path: String,
    /// 1-based line.
    pub line: u32,
    /// 1-based column.
    pub column: u32,
    pub node_kind: String,
    pub qualified: bool,
    pub preview: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileDiagnostic {
    pub rel_path: String,
    /// 1-based line.
    pub line: u32,
    /// 1-based column.
    pub column: u32,
    pub severity: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
    pub source: String,
    pub message: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CallSite {
    pub caller_symbol: String,
    pub rel_path: String,
    pub line: u32,
    pub preview: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CallHierarchyResult {
    pub symbol: String,
    pub definitions: Vec<WorkspaceSymbol>,
    pub incoming_callers: Vec<CallSite>,
    pub outgoing_callees: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenameFileEdit {
    pub rel_path: String,
    pub count: usize,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenameOutcome {
    pub old_name: String,
    pub new_name: String,
    pub applied: bool,
    pub total_replacements: usize,
    pub files: Vec<RenameFileEdit>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CodebaseChunk {
    pub rel_path: String,
    pub symbol: Option<String>,
    pub start_line: u32,
    pub end_line: u32,
    pub score: f64,
    pub snippet: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LspHoverResult {
    pub source: String,
    pub rel_path: String,
    pub line: u32,
    pub column: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub symbol: Option<String>,
    pub hover: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LspReferencesResult {
    pub source: String,
    pub total: usize,
    pub references: Vec<SymbolOccurrence>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LspCodeActionSummary {
    pub index: usize,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    pub is_preferred: bool,
    pub files_touched: Vec<String>,
    pub edit_count: usize,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LspCodeActionsResult {
    pub source: String,
    pub applied: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub applied_title: Option<String>,
    pub modified_files: Vec<String>,
    pub actions: Vec<LspCodeActionSummary>,
}

fn symbol_glyph_and_label(kind: SymbolKind) -> (&'static str, &'static str) {
    match kind {
        SymbolKind::Function | SymbolKind::Method | SymbolKind::Constructor => ("ƒ", "fn"),
        SymbolKind::Class | SymbolKind::Struct => ("◆", "type"),
        SymbolKind::Interface => ("◇", "trait"),
        SymbolKind::Enum => ("≡", "enum"),
        SymbolKind::Module | SymbolKind::Namespace | SymbolKind::Package => ("▣", "mod"),
        SymbolKind::Constant | SymbolKind::EnumMember => ("•", "const"),
        SymbolKind::Field | SymbolKind::Property | SymbolKind::Variable => ("·", "field"),
        _ => ("◦", "sym"),
    }
}

fn safe_workspace_file(project_root: &Path, rel_path: &str, max_bytes: u64) -> Result<(PathBuf, String), String> {
    let clean = rel_path.trim().trim_start_matches("./");
    let rel = Path::new(clean);
    if clean.is_empty() || rel.is_absolute() || rel.components().any(|c| !matches!(c, std::path::Component::Normal(_)))
    {
        return Err(format!("Refusing path outside workspace: {rel_path}"));
    }
    let full = project_root.join(rel);
    let meta = fs::symlink_metadata(&full).map_err(|_| format!("File not found: {clean}"))?;
    if meta.file_type().is_symlink() || !meta.is_file() {
        return Err(format!("Not a regular file: {clean}"));
    }
    if meta.len() > max_bytes {
        return Err(format!("File exceeds analysis limit ({} bytes): {clean}", meta.len()));
    }
    let text = fs::read_to_string(&full).map_err(|_| format!("File is not valid UTF-8: {clean}"))?;
    Ok((full, text))
}

fn flatten_outline(items: &[OutlineItem], rel_path: &str, container: Option<&str>, out: &mut Vec<WorkspaceSymbol>) {
    for item in items {
        let (glyph, kind_lbl) = symbol_glyph_and_label(item.kind);
        let qualified = match container {
            Some(parent) => format!("{parent}::{}", item.name),
            None => item.name.clone(),
        };
        out.push(WorkspaceSymbol {
            name: item.name.clone(),
            qualified_name: qualified.clone(),
            kind: kind_lbl.to_owned(),
            glyph,
            rel_path: rel_path.to_owned(),
            line: item.selection_range.start.line + 1,
            end_line: item.range.end.line + 1,
            detail: item.detail.clone(),
        });
        if !item.children.is_empty() {
            flatten_outline(&item.children, rel_path, Some(&qualified), out);
        }
    }
}

/// Extracts nested Tree-Sitter AST symbols from pre-loaded source text without re-reading disk.
pub fn file_outline_from_source(full_path: &Path, rel_path: &str, text: &str) -> Vec<WorkspaceSymbol> {
    if text.is_empty() {
        return Vec::new();
    }
    let clean = rel_path.trim().trim_start_matches("./");
    let eng = engine();
    let lang = eng.registry.detect(full_path, text.lines().next());
    let items = eng.syntax.outline(&lang, text);
    let mut out = Vec::new();
    flatten_outline(&items, clean, None, &mut out);
    out
}

/// Extracts nested Tree-Sitter AST symbols from a single workspace file.
pub fn file_outline(project_root: &Path, rel_path: &str) -> Result<Vec<WorkspaceSymbol>, String> {
    let clean = rel_path.trim().trim_start_matches("./");
    let (full, text) = safe_workspace_file(project_root, clean, 1024 * 1024)?;
    Ok(file_outline_from_source(&full, clean, &text))
}

/// Searches AST symbols across workspace files, ranked by exact > prefix > substring.
pub fn workspace_symbols(project_root: &Path, query: &str, limit: usize) -> Vec<WorkspaceSymbol> {
    let eng = engine();
    let files = crate::app::collect_project_files(project_root, 500);
    let needle = query.trim().to_ascii_lowercase();
    let mut scored: Vec<(u8, WorkspaceSymbol)> = Vec::new();

    for rel in files {
        let Ok((full, text)) = safe_workspace_file(project_root, &rel, 512 * 1024) else { continue };
        let lang = eng.registry.detect(&full, text.lines().next());
        let items = eng.syntax.outline(&lang, &text);
        if items.is_empty() {
            continue;
        }
        let mut symbols = Vec::new();
        flatten_outline(&items, &rel, None, &mut symbols);
        for sym in symbols {
            if needle.is_empty() {
                scored.push((3, sym));
                continue;
            }
            let lower_name = sym.name.to_ascii_lowercase();
            let lower_qual = sym.qualified_name.to_ascii_lowercase();
            let rank = if lower_name == needle {
                0
            } else if lower_name.starts_with(&needle) {
                1
            } else if lower_name.contains(&needle) || lower_qual.contains(&needle) {
                2
            } else {
                continue;
            };
            scored.push((rank, sym));
        }
        if needle.is_empty() && scored.len() >= limit {
            break;
        }
    }

    scored.sort_by(|a, b| {
        a.0.cmp(&b.0)
            .then_with(|| a.1.name.len().cmp(&b.1.name.len()))
            .then_with(|| a.1.rel_path.cmp(&b.1.rel_path))
            .then_with(|| a.1.line.cmp(&b.1.line))
    });
    scored.into_iter().take(limit.max(1)).map(|(_, sym)| sym).collect()
}

/// Scope-aware Go-to-Definition: resolves shadowing-safe `locals.scm` bindings when `(path, line, column)`
/// is provided, falling back to exact cross-workspace AST symbol definitions.
pub fn goto_definition(
    project_root: &Path,
    rel_path: Option<&str>,
    line: Option<u32>,
    column: Option<u32>,
    symbol: Option<&str>,
) -> Vec<WorkspaceSymbol> {
    let eng = engine();
    let cancel = CancellationToken::new();
    let mut target_name = symbol.map(str::trim).filter(|s| !s.is_empty()).map(str::to_owned);
    let mut origin_dir = String::new();

    if let (Some(rel), Some(ln), Some(col)) = (rel_path, line, column) {
        let clean = rel.trim().trim_start_matches("./");
        origin_dir = clean.rsplit_once('/').map(|(d, _)| d.to_owned()).unwrap_or_default();
        if let Some(lsp_defs) = lsp_goto_definition_exact(project_root, clean, ln, col)
            && !lsp_defs.is_empty()
        {
            return lsp_defs;
        }
        if let Ok((full, text)) = safe_workspace_file(project_root, clean, 512 * 1024) {
            let lang = eng.registry.detect(&full, text.lines().next());
            let snap = Snapshot::text(&lang, &text);
            let pos = Pos { line: ln.saturating_sub(1), col: col.saturating_sub(1) };
            if let Ok(locals) = eng.structure.locals(&snap, pos, &cancel) {
                match locals {
                    Locals::Local { symbol: loc } => {
                        return vec![WorkspaceSymbol {
                            name: loc.name.clone(),
                            qualified_name: loc.name,
                            kind: "local".into(),
                            glyph: "·",
                            rel_path: clean.to_owned(),
                            line: loc.definition.start.line + 1,
                            end_line: loc.definition.end.line + 1,
                            detail: Some(format!("{:?}", loc.kind)),
                        }];
                    }
                    Locals::NotLocal { name, .. } if target_name.is_none() => {
                        target_name = Some(name);
                    }
                    _ => {}
                }
            }
        }
    }

    let Some(name) = target_name else {
        return Vec::new();
    };
    let mut defs: Vec<WorkspaceSymbol> =
        workspace_symbols(project_root, &name, 50).into_iter().filter(|s| s.name == name).collect();
    defs.sort_by(|a, b| {
        let a_same_file = rel_path.is_some_and(|p| p.trim_start_matches("./") == a.rel_path);
        let b_same_file = rel_path.is_some_and(|p| p.trim_start_matches("./") == b.rel_path);
        let a_same_dir = !origin_dir.is_empty() && a.rel_path.starts_with(&origin_dir);
        let b_same_dir = !origin_dir.is_empty() && b.rel_path.starts_with(&origin_dir);
        b_same_file
            .cmp(&a_same_file)
            .then_with(|| b_same_dir.cmp(&a_same_dir))
            .then_with(|| a.rel_path.cmp(&b.rel_path))
            .then_with(|| a.line.cmp(&b.line))
    });
    defs
}

/// Computes incoming callers (enclosing functions/methods around AST call sites) and outgoing callees
/// invoked inside `symbol_name`'s definition body.
pub fn call_hierarchy(project_root: &Path, symbol_name: &str, limit: usize) -> CallHierarchyResult {
    let clean_sym = symbol_name.trim();
    let definitions: Vec<WorkspaceSymbol> =
        workspace_symbols(project_root, clean_sym, 20).into_iter().filter(|s| s.name == clean_sym).collect();
    let occurrences = find_identifier_occurrences(project_root, clean_sym, limit.saturating_mul(2).max(40));

    let mut outlines_cache: HashMap<String, Vec<WorkspaceSymbol>> = HashMap::new();
    let mut incoming_callers = Vec::new();

    for occ in occurrences {
        if definitions.iter().any(|d| d.rel_path == occ.rel_path && d.line == occ.line) {
            continue;
        }
        let file_syms = outlines_cache
            .entry(occ.rel_path.clone())
            .or_insert_with(|| file_outline(project_root, &occ.rel_path).unwrap_or_default());
        let enclosing = file_syms
            .iter()
            .filter(|s| s.line <= occ.line && occ.line <= s.end_line)
            .min_by_key(|s| s.end_line.saturating_sub(s.line))
            .map(|s| s.qualified_name.clone())
            .unwrap_or_else(|| "<top-level>".into());
        incoming_callers.push(CallSite {
            caller_symbol: enclosing,
            rel_path: occ.rel_path,
            line: occ.line,
            preview: occ.preview,
        });
        if incoming_callers.len() >= limit {
            break;
        }
    }

    let mut outgoing_callees = BTreeSetLike::new();
    if let Some(def) = definitions.first()
        && let Ok((_full, text)) = safe_workspace_file(project_root, &def.rel_path, 512 * 1024)
    {
        let start = def.line.saturating_sub(1) as usize;
        let end = (def.end_line as usize).min(text.lines().count());
        for line in text.lines().skip(start).take(end.saturating_sub(start).max(1)) {
            for callee in extract_call_identifiers(line) {
                if callee != clean_sym && !is_common_keyword(&callee) {
                    outgoing_callees.insert(callee);
                }
            }
        }
    }

    CallHierarchyResult {
        symbol: clean_sym.to_owned(),
        definitions,
        incoming_callers,
        outgoing_callees: outgoing_callees.into_vec(40),
    }
}

struct BTreeSetLike(std::collections::BTreeSet<String>);
impl BTreeSetLike {
    fn new() -> Self {
        Self(std::collections::BTreeSet::new())
    }
    fn insert(&mut self, val: String) {
        self.0.insert(val);
    }
    fn into_vec(self, max: usize) -> Vec<String> {
        self.0.into_iter().take(max).collect()
    }
}

fn extract_call_identifiers(line: &str) -> Vec<String> {
    let bytes = line.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i].is_ascii_alphabetic() || bytes[i] == b'_' {
            let start = i;
            i += 1;
            while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
                i += 1;
            }
            let mut j = i;
            while j < bytes.len() && bytes[j] == b' ' {
                j += 1;
            }
            if j < bytes.len() && bytes[j] == b'(' {
                out.push(line[start..i].to_owned());
            }
        } else {
            i += 1;
        }
    }
    out
}

fn is_common_keyword(s: &str) -> bool {
    matches!(
        s,
        "if" | "for"
            | "while"
            | "match"
            | "switch"
            | "catch"
            | "return"
            | "fn"
            | "def"
            | "function"
            | "Some"
            | "Ok"
            | "Err"
    )
}

/// AST-safe workspace symbol rename (`apply == false` previews affected files and replacement counts;
/// `apply == true` rewrites only real AST identifier tokens, skipping comments and string literals).
pub fn rename_symbol(
    project_root: &Path,
    old_name: &str,
    new_name: &str,
    apply: bool,
) -> Result<RenameOutcome, String> {
    let old = old_name.trim();
    let new = new_name.trim();
    if old.is_empty() || new.is_empty() {
        return Err("Both `oldName` and `newName` must be non-empty identifiers.".into());
    }
    if old == new {
        return Err("`oldName` and `newName` are identical.".into());
    }
    let mut chars = new.chars();
    if !chars.next().is_some_and(|c| c.is_alphabetic() || c == '_') || !chars.all(|c| c.is_alphanumeric() || c == '_') {
        return Err(format!("`{new}` is not a valid identifier."));
    }

    let eng = engine();
    let cancel = CancellationToken::new();
    let files = crate::app::collect_project_files(project_root, 500);
    let mut edits = Vec::new();
    let mut total_replacements = 0usize;

    for rel in files {
        let Ok((full, text)) = safe_workspace_file(project_root, &rel, 512 * 1024) else { continue };
        if !text.contains(old) {
            continue;
        }
        let lang = eng.registry.detect(&full, text.lines().next());
        let snap = Snapshot::text(&lang, &text);
        let Ok(mut hits) = eng.structure.identifiers_named(&snap, old, &cancel) else { continue };
        if hits.is_empty() {
            continue;
        }
        let line_starts = compute_line_byte_offsets(&text);
        hits.sort_by(|a, b| {
            b.range.start.line.cmp(&a.range.start.line).then_with(|| b.range.start.col.cmp(&a.range.start.col))
        });

        let mut rewritten = text.clone();
        let mut file_count = 0usize;
        for hit in &hits {
            if let (Some(start_b), Some(end_b)) = (
                pos_to_byte_offset(&text, &line_starts, hit.range.start),
                pos_to_byte_offset(&text, &line_starts, hit.range.end),
            ) && start_b < end_b
                && rewritten.get(start_b..end_b) == Some(old)
            {
                rewritten.replace_range(start_b..end_b, new);
                file_count += 1;
            }
        }
        if file_count > 0 {
            if apply {
                fs::write(&full, rewritten).map_err(|e| format!("Failed writing {rel}: {e}"))?;
            }
            total_replacements += file_count;
            edits.push(RenameFileEdit { rel_path: rel, count: file_count });
        }
    }

    Ok(RenameOutcome {
        old_name: old.to_owned(),
        new_name: new.to_owned(),
        applied: apply,
        total_replacements,
        files: edits,
    })
}

fn compute_line_byte_offsets(text: &str) -> Vec<usize> {
    let mut starts = vec![0usize];
    for (idx, b) in text.bytes().enumerate() {
        if b == b'\n' {
            starts.push(idx + 1);
        }
    }
    starts
}

fn pos_to_byte_offset(text: &str, line_starts: &[usize], pos: Pos) -> Option<usize> {
    let line_start = *line_starts.get(pos.line as usize)?;
    let rest = text.get(line_start..)?;
    let mut utf16_seen = 0u32;
    for (byte_off, ch) in rest.char_indices() {
        if utf16_seen == pos.col {
            return Some(line_start + byte_off);
        }
        if ch == '\n' {
            break;
        }
        utf16_seen += ch.len_utf16() as u32;
    }
    if utf16_seen == pos.col { Some(line_start + rest.len()) } else { None }
}

/// Finds comment-and-string-aware AST identifier occurrences across workspace files.
pub fn find_identifier_occurrences(project_root: &Path, name: &str, limit: usize) -> Vec<SymbolOccurrence> {
    let ident = name.trim();
    if ident.is_empty() {
        return Vec::new();
    }
    let eng = engine();
    let cancel = CancellationToken::new();
    let files = crate::app::collect_project_files(project_root, 500);
    let mut out = Vec::new();

    for rel in files {
        if out.len() >= limit {
            break;
        }
        let Ok((full, text)) = safe_workspace_file(project_root, &rel, 512 * 1024) else { continue };
        if !text.contains(ident) {
            continue;
        }
        let lang = eng.registry.detect(&full, text.lines().next());
        let snap = Snapshot::text(&lang, &text);
        let Ok(hits) = eng.structure.identifiers_named(&snap, ident, &cancel) else { continue };
        if hits.is_empty() {
            continue;
        }
        let lines: Vec<&str> = text.lines().collect();
        for hit in hits {
            let line_idx = hit.range.start.line as usize;
            let preview =
                lines.get(line_idx).map(|l| l.trim().chars().take(120).collect::<String>()).unwrap_or_default();
            out.push(SymbolOccurrence {
                rel_path: rel.clone(),
                line: hit.range.start.line + 1,
                column: hit.range.start.col + 1,
                node_kind: hit.kind,
                qualified: hit.qualified,
                preview,
            });
            if out.len() >= limit {
                break;
            }
        }
    }
    out
}

/// Runs Tree-Sitter `syntax_errors` over specified files (or `git status` modified files when empty).
pub fn syntax_diagnostics(project_root: &Path, paths: Option<&[String]>, limit: usize) -> Vec<FileDiagnostic> {
    let eng = engine();
    let cancel = CancellationToken::new();
    let targets: Vec<String> = match paths.filter(|p| !p.is_empty()) {
        Some(explicit) => explicit.to_vec(),
        None => {
            let dirty = git_modified_rel_paths(project_root);
            if dirty.is_empty() { crate::app::collect_project_files(project_root, 120) } else { dirty }
        }
    };

    let mut diags = Vec::new();
    for rel in targets {
        if diags.len() >= limit {
            break;
        }
        let Ok((full, text)) = safe_workspace_file(project_root, &rel, 512 * 1024) else { continue };
        let lang = eng.registry.detect(&full, text.lines().next());
        let snap = Snapshot::text(&lang, &text);
        let Ok(errs) = eng.structure.syntax_errors(&snap, &cancel) else { continue };
        for err in errs.errors {
            diags.push(FileDiagnostic {
                rel_path: rel.clone(),
                line: err.range.start.line + 1,
                column: err.range.start.col + 1,
                severity: "error".into(),
                code: None,
                source: "tree-sitter".into(),
                message: err.message,
            });
            if diags.len() >= limit {
                break;
            }
        }
    }
    diags
}

/// Runs semantic / compiler type-checker diagnostics (`cargo check --message-format=json`, `tsc --noEmit`,
/// `go vet`) with bounded timeout, merging any Tree-Sitter syntax errors when no compiler is available.
pub fn type_diagnostics(project_root: &Path, limit: usize) -> Vec<FileDiagnostic> {
    let mut diags = Vec::new();

    if project_root.join("Cargo.toml").is_file()
        && let Some(stdout) = run_bounded_checker(
            project_root,
            "cargo",
            &["check", "--message-format=json", "--quiet"],
            Duration::from_secs(25),
        )
    {
        for line in stdout.lines() {
            let Ok(val) = serde_json::from_str::<Value>(line) else { continue };
            if val.get("reason").and_then(Value::as_str) != Some("compiler-message") {
                continue;
            }
            let Some(msg_obj) = val.get("message") else { continue };
            let level = msg_obj.get("level").and_then(Value::as_str).unwrap_or("error");
            if !matches!(level, "error" | "warning") {
                continue;
            }
            let Some(spans) = msg_obj.get("spans").and_then(Value::as_array) else { continue };
            let primary = spans
                .iter()
                .find(|s| s.get("is_primary").and_then(Value::as_bool) == Some(true))
                .or_else(|| spans.first());
            let Some(span) = primary else { continue };
            let file_name = span.get("file_name").and_then(Value::as_str).unwrap_or_default().to_owned();
            let line_num = span.get("line_start").and_then(Value::as_u64).unwrap_or(1) as u32;
            let col_num = span.get("column_start").and_then(Value::as_u64).unwrap_or(1) as u32;
            let code = msg_obj.pointer("/code/code").and_then(Value::as_str).map(str::to_owned);
            let text = msg_obj.get("message").and_then(Value::as_str).unwrap_or("compiler diagnostic").to_owned();
            diags.push(FileDiagnostic {
                rel_path: file_name,
                line: line_num,
                column: col_num,
                severity: level.to_owned(),
                code,
                source: "rustc".into(),
                message: text,
            });
            if diags.len() >= limit {
                return diags;
            }
        }
        return diags;
    }

    if project_root.join("tsconfig.json").is_file()
        && let Some(stdout) = run_bounded_checker(
            project_root,
            "npx",
            &["--no-install", "tsc", "--noEmit", "--pretty", "false"],
            Duration::from_secs(20),
        )
    {
        for line in stdout.lines() {
            // Format: `src/App.tsx(14,5): error TS2322: Type 'number' is not assignable...`
            if let Some((loc, rest)) = line.split_once("): ")
                && let Some((file_part, coords)) = loc.rsplit_once('(')
                && let Some((ln_s, col_s)) = coords.split_once(',')
                && let (Ok(ln), Ok(col)) = (ln_s.parse::<u32>(), col_s.parse::<u32>())
            {
                let (sev_code, message) = rest.split_once(": ").unwrap_or(("error", rest));
                let mut parts = sev_code.split_whitespace();
                let sev = parts.next().unwrap_or("error").to_owned();
                let code = parts.next().map(str::to_owned);
                diags.push(FileDiagnostic {
                    rel_path: file_part.trim().to_owned(),
                    line: ln,
                    column: col,
                    severity: sev,
                    code,
                    source: "tsc".into(),
                    message: message.trim().to_owned(),
                });
                if diags.len() >= limit {
                    return diags;
                }
            }
        }
        if !diags.is_empty() {
            return diags;
        }
    }

    syntax_diagnostics(project_root, None, limit)
}

fn run_bounded_checker(cwd: &Path, program: &str, args: &[&str], timeout: Duration) -> Option<String> {
    let mut cmd = Command::new(program);
    cmd.args(args).current_dir(cwd).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    ide_core::process::own_group(&mut cmd);
    let mut child = cmd.spawn().ok()?;
    let stdout_pipe = child.stdout.take()?;
    let stderr_pipe = child.stderr.take()?;
    let out_handle = std::thread::spawn(move || {
        use std::io::Read;
        let mut buf = Vec::new();
        let _ = stdout_pipe.take(2 * 1024 * 1024).read_to_end(&mut buf);
        String::from_utf8_lossy(&buf).into_owned()
    });
    let err_handle = std::thread::spawn(move || {
        use std::io::Read;
        let mut buf = Vec::new();
        let _ = stderr_pipe.take(512 * 1024).read_to_end(&mut buf);
        String::from_utf8_lossy(&buf).into_owned()
    });
    let deadline = Instant::now() + timeout;
    loop {
        if let Ok(Some(_)) = child.try_wait() {
            break;
        }
        if Instant::now() >= deadline {
            #[cfg(unix)]
            ide_core::process::kill_tree_of(child.id());
            let _ = child.kill();
            let _ = child.wait();
            return None;
        }
        std::thread::sleep(Duration::from_millis(25));
    }
    let out = out_handle.join().unwrap_or_default();
    let err = err_handle.join().unwrap_or_default();
    if out.trim().is_empty() { Some(err) } else { Some(out) }
}

// ── Local Semantic Codebase Retrieval (`@codebase` & `semantic_search` BM25 + AST Index) ──

#[derive(Clone, Serialize, Deserialize)]
struct CachedFileChunks {
    mtime_secs: u64,
    size: u64,
    chunks: Vec<IndexedChunk>,
}

#[derive(Clone, Serialize, Deserialize)]
struct IndexedChunk {
    rel_path: String,
    symbol: Option<String>,
    start_line: u32,
    end_line: u32,
    snippet: String,
    tokens: Vec<String>,
    symbol_tokens: Vec<String>,
}

/// Tokenizes text into normalized lowercase terms, splitting `camelCase`, `PascalCase`, and `snake_case`
/// identifiers so conceptual queries (`"jwt token validator"`) match `TokenValidator::verify_jwt`!
pub fn tokenize_code_terms(text: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut current = String::new();

    let flush_word = |word: &str, out: &mut Vec<String>| {
        if word.len() < 2 {
            return;
        }
        let lower = word.to_ascii_lowercase();
        if !is_stop_word(&lower) {
            out.push(lower);
        }
        // Split camelCase / PascalCase into subwords
        let mut sub = String::new();
        let chars: Vec<char> = word.chars().collect();
        for (idx, &ch) in chars.iter().enumerate() {
            if idx > 0 && ch.is_ascii_uppercase() {
                let prev_lower = chars[idx - 1].is_ascii_lowercase();
                let next_lower = chars.get(idx + 1).is_some_and(|n| n.is_ascii_lowercase());
                if (prev_lower || next_lower) && sub.len() >= 2 {
                    let s_low = sub.to_ascii_lowercase();
                    if !is_stop_word(&s_low) {
                        out.push(s_low);
                    }
                    sub.clear();
                }
            }
            sub.push(ch);
        }
        if sub.len() >= 2 && sub.len() < word.len() {
            let s_low = sub.to_ascii_lowercase();
            if !is_stop_word(&s_low) {
                out.push(s_low);
            }
        }
    };

    for ch in text.chars() {
        if ch.is_ascii_alphanumeric() {
            current.push(ch);
        } else if !current.is_empty() {
            flush_word(&current, &mut tokens);
            current.clear();
        }
    }
    if !current.is_empty() {
        flush_word(&current, &mut tokens);
    }
    tokens
}

fn is_stop_word(w: &str) -> bool {
    matches!(
        w,
        "the"
            | "and"
            | "for"
            | "with"
            | "from"
            | "this"
            | "that"
            | "let"
            | "pub"
            | "mut"
            | "use"
            | "const"
            | "var"
            | "return"
            | "self"
            | "true"
            | "false"
            | "none"
            | "some"
            | "into"
            | "impl"
    )
}

fn chunk_workspace_file(eng: &Engine, rel_path: &str, full: &Path, text: &str) -> Vec<IndexedChunk> {
    let lines: Vec<&str> = text.lines().collect();
    if lines.is_empty() {
        return Vec::new();
    }
    let lang = eng.registry.detect(full, lines.first().copied());
    let outline = eng.syntax.outline(&lang, text);
    let mut sym_list = Vec::new();
    flatten_outline(&outline, rel_path, None, &mut sym_list);

    let mut chunks = Vec::new();
    let top_syms: Vec<&WorkspaceSymbol> =
        sym_list.iter().filter(|s| s.end_line >= s.line && (s.end_line - s.line) <= 120).collect();

    if !top_syms.is_empty() {
        for sym in top_syms.into_iter().take(40) {
            let s_idx = sym.line.saturating_sub(1) as usize;
            let e_idx = (sym.end_line as usize).min(lines.len());
            if s_idx >= e_idx {
                continue;
            }
            let snippet_lines = &lines[s_idx..e_idx.min(s_idx + 45)];
            let snippet = snippet_lines.join("\n");
            let mut sym_toks = tokenize_code_terms(&sym.qualified_name);
            sym_toks.extend(tokenize_code_terms(rel_path));
            let tokens = tokenize_code_terms(&snippet);
            chunks.push(IndexedChunk {
                rel_path: rel_path.to_owned(),
                symbol: Some(sym.qualified_name.clone()),
                start_line: sym.line,
                end_line: sym.end_line.min(sym.line + 44),
                snippet,
                tokens,
                symbol_tokens: sym_toks,
            });
        }
        return chunks;
    }

    // Sliding 40-line window for Markdown, config, or script files without AST outlines
    let mut start = 0usize;
    while start < lines.len() && chunks.len() < 25 {
        let end = (start + 40).min(lines.len());
        let snippet = lines[start..end].join("\n");
        let tokens = tokenize_code_terms(&snippet);
        let sym_toks = tokenize_code_terms(rel_path);
        chunks.push(IndexedChunk {
            rel_path: rel_path.to_owned(),
            symbol: None,
            start_line: (start + 1) as u32,
            end_line: end as u32,
            snippet,
            tokens,
            symbol_tokens: sym_toks,
        });
        if end == lines.len() {
            break;
        }
        start += 30;
    }
    chunks
}

/// Runs incremental Okapi BM25 + camelCase/snake_case subword + AST-symbol-boosted retrieval over
/// the workspace, persisting the chunk cache to `<state_dir>/codebase-index.json` (`0600`) when supplied.
pub fn semantic_search(project_root: &Path, state_dir: Option<&Path>, query: &str, limit: usize) -> Vec<CodebaseChunk> {
    let q_terms = tokenize_code_terms(query);
    if q_terms.is_empty() {
        return Vec::new();
    }
    let cache_path = state_dir.map(|d| d.join("codebase-index.json"));
    let mut cache: BTreeMap<String, CachedFileChunks> = cache_path
        .as_ref()
        .and_then(|p| {
            fs::symlink_metadata(p)
                .ok()
                .filter(|m| m.is_file() && !m.file_type().is_symlink())
                .and_then(|_| fs::read_to_string(p).ok())
        })
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();

    let eng = engine();
    let files = crate::app::collect_project_files(project_root, 400);
    let mut dirty = false;
    let mut all_chunks: Vec<IndexedChunk> = Vec::new();
    let mut seen_files = HashSet::new();

    for rel in files {
        let full = project_root.join(&rel);
        let Ok(meta) = fs::symlink_metadata(&full) else { continue };
        if meta.file_type().is_symlink() || !meta.is_file() || meta.len() > 384 * 1024 {
            continue;
        }
        let mtime_secs =
            meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0);
        let size = meta.len();
        seen_files.insert(rel.clone());

        if let Some(existing) = cache.get(&rel)
            && existing.mtime_secs == mtime_secs
            && existing.size == size
        {
            all_chunks.extend(existing.chunks.iter().cloned());
            continue;
        }
        let Ok(text) = fs::read_to_string(&full) else { continue };
        let built = chunk_workspace_file(eng, &rel, &full, &text);
        all_chunks.extend(built.iter().cloned());
        cache.insert(rel, CachedFileChunks { mtime_secs, size, chunks: built });
        dirty = true;
    }

    let before_len = cache.len();
    cache.retain(|k, _| seen_files.contains(k));
    if cache.len() != before_len {
        dirty = true;
    }
    if dirty
        && let Some(ref path) = cache_path
        && let Ok(bytes) = serde_json::to_vec(&cache)
    {
        let _ = write_private_cache(path, &bytes);
    }

    if all_chunks.is_empty() {
        return Vec::new();
    }

    // Okapi BM25 (`k1 = 1.5`, `b = 0.75`) + AST symbol/path 2.5x boost
    let n_docs = all_chunks.len() as f64;
    let avg_dl = (all_chunks.iter().map(|c| c.tokens.len()).sum::<usize>() as f64 / n_docs).max(1.0);
    let unique_q: Vec<String> = {
        let mut s = HashSet::new();
        q_terms.into_iter().filter(|t| s.insert(t.clone())).collect()
    };

    let mut df: HashMap<&str, usize> = HashMap::new();
    for term in &unique_q {
        let count = all_chunks
            .iter()
            .filter(|c| c.tokens.iter().any(|t| t == term) || c.symbol_tokens.iter().any(|t| t == term))
            .count();
        df.insert(term.as_str(), count);
    }

    let raw_lower = query.trim().to_ascii_lowercase();
    let mut scored: Vec<CodebaseChunk> = Vec::new();

    for chunk in all_chunks {
        let dl = chunk.tokens.len().max(1) as f64;
        let mut score = 0.0f64;
        for term in &unique_q {
            let doc_freq = *df.get(term.as_str()).unwrap_or(&0) as f64;
            if doc_freq == 0.0 {
                continue;
            }
            let idf = ((n_docs - doc_freq + 0.5) / (doc_freq + 0.5) + 1.0).ln();
            let body_tf = chunk.tokens.iter().filter(|t| *t == term).count() as f64;
            let sym_tf = chunk.symbol_tokens.iter().filter(|t| *t == term).count() as f64;
            let tf = body_tf + sym_tf * 2.5;
            if tf > 0.0 {
                let k1 = 1.5;
                let b = 0.75;
                score += idf * ((tf * (k1 + 1.0)) / (tf + k1 * (1.0 - b + b * (dl / avg_dl))));
            }
        }
        if raw_lower.len() >= 4 && chunk.snippet.to_ascii_lowercase().contains(&raw_lower) {
            score += 2.0;
        }
        if score > 0.05 {
            scored.push(CodebaseChunk {
                rel_path: chunk.rel_path,
                symbol: chunk.symbol,
                start_line: chunk.start_line,
                end_line: chunk.end_line,
                score: (score * 100.0).round() / 100.0,
                snippet: chunk.snippet,
            });
        }
    }

    scored.sort_by(|a, b| b.score.total_cmp(&a.score).then_with(|| a.rel_path.cmp(&b.rel_path)));
    // Deduplicate overlapping chunks in the same file
    let mut deduped: Vec<CodebaseChunk> = Vec::new();
    for item in scored {
        let overlaps = deduped
            .iter()
            .any(|d| d.rel_path == item.rel_path && item.start_line <= d.end_line && item.end_line >= d.start_line);
        if !overlaps {
            deduped.push(item);
            if deduped.len() >= limit.max(1) {
                break;
            }
        }
    }
    deduped
}

/// Formats top `@codebase` retrieved chunks into a bounded `<codebase_context>` block for prompt expansion.
pub fn format_codebase_context(project_root: &Path, state_dir: Option<&Path>, query: &str, limit: usize) -> String {
    let clean_q = query.replace("@codebase", " ");
    let hits = semantic_search(project_root, state_dir, &clean_q, limit);
    if hits.is_empty() {
        return String::new();
    }
    let mut out = String::from("<codebase_context>\n");
    let mut budget = 6500usize;
    for hit in hits {
        let sym_note = hit.symbol.as_deref().map_or_else(String::new, |s| format!(" symbol=\"{s}\""));
        let block = format!(
            "<chunk path=\"{}\" lines=\"{}-{}\"{sym_note} score=\"{:.2}\">\n{}\n</chunk>\n",
            hit.rel_path, hit.start_line, hit.end_line, hit.score, hit.snippet
        );
        if block.len() > budget && budget < 6500 {
            break;
        }
        budget = budget.saturating_sub(block.len());
        out.push_str(&block);
        if budget < 256 {
            break;
        }
    }
    out.push_str("</codebase_context>");
    out
}

fn write_private_cache(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let Some(parent) = path.parent() else { return Ok(()) };
    fs::create_dir_all(parent)?;
    let mut tmp = tempfile::NamedTempFile::new_in(parent)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = tmp.as_file().set_permissions(fs::Permissions::from_mode(0o600));
    }
    tmp.write_all(bytes)?;
    let _ = tmp.persist(path);
    Ok(())
}

fn git_modified_rel_paths(project_root: &Path) -> Vec<String> {
    let Ok(out) = Command::new("git")
        .args(["status", "--porcelain=v1", "-z", "-uall"])
        .current_dir(project_root)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
    else {
        return Vec::new();
    };
    if !out.status.success() {
        return Vec::new();
    }
    out.stdout
        .split(|&b| b == 0)
        .filter_map(|entry| {
            if entry.len() < 4 {
                return None;
            }
            std::str::from_utf8(&entry[3..]).ok().map(str::to_owned)
        })
        .take(200)
        .collect()
}

// ── Interactive Unified Diff Hunk Engine (`/diff` & `/changes` per-hunk apply/revert) ──

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DiffHunk {
    pub rel_path: String,
    pub header: String,
    pub old_start: u32,
    pub new_start: u32,
    pub new_count: u32,
    pub added: usize,
    pub removed: usize,
    /// 0-based line index of the `@@` header inside `diff_text`.
    pub start_line: usize,
    /// 0-based inclusive end line index inside `diff_text`.
    pub end_line: usize,
    pub body_lines: Vec<String>,
    /// Standalone unified patch (file header + single `@@` hunk) suitable for `git apply`.
    pub patch_text: String,
}

fn parse_hunk_coords(header: &str) -> (u32, u32, u32) {
    let Some(rest) = header.strip_prefix("@@ ") else { return (1, 1, 1) };
    let Some((coords, _)) = rest.split_once(" @@") else { return (1, 1, 1) };
    let mut parts = coords.split_whitespace();
    let old_part = parts.next().unwrap_or("-1");
    let new_part = parts.next().unwrap_or("+1");
    let old_start = old_part.trim_start_matches('-').split(',').next().and_then(|n| n.parse::<u32>().ok()).unwrap_or(1);
    let mut new_nums = new_part.trim_start_matches('+').split(',');
    let new_start = new_nums.next().and_then(|n| n.parse::<u32>().ok()).unwrap_or(1);
    let new_count = new_nums.next().and_then(|n| n.parse::<u32>().ok()).unwrap_or(1);
    (old_start, new_start, new_count)
}

/// Parses a unified `git diff` into individually addressable, `git apply`-ready hunks.
pub fn parse_unified_diff_hunks(diff_text: &str) -> Vec<DiffHunk> {
    let mut hunks = Vec::new();
    let mut file_header_lines: Vec<&str> = Vec::new();
    let mut current_rel_path = String::new();
    let mut current_hunk_header: Option<(&str, usize)> = None;
    let mut current_body: Vec<&str> = Vec::new();

    let flush_hunk =
        |rel_path: &str, f_hdr: &[&str], h_hdr: Option<(&str, usize)>, body: &[&str], out: &mut Vec<DiffHunk>| {
            let Some((hdr, start_line)) = h_hdr else { return };
            if rel_path.is_empty() || f_hdr.is_empty() {
                return;
            }
            let (old_start, new_start, new_count) = parse_hunk_coords(hdr);
            let added = body.iter().filter(|l| l.starts_with('+')).count();
            let removed = body.iter().filter(|l| l.starts_with('-')).count();
            let mut patch = String::new();
            for line in f_hdr {
                patch.push_str(line);
                patch.push('\n');
            }
            patch.push_str(hdr);
            patch.push('\n');
            for line in body {
                patch.push_str(line);
                patch.push('\n');
            }
            out.push(DiffHunk {
                rel_path: rel_path.to_owned(),
                header: hdr.to_owned(),
                old_start,
                new_start,
                new_count,
                added,
                removed,
                start_line,
                end_line: start_line + body.len(),
                body_lines: body.iter().map(|s| (*s).to_owned()).collect(),
                patch_text: patch,
            });
        };

    for (line_idx, line) in diff_text.lines().enumerate() {
        if let Some(after) = line.strip_prefix("diff --git ") {
            flush_hunk(&current_rel_path, &file_header_lines, current_hunk_header.take(), &current_body, &mut hunks);
            current_body.clear();
            file_header_lines.clear();
            file_header_lines.push(line);
            current_rel_path =
                after.rsplit_once(" b/").map(|(_, b)| b.trim().to_owned()).unwrap_or_else(|| after.trim().to_owned());
        } else if line.starts_with("@@ ") {
            flush_hunk(&current_rel_path, &file_header_lines, current_hunk_header.take(), &current_body, &mut hunks);
            current_body.clear();
            current_hunk_header = Some((line, line_idx));
        } else if current_hunk_header.is_some() {
            current_body.push(line);
        } else if !file_header_lines.is_empty() {
            file_header_lines.push(line);
        }
    }
    flush_hunk(&current_rel_path, &file_header_lines, current_hunk_header.take(), &current_body, &mut hunks);
    hunks
}

/// Applies (or reverse-applies when `reverse == true`) a single unified-diff hunk inside `target_cwd`.
pub fn apply_single_hunk(target_cwd: &Path, patch_text: &str, reverse: bool) -> Result<(), String> {
    let mut cmd = Command::new("git");
    cmd.arg("apply").arg("--unidiff-zero").arg("--whitespace=nowarn");
    if reverse {
        cmd.arg("--reverse");
    }
    let (ok, stderr) = run_fed("git apply", cmd.current_dir(target_cwd), patch_text.as_bytes(), GIT_APPLY_LIMIT)?;
    if ok { Ok(()) } else { Err(format!("Hunk patch did not apply cleanly: {}", stderr.trim())) }
}

const GIT_APPLY_LIMIT: Duration = Duration::from_secs(15);

/// Runs `cmd` with `input` on its stdin and answers (succeeded, stderr). The three pipes
/// are served at once: a program that fills its output pipe before it has read all of
/// its input would otherwise wait on us while we wait on it. Past `limit` the program
/// and what it started are killed. `what` names the program in an error.
fn run_fed(what: &str, cmd: &mut Command, input: &[u8], limit: Duration) -> Result<(bool, String), String> {
    use std::io::Read;
    cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    crate::workflow::never_prompt(cmd);
    ide_core::process::own_group(cmd);
    let mut child = cmd.spawn().map_err(|e| format!("Failed to invoke {what}: {e}"))?;
    let input = input.to_vec();
    let feed = child.stdin.take().map(|mut stdin| std::thread::spawn(move || stdin.write_all(&input)));
    let drain = child.stdout.take().map(|out| {
        std::thread::spawn(move || {
            let _ = std::io::copy(&mut out.take(1024 * 1024), &mut std::io::sink());
        })
    });
    let errors = child.stderr.take().map(|err| {
        std::thread::spawn(move || {
            let mut said = Vec::new();
            let _ = err.take(512 * 1024).read_to_end(&mut said);
            String::from_utf8_lossy(&said).into_owned()
        })
    });
    let stop = |child: &mut Child| {
        ide_core::process::kill_tree_of(child.id());
        let _ = child.kill();
        let _ = child.wait();
    };
    let deadline = Instant::now() + limit;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() >= deadline => {
                stop(&mut child);
                return Err(format!("{what} timed out after {}s", limit.as_secs()));
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(15)),
            Err(e) => {
                stop(&mut child);
                return Err(format!("{what} failed: {e}"));
            }
        }
    };
    // A program that exits without reading all of its input closes the pipe on us; its
    // exit status and stderr say what happened, so only another write error is reported.
    if let Some(Ok(Err(e))) = feed.map(std::thread::JoinHandle::join)
        && e.kind() != std::io::ErrorKind::BrokenPipe
    {
        return Err(format!("Failed to feed patch to {what}: {e}"));
    }
    let _ = drain.map(std::thread::JoinHandle::join);
    Ok((status.success(), errors.and_then(|h| h.join().ok()).unwrap_or_default()))
}

// ── Compiler-Exact Headless STDIO LSP Bridge (`--mcp-code-intel` v0.4.0) ──

/// How many language servers the pool keeps at once, and how long an unused one stays.
const MAX_LSP_POOL_ENTRIES: usize = 6;
const LSP_IDLE_TTL: Duration = Duration::from_secs(15 * 60);

struct HeadlessLspClient {
    server_name: String,
    child: Child,
    stdin: ChildStdin,
    rx: mpsc::Receiver<Value>,
    next_id: u64,
    opened_docs: HashMap<String, (i32, [u8; 32])>,
    last_used: Instant,
}

impl Drop for HeadlessLspClient {
    fn drop(&mut self) {
        ide_core::process::kill_tree_of(self.child.id());
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn find_lsp_executable(cmd: &str) -> Option<PathBuf> {
    let p = Path::new(cmd);
    if p.components().count() > 1 {
        return p.is_file().then(|| p.to_path_buf());
    }
    let mut dirs: Vec<PathBuf> =
        std::env::var_os("PATH").map(|v| std::env::split_paths(&v).collect()).unwrap_or_default();
    if let Some(home) = dirs::home_dir() {
        dirs.push(home.join(".cargo").join("bin"));
        dirs.push(home.join(".local").join("bin"));
    }
    dirs.push(PathBuf::from("/opt/homebrew/bin"));
    dirs.push(PathBuf::from("/usr/local/bin"));
    for dir in dirs {
        let cand = dir.join(cmd);
        if cand.is_file() {
            return Some(cand);
        }
    }
    None
}

fn read_lsp_frame<R: BufRead>(reader: &mut R) -> Option<Value> {
    let mut content_len: Option<usize> = None;
    let mut header_line = String::new();
    loop {
        header_line.clear();
        let n = reader.read_line(&mut header_line).ok()?;
        if n == 0 {
            return None;
        }
        let trimmed = header_line.trim();
        if trimmed.is_empty() {
            break;
        }
        if let Some((k, v)) = trimmed.split_once(':')
            && k.trim().eq_ignore_ascii_case("content-length")
            && let Ok(parsed) = v.trim().parse::<usize>()
        {
            content_len = Some(parsed);
        }
    }
    let len = content_len?;
    if len == 0 || len > 16 * 1024 * 1024 {
        return None;
    }
    let mut buf = vec![0u8; len];
    reader.read_exact(&mut buf).ok()?;
    serde_json::from_slice(&buf).ok()
}

fn write_lsp_frame(stdin: &mut ChildStdin, payload: &Value) -> Result<(), String> {
    let bytes = serde_json::to_vec(payload).map_err(|e| e.to_string())?;
    write!(stdin, "Content-Length: {}\r\n\r\n", bytes.len()).map_err(|e| e.to_string())?;
    stdin.write_all(&bytes).map_err(|e| e.to_string())?;
    stdin.flush().map_err(|e| e.to_string())
}

impl HeadlessLspClient {
    fn spawn_and_init(
        project_root: &Path,
        server_name: String,
        exe: &Path,
        args: &[String],
        env_map: &BTreeMap<String, String>,
        init_opts: Option<Value>,
    ) -> Result<Self, String> {
        let mut cmd = Command::new(exe);
        ide_core::process::own_group(&mut cmd);
        cmd.args(args)
            .envs(env_map)
            .current_dir(project_root)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        let mut child = cmd.spawn().map_err(|e| format!("Failed to spawn LSP `{server_name}`: {e}"))?;
        let stdin = child.stdin.take().ok_or("Missing LSP stdin")?;
        let stdout = child.stdout.take().ok_or("Missing LSP stdout")?;
        let (tx, rx) = mpsc::channel::<Value>();
        std::thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            while let Some(msg) = read_lsp_frame(&mut reader) {
                if tx.send(msg).is_err() {
                    break;
                }
            }
        });

        let mut client =
            Self { server_name, child, stdin, rx, next_id: 1, opened_docs: HashMap::new(), last_used: Instant::now() };
        let root_uri = url::Url::from_directory_path(project_root)
            .or_else(|()| url::Url::from_file_path(project_root))
            .map_err(|()| "Invalid workspace path for LSP URI".to_owned())?
            .to_string();
        let workspace_name = project_root.file_name().and_then(|s| s.to_str()).unwrap_or("workspace");
        let init_params = json!({
            "processId": std::process::id(),
            "rootUri": root_uri,
            "workspaceFolders": [{ "uri": root_uri, "name": workspace_name }],
            "initializationOptions": init_opts.unwrap_or(Value::Null),
            "capabilities": {
                "textDocument": {
                    "hover": { "contentFormat": ["markdown", "plaintext"] },
                    "definition": { "linkSupport": true },
                    "references": {},
                    "codeAction": {
                        "codeActionLiteralSupport": {
                            "codeActionKind": {
                                "valueSet": ["quickfix", "refactor", "refactor.extract", "refactor.inline", "refactor.rewrite", "source", "source.organizeImports"]
                            }
                        }
                    }
                },
                "workspace": {
                    "applyEdit": true,
                    "workspaceEdit": { "documentChanges": true },
                    "configuration": true
                }
            }
        });
        let _ = client.request("initialize", init_params, Duration::from_secs(6))?;
        client.notify("initialized", json!({}))?;
        Ok(client)
    }

    fn notify(&mut self, method: &str, params: Value) -> Result<(), String> {
        write_lsp_frame(&mut self.stdin, &json!({ "jsonrpc": "2.0", "method": method, "params": params }))
    }

    fn request(&mut self, method: &str, params: Value, timeout: Duration) -> Result<Value, String> {
        let req_id = self.next_id;
        self.next_id += 1;
        write_lsp_frame(
            &mut self.stdin,
            &json!({ "jsonrpc": "2.0", "id": req_id, "method": method, "params": params }),
        )?;
        let deadline = Instant::now() + timeout;
        loop {
            let now = Instant::now();
            if now >= deadline {
                return Err(format!("LSP `{}` timed out on `{method}`", self.server_name));
            }
            let wait = (deadline - now).min(Duration::from_millis(250));
            match self.rx.recv_timeout(wait) {
                Ok(msg) => {
                    // Auto-reply to server-to-client requests (`workspace/configuration`, `client/registerCapability`, etc.)
                    if let (Some(srv_method), Some(srv_id)) =
                        (msg.get("method").and_then(Value::as_str), msg.get("id").cloned())
                    {
                        let reply_val = if srv_method == "workspace/configuration" {
                            let n = msg.pointer("/params/items").and_then(Value::as_array).map_or(1, Vec::len);
                            Value::Array(vec![Value::Null; n])
                        } else {
                            Value::Null
                        };
                        let _ = write_lsp_frame(
                            &mut self.stdin,
                            &json!({ "jsonrpc": "2.0", "id": srv_id, "result": reply_val }),
                        );
                        continue;
                    }
                    if msg.get("id").and_then(Value::as_u64) == Some(req_id) {
                        if let Some(err) = msg.get("error") {
                            let err_msg = err.get("message").and_then(Value::as_str).unwrap_or("LSP error");
                            return Err(format!("LSP `{}` error: {err_msg}", self.server_name));
                        }
                        return Ok(msg.get("result").cloned().unwrap_or(Value::Null));
                    }
                }
                Err(mpsc::RecvTimeoutError::Timeout) => continue,
                Err(mpsc::RecvTimeoutError::Disconnected) => {
                    return Err(format!("LSP `{}` exited unexpectedly", self.server_name));
                }
            }
        }
    }

    fn sync_document(&mut self, full_path: &Path, lang_id: &str, text: &str) -> Result<String, String> {
        let uri =
            url::Url::from_file_path(full_path).map_err(|()| "Invalid file path for LSP URI".to_owned())?.to_string();
        let hash = *blake3::hash(text.as_bytes()).as_bytes();
        match self.opened_docs.get(&uri).copied() {
            None => {
                self.notify(
                    "textDocument/didOpen",
                    json!({
                        "textDocument": {
                            "uri": uri,
                            "languageId": lang_id,
                            "version": 1,
                            "text": text
                        }
                    }),
                )?;
                self.opened_docs.insert(uri.clone(), (1, hash));
            }
            Some((ver, prev_hash)) if prev_hash != hash => {
                let next_ver = ver.saturating_add(1);
                self.notify(
                    "textDocument/didChange",
                    json!({
                        "textDocument": { "uri": uri, "version": next_ver },
                        "contentChanges": [{ "text": text }]
                    }),
                )?;
                self.opened_docs.insert(uri.clone(), (next_ver, hash));
            }
            Some(_) => {}
        }
        Ok(uri)
    }
}

fn lsp_pool() -> &'static Mutex<HashMap<(PathBuf, String), HeadlessLspClient>> {
    static POOL: OnceLock<Mutex<HashMap<(PathBuf, String), HeadlessLspClient>>> = OnceLock::new();
    POOL.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Stops every pooled language server; called when the client exits.
pub fn shutdown_lsp_pool() {
    if let Ok(mut guard) = lsp_pool().lock() {
        guard.clear();
    }
}

/// Makes room in a pool for `wanted`: drops the entries that are stale by `stale` (unused
/// too long, or their server gone) and then, while `wanted` is absent and the pool is at
/// `cap`, the entry used longest ago. Dropping an entry stops its server.
fn make_room<K: Clone + Eq + std::hash::Hash, V>(
    pool: &mut HashMap<K, V>,
    wanted: &K,
    cap: usize,
    mut stale: impl FnMut(&mut V) -> bool,
    last_used: impl Fn(&V) -> Instant,
) {
    pool.retain(|key, entry| key == wanted || !stale(entry));
    while !pool.contains_key(wanted) && pool.len() >= cap {
        let Some(oldest) = pool.iter().min_by_key(|(_, entry)| last_used(entry)).map(|(key, _)| key.clone()) else {
            break;
        };
        pool.remove(&oldest);
    }
}

fn is_lint_only_lsp(name: &str) -> bool {
    matches!(name, "oxlint" | "eslint" | "ruff" | "stylelint" | "golangci-lint-langserver")
}

#[cfg(test)]
#[derive(Clone)]
enum TestLspConfig {
    Disabled,
    Override(String),
}

#[cfg(test)]
std::thread_local! {
    static TEST_LSP_CONFIG: std::cell::RefCell<TestLspConfig> =
        const { std::cell::RefCell::new(TestLspConfig::Disabled) };
}

fn with_lsp_for_file<F, T>(project_root: &Path, rel_path: &str, op: F) -> Option<(String, T)>
where
    F: FnOnce(&mut HeadlessLspClient, &str, &Path, &str) -> Result<T, String>,
{
    #[cfg(test)]
    let test_override: String = TEST_LSP_CONFIG.with(|cell| match &*cell.borrow() {
        TestLspConfig::Disabled => None,
        TestLspConfig::Override(spec) => Some(spec.clone()),
    })?;

    if matches!(std::env::var("COLDWAVE_LSP_DISABLE").ok().as_deref(), Some("1" | "true")) {
        return None;
    }
    let canon_root = dunce::canonicalize(project_root).ok()?;
    let (full, text) = safe_workspace_file(&canon_root, rel_path, 512 * 1024).ok()?;
    let eng = engine();
    let lang = eng.registry.detect(&full, text.lines().next());
    let lang_key = lang.as_str().to_owned();

    #[cfg(test)]
    let override_spec = Some(test_override).filter(|s| !s.trim().is_empty());
    #[cfg(not(test))]
    let override_spec = std::env::var("COLDWAVE_LSP_OVERRIDE").ok().filter(|s| !s.trim().is_empty());
    let pool_key =
        (canon_root.clone(), override_spec.as_ref().map_or_else(|| lang_key.clone(), |ov| format!("{lang_key}:{ov}")));

    let mut guard = lsp_pool().lock().ok()?;
    let now = Instant::now();
    make_room(
        &mut guard,
        &pool_key,
        MAX_LSP_POOL_ENTRIES,
        |client| {
            now.saturating_duration_since(client.last_used) >= LSP_IDLE_TTL
                || !matches!(client.child.try_wait(), Ok(None))
        },
        |client| client.last_used,
    );
    if !guard.contains_key(&pool_key) {
        let spawned = if let Some(ref raw_override) = override_spec {
            let parts: Vec<String> = raw_override.split_whitespace().map(str::to_owned).collect();
            let first = parts.first()?;
            let exe = find_lsp_executable(first)?;
            HeadlessLspClient::spawn_and_init(&canon_root, "mock-lsp".into(), &exe, &parts[1..], &BTreeMap::new(), None)
                .ok()?
        } else {
            let cfg = eng.registry.get(&lang)?;
            let mut chosen = None;
            for ls in &cfg.language_servers {
                if ls.connect.is_some() || is_lint_only_lsp(&ls.name) {
                    continue;
                }
                if ls.requires_env.iter().any(|k| std::env::var_os(k).is_none()) {
                    continue;
                }
                if let Some(exe) = find_lsp_executable(&ls.command) {
                    let init_json = ls.initialization_options.as_ref().and_then(|v| serde_json::to_value(v).ok());
                    chosen = Some((ls.name.clone(), exe, ls.args.clone(), ls.env.clone(), init_json));
                    break;
                }
            }
            let (srv_name, exe, args, env_map, init_json) = chosen?;
            HeadlessLspClient::spawn_and_init(&canon_root, srv_name, &exe, &args, &env_map, init_json).ok()?
        };
        guard.insert(pool_key.clone(), spawned);
    }

    let client = guard.get_mut(&pool_key)?;
    client.last_used = Instant::now();
    let srv_label = format!("lsp:{}", client.server_name);
    let uri = client.sync_document(&full, lang.as_str(), &text).ok()?;
    match op(client, &uri, &canon_root, &text) {
        Ok(val) => Some((srv_label, val)),
        Err(_) => {
            guard.remove(&pool_key);
            None
        }
    }
}

fn uri_to_workspace_rel(canon_root: &Path, uri_str: &str) -> Option<(String, PathBuf)> {
    let parsed = url::Url::parse(uri_str).ok()?;
    let file_path = parsed.to_file_path().ok()?;
    let meta = fs::symlink_metadata(&file_path).ok()?;
    if meta.file_type().is_symlink() || !meta.is_file() {
        return None;
    }
    let canon_file = dunce::canonicalize(&file_path).ok()?;
    let rel = canon_file.strip_prefix(canon_root).ok()?;
    let rel_str = rel.to_string_lossy().replace('\\', "/");
    Some((rel_str, canon_file))
}

fn parse_lsp_locations(canon_root: &Path, val: &Value) -> Vec<(String, u32, u32, u32)> {
    let items: Vec<&Value> = match val {
        Value::Array(arr) => arr.iter().collect(),
        Value::Object(_) => vec![val],
        _ => Vec::new(),
    };
    let mut out = Vec::new();
    for item in items {
        let uri = item.get("targetUri").or_else(|| item.get("uri")).and_then(Value::as_str);
        let range = item.get("targetSelectionRange").or_else(|| item.get("targetRange")).or_else(|| item.get("range"));
        let (Some(u), Some(r)) = (uri, range) else { continue };
        let Some((rel, _)) = uri_to_workspace_rel(canon_root, u) else { continue };
        let start_line = r.pointer("/start/line").and_then(Value::as_u64).unwrap_or(0) as u32 + 1;
        let start_col = r.pointer("/start/character").and_then(Value::as_u64).unwrap_or(0) as u32 + 1;
        let end_line = r.pointer("/end/line").and_then(Value::as_u64).unwrap_or(0) as u32 + 1;
        out.push((rel, start_line, start_col, end_line.max(start_line)));
    }
    out
}

fn lsp_goto_definition_exact(project_root: &Path, rel_path: &str, line: u32, col: u32) -> Option<Vec<WorkspaceSymbol>> {
    let (_source, locs) = with_lsp_for_file(project_root, rel_path, |client, uri, canon_root, _text| {
        let res = client.request(
            "textDocument/definition",
            json!({
                "textDocument": { "uri": uri },
                "position": { "line": line.saturating_sub(1), "character": col.saturating_sub(1) }
            }),
            Duration::from_secs(4),
        )?;
        Ok(parse_lsp_locations(canon_root, &res))
    })?;
    if locs.is_empty() {
        return None;
    }
    let mut out = Vec::new();
    for (rel, ln, col_1, end_ln) in locs {
        let name = safe_workspace_file(project_root, &rel, 512 * 1024)
            .ok()
            .and_then(|(_, txt)| extract_ident_at(&txt, ln, col_1))
            .unwrap_or_else(|| format!("{rel}:{ln}"));
        out.push(WorkspaceSymbol {
            qualified_name: name.clone(),
            name,
            kind: "def".into(),
            glyph: "ƒ",
            rel_path: rel,
            line: ln,
            end_line: end_ln,
            detail: Some("compiler-exact LSP definition".into()),
        });
    }
    Some(out)
}

fn extract_ident_at(text: &str, line_1: u32, col_1: u32) -> Option<String> {
    let line_str = text.lines().nth(line_1.saturating_sub(1) as usize)?;
    let chars: Vec<char> = line_str.chars().collect();
    if chars.is_empty() {
        return None;
    }
    let mut idx = (col_1.saturating_sub(1) as usize).min(chars.len().saturating_sub(1));
    let is_id = |c: char| c.is_alphanumeric() || c == '_';
    if !is_id(chars[idx]) && idx > 0 && is_id(chars[idx - 1]) {
        idx -= 1;
    }
    if !is_id(chars[idx]) {
        return None;
    }
    let mut start = idx;
    while start > 0 && is_id(chars[start - 1]) {
        start -= 1;
    }
    let mut end = idx;
    while end + 1 < chars.len() && is_id(chars[end + 1]) {
        end += 1;
    }
    Some(chars[start..=end].iter().collect())
}

fn format_lsp_hover_contents(contents: &Value) -> String {
    match contents {
        Value::String(s) => s.trim().to_owned(),
        Value::Object(map) => {
            if let Some(val) = map.get("value").and_then(Value::as_str) {
                if let Some(lang) = map.get("language").and_then(Value::as_str) {
                    format!("```{lang}\n{}\n```", val.trim())
                } else {
                    val.trim().to_owned()
                }
            } else {
                String::new()
            }
        }
        Value::Array(arr) => {
            arr.iter().map(format_lsp_hover_contents).filter(|s| !s.is_empty()).collect::<Vec<_>>().join("\n\n")
        }
        _ => String::new(),
    }
}

/// Compiler-exact `textDocument/hover` via headless LSP with AST outline + doc-comment fallback.
pub fn lsp_hover(project_root: &Path, rel_path: &str, line: u32, column: u32) -> Result<LspHoverResult, String> {
    let clean = rel_path.trim().trim_start_matches("./");
    let (_full, text) = safe_workspace_file(project_root, clean, 512 * 1024)?;
    let symbol = extract_ident_at(&text, line, column);

    if let Some((source, hover_md)) = with_lsp_for_file(project_root, clean, |client, uri, _root, _txt| {
        let res = client.request(
            "textDocument/hover",
            json!({
                "textDocument": { "uri": uri },
                "position": { "line": line.saturating_sub(1), "character": column.saturating_sub(1) }
            }),
            Duration::from_secs(4),
        )?;
        let md = res.get("contents").map(format_lsp_hover_contents).unwrap_or_default();
        if md.is_empty() {
            return Err("Empty hover".into());
        }
        Ok(md)
    }) {
        return Ok(LspHoverResult { source, rel_path: clean.to_owned(), line, column, symbol, hover: hover_md });
    }

    // Seamless AST + leading doc-comment fallback when no language server is installed
    let defs = goto_definition(project_root, Some(clean), Some(line), Some(column), symbol.as_deref());
    let target_rel = defs.first().map_or(clean, |d| d.rel_path.as_str());
    let target_line = defs.first().map_or(line, |d| d.line);
    let mut hover_parts = Vec::new();
    if let Ok((_, def_text)) = safe_workspace_file(project_root, target_rel, 512 * 1024) {
        let lines: Vec<&str> = def_text.lines().collect();
        let idx = target_line.saturating_sub(1) as usize;
        let mut docs = Vec::new();
        let mut cur = idx;
        while cur > 0 {
            let prev = lines[cur - 1].trim();
            if prev.starts_with("///")
                || prev.starts_with("//!")
                || prev.starts_with("//")
                || prev.starts_with('#')
                || prev.starts_with('*')
                || prev.starts_with("/**")
                || prev.ends_with("*/")
            {
                docs.push(prev.trim_start_matches(&['/', '#', '*', ' '][..]).trim_end_matches("*/").trim());
                cur -= 1;
            } else if prev.starts_with("#[") || prev.starts_with('@') {
                cur -= 1;
            } else {
                break;
            }
        }
        docs.reverse();
        if let Some(sig) = lines.get(idx) {
            hover_parts.push(format!("```\n{}\n```", sig.trim()));
        }
        let doc_text: Vec<&str> = docs.into_iter().filter(|d| !d.is_empty()).collect();
        if !doc_text.is_empty() {
            hover_parts.push(doc_text.join("\n"));
        }
    }
    if let Some(d) = defs.first() {
        hover_parts.push(format!("Defined at `{}:{}` ({})", d.rel_path, d.line, d.kind));
    }
    Ok(LspHoverResult {
        source: "ast-fallback".into(),
        rel_path: clean.to_owned(),
        line,
        column,
        symbol,
        hover: if hover_parts.is_empty() {
            "No hover information available at this position.".into()
        } else {
            hover_parts.join("\n\n")
        },
    })
}

/// Compiler-exact `textDocument/references` via headless LSP with AST identifier occurrence fallback.
pub fn lsp_references(
    project_root: &Path,
    rel_path: &str,
    line: u32,
    column: u32,
    include_declaration: bool,
    limit: usize,
) -> Result<LspReferencesResult, String> {
    let clean = rel_path.trim().trim_start_matches("./");
    let (_full, text) = safe_workspace_file(project_root, clean, 512 * 1024)?;

    if let Some((source, locs)) = with_lsp_for_file(project_root, clean, |client, uri, canon_root, _txt| {
        let res = client.request(
            "textDocument/references",
            json!({
                "textDocument": { "uri": uri },
                "position": { "line": line.saturating_sub(1), "character": column.saturating_sub(1) },
                "context": { "includeDeclaration": include_declaration }
            }),
            Duration::from_secs(5),
        )?;
        Ok(parse_lsp_locations(canon_root, &res))
    }) {
        let mut refs = Vec::new();
        let mut file_cache: HashMap<String, Vec<String>> = HashMap::new();
        for (rel, ln, col_1, _) in locs.into_iter().take(limit) {
            let lines = file_cache.entry(rel.clone()).or_insert_with(|| {
                safe_workspace_file(project_root, &rel, 512 * 1024)
                    .map(|(_, t)| t.lines().map(str::to_owned).collect())
                    .unwrap_or_default()
            });
            let preview = lines
                .get(ln.saturating_sub(1) as usize)
                .map(|l| l.trim().chars().take(120).collect())
                .unwrap_or_default();
            refs.push(SymbolOccurrence {
                rel_path: rel,
                line: ln,
                column: col_1,
                node_kind: "lsp_reference".into(),
                qualified: false,
                preview,
            });
        }
        return Ok(LspReferencesResult { total: refs.len(), source, references: refs });
    }

    let sym = extract_ident_at(&text, line, column).unwrap_or_default();
    let refs = if sym.is_empty() { Vec::new() } else { find_identifier_occurrences(project_root, &sym, limit) };
    Ok(LspReferencesResult { total: refs.len(), source: "ast-fallback".into(), references: refs })
}

fn collect_workspace_edits(canon_root: &Path, edit: &Value) -> BTreeMap<String, Vec<(Pos, Pos, String)>> {
    let mut per_file: BTreeMap<String, Vec<(Pos, Pos, String)>> = BTreeMap::new();
    let mut push_edits = |uri_str: &str, arr: &[Value]| {
        let Some((rel, _)) = uri_to_workspace_rel(canon_root, uri_str) else { return };
        let entry = per_file.entry(rel).or_default();
        for te in arr {
            let Some(r) = te.get("range") else { continue };
            let Some(new_text) = te.get("newText").and_then(Value::as_str) else { continue };
            let start = Pos {
                line: r.pointer("/start/line").and_then(Value::as_u64).unwrap_or(0) as u32,
                col: r.pointer("/start/character").and_then(Value::as_u64).unwrap_or(0) as u32,
            };
            let end = Pos {
                line: r.pointer("/end/line").and_then(Value::as_u64).unwrap_or(0) as u32,
                col: r.pointer("/end/character").and_then(Value::as_u64).unwrap_or(0) as u32,
            };
            entry.push((start, end, new_text.to_owned()));
        }
    };

    if let Some(changes) = edit.get("changes").and_then(Value::as_object) {
        for (uri, edits_val) in changes {
            if let Some(arr) = edits_val.as_array() {
                push_edits(uri, arr);
            }
        }
    }
    if let Some(doc_changes) = edit.get("documentChanges").and_then(Value::as_array) {
        for dc in doc_changes {
            if let (Some(uri), Some(edits)) =
                (dc.pointer("/textDocument/uri").and_then(Value::as_str), dc.get("edits").and_then(Value::as_array))
            {
                push_edits(uri, edits);
            }
        }
    }
    per_file
}

fn apply_workspace_edits(
    project_root: &Path,
    edits_by_file: &BTreeMap<String, Vec<(Pos, Pos, String)>>,
) -> Result<Vec<String>, String> {
    let mut modified = Vec::new();
    for (rel, edits) in edits_by_file {
        if edits.is_empty() {
            continue;
        }
        let (full, mut text) = safe_workspace_file(project_root, rel, 512 * 1024)?;
        let line_starts = compute_line_byte_offsets(&text);
        let mut byte_edits: Vec<(usize, usize, &str)> = Vec::with_capacity(edits.len());
        for (start, end, replacement) in edits {
            let s = pos_to_byte_offset(&text, &line_starts, *start)
                .ok_or_else(|| format!("Invalid edit start offset in {rel}"))?;
            let e = pos_to_byte_offset(&text, &line_starts, *end)
                .ok_or_else(|| format!("Invalid edit end offset in {rel}"))?;
            if s > e || e > text.len() {
                return Err(format!("Out-of-bounds LSP edit in {rel}"));
            }
            byte_edits.push((s, e, replacement.as_str()));
        }
        byte_edits.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| b.0.cmp(&a.0)));
        for (s, e, rep) in byte_edits {
            text.replace_range(s..e, rep);
        }
        fs::write(&full, text.as_bytes()).map_err(|e| format!("Failed writing {rel}: {e}"))?;
        modified.push(rel.clone());
    }
    Ok(modified)
}

type WorkspaceFileEdits = BTreeMap<String, Vec<(Pos, Pos, String)>>;

/// Queries `textDocument/codeAction` via headless LSP and optionally applies a selected `WorkspaceEdit`.
#[allow(clippy::too_many_arguments)]
pub fn lsp_code_actions(
    project_root: &Path,
    rel_path: &str,
    line: u32,
    column: u32,
    end_line: Option<u32>,
    end_column: Option<u32>,
    apply: bool,
    action_title: Option<&str>,
) -> Result<LspCodeActionsResult, String> {
    let clean = rel_path.trim().trim_start_matches("./");
    let _ = safe_workspace_file(project_root, clean, 512 * 1024)?;
    let el = end_line.unwrap_or(line).max(line);
    let ec = end_column.unwrap_or(column);

    if let Some((source, (canon_root, raw_actions))) =
        with_lsp_for_file(project_root, clean, |client, uri, canon_root, _txt| {
            let res = client.request(
                "textDocument/codeAction",
                json!({
                    "textDocument": { "uri": uri },
                    "range": {
                        "start": { "line": line.saturating_sub(1), "character": column.saturating_sub(1) },
                        "end": { "line": el.saturating_sub(1), "character": ec.saturating_sub(1) }
                    },
                    "context": { "diagnostics": [] }
                }),
                Duration::from_secs(4),
            )?;
            let arr = res.as_array().cloned().unwrap_or_default();
            Ok((canon_root.to_path_buf(), arr))
        })
    {
        let mut summaries = Vec::new();
        let mut parsed_edits: Vec<(String, WorkspaceFileEdits)> = Vec::new();
        for (idx, item) in raw_actions.iter().enumerate() {
            let Some(title) = item.get("title").and_then(Value::as_str) else { continue };
            let kind = item.get("kind").and_then(Value::as_str).map(str::to_owned);
            let is_preferred = item.get("isPreferred").and_then(Value::as_bool).unwrap_or(false);
            let edits_map = item.get("edit").map(|e| collect_workspace_edits(&canon_root, e)).unwrap_or_default();
            let edit_count: usize = edits_map.values().map(Vec::len).sum();
            let files_touched: Vec<String> = edits_map.keys().cloned().collect();
            summaries.push(LspCodeActionSummary {
                index: idx,
                title: title.to_owned(),
                kind,
                is_preferred,
                files_touched,
                edit_count,
            });
            parsed_edits.push((title.to_owned(), edits_map));
        }

        let mut applied = false;
        let mut applied_title = None;
        let mut modified_files = Vec::new();
        if apply && !parsed_edits.is_empty() {
            let chosen = if let Some(filter) = action_title.map(str::trim).filter(|s| !s.is_empty()) {
                let needle = filter.to_ascii_lowercase();
                parsed_edits
                    .iter()
                    .find(|(t, map)| !map.is_empty() && t.to_ascii_lowercase().contains(&needle))
                    .ok_or_else(|| format!("No editable code action matched `{filter}`"))?
            } else {
                parsed_edits
                    .iter()
                    .find(|(_, map)| !map.is_empty())
                    .ok_or("Code actions contained no workspace edits to apply")?
            };
            modified_files = apply_workspace_edits(&canon_root, &chosen.1)?;
            applied = !modified_files.is_empty();
            applied_title = Some(chosen.0.clone());
        }

        return Ok(LspCodeActionsResult { source, applied, applied_title, modified_files, actions: summaries });
    }

    let diags = syntax_diagnostics(project_root, Some(&[clean.to_owned()]), 10);
    let actions = diags
        .into_iter()
        .filter(|d| d.line >= line && d.line <= el)
        .enumerate()
        .map(|(idx, d)| LspCodeActionSummary {
            index: idx,
            title: format!("Syntax diagnostic at line {}: {}", d.line, d.message),
            kind: Some("diagnostic-hint".into()),
            is_preferred: false,
            files_touched: Vec::new(),
            edit_count: 0,
        })
        .collect();
    Ok(LspCodeActionsResult {
        source: "ast-fallback".into(),
        applied: false,
        applied_title: None,
        modified_files: Vec::new(),
        actions,
    })
}

// ── Built-In STDIO MCP Server (`coldwave agent --mcp-code-intel <PROJECT>`) ──

pub fn run_stdio_mcp_server(project_root: &Path) -> anyhow::Result<()> {
    let stdin = std::io::stdin();
    let mut stdout = std::io::stdout().lock();

    for line_res in stdin.lock().lines() {
        let line = match line_res {
            Ok(l) => l,
            Err(_) => break,
        };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(req) = serde_json::from_str::<Value>(trimmed) else {
            continue;
        };
        let method = req.get("method").and_then(Value::as_str).unwrap_or_default();
        let Some(id) = req.get("id").cloned() else {
            continue;
        };
        let params = req.get("params").cloned().unwrap_or_else(|| json!({}));

        let reply = match method {
            "initialize" => json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": {
                    "protocolVersion": "2024-11-05",
                    "serverInfo": { "name": "coldwave-code-intel", "version": crate::version::TERMINAL_VERSION },
                    "capabilities": { "tools": {} }
                }
            }),
            "ping" => json!({ "jsonrpc": "2.0", "id": id, "result": {} }),
            "tools/list" => json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": {
                    "tools": [
                        {
                            "name": "file_outline",
                            "description": "Return nested Tree-Sitter AST symbols (functions, structs, classes, traits, line numbers) for a workspace file.",
                            "inputSchema": {
                                "type": "object",
                                "properties": { "path": { "type": "string", "description": "Relative path from workspace root" } },
                                "required": ["path"]
                            }
                        },
                        {
                            "name": "workspace_symbols",
                            "description": "Search AST symbols across the workspace by name or substring.",
                            "inputSchema": {
                                "type": "object",
                                "properties": {
                                    "query": { "type": "string", "description": "Symbol name or substring" },
                                    "limit": { "type": "integer", "description": "Max results (default 40)" }
                                },
                                "required": ["query"]
                            }
                        },
                        {
                            "name": "goto_definition",
                            "description": "Resolve shadowing-safe lexical-scope local definitions (`locals.scm`) at file:line:column or exact cross-workspace symbol definitions.",
                            "inputSchema": {
                                "type": "object",
                                "properties": {
                                    "path": { "type": "string", "description": "Optional relative file path" },
                                    "line": { "type": "integer", "description": "Optional 1-based line" },
                                    "column": { "type": "integer", "description": "Optional 1-based column" },
                                    "symbol": { "type": "string", "description": "Optional symbol name" }
                                }
                            }
                        },
                        {
                            "name": "call_hierarchy",
                            "description": "Compute incoming callers (enclosing functions/methods) and outgoing callees for a function or method.",
                            "inputSchema": {
                                "type": "object",
                                "properties": {
                                    "symbol": { "type": "string", "description": "Function or method name" },
                                    "limit": { "type": "integer", "description": "Max caller sites (default 30)" }
                                },
                                "required": ["symbol"]
                            }
                        },
                        {
                            "name": "rename_symbol",
                            "description": "AST-safe workspace identifier rename (skips comments and string literals). Defaults to preview mode unless `apply: true`.",
                            "inputSchema": {
                                "type": "object",
                                "properties": {
                                    "oldName": { "type": "string" },
                                    "newName": { "type": "string" },
                                    "apply": { "type": "boolean", "description": "Write edits to disk when true (default false)" }
                                },
                                "required": ["oldName", "newName"]
                            }
                        },
                        {
                            "name": "find_identifier_occurrences",
                            "description": "Find exact AST identifier occurrences across the workspace (excludes comments and string literals).",
                            "inputSchema": {
                                "type": "object",
                                "properties": {
                                    "name": { "type": "string", "description": "Exact identifier spelling" },
                                    "limit": { "type": "integer", "description": "Max occurrences (default 60)" }
                                },
                                "required": ["name"]
                            }
                        },
                        {
                            "name": "syntax_diagnostics",
                            "description": "Check workspace files for Tree-Sitter syntax errors and missing tokens.",
                            "inputSchema": {
                                "type": "object",
                                "properties": {
                                    "paths": {
                                        "type": "array",
                                        "items": { "type": "string" },
                                        "description": "Optional relative file paths (defaults to git-modified files)"
                                    }
                                }
                            }
                        },
                        {
                            "name": "type_diagnostics",
                            "description": "Run compiler-grade type diagnostics (`cargo check`, `tsc --noEmit`, or syntax fallback) and return structured errors/warnings.",
                            "inputSchema": {
                                "type": "object",
                                "properties": {
                                    "limit": { "type": "integer", "description": "Max diagnostics (default 50)" }
                                }
                            }
                        },
                        {
                            "name": "semantic_search",
                            "description": "Conceptual `@codebase` search over AST-chunked workspace files using BM25 + camelCase/snake_case subword ranking.",
                            "inputSchema": {
                                "type": "object",
                                "properties": {
                                    "query": { "type": "string", "description": "Natural-language or symbol query" },
                                    "limit": { "type": "integer", "description": "Max chunks (default 8)" }
                                },
                                "required": ["query"]
                            }
                        },
                        {
                            "name": "lsp_hover",
                            "description": "Compiler-exact `textDocument/hover` via headless LSP (`rust-analyzer`, `vtsls`/`tsserver`, `gopls`, `pyright`, `jdtls`) returning inferred types & docs, with AST + doc-comment fallback.",
                            "inputSchema": {
                                "type": "object",
                                "properties": {
                                    "path": { "type": "string", "description": "Relative file path" },
                                    "line": { "type": "integer", "description": "1-based line" },
                                    "column": { "type": "integer", "description": "1-based column" }
                                },
                                "required": ["path", "line", "column"]
                            }
                        },
                        {
                            "name": "lsp_references",
                            "description": "Compiler-exact cross-module `textDocument/references` via headless LSP with AST identifier occurrence fallback.",
                            "inputSchema": {
                                "type": "object",
                                "properties": {
                                    "path": { "type": "string", "description": "Relative file path" },
                                    "line": { "type": "integer", "description": "1-based line" },
                                    "column": { "type": "integer", "description": "1-based column" },
                                    "includeDeclaration": { "type": "boolean", "description": "Include symbol declaration (default true)" },
                                    "limit": { "type": "integer", "description": "Max references (default 60)" }
                                },
                                "required": ["path", "line", "column"]
                            }
                        },
                        {
                            "name": "lsp_code_actions",
                            "description": "Query compiler quick-fixes, missing imports & refactorings via `textDocument/codeAction`; set `apply: true` to apply the selected `WorkspaceEdit` safely.",
                            "inputSchema": {
                                "type": "object",
                                "properties": {
                                    "path": { "type": "string", "description": "Relative file path" },
                                    "line": { "type": "integer", "description": "1-based start line" },
                                    "column": { "type": "integer", "description": "1-based start column" },
                                    "endLine": { "type": "integer", "description": "Optional 1-based end line" },
                                    "endColumn": { "type": "integer", "description": "Optional 1-based end column" },
                                    "apply": { "type": "boolean", "description": "Apply selected WorkspaceEdit to disk (default false)" },
                                    "actionTitle": { "type": "string", "description": "Substring matching the code action title to apply" }
                                },
                                "required": ["path", "line", "column"]
                            }
                        },
                        {
                            "name": "debug_adapters",
                            "description": "List Debug Adapter Protocol (`ide-dap`) adapters (`codelldb`, `lldb-dap`, `debugpy`, `delve`, `js-debug`, `gdb`, `netcoredbg`, `rdbg`, `java-debug`), probing installed binaries and returning install hints.",
                            "inputSchema": {
                                "type": "object",
                                "properties": {}
                            }
                        },
                        {
                            "name": "debug_session",
                            "description": "Run a bounded headless DAP debugger session (`ide-dap` with zero-install `python3 -m pdb` fallback): set breakpoints, launch program/test, capture suspended stack frames, local variables, and watch expressions, then cleanly terminate.",
                            "inputSchema": {
                                "type": "object",
                                "properties": {
                                    "program": { "type": "string", "description": "Workspace-relative script or executable path" },
                                    "adapter": { "type": "string", "description": "Optional DAP adapter (`codelldb`, `lldb-dap`, `debugpy`, `delve`, `gdb`); auto-detected if omitted" },
                                    "args": { "type": "array", "items": { "type": "string" }, "description": "Program arguments" },
                                    "breakpoints": {
                                        "type": "array",
                                        "description": "Breakpoints (`[{ \"path\": \"src/main.rs\", \"line\": 24, \"condition\": \"x > 0\" }]`)",
                                        "items": {
                                            "type": "object",
                                            "properties": {
                                                "path": { "type": "string" },
                                                "line": { "type": "integer" },
                                                "condition": { "type": "string" }
                                            },
                                            "required": ["path", "line"]
                                        }
                                    },
                                    "evaluate": { "type": "array", "items": { "type": "string" }, "description": "Expressions to evaluate once suspended" },
                                    "timeoutMs": { "type": "integer", "description": "Session timeout in ms (500..30000, default 12000)" }
                                },
                                "required": ["program"]
                            }
                        },
                        {
                            "name": "send_peer_message",
                            "description": "Send a lateral mid-turn message to another parallel teammate or subagent (`to`: handle/session or `*` for broadcast) over the `0600` flock-protected `agent-bus.jsonl` mailbox.",
                            "inputSchema": {
                                "type": "object",
                                "properties": {
                                    "from": { "type": "string", "description": "Sender agent handle or session id" },
                                    "to": { "type": "string", "description": "Recipient handle/session id, or `*` to broadcast to all teammates" },
                                    "kind": { "type": "string", "description": "Optional message kind (`note`, `schema`, `handoff`, `blocker`, `done`)" },
                                    "subject": { "type": "string", "description": "Optional concise subject line" },
                                    "body": { "type": "string", "description": "Message body (<= 8192 chars)" },
                                    "replyTo": { "type": "string", "description": "Optional message id (`bus-0001`) being replied to" }
                                },
                                "required": ["from", "to", "body"]
                            }
                        },
                        {
                            "name": "read_peer_inbox",
                            "description": "Read lateral peer messages from `agent-bus.jsonl` addressed to `agentId` (or `*` broadcasts).",
                            "inputSchema": {
                                "type": "object",
                                "properties": {
                                    "agentId": { "type": "string", "description": "Recipient handle/session id (omit or empty to inspect all messages)" },
                                    "unreadOnly": { "type": "boolean", "description": "Return only unread messages for `agentId` (default true)" },
                                    "markRead": { "type": "boolean", "description": "Mark returned messages as read for `agentId` (default true)" },
                                    "limit": { "type": "integer", "description": "Max messages to return (default 40)" }
                                }
                            }
                        },
                        {
                            "name": "repo_graph",
                            "description": "Compute cached PageRank architectural `RepoMap` (`ide-syntax` symbols + cross-file dependency graph) and upstream/downstream blast radius for an optional `focusFile`.",
                            "inputSchema": {
                                "type": "object",
                                "properties": {
                                    "focusFile": { "type": "string", "description": "Optional workspace-relative file path to inspect upstream callers & blast radius" },
                                    "limit": { "type": "integer", "description": "Max ranked hub files to return (default 20)" }
                                }
                            }
                        },
                        {
                            "name": "claim_files",
                            "description": "Acquire advisory TTL-backed file ownership leases (`file-leases.json`) before editing shared files across parallel git worktrees.",
                            "inputSchema": {
                                "type": "object",
                                "properties": {
                                    "owner": { "type": "string", "description": "Agent handle or session id claiming the files" },
                                    "paths": { "type": "array", "items": { "type": "string" }, "description": "Workspace-relative file paths to claim" },
                                    "reason": { "type": "string", "description": "Optional short summary of planned edits" },
                                    "ttlSecs": { "type": "integer", "description": "Lease TTL in seconds (default 1800, max 14400)" }
                                },
                                "required": ["owner", "paths"]
                            }
                        },
                        {
                            "name": "release_files",
                            "description": "Release advisory file ownership leases held by `owner` (optionally scoped to `paths`).",
                            "inputSchema": {
                                "type": "object",
                                "properties": {
                                    "owner": { "type": "string", "description": "Agent handle or session id releasing leases" },
                                    "paths": { "type": "array", "items": { "type": "string" }, "description": "Optional subset of paths to release (omit to release all for owner)" }
                                },
                                "required": ["owner"]
                            }
                        },
                        {
                            "name": "read_dev_logs",
                            "description": "Read live ring-buffered output from the background `/watch <cmd>` dev-server / compiler watcher without re-running slow builds.",
                            "inputSchema": {
                                "type": "object",
                                "properties": {
                                    "tailLines": { "type": "integer", "description": "Number of recent lines to return (default 80, max 400)" },
                                    "errorsOnly": { "type": "boolean", "description": "Filter to compiler errors, panics, and stack traces only (default false)" }
                                }
                            }
                        },
                        {
                            "name": "open_pty_pane",
                            "description": "Launch an interactive terminal app, dev server, or shell inside Coldwave's Right Bento PTY Pane (or headless PTY fallback) and return its rendered vt100 screen.",
                            "inputSchema": {
                                "type": "object",
                                "properties": {
                                    "command": { "type": "string", "description": "Command to launch in the interactive PTY (e.g. `node demo/snake.mjs`, `bun dev`, `pytest`); omit to open user's interactive shell" },
                                    "title": { "type": "string", "description": "Optional tab/card title shown in the Bento header" },
                                    "rows": { "type": "integer", "description": "Optional terminal height in rows (default 26)" },
                                    "cols": { "type": "integer", "description": "Optional terminal width in columns (default 72)" },
                                    "settleMs": { "type": "integer", "description": "Milliseconds to let the TUI/app render before capturing screen (default 220)" }
                                }
                            }
                        },
                        {
                            "name": "read_pty_screen",
                            "description": "Read the live rendered vt100 screen, cursor position, and running/exit status of the active Bento PTY terminal pane.",
                            "inputSchema": {
                                "type": "object",
                                "properties": {}
                            }
                        },
                        {
                            "name": "send_pty_keys",
                            "description": "Send interactive keystrokes (e.g. `<Up><Right><Space>r<Enter><Ctrl+C>` or shell commands) into the live Bento PTY terminal pane and return the updated screen.",
                            "inputSchema": {
                                "type": "object",
                                "properties": {
                                    "keys": { "type": "string", "description": "Key sequence supporting `<Up>`, `<Down>`, `<Left>`, `<Right>`, `<Space>`, `<Enter>`, `<Tab>`, `<Esc>`, `<Backspace>`, `<Ctrl+C>`, `<Ctrl+D>`, and literal text" },
                                    "sessionId": { "type": "string", "description": "Optional PTY session id (`pty-1`, etc.); defaults to active tab" },
                                    "settleMs": { "type": "integer", "description": "Milliseconds to wait after sending keys before reading updated screen (default 220)" }
                                },
                                "required": ["keys"]
                            }
                        }
                    ]
                }
            }),
            "tools/call" => {
                let tool_name = params.get("name").and_then(Value::as_str).unwrap_or_default();
                let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
                let call_result = dispatch_mcp_tool(project_root, tool_name, &args);
                match call_result {
                    Ok(text) => json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": { "content": [{ "type": "text", "text": text }], "isError": false }
                    }),
                    Err(err) => json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": { "content": [{ "type": "text", "text": err }], "isError": true }
                    }),
                }
            }
            _ => json!({
                "jsonrpc": "2.0",
                "id": id,
                "error": { "code": -32601, "message": format!("Unknown method: {method}") }
            }),
        };

        serde_json::to_writer(&mut stdout, &reply)?;
        stdout.write_all(b"\n")?;
        stdout.flush()?;
    }
    Ok(())
}

fn dispatch_mcp_tool(project_root: &Path, name: &str, args: &Value) -> Result<String, String> {
    match name {
        "file_outline" => {
            let path = args
                .get("path")
                .or_else(|| args.get("rel_path"))
                .or_else(|| args.get("relPath"))
                .and_then(Value::as_str)
                .ok_or("Missing `path` argument")?;
            let syms = file_outline(project_root, path)?;
            serde_json::to_string_pretty(&syms).map_err(|e| e.to_string())
        }
        "workspace_symbols" => {
            let query = args.get("query").and_then(Value::as_str).unwrap_or_default();
            let limit = args.get("limit").and_then(Value::as_u64).unwrap_or(40).min(200) as usize;
            let syms = workspace_symbols(project_root, query, limit);
            serde_json::to_string_pretty(&syms).map_err(|e| e.to_string())
        }
        "goto_definition" => {
            let path = args
                .get("path")
                .or_else(|| args.get("rel_path"))
                .or_else(|| args.get("relPath"))
                .and_then(Value::as_str);
            let line = args.get("line").and_then(Value::as_u64).map(|v| v as u32);
            let col = args.get("column").and_then(Value::as_u64).map(|v| v as u32);
            let sym = args.get("symbol").and_then(Value::as_str);
            let defs = goto_definition(project_root, path, line, col, sym);
            serde_json::to_string_pretty(&defs).map_err(|e| e.to_string())
        }
        "call_hierarchy" => {
            let sym = args.get("symbol").and_then(Value::as_str).ok_or("Missing `symbol` argument")?;
            let limit = args.get("limit").and_then(Value::as_u64).unwrap_or(30).min(150) as usize;
            let res = call_hierarchy(project_root, sym, limit);
            serde_json::to_string_pretty(&res).map_err(|e| e.to_string())
        }
        "rename_symbol" => {
            let old = args
                .get("oldName")
                .or_else(|| args.get("old_name"))
                .and_then(Value::as_str)
                .ok_or("Missing `oldName` argument")?;
            let new = args
                .get("newName")
                .or_else(|| args.get("new_name"))
                .and_then(Value::as_str)
                .ok_or("Missing `newName` argument")?;
            let apply = args.get("apply").and_then(Value::as_bool).unwrap_or(false);
            let res = rename_symbol(project_root, old, new, apply)?;
            serde_json::to_string_pretty(&res).map_err(|e| e.to_string())
        }
        "find_identifier_occurrences" => {
            let ident = args.get("name").and_then(Value::as_str).ok_or("Missing `name` argument")?;
            let limit = args.get("limit").and_then(Value::as_u64).unwrap_or(60).min(250) as usize;
            let hits = find_identifier_occurrences(project_root, ident, limit);
            serde_json::to_string_pretty(&hits).map_err(|e| e.to_string())
        }
        "syntax_diagnostics" => {
            let paths: Option<Vec<String>> = args
                .get("paths")
                .and_then(Value::as_array)
                .map(|arr| arr.iter().filter_map(|v| v.as_str().map(str::to_owned)).collect());
            let diags = syntax_diagnostics(project_root, paths.as_deref(), 100);
            serde_json::to_string_pretty(&diags).map_err(|e| e.to_string())
        }
        "type_diagnostics" => {
            let limit = args.get("limit").and_then(Value::as_u64).unwrap_or(50).min(200) as usize;
            let diags = type_diagnostics(project_root, limit);
            serde_json::to_string_pretty(&diags).map_err(|e| e.to_string())
        }
        "semantic_search" => {
            let query = args.get("query").and_then(Value::as_str).ok_or("Missing `query` argument")?;
            let limit = args.get("limit").and_then(Value::as_u64).unwrap_or(8).min(30) as usize;
            let hits = semantic_search(project_root, None, query, limit);
            serde_json::to_string_pretty(&hits).map_err(|e| e.to_string())
        }
        "lsp_hover" => {
            let path = args
                .get("path")
                .or_else(|| args.get("rel_path"))
                .or_else(|| args.get("relPath"))
                .and_then(Value::as_str)
                .ok_or("Missing `path` argument")?;
            let line = args.get("line").and_then(Value::as_u64).unwrap_or(1) as u32;
            let col = args.get("column").and_then(Value::as_u64).unwrap_or(1) as u32;
            let res = lsp_hover(project_root, path, line, col)?;
            serde_json::to_string_pretty(&res).map_err(|e| e.to_string())
        }
        "lsp_references" => {
            let path = args
                .get("path")
                .or_else(|| args.get("rel_path"))
                .or_else(|| args.get("relPath"))
                .and_then(Value::as_str)
                .ok_or("Missing `path` argument")?;
            let line = args.get("line").and_then(Value::as_u64).unwrap_or(1) as u32;
            let col = args.get("column").and_then(Value::as_u64).unwrap_or(1) as u32;
            let inc = args.get("includeDeclaration").and_then(Value::as_bool).unwrap_or(true);
            let limit = args.get("limit").and_then(Value::as_u64).unwrap_or(60).min(250) as usize;
            let res = lsp_references(project_root, path, line, col, inc, limit)?;
            serde_json::to_string_pretty(&res).map_err(|e| e.to_string())
        }
        "lsp_code_actions" => {
            let path = args
                .get("path")
                .or_else(|| args.get("rel_path"))
                .or_else(|| args.get("relPath"))
                .and_then(Value::as_str)
                .ok_or("Missing `path` argument")?;
            let line = args.get("line").and_then(Value::as_u64).unwrap_or(1) as u32;
            let col = args.get("column").and_then(Value::as_u64).unwrap_or(1) as u32;
            let end_line = args.get("endLine").and_then(Value::as_u64).map(|v| v as u32);
            let end_col = args.get("endColumn").and_then(Value::as_u64).map(|v| v as u32);
            let apply = args.get("apply").and_then(Value::as_bool).unwrap_or(false);
            let title = args.get("actionTitle").and_then(Value::as_str);
            let res = lsp_code_actions(project_root, path, line, col, end_line, end_col, apply, title)?;
            serde_json::to_string_pretty(&res).map_err(|e| e.to_string())
        }
        "debug_adapters" => {
            let adapters = debug_adapters(project_root);
            serde_json::to_string_pretty(&adapters).map_err(|e| e.to_string())
        }
        "debug_session" => {
            let req = parse_debug_session_args(args)?;
            let report = debug_session(project_root, &req)?;
            serde_json::to_string_pretty(&report).map_err(|e| e.to_string())
        }
        "send_peer_message" => {
            let from = args.get("from").and_then(Value::as_str).unwrap_or("");
            let to = args.get("to").and_then(Value::as_str).unwrap_or("");
            let kind = args.get("kind").and_then(Value::as_str);
            let subject = args.get("subject").and_then(Value::as_str);
            let body = args.get("body").and_then(Value::as_str).unwrap_or("");
            let reply_to = args.get("replyTo").and_then(Value::as_str);
            let msg = crate::collab::send_peer_message(project_root, from, to, kind, subject, body, reply_to)?;
            serde_json::to_string_pretty(&msg).map_err(|e| e.to_string())
        }
        "read_peer_inbox" => {
            let agent_id = args.get("agentId").and_then(Value::as_str).unwrap_or("");
            let unread_only = args.get("unreadOnly").and_then(Value::as_bool).unwrap_or(true);
            let mark_read = args.get("markRead").and_then(Value::as_bool).unwrap_or(true);
            let limit = args.get("limit").and_then(Value::as_u64).unwrap_or(40) as usize;
            let msgs = crate::collab::read_peer_inbox(project_root, agent_id, unread_only, mark_read, limit)?;
            serde_json::to_string_pretty(&msgs).map_err(|e| e.to_string())
        }
        "repo_graph" => {
            let focus = args.get("focusFile").and_then(Value::as_str);
            let limit = args.get("limit").and_then(Value::as_u64).unwrap_or(20) as usize;
            let graph = crate::collab::build_repo_graph(project_root, focus, limit)?;
            serde_json::to_string_pretty(&graph).map_err(|e| e.to_string())
        }
        "claim_files" => {
            let owner = args.get("owner").and_then(Value::as_str).unwrap_or("");
            let paths: Vec<String> = args
                .get("paths")
                .and_then(Value::as_array)
                .map(|arr| arr.iter().filter_map(Value::as_str).map(str::to_owned).collect())
                .unwrap_or_default();
            let reason = args.get("reason").and_then(Value::as_str);
            let ttl_secs = args.get("ttlSecs").and_then(Value::as_u64);
            let out = crate::collab::claim_files(project_root, owner, &paths, reason, ttl_secs)?;
            serde_json::to_string_pretty(&out).map_err(|e| e.to_string())
        }
        "release_files" => {
            let owner = args.get("owner").and_then(Value::as_str);
            let paths: Option<Vec<String>> = args
                .get("paths")
                .and_then(Value::as_array)
                .map(|arr| arr.iter().filter_map(Value::as_str).map(str::to_owned).collect());
            let removed = crate::collab::release_files(project_root, owner, paths.as_deref())?;
            Ok(serde_json::json!({ "releasedCount": removed }).to_string())
        }
        "read_dev_logs" => {
            let tail_lines = args.get("tailLines").and_then(Value::as_u64).unwrap_or(80) as usize;
            let errors_only = args.get("errorsOnly").and_then(Value::as_bool).unwrap_or(false);
            let snap = crate::collab::read_dev_logs(project_root, tail_lines, errors_only)?;
            serde_json::to_string_pretty(&snap).map_err(|e| e.to_string())
        }
        "open_pty_pane" => {
            let command = args.get("command").and_then(Value::as_str);
            let title = args.get("title").and_then(Value::as_str);
            let rows = args.get("rows").and_then(Value::as_u64).map(|n| n as u16);
            let cols = args.get("cols").and_then(Value::as_u64).map(|n| n as u16);
            let settle_ms = args.get("settleMs").and_then(Value::as_u64).unwrap_or(220);
            let snap = crate::bento::mcp_open_pty_pane(project_root, command, title, rows, cols, settle_ms)?;
            serde_json::to_string_pretty(&snap).map_err(|e| e.to_string())
        }
        "read_pty_screen" => {
            let snap = crate::bento::mcp_read_pty_screen(project_root)?;
            serde_json::to_string_pretty(&snap).map_err(|e| e.to_string())
        }
        "send_pty_keys" => {
            let keys = args.get("keys").and_then(Value::as_str).ok_or_else(|| "Missing `keys` parameter".to_owned())?;
            let session_id = args.get("sessionId").and_then(Value::as_str);
            let settle_ms = args.get("settleMs").and_then(Value::as_u64).unwrap_or(220);
            let snap = crate::bento::mcp_send_pty_keys(project_root, keys, session_id, settle_ms)?;
            serde_json::to_string_pretty(&snap).map_err(|e| e.to_string())
        }
        other => Err(format!("Unknown tool: {other}")),
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DebugAdapterInfo {
    pub adapter: String,
    pub languages: Vec<String>,
    pub transport: String,
    pub installed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub resolved_path: Option<String>,
    pub install_hint: String,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DebugBreakpointSpec {
    pub path: String,
    pub line: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub condition: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DebugSessionRequest {
    pub program: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub adapter: Option<String>,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub breakpoints: Vec<DebugBreakpointSpec>,
    #[serde(default)]
    pub evaluate: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub timeout_ms: Option<u64>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DebugFrameSnapshot {
    pub id: i64,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    /// 1-based line.
    pub line: u32,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DebugVarSnapshot {
    pub scope: String,
    pub name: String,
    pub value: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub var_type: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DebugEvalSnapshot {
    pub expression: String,
    pub result: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub var_type: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DebugSessionReport {
    pub engine: String,
    pub adapter: String,
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stop_reason: Option<String>,
    pub stack_frames: Vec<DebugFrameSnapshot>,
    pub locals: Vec<DebugVarSnapshot>,
    pub evaluations: Vec<DebugEvalSnapshot>,
    pub output: String,
}

#[derive(Clone, Debug)]
pub struct DebugSlashOutcome {
    pub summary: String,
    pub prompt: Option<String>,
}

fn parse_debug_session_args(args: &Value) -> Result<DebugSessionRequest, String> {
    let program = args
        .get("program")
        .or_else(|| args.get("path"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or("Missing `program` argument")?
        .to_owned();
    let adapter =
        args.get("adapter").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).map(str::to_owned);
    let prog_args = args
        .get("args")
        .and_then(Value::as_array)
        .map(|arr| arr.iter().filter_map(|v| v.as_str().map(str::to_owned)).collect())
        .unwrap_or_default();
    let breakpoints = args
        .get("breakpoints")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|item| {
                    let path = item.get("path")?.as_str()?.trim().to_owned();
                    let line = item.get("line")?.as_u64()? as u32;
                    let condition = item
                        .get("condition")
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(str::to_owned);
                    (!path.is_empty() && line >= 1).then_some(DebugBreakpointSpec { path, line, condition })
                })
                .collect()
        })
        .unwrap_or_default();
    let evaluate = args
        .get("evaluate")
        .and_then(Value::as_array)
        .map(|arr| arr.iter().filter_map(|v| v.as_str().map(str::to_owned)).collect())
        .unwrap_or_default();
    let timeout_ms = args.get("timeoutMs").or_else(|| args.get("timeout_ms")).and_then(Value::as_u64);
    Ok(DebugSessionRequest { program, adapter, args: prog_args, breakpoints, evaluate, timeout_ms })
}

fn probe_adapter_binary(adapter: &str, cmd_name: &str) -> Option<PathBuf> {
    if let Some(p) = find_lsp_executable(cmd_name) {
        return Some(p);
    }
    if adapter == "lldb-dap"
        && cfg!(target_os = "macos")
        && let Ok(out) = Command::new("/usr/bin/xcrun").args(["-f", "lldb-dap"]).output()
        && out.status.success()
    {
        let p = PathBuf::from(String::from_utf8_lossy(&out.stdout).trim());
        if p.is_file() {
            return Some(p);
        }
    }
    if adapter == "debugpy"
        && let Some(py) = find_lsp_executable("python3")
        && let Ok(out) = Command::new(&py).args(["-c", "import debugpy; print(debugpy.__file__)"]).output()
        && out.status.success()
    {
        return Some(py);
    }
    None
}

/// Lists all `ide-dap` + `LanguageRegistry` debug adapters with installation probe results.
pub fn debug_adapters(_project_root: &Path) -> Vec<DebugAdapterInfo> {
    let eng = engine();
    let mut lang_by_adapter: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for lang in eng.registry.all() {
        if let Some(dbg) = &lang.debugger {
            lang_by_adapter.entry(dbg.adapter.clone()).or_default().push(lang.id.to_string());
        }
    }
    let catalog = [
        ("codelldb", &["rust", "c", "cpp"][..]),
        ("lldb-dap", &["rust", "c", "cpp", "swift"][..]),
        ("debugpy", &["python"][..]),
        ("delve", &["go"][..]),
        ("js-debug", &["javascript", "typescript"][..]),
        ("gdb", &["c", "cpp", "rust"][..]),
        ("netcoredbg", &["csharp"][..]),
        ("rdbg", &["ruby"][..]),
        ("java-debug", &["java", "kotlin"][..]),
    ];
    let mut out = Vec::with_capacity(catalog.len());
    for (adapter, fallback_langs) in catalog {
        let Some(cfg) = ide_dap::adapter::find_config(&eng.registry, adapter) else {
            continue;
        };
        let mut langs = lang_by_adapter.remove(adapter).unwrap_or_default();
        if langs.is_empty() {
            langs = fallback_langs.iter().map(|s| (*s).to_owned()).collect();
        }
        langs.sort();
        langs.dedup();
        let cmd_name = if cfg.command.trim().is_empty() { adapter } else { cfg.command.as_str() };
        let resolved = probe_adapter_binary(adapter, cmd_name);
        out.push(DebugAdapterInfo {
            adapter: adapter.to_owned(),
            languages: langs,
            transport: cfg.transport,
            installed: resolved.is_some(),
            resolved_path: resolved.map(|p| p.display().to_string()),
            install_hint: cfg.install_hint.unwrap_or_default(),
        });
    }
    out
}

fn infer_adapter_for_program(project_root: &Path, program: &str) -> String {
    let ext = Path::new(program).extension().and_then(|s| s.to_str()).unwrap_or_default().to_ascii_lowercase();
    match ext.as_str() {
        "py" => "debugpy".into(),
        "go" => "delve".into(),
        "js" | "mjs" | "cjs" | "ts" => "js-debug".into(),
        "rb" => "rdbg".into(),
        "dll" => "netcoredbg".into(),
        _ => {
            if probe_adapter_binary("codelldb", "codelldb").is_some() {
                "codelldb".into()
            } else if probe_adapter_binary("lldb-dap", "lldb-dap").is_some() {
                "lldb-dap".into()
            } else if project_root.join("pyproject.toml").is_file() {
                "debugpy".into()
            } else {
                "codelldb".into()
            }
        }
    }
}

fn sanitize_rel_program(project_root: &Path, program: &str) -> Result<PathBuf, String> {
    let clean = program.trim().trim_start_matches("./");
    let rel = Path::new(clean);
    if clean.is_empty() || rel.is_absolute() || rel.components().any(|c| !matches!(c, std::path::Component::Normal(_)))
    {
        return Err(format!("Refusing debug target outside workspace: {program}"));
    }
    let full = project_root.join(rel);
    let meta = fs::symlink_metadata(&full).map_err(|_| format!("Debug target not found: {clean}"))?;
    if meta.file_type().is_symlink() || !meta.is_file() {
        return Err(format!("Debug target is not a regular file: {clean}"));
    }
    Ok(full)
}

async fn execute_dap_session_async(
    project_root: &Path,
    req: &DebugSessionRequest,
    adapter_name: &str,
    program_full: &Path,
    custom_launcher: Option<Arc<dyn ide_dap::adapter::AdapterLauncher>>,
) -> Result<DebugSessionReport, String> {
    let registry =
        Arc::new(LanguageRegistry::load(None).unwrap_or_else(|_| LanguageRegistry::from_configs(Vec::new())));
    let manager = match custom_launcher {
        Some(launcher) => ide_dap::DebugManager::with_launcher(registry, launcher),
        None => ide_dap::DebugManager::new(registry),
    };

    let mut by_file: BTreeMap<PathBuf, Vec<ide_dap::Breakpoint>> = BTreeMap::new();
    for bp in &req.breakpoints {
        let bp_clean = bp.path.trim().trim_start_matches("./");
        let bp_rel = Path::new(bp_clean);
        if bp_clean.is_empty()
            || bp_rel.is_absolute()
            || bp_rel.components().any(|c| !matches!(c, std::path::Component::Normal(_)))
        {
            continue;
        }
        by_file.entry(project_root.join(bp_rel)).or_default().push(ide_dap::Breakpoint {
            line: bp.line.saturating_sub(1),
            condition: bp.condition.clone(),
            hit_condition: None,
            log_message: None,
            enabled: true,
        });
    }
    for (file_path, bps) in by_file {
        let _ = manager.set_breakpoints("tui-mcp", file_path, bps).await;
    }

    let (ev_tx, mut ev_rx) = tokio::sync::mpsc::unbounded_channel::<ide_core::event::DebugEvent>();
    let sink: ide_core::SharedSink = Arc::new(move |ide_ev: ide_core::IdeEvent| {
        if let ide_core::IdeEvent::Debug { event, .. } = ide_ev {
            let _ = ev_tx.send(event);
        }
    });
    let owner = ide_dap::SessionOwner::new("tui-mcp", sink);
    let launch_cfg = ide_dap::LaunchConfig {
        name: format!("tui-debug:{}", req.program),
        adapter: adapter_name.to_owned(),
        request: "launch".into(),
        program: Some(program_full.display().to_string()),
        args: req.args.clone(),
        cwd: Some(ide_core::IpcPath(project_root.to_path_buf())),
        env: BTreeMap::new(),
        extra_json: None,
    };

    let timeout = Duration::from_millis(req.timeout_ms.unwrap_or(12_000).clamp(500, 30_000));
    let session_id = match tokio::time::timeout(timeout, manager.start(launch_cfg, owner)).await {
        Ok(Ok(id)) => id,
        Ok(Err(e)) => {
            manager.stop_key("tui-mcp").await;
            return Err(e.to_string());
        }
        Err(_) => {
            manager.stop_key("tui-mcp").await;
            return Err(format!("DAP session timed out starting `{adapter_name}`"));
        }
    };

    let mut output_buf = String::new();
    let mut stopped: Option<(i64, String)> = None;
    let mut status = "terminated".to_owned();
    let deadline = tokio::time::Instant::now() + timeout;

    loop {
        let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
        if remaining.is_zero() {
            status = "timed_out".into();
            break;
        }
        match tokio::time::timeout(remaining, ev_rx.recv()).await {
            Ok(Some(ide_core::event::DebugEvent::Output { output, .. })) => {
                if output_buf.len() < 16 * 1024 {
                    output_buf.push_str(&output);
                }
            }
            Ok(Some(ide_core::event::DebugEvent::Stopped { thread_id, reason, description, .. })) => {
                let full_reason = match description.filter(|d| !d.trim().is_empty()) {
                    Some(desc) => format!("{reason}: {desc}"),
                    None => reason,
                };
                status = "stopped".into();
                stopped = Some((thread_id, full_reason));
                break;
            }
            Ok(Some(ide_core::event::DebugEvent::Exited { code })) => {
                status = format!("exited({code})");
                break;
            }
            Ok(Some(ide_core::event::DebugEvent::Terminated)) | Ok(None) => {
                break;
            }
            Ok(Some(_)) => {}
            Err(_) => {
                status = "timed_out".into();
                break;
            }
        }
    }

    let mut stack_frames = Vec::new();
    let mut locals = Vec::new();
    let mut evaluations = Vec::new();
    let mut stop_reason = None;

    if let Some((stopped_tid, reason)) = stopped {
        stop_reason = Some(reason);
        let tid = if stopped_tid > 0 {
            stopped_tid
        } else {
            manager.threads(session_id).await.ok().and_then(|ts| ts.first().map(|t| t.id)).unwrap_or(1)
        };
        if let Ok(frames) = manager.stack_trace(session_id, tid).await {
            for f in frames.iter().take(16) {
                let rel_path = f.path.as_ref().map(|ipc| {
                    ipc.0
                        .strip_prefix(project_root)
                        .map(|p| p.to_string_lossy().replace('\\', "/"))
                        .unwrap_or_else(|_| ipc.0.display().to_string())
                });
                stack_frames.push(DebugFrameSnapshot {
                    id: f.id,
                    name: f.name.clone(),
                    path: rel_path,
                    line: f.line + 1,
                });
            }
        }
        let top_frame_id = stack_frames.first().map(|f| f.id);
        if let Some(fid) = top_frame_id
            && let Ok(scopes) = manager.scopes(session_id, fid).await
        {
            for scope in scopes.into_iter().filter(|s| !s.expensive).take(2) {
                if let Ok(vars) = manager.variables(session_id, scope.variables_reference).await {
                    for v in vars.into_iter().take(24) {
                        locals.push(DebugVarSnapshot {
                            scope: scope.name.clone(),
                            name: v.name,
                            value: v.value,
                            var_type: v.type_name,
                        });
                    }
                }
            }
        }
        for expr in req.evaluate.iter().take(12) {
            match manager.evaluate(session_id, top_frame_id, expr.clone()).await {
                Ok(val) => evaluations.push(DebugEvalSnapshot {
                    expression: expr.clone(),
                    result: val.value,
                    var_type: val.type_name,
                }),
                Err(err) => evaluations.push(DebugEvalSnapshot {
                    expression: expr.clone(),
                    result: format!("<error: {err}>"),
                    var_type: None,
                }),
            }
        }
    }

    let _ = manager.stop(session_id).await;
    manager.stop_key("tui-mcp").await;

    Ok(DebugSessionReport {
        engine: "ide-dap".into(),
        adapter: adapter_name.to_owned(),
        status,
        stop_reason,
        stack_frames,
        locals,
        evaluations,
        output: output_buf.trim().to_owned(),
    })
}

fn run_python_pdb_fallback(
    project_root: &Path,
    req: &DebugSessionRequest,
    program_full: &Path,
) -> Result<DebugSessionReport, String> {
    let py = find_lsp_executable("python3").ok_or("Neither `debugpy` nor `python3` is installed")?;
    let mut script_cmds = String::new();
    for bp in &req.breakpoints {
        let bp_clean = bp.path.trim().trim_start_matches("./");
        if let Some(cond) = bp.condition.as_deref().filter(|s| !s.trim().is_empty()) {
            script_cmds.push_str(&format!("b {bp_clean}:{}, {cond}\n", bp.line));
        } else {
            script_cmds.push_str(&format!("b {bp_clean}:{}\n", bp.line));
        }
    }
    script_cmds.push_str("c\n");
    script_cmds.push_str("p ('__TC_LOCALS__', {k: repr(v) for k, v in locals().items() if not k.startswith('__')})\n");
    for expr in req.evaluate.iter().take(12) {
        let safe_expr = expr.replace('\n', " ");
        script_cmds.push_str(&format!("p ('__TC_EVAL__', {safe_expr:?}, repr({safe_expr}))\n"));
    }
    script_cmds.push_str("w\nq\n");

    let mut cmd = Command::new(py);
    ide_core::process::own_group(&mut cmd);
    cmd.arg("-m")
        .arg("pdb")
        .arg(program_full)
        .args(&req.args)
        .current_dir(project_root)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let mut child = cmd.spawn().map_err(|e| format!("Failed to spawn `python3 -m pdb`: {e}"))?;
    if let Some(mut child_in) = child.stdin.take() {
        let _ = child_in.write_all(script_cmds.as_bytes());
    }
    let timeout = Duration::from_millis(req.timeout_ms.unwrap_or(10_000).clamp(500, 30_000));
    let start = Instant::now();
    let mut timed_out = false;
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if start.elapsed() >= timeout => {
                timed_out = true;
                ide_core::process::kill_tree_of(child.id());
                let _ = child.kill();
                break;
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(25)),
            Err(e) => return Err(format!("Error waiting for pdb: {e}")),
        }
    }
    let out = child.wait_with_output().map_err(|e| format!("pdb output error: {e}"))?;
    let combined = format!("{}\n{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));

    let mut stack_frames = Vec::new();
    let mut locals = Vec::new();
    let mut evaluations = Vec::new();

    for line in combined.lines() {
        let trimmed = line.trim().trim_start_matches("(Pdb)").trim();
        if let Some(rest) = trimmed.strip_prefix('>')
            && let Some((file_part, fn_part)) = rest.trim().rsplit_once('(')
            && let Some((raw_path, line_part)) = file_part.rsplit_once('(')
            && let Ok(line_no) = line_part.trim_end_matches(')').parse::<u32>()
        {
            let fn_name = fn_part.trim_end_matches("()").trim_end_matches(')').to_owned();
            let rel = Path::new(raw_path.trim())
                .strip_prefix(project_root)
                .map(|p| p.to_string_lossy().replace('\\', "/"))
                .unwrap_or_else(|_| raw_path.trim().to_owned());
            stack_frames.push(DebugFrameSnapshot {
                id: stack_frames.len() as i64 + 1,
                name: fn_name,
                path: Some(rel),
                line: line_no,
            });
        } else if trimmed.starts_with("('__TC_LOCALS__',") {
            if let Some(dict_start) = trimmed.find('{')
                && let Some(dict_end) = trimmed.rfind('}')
            {
                let body = &trimmed[dict_start + 1..dict_end];
                for pair in body.split(", '") {
                    let clean_pair = pair.trim().trim_start_matches('\'');
                    if let Some((k, v)) = clean_pair.split_once("': ") {
                        locals.push(DebugVarSnapshot {
                            scope: "Locals".into(),
                            name: k.trim_matches('\'').to_owned(),
                            value: v.trim_matches('\'').to_owned(),
                            var_type: None,
                        });
                    }
                }
            }
        } else if let Some(eval_body) = trimmed.strip_prefix("('__TC_EVAL__', ")
            && let Some(stripped) = eval_body.strip_suffix(')')
            && let Some((expr_part, val_part)) = stripped.split_once(", ")
        {
            evaluations.push(DebugEvalSnapshot {
                expression: expr_part.trim_matches('"').trim_matches('\'').to_owned(),
                result: val_part.trim_matches('\'').trim_matches('"').to_owned(),
                var_type: None,
            });
        }
    }

    let stopped = !stack_frames.is_empty() && !req.breakpoints.is_empty();
    Ok(DebugSessionReport {
        engine: "python3-pdb-fallback".into(),
        adapter: "pdb".into(),
        status: if timed_out {
            "timed_out".into()
        } else if stopped {
            "stopped".into()
        } else {
            "terminated".into()
        },
        stop_reason: stopped.then(|| "breakpoint".into()),
        stack_frames,
        locals,
        evaluations,
        output: combined.chars().take(4096).collect::<String>().trim().to_owned(),
    })
}

/// Runs a bounded headless debug session via `ide_dap::DebugManager` (with `python3 -m pdb` fallback).
pub fn debug_session(project_root: &Path, req: &DebugSessionRequest) -> Result<DebugSessionReport, String> {
    let program_full = sanitize_rel_program(project_root, &req.program)?;
    let adapter_name = req.adapter.clone().unwrap_or_else(|| infer_adapter_for_program(project_root, &req.program));

    if adapter_name == "debugpy" && probe_adapter_binary("debugpy", "debugpy-adapter").is_none() {
        return run_python_pdb_fallback(project_root, req, &program_full);
    }

    let proj = project_root.to_path_buf();
    let req_clone = req.clone();
    let adapter_clone = adapter_name.clone();
    let prog_clone = program_full.clone();
    std::thread::spawn(move || {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .map_err(|e| format!("Failed to build Tokio runtime for DAP: {e}"))?;
        rt.block_on(execute_dap_session_async(&proj, &req_clone, &adapter_clone, &prog_clone, None))
    })
    .join()
    .map_err(|_| "DAP worker thread panicked".to_owned())?
}

/// Parses and executes `/debug [adapters | <program> [@file:line ...] [expr ...]]`.
pub fn run_debug_slash(project_root: &Path, raw_spec: &str) -> Result<DebugSlashOutcome, String> {
    let trimmed = raw_spec.trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("adapters") || trimmed.eq_ignore_ascii_case("status") {
        let adapters = debug_adapters(project_root);
        let ready: Vec<String> = adapters.iter().filter(|a| a.installed).map(|a| a.adapter.clone()).collect();
        let summary = if ready.is_empty() {
            format!(
                "DAP adapters probed ({} registered) · python3 pdb fallback active · install codelldb / debugpy / delve for native DAP.",
                adapters.len()
            )
        } else {
            format!("DAP ready: {} · usage: `/debug <program> @file:line [watch_expr]`", ready.join(", "))
        };
        return Ok(DebugSlashOutcome { summary, prompt: None });
    }

    let mut program: Option<String> = None;
    let mut breakpoints = Vec::new();
    let mut evaluate = Vec::new();
    for tok in trimmed.split_whitespace() {
        if let Some(bp_tok) = tok.strip_prefix('@')
            && let Some((file, line_str)) = bp_tok.rsplit_once(':')
            && let Ok(line) = line_str.parse::<u32>()
        {
            breakpoints.push(DebugBreakpointSpec { path: file.to_owned(), line, condition: None });
        } else if program.is_none() {
            program = Some(tok.to_owned());
        } else {
            evaluate.push(tok.to_owned());
        }
    }
    let Some(program) = program else {
        return Err("Usage: /debug <program> [@file:line ...] [watch_expr ...]".into());
    };
    let req = DebugSessionRequest {
        program: program.clone(),
        adapter: None,
        args: Vec::new(),
        breakpoints,
        evaluate,
        timeout_ms: Some(12_000),
    };
    let report = debug_session(project_root, &req)?;
    let top_loc = report
        .stack_frames
        .first()
        .map(|f| format!("{}:{} ({})", f.path.as_deref().unwrap_or("?"), f.line, f.name))
        .unwrap_or_else(|| report.status.clone());
    let summary = format!(
        "Debugger ({}) {} at {top_loc} · {} locals · {} evals",
        report.adapter,
        report.status,
        report.locals.len(),
        report.evaluations.len()
    );
    let report_json = serde_json::to_string_pretty(&report).unwrap_or_default();
    let prompt = format!(
        "Analyze this live `{}` debugger capture for `{program}` and propose the root-cause fix:\n\n```json\n{report_json}\n```",
        report.engine
    );
    Ok(DebugSlashOutcome { summary, prompt: Some(prompt) })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tree_sitter_outline_symbols_occurrences_diagnostics_and_hunk_apply_work() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let cache_dir = temp.path().join("state");
        fs::create_dir_all(root.join("src")).unwrap();
        fs::write(
            root.join("src/auth.rs"),
            "pub struct TokenValidator {\n    secret: String,\n}\n\nimpl TokenValidator {\n    // verify_jwt comment ignored\n    pub fn verify_jwt(&self, raw: &str) -> bool {\n        let msg = \"verify_jwt string ignored\";\n        validate_signature(raw) && !msg.is_empty()\n    }\n}\n\nfn validate_signature(s: &str) -> bool {\n    !s.is_empty()\n}\n\npub fn caller(v: &TokenValidator) -> bool {\n    v.verify_jwt(\"abc\")\n}\n",
        )
        .unwrap();
        fs::write(root.join("src/broken.rs"), "pub fn oops( {\n    let x = 1\n}\n").unwrap();

        // 1. File outline extracts struct + impl method + free fn with exact 1-based lines
        let outline = file_outline(root, "src/auth.rs").unwrap();
        assert!(outline.iter().any(|s| s.name == "TokenValidator" && s.line == 1));
        assert!(outline.iter().any(|s| s.name == "verify_jwt" && s.line == 7));

        // 2. Workspace symbol search & Go-to-Definition (both lexical local & cross-file symbol)
        let syms = workspace_symbols(root, "verify", 10);
        assert_eq!(syms[0].name, "verify_jwt");
        let local_def = goto_definition(root, Some("src/auth.rs"), Some(9), Some(38), None);
        assert_eq!(local_def[0].name, "msg");
        assert_eq!(local_def[0].line, 8);
        let sym_def = goto_definition(root, None, None, None, Some("validate_signature"));
        assert_eq!(sym_def[0].line, 13);

        // 3. Call Hierarchy resolves incoming caller (`caller`) and outgoing callee (`validate_signature`)!
        let ch = call_hierarchy(root, "verify_jwt", 10);
        assert_eq!(ch.incoming_callers.len(), 1);
        assert_eq!(ch.incoming_callers[0].caller_symbol, "caller");
        assert!(ch.outgoing_callees.contains(&"validate_signature".to_owned()));

        // 4. Semantic `@codebase` BM25 + subword search ranks `TokenValidator::verify_jwt` for conceptual query!
        let chunks = semantic_search(root, Some(&cache_dir), "jwt signature token validator", 5);
        assert!(!chunks.is_empty());
        assert_eq!(chunks[0].rel_path, "src/auth.rs");
        assert!(cache_dir.join("codebase-index.json").is_file());

        // 5. AST-safe rename_symbol updates only code identifiers, leaving comments & string literals untouched!
        let preview = rename_symbol(root, "verify_jwt", "check_jwt_token", false).unwrap();
        assert_eq!(preview.total_replacements, 2);
        assert!(!preview.applied);
        let applied = rename_symbol(root, "verify_jwt", "check_jwt_token", true).unwrap();
        assert_eq!(applied.total_replacements, 2);
        let updated_auth = fs::read_to_string(root.join("src/auth.rs")).unwrap();
        assert!(updated_auth.contains("pub fn check_jwt_token("));
        assert!(updated_auth.contains("v.check_jwt_token(\"abc\")"));
        assert!(updated_auth.contains("// verify_jwt comment ignored"));
        assert!(updated_auth.contains("\"verify_jwt string ignored\""));

        // 6. Syntax diagnostics detect broken Rust AST nodes
        let diags = syntax_diagnostics(root, Some(&["src/broken.rs".into(), "src/auth.rs".into()]), 20);
        assert!(!diags.is_empty());
        assert!(diags.iter().all(|d| d.rel_path == "src/broken.rs"));

        // 7. Interactive single-hunk parsing + surgical git apply / reverse-apply
        Command::new("git").args(["init"]).current_dir(root).output().unwrap();
        Command::new("git").args(["config", "user.email", "t@example.com"]).current_dir(root).output().unwrap();
        Command::new("git").args(["config", "user.name", "T"]).current_dir(root).output().unwrap();
        fs::write(root.join("calc.rs"), "fn a() -> i32 {\n    1\n}\n\n\n\n\nfn b() -> i32 {\n    2\n}\n").unwrap();
        Command::new("git").args(["add", "calc.rs"]).current_dir(root).output().unwrap();
        Command::new("git").args(["commit", "-m", "base"]).current_dir(root).output().unwrap();

        fs::write(root.join("calc.rs"), "fn a() -> i32 {\n    10\n}\n\n\n\n\nfn b() -> i32 {\n    20\n}\n").unwrap();
        let diff_out = Command::new("git").args(["diff", "-U1", "calc.rs"]).current_dir(root).output().unwrap();
        let diff_str = String::from_utf8_lossy(&diff_out.stdout);
        let hunks = parse_unified_diff_hunks(&diff_str);
        assert_eq!(hunks.len(), 2, "expected 2 independent hunks: {diff_str}");

        // Revert ONLY hunk #0 (`10` -> `1`) while keeping hunk #1 (`20`) intact!
        apply_single_hunk(root, &hunks[0].patch_text, true).unwrap();
        let after_partial = fs::read_to_string(root.join("calc.rs")).unwrap();
        assert!(after_partial.contains("    1\n") && after_partial.contains("    20\n"), "got: {after_partial}");
    }

    #[cfg(unix)]
    #[test]
    fn a_fed_program_that_talks_before_it_listens_does_not_hang_us() {
        // More output than a pipe holds, written before any input is read, and more input
        // than a pipe holds: feeding first and reading afterwards would wait for ever.
        let script = "head -c 300000 /dev/zero; head -c 300000 /dev/zero >&2; cat >/dev/null; echo done >&2; exit 3";
        let input = vec![b'x'; 300_000];
        let (ok, stderr) =
            run_fed("sh", Command::new("sh").args(["-c", script]), &input, Duration::from_secs(30)).unwrap();
        assert!(!ok);
        assert!(stderr.ends_with("done\n"));

        // One that never finishes is stopped at the limit, with what it started.
        let started = Instant::now();
        let hung = run_fed("sleeper", Command::new("sh").args(["-c", "sleep 60"]), b"", Duration::from_millis(300));
        assert_eq!(hung.unwrap_err(), "sleeper timed out after 0s");
        assert!(started.elapsed() < Duration::from_secs(20));

        // One that exits without reading its input is reported by its status, not as a write error.
        let (ok, _) =
            run_fed("sh", Command::new("sh").args(["-c", "exit 0"]), &input, Duration::from_secs(30)).unwrap();
        assert!(ok);
    }

    #[test]
    fn the_language_server_pool_is_bounded_and_drops_what_is_stale() {
        let t0 = Instant::now();
        let at = |secs: u64| t0 + Duration::from_secs(secs);
        // (last used, still running)
        let mut pool: HashMap<&str, (Instant, bool)> =
            [("a", (at(5), true)), ("b", (at(1), true)), ("c", (at(9), true)), ("dead", (at(8), false))].into();
        let stale = |entry: &mut (Instant, bool)| !entry.1;
        let used = |entry: &(Instant, bool)| entry.0;

        // A server that has gone is dropped; a wanted key that is present evicts nobody.
        make_room(&mut pool, &"a", 3, stale, used);
        assert_eq!(pool.len(), 3);
        // A new key at the cap takes the place of the one used longest ago.
        make_room(&mut pool, &"new", 3, stale, used);
        assert!(!pool.contains_key("b"));
        assert_eq!(pool.len(), 2);
        pool.insert("new", (at(10), true));
        // The wanted entry is kept even when it is itself stale, so its caller decides.
        pool.get_mut("new").unwrap().1 = false;
        make_room(&mut pool, &"new", 3, stale, used);
        assert!(pool.contains_key("new"));
        assert_eq!(pool.len(), 3);
    }

    #[test]
    fn headless_lsp_bridge_hover_references_definition_code_actions_and_ast_fallback_work() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        fs::create_dir_all(root.join("src")).unwrap();
        fs::write(
            root.join("src/service.py"),
            "# Validates checkout payment intents.\ndef verify_payment(amount_cents: int) -> bool:\n    return amount_cents > 0\n\ndef run_checkout() -> bool:\n    return verify_payment(500)\n",
        )
        .unwrap();

        // 1. AST + doc-comment fallback when LSP is disabled (thread-local in unit tests — zero cross-thread races):
        TEST_LSP_CONFIG.with(|c| *c.borrow_mut() = TestLspConfig::Disabled);
        let fb_hover = lsp_hover(root, "src/service.py", 6, 14).unwrap();
        assert_eq!(fb_hover.source, "ast-fallback");
        assert!(fb_hover.hover.contains("def verify_payment"), "got: {}", fb_hover.hover);
        assert!(fb_hover.hover.contains("Validates checkout payment intents"), "got: {}", fb_hover.hover);

        let fb_refs = lsp_references(root, "src/service.py", 2, 6, true, 20).unwrap();
        assert_eq!(fb_refs.source, "ast-fallback");
        assert_eq!(fb_refs.total, 2);

        // 2. Real Content-Length STDIO JSON-RPC LSP roundtrip (including server->client `workspace/configuration`!):
        let mock_lsp = root.join("mock_lsp.py");
        fs::write(
            &mock_lsp,
            r#"#!/usr/bin/env python3
import json, sys

def read_msg():
    length = None
    while True:
        line = sys.stdin.buffer.readline()
        if not line:
            return None
        s = line.decode('utf-8').strip()
        if not s:
            break
        if s.lower().startswith('content-length:'):
            length = int(s.split(':', 1)[1].strip())
    if not length:
        return None
    body = sys.stdin.buffer.read(length)
    return json.loads(body.decode('utf-8'))

def send_msg(obj):
    raw = json.dumps(obj).encode('utf-8')
    sys.stdout.buffer.write(f'Content-Length: {len(raw)}\r\n\r\n'.encode('utf-8') + raw)
    sys.stdout.buffer.flush()

last_uri = None
while True:
    msg = read_msg()
    if msg is None:
        break
    method = msg.get('method')
    req_id = msg.get('id')
    if method == 'initialize':
        send_msg({'jsonrpc': '2.0', 'id': req_id, 'result': {'capabilities': {'hoverProvider': True, 'definitionProvider': True, 'referencesProvider': True, 'codeActionProvider': True}}})
    elif method == 'textDocument/didOpen':
        last_uri = msg['params']['textDocument']['uri']
    elif method == 'textDocument/hover':
        # Exercise server->client workspace/configuration request mid-flight!
        send_msg({'jsonrpc': '2.0', 'id': 999, 'method': 'workspace/configuration', 'params': {'items': [{'section': 'python'}]}})
        cfg_reply = read_msg()
        assert cfg_reply and cfg_reply.get('id') == 999
        send_msg({'jsonrpc': '2.0', 'id': req_id, 'result': {'contents': {'kind': 'markdown', 'value': '```python\n(function) verify_payment(amount_cents: int) -> bool\n```\nCompiler-exact inferred signature'}}})
    elif method == 'textDocument/definition':
        send_msg({'jsonrpc': '2.0', 'id': req_id, 'result': [{'uri': last_uri, 'range': {'start': {'line': 1, 'character': 4}, 'end': {'line': 1, 'character': 18}}}]})
    elif method == 'textDocument/references':
        send_msg({'jsonrpc': '2.0', 'id': req_id, 'result': [
            {'uri': last_uri, 'range': {'start': {'line': 1, 'character': 4}, 'end': {'line': 1, 'character': 18}}},
            {'uri': last_uri, 'range': {'start': {'line': 5, 'character': 11}, 'end': {'line': 5, 'character': 25}}}
        ]})
    elif method == 'textDocument/codeAction':
        send_msg({'jsonrpc': '2.0', 'id': req_id, 'result': [{
            'title': 'Add strict positive guard comment',
            'kind': 'quickfix',
            'isPreferred': True,
            'edit': {
                'changes': {
                    last_uri: [
                        {'range': {'start': {'line': 0, 'character': 0}, 'end': {'line': 0, 'character': 0}}, 'newText': 'from typing import Final\n'}
                    ]
                }
            }
        }]})
"#,
        )
        .unwrap();

        struct ResetTestLsp;
        impl Drop for ResetTestLsp {
            fn drop(&mut self) {
                TEST_LSP_CONFIG.with(|c| *c.borrow_mut() = TestLspConfig::Disabled);
            }
        }
        let _reset_lsp = ResetTestLsp;
        TEST_LSP_CONFIG.with(|c| {
            *c.borrow_mut() = TestLspConfig::Override(format!("python3 {}", mock_lsp.display()));
        });

        let hover_json =
            dispatch_mcp_tool(root, "lsp_hover", &json!({ "path": "src/service.py", "line": 6, "column": 14 }))
                .unwrap();
        let hover_res: LspHoverResult = serde_json::from_str(&hover_json).unwrap();
        assert_eq!(hover_res.source, "lsp:mock-lsp");
        assert!(hover_res.hover.contains("Compiler-exact inferred signature"));

        let defs = goto_definition(root, Some("src/service.py"), Some(6), Some(14), None);
        assert_eq!(defs.len(), 1);
        assert_eq!(defs[0].line, 2);
        assert_eq!(defs[0].detail.as_deref(), Some("compiler-exact LSP definition"));

        let refs_json =
            dispatch_mcp_tool(root, "lsp_references", &json!({ "path": "src/service.py", "line": 2, "column": 6 }))
                .unwrap();
        let refs_res: LspReferencesResult = serde_json::from_str(&refs_json).unwrap();
        assert_eq!(refs_res.source, "lsp:mock-lsp");
        assert_eq!(refs_res.total, 2);

        let ca_apply_json = dispatch_mcp_tool(
            root,
            "lsp_code_actions",
            &json!({ "path": "src/service.py", "line": 1, "column": 1, "apply": true, "actionTitle": "strict positive" }),
        )
        .unwrap();
        let ca_res: LspCodeActionsResult = serde_json::from_str(&ca_apply_json).unwrap();
        assert!(ca_res.applied);
        assert_eq!(ca_res.modified_files, vec!["src/service.py"]);
        let edited = fs::read_to_string(root.join("src/service.py")).unwrap();
        assert!(edited.starts_with("from typing import Final\n"));
    }

    #[test]
    fn agentic_debugger_ide_dap_wire_and_pdb_fallback_and_timeout_cleanup_work() {
        use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader as TokioBufReader};

        struct DuplexDapLauncher;
        impl ide_dap::adapter::AdapterLauncher for DuplexDapLauncher {
            fn launch(
                &self,
                _spec: ide_dap::adapter::AdapterSpec,
                _reuse_port: Option<u16>,
            ) -> ide_dap::adapter::LaunchFuture {
                Box::pin(async move {
                    let (client_io, server_io) = tokio::io::duplex(64 * 1024);
                    let (client_r, client_w) = tokio::io::split(client_io);
                    let (server_r, mut server_w) = tokio::io::split(server_io);

                    tokio::spawn(async move {
                        let mut reader = TokioBufReader::new(server_r);
                        let mut seq = 1u64;
                        async fn send_dap(w: &mut tokio::io::WriteHalf<tokio::io::DuplexStream>, msg: Value) -> bool {
                            let bytes = serde_json::to_vec(&msg).unwrap();
                            let hdr = format!("Content-Length: {}\r\n\r\n", bytes.len());
                            w.write_all(hdr.as_bytes()).await.is_ok()
                                && w.write_all(&bytes).await.is_ok()
                                && w.flush().await.is_ok()
                        }
                        loop {
                            let mut len: Option<usize> = None;
                            let mut line = String::new();
                            loop {
                                line.clear();
                                match reader.read_line(&mut line).await {
                                    Ok(0) | Err(_) => return,
                                    Ok(_) => {
                                        let t = line.trim();
                                        if t.is_empty() {
                                            break;
                                        }
                                        if let Some((k, v)) = t.split_once(':')
                                            && k.trim().eq_ignore_ascii_case("content-length")
                                        {
                                            len = v.trim().parse().ok();
                                        }
                                    }
                                }
                            }
                            let Some(n) = len else { return };
                            let mut body = vec![0u8; n];
                            if reader.read_exact(&mut body).await.is_err() {
                                return;
                            }
                            let Ok(req) = serde_json::from_slice::<Value>(&body) else { return };
                            let req_seq = req.get("seq").and_then(Value::as_u64).unwrap_or(1);
                            let cmd = req.get("command").and_then(Value::as_str).unwrap_or_default();
                            match cmd {
                                "initialize" => {
                                    let _ = send_dap(
                                        &mut server_w,
                                        json!({
                                            "seq": seq,
                                            "type": "response",
                                            "request_seq": req_seq,
                                            "success": true,
                                            "command": "initialize",
                                            "body": { "supportsConfigurationDoneRequest": true, "supportsConditionalBreakpoints": true }
                                        }),
                                    )
                                    .await;
                                    seq += 1;
                                    let _ = send_dap(
                                        &mut server_w,
                                        json!({ "seq": seq, "type": "event", "event": "initialized" }),
                                    )
                                    .await;
                                    seq += 1;
                                }
                                "setBreakpoints" => {
                                    let bps = req["arguments"]["breakpoints"]
                                        .as_array()
                                        .map(|arr| {
                                            arr.iter()
                                                .map(|b| json!({ "verified": true, "line": b["line"] }))
                                                .collect::<Vec<_>>()
                                        })
                                        .unwrap_or_default();
                                    let _ = send_dap(
                                        &mut server_w,
                                        json!({
                                            "seq": seq,
                                            "type": "response",
                                            "request_seq": req_seq,
                                            "success": true,
                                            "command": "setBreakpoints",
                                            "body": { "breakpoints": bps }
                                        }),
                                    )
                                    .await;
                                    seq += 1;
                                }
                                "launch" | "configurationDone" => {
                                    let _ = send_dap(
                                        &mut server_w,
                                        json!({
                                            "seq": seq,
                                            "type": "response",
                                            "request_seq": req_seq,
                                            "success": true,
                                            "command": cmd,
                                            "body": {}
                                        }),
                                    )
                                    .await;
                                    seq += 1;
                                    if cmd == "configurationDone" {
                                        let _ = send_dap(
                                            &mut server_w,
                                            json!({
                                                "seq": seq,
                                                "type": "event",
                                                "event": "output",
                                                "body": { "category": "stdout", "output": "booting checkout worker\n" }
                                            }),
                                        )
                                        .await;
                                        seq += 1;
                                        let _ = send_dap(
                                            &mut server_w,
                                            json!({
                                                "seq": seq,
                                                "type": "event",
                                                "event": "stopped",
                                                "body": {
                                                    "reason": "breakpoint",
                                                    "threadId": 7,
                                                    "allThreadsStopped": true
                                                }
                                            }),
                                        )
                                        .await;
                                        seq += 1;
                                    }
                                }
                                "stackTrace" => {
                                    let _ = send_dap(
                                        &mut server_w,
                                        json!({
                                            "seq": seq,
                                            "type": "response",
                                            "request_seq": req_seq,
                                            "success": true,
                                            "command": "stackTrace",
                                            "body": {
                                                "stackFrames": [{
                                                    "id": 101,
                                                    "name": "checkout::charge_card",
                                                    "line": 14,
                                                    "column": 5,
                                                    "source": { "path": "src/checkout.rs" }
                                                }]
                                            }
                                        }),
                                    )
                                    .await;
                                    seq += 1;
                                }
                                "scopes" => {
                                    let _ = send_dap(
                                        &mut server_w,
                                        json!({
                                            "seq": seq,
                                            "type": "response",
                                            "request_seq": req_seq,
                                            "success": true,
                                            "command": "scopes",
                                            "body": {
                                                "scopes": [{
                                                    "name": "Locals",
                                                    "variablesReference": 501,
                                                    "expensive": false
                                                }]
                                            }
                                        }),
                                    )
                                    .await;
                                    seq += 1;
                                }
                                "variables" => {
                                    let _ = send_dap(
                                        &mut server_w,
                                        json!({
                                            "seq": seq,
                                            "type": "response",
                                            "request_seq": req_seq,
                                            "success": true,
                                            "command": "variables",
                                            "body": {
                                                "variables": [
                                                    { "name": "amount_cents", "value": "4999", "type": "i64", "variablesReference": 0 },
                                                    { "name": "currency", "value": "\"USD\"", "type": "&str", "variablesReference": 0 }
                                                ]
                                            }
                                        }),
                                    )
                                    .await;
                                    seq += 1;
                                }
                                "evaluate" => {
                                    let expr = req["arguments"]["expression"].as_str().unwrap_or_default();
                                    let _ = send_dap(
                                        &mut server_w,
                                        json!({
                                            "seq": seq,
                                            "type": "response",
                                            "request_seq": req_seq,
                                            "success": true,
                                            "command": "evaluate",
                                            "body": {
                                                "result": format!("{expr} => true"),
                                                "type": "bool",
                                                "variablesReference": 0
                                            }
                                        }),
                                    )
                                    .await;
                                    seq += 1;
                                }
                                "disconnect" | "terminate" => {
                                    let _ = send_dap(
                                        &mut server_w,
                                        json!({
                                            "seq": seq,
                                            "type": "response",
                                            "request_seq": req_seq,
                                            "success": true,
                                            "command": cmd,
                                            "body": {}
                                        }),
                                    )
                                    .await;
                                    return;
                                }
                                _ => {
                                    let _ = send_dap(
                                        &mut server_w,
                                        json!({
                                            "seq": seq,
                                            "type": "response",
                                            "request_seq": req_seq,
                                            "success": true,
                                            "command": cmd,
                                            "body": {}
                                        }),
                                    )
                                    .await;
                                    seq += 1;
                                }
                            }
                        }
                    });

                    Ok(ide_dap::adapter::AdapterIo {
                        launch_after_configuration: false,
                        reader: Box::new(client_r),
                        writer: Box::new(client_w),
                        child: None,
                        port: None,
                        stderr: Arc::default(),
                        program_output: None,
                    })
                })
            }
        }

        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        fs::create_dir_all(root.join("src")).unwrap();
        let bin_path = root.join("src/checkout_bin");
        fs::write(&bin_path, "stub-bin").unwrap();

        // 1. `debug_adapters` probes `ide-dap` catalog cleanly
        let adapters = debug_adapters(root);
        assert!(adapters.iter().any(|a| a.adapter == "codelldb"));
        assert!(adapters.iter().any(|a| a.adapter == "debugpy"));
        assert!(adapters.iter().any(|a| a.adapter == "delve"));

        // 2. Real `ide_dap::DebugManager` wire roundtrip (breakpoints -> stopped -> stack -> locals -> evaluate -> clean stop)
        let dap_req = DebugSessionRequest {
            program: "src/checkout_bin".into(),
            adapter: Some("codelldb".into()),
            args: Vec::new(),
            breakpoints: vec![DebugBreakpointSpec {
                path: "src/checkout.rs".into(),
                line: 14,
                condition: Some("amount_cents > 0".into()),
            }],
            evaluate: vec!["amount_cents > 1000".into()],
            timeout_ms: Some(5_000),
        };
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let dap_report = rt
            .block_on(execute_dap_session_async(
                root,
                &dap_req,
                "codelldb",
                &bin_path,
                Some(Arc::new(DuplexDapLauncher)),
            ))
            .unwrap();
        assert_eq!(dap_report.engine, "ide-dap");
        assert_eq!(dap_report.status, "stopped");
        assert_eq!(dap_report.stop_reason.as_deref(), Some("breakpoint"));
        assert_eq!(dap_report.stack_frames[0].name, "checkout::charge_card");
        assert_eq!(dap_report.stack_frames[0].line, 14);
        assert!(dap_report.locals.iter().any(|v| v.name == "amount_cents" && v.value == "4999"));
        assert_eq!(dap_report.evaluations[0].result, "amount_cents > 1000 => true");
        assert!(dap_report.output.contains("booting checkout worker"));

        // 3. Live `python3 -m pdb` fallback + hung-loop timeout process-tree kill!
        if find_lsp_executable("python3").is_some() {
            fs::write(
                root.join("calc.py"),
                "def compute_tax(subtotal):\n    rate = 0.2\n    tax = round(subtotal * rate, 2)\n    return tax\n\nprint(compute_tax(150))\n",
            )
            .unwrap();
            let slash = run_debug_slash(root, "calc.py @calc.py:4 subtotal+tax").unwrap();
            assert!(slash.summary.contains("stopped") || slash.summary.contains("pdb"), "got: {}", slash.summary);
            let prompt = slash.prompt.unwrap();
            assert!(prompt.contains("subtotal") && prompt.contains("30.0"), "got: {prompt}");

            // Hung script must terminate cleanly at timeout_ms without leaking!
            fs::write(root.join("hang.py"), "import time\nwhile True:\n    time.sleep(0.2)\n").unwrap();
            let hang_req = DebugSessionRequest {
                program: "hang.py".into(),
                adapter: Some("debugpy".into()),
                args: Vec::new(),
                breakpoints: vec![DebugBreakpointSpec { path: "hang.py".into(), line: 99, condition: None }],
                evaluate: Vec::new(),
                timeout_ms: Some(600),
            };
            let hang_res = run_python_pdb_fallback(root, &hang_req, &root.join("hang.py")).unwrap();
            assert_eq!(hang_res.status, "timed_out");
        }
    }
}
