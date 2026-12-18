//! Terminal-native chat formatting. Plain text stays inert; no terminal escape sequences or links execute.
use std::borrow::Cow;
use std::cell::RefCell;
use std::collections::VecDeque;

use ratatui::style::{Color, Modifier, Style};
use ratatui::text::{Line, Span};
use unicode_segmentation::UnicodeSegmentation;
use unicode_width::UnicodeWidthStr;

const MAX_MARKDOWN_ENTRY_BYTES: usize = 512 * 1024;
const MAX_MARKDOWN_CACHE_BYTES: usize = 4 * 1024 * 1024;
const MAX_MARKDOWN_CACHE_ENTRIES: usize = 256;
#[derive(Clone, Copy, PartialEq, Eq)]
pub struct Theme {
    pub text: Color,
    pub muted: Color,
    pub accent: Color,
    pub heading: Color,
    pub code: Color,
    pub link: Color,
    pub quote: Color,
    pub panel: Color,
    pub border: Color,
    pub success: Color,
    pub danger: Color,
}
#[derive(PartialEq, Eq)]
pub struct ViewKey {
    pub app: u64,
    pub revision: u64,
    /// Spinner / elapsed time while a turn is in flight (invalidates cached live rows).
    pub live_pulse: u32,
    pub scope: String,
    pub width: u16,
    pub height: u16,
    pub scroll: usize,
    pub details: bool,
    pub theme_id: u8,
}
struct MarkdownCache {
    hash: blake3::Hash,
    width: usize,
    theme: Theme,
    bytes: usize,
    lines: Vec<Line<'static>>,
}
thread_local! {
    static VIEW: RefCell<Option<(ViewKey, Vec<Line<'static>>, ViewportMeta)>> = const { RefCell::new(None) };
    static MARKDOWN: RefCell<VecDeque<MarkdownCache>> = const { RefCell::new(VecDeque::new()) };
    static LAST_MAX_SCROLL: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub struct ViewportMeta {
    pub total: usize,
    pub start: usize,
    pub end: usize,
}

pub struct TailWindow {
    /// Visible + small buffer slice covering `[window_scroll .. window_scroll + lines.len()]` from the tail.
    pub lines: Vec<Line<'static>>,
    /// Distance from the tail (in rendered lines) where `lines` ends (`0` when `lines` includes the tail).
    pub window_scroll: usize,
    /// Estimated additional lines above `lines[0]` when the builder stopped early before unit `0`.
    pub estimated_above: usize,
}

pub fn last_max_scroll() -> usize {
    LAST_MAX_SCROLL.with(std::cell::Cell::get)
}

pub fn visible_window_with_meta(
    key: ViewKey,
    build: impl FnOnce() -> TailWindow,
) -> (Vec<Line<'static>>, ViewportMeta) {
    VIEW.with(|cache| {
        let mut cache = cache.borrow_mut();
        if let Some((previous, lines, meta)) = &*cache
            && previous == &key
        {
            let max_scroll = meta.total.saturating_sub(key.height as usize);
            LAST_MAX_SCROLL.with(|slot| slot.set(max_scroll));
            return (lines.clone(), *meta);
        }
        let window = build();
        let height = key.height as usize;
        let built_len = window.lines.len();
        let total = window.estimated_above.saturating_add(built_len).saturating_add(window.window_scroll);
        let max_scroll = total.saturating_sub(height);
        LAST_MAX_SCROLL.with(|slot| slot.set(max_scroll));
        let clamped_scroll = key.scroll.min(max_scroll);
        let local_scroll = clamped_scroll.saturating_sub(window.window_scroll);
        let local_end = built_len.saturating_sub(local_scroll.min(built_len.saturating_sub(height.min(built_len))));
        let local_start = local_end.saturating_sub(height);
        let visible = window.lines[local_start..local_end].to_vec();
        let end = total.saturating_sub(clamped_scroll);
        let start = end.saturating_sub(visible.len());
        let meta = ViewportMeta { total, start, end };
        *cache = Some((key, visible.clone(), meta));
        (visible, meta)
    })
}

pub fn visible_with_meta(
    key: ViewKey,
    build: impl FnOnce() -> Vec<Line<'static>>,
) -> (Vec<Line<'static>>, ViewportMeta) {
    visible_window_with_meta(key, || TailWindow { lines: build(), window_scroll: 0, estimated_above: 0 })
}

#[allow(dead_code)]
pub fn visible(key: ViewKey, build: impl FnOnce() -> Vec<Line<'static>>) -> Vec<Line<'static>> {
    visible_with_meta(key, build).0
}

pub fn markdown(text: &str, width: usize, theme: Theme) -> Vec<Line<'static>> {
    let width = width.max(1);
    let hash = blake3::hash(text.as_bytes());
    MARKDOWN.with(|cache| {
        let mut cache = cache.borrow_mut();
        if let Some(index) =
            cache.iter().position(|entry| entry.hash == hash && entry.width == width && entry.theme == theme)
        {
            let entry = cache.remove(index).expect("cached markdown");
            let lines = entry.lines.clone();
            cache.push_front(entry);
            return lines;
        }
        let lines = markdown_lines(text, width, theme);
        // Reserve metadata separately; short lines can allocate far more than their source text.
        let budget = MAX_MARKDOWN_CACHE_BYTES - MAX_MARKDOWN_CACHE_ENTRIES * size_of::<MarkdownCache>();
        if text.len() <= MAX_MARKDOWN_ENTRY_BYTES
            && retained_bytes(&lines, lines.capacity()) <= MAX_MARKDOWN_ENTRY_BYTES
        {
            let stored = lines.clone();
            let bytes = retained_bytes(&stored, stored.capacity());
            if bytes <= MAX_MARKDOWN_ENTRY_BYTES {
                while cache.len() >= MAX_MARKDOWN_CACHE_ENTRIES
                    || cache.iter().map(|entry| entry.bytes).sum::<usize>() + bytes > budget
                {
                    if cache.pop_back().is_none() {
                        break;
                    }
                }
                cache.push_front(MarkdownCache { hash, width, theme, bytes, lines: stored });
            }
        }
        lines
    })
}

fn retained_bytes(lines: &[Line<'static>], capacity: usize) -> usize {
    lines.iter().fold(capacity * size_of::<Line<'static>>(), |bytes, line| {
        line.spans.iter().fold(bytes + line.spans.capacity() * size_of::<Span<'static>>(), |bytes, span| {
            bytes
                + match &span.content {
                    Cow::Owned(text) => text.capacity(),
                    Cow::Borrowed(_) => 0,
                }
        })
    })
}

fn clean(text: &str) -> String {
    text.chars().filter(|c| !c.is_control() || matches!(c, '\n' | '\t')).collect::<String>().replace('\t', "    ")
}
pub fn plain(text: &str, width: usize, style: Style) -> Vec<Line<'static>> {
    clean(text)
        .split('\n')
        .flat_map(|line| wrap(vec![Span::styled(line.to_owned(), style)], width, "", style))
        .collect()
}
#[allow(dead_code)]
pub fn indented(text: &str, width: usize, style: Style, prefix: &str) -> Vec<Line<'static>> {
    clean(text)
        .split('\n')
        .flat_map(|line| wrap(vec![Span::styled(line.to_owned(), style)], width, prefix, style))
        .collect()
}

pub fn markdown_live(text: &str, width: usize, theme: Theme) -> Vec<Line<'static>> {
    let width = width.max(1);
    let Some(split) = text.rfind('\n') else {
        return plain(text, width, Style::default().fg(theme.text));
    };
    let head = &text[..split];
    let tail = &text[split + 1..];
    if has_unclosed_fence(head) {
        return markdown(text, width, theme);
    }
    let mut lines = if head.is_empty() { Vec::new() } else { markdown(head, width, theme) };
    if !tail.is_empty() {
        lines.extend(plain(tail, width, Style::default().fg(theme.text)));
    }
    lines
}

fn has_unclosed_fence(text: &str) -> bool {
    let mut fence: Option<(char, usize)> = None;
    for logical in clean(text).split('\n') {
        let trimmed = logical.trim_start();
        let leading = logical.len() - trimmed.len();
        let marker = trimmed.chars().next().filter(|c| matches!(c, '`' | '~'));
        let count = marker.map_or(0, |m| trimmed.chars().take_while(|c| *c == m).count());
        if let Some((opened_marker, opened_count)) = fence {
            if leading <= 3
                && marker == Some(opened_marker)
                && count >= opened_count
                && trimmed[count..].trim().is_empty()
            {
                fence = None;
            }
        } else if leading <= 3 && count >= 3 {
            fence = Some((marker.expect("fence marker"), count));
        }
    }
    fence.is_some()
}

pub fn tool_output(text: &str, width: usize, theme: Theme) -> Vec<Line<'static>> {
    let width = width.max(1);
    let mut lines = Vec::new();
    for logical in clean(text).split('\n') {
        let trimmed = logical.trim_start();
        let style = if (logical.starts_with('+') && !logical.starts_with("+++"))
            || trimmed.starts_with("test result: ok")
            || trimmed.ends_with("... ok")
        {
            Style::default().fg(theme.success)
        } else if (logical.starts_with('-') && !logical.starts_with("---"))
            || trimmed.starts_with("error:")
            || trimmed.starts_with("error[")
            || trimmed.starts_with("FAILED")
            || trimmed.ends_with("... FAILED")
            || trimmed.contains("panicked at ")
        {
            Style::default().fg(theme.danger)
        } else if logical.starts_with("@@") || logical.starts_with("diff --git") {
            Style::default().fg(theme.accent)
        } else {
            Style::default().fg(theme.muted)
        };
        lines.extend(wrap(vec![Span::styled(logical.to_owned(), style)], width, "", style));
    }
    lines
}

fn markdown_lines(text: &str, width: usize, theme: Theme) -> Vec<Line<'static>> {
    let base = Style::default().fg(theme.text);
    let muted = Style::default().fg(theme.muted);
    let border = Style::default().fg(theme.border);
    let mut lines = Vec::new();
    let cleaned = clean(text);
    let raw_lines: Vec<&str> = cleaned.split('\n').collect();
    let mut fence: Option<(char, usize, bool)> = None;
    let mut idx = 0;
    while idx < raw_lines.len() {
        let logical = raw_lines[idx];
        let trimmed = logical.trim_start();
        let leading = logical.len() - trimmed.len();
        let fence_marker = trimmed.chars().next().filter(|c| matches!(c, '`' | '~'));
        let count = fence_marker.map_or(0, |marker| trimmed.chars().take_while(|c| *c == marker).count());
        if let Some((marker, opened, is_diff)) = fence {
            if leading <= 3 && fence_marker == Some(marker) && count >= opened && trimmed[count..].trim().is_empty() {
                fence = None;
                idx += 1;
                continue;
            }
            let code_style = if is_diff && logical.starts_with('+') && !logical.starts_with("+++") {
                Style::default().fg(theme.success).bg(theme.panel)
            } else if is_diff && logical.starts_with('-') && !logical.starts_with("---") {
                Style::default().fg(theme.danger).bg(theme.panel)
            } else if is_diff && logical.starts_with("@@") {
                Style::default().fg(theme.muted).bg(theme.panel).add_modifier(Modifier::BOLD)
            } else {
                base.bg(theme.panel)
            };
            let prefix_style = Style::default().fg(theme.border).bg(theme.panel);
            for mut wrapped in wrap(vec![Span::styled(logical.to_owned(), code_style)], width, "│ ", prefix_style) {
                let pad = width.saturating_sub(wrapped.width());
                if pad > 0 {
                    wrapped.spans.push(Span::styled(" ".repeat(pad), Style::default().bg(theme.panel)));
                }
                lines.push(wrapped);
            }
            idx += 1;
            continue;
        }
        if leading <= 3 && count >= 3 {
            let language = trimmed[count..].trim();
            let is_diff = matches!(language.to_ascii_lowercase().as_str(), "diff" | "patch");
            fence = Some((fence_marker.expect("fence marker"), count, is_diff));
            let label = if language.is_empty() { "code" } else { language };
            let header = format!("── {label} ");
            let header_w = UnicodeWidthStr::width(header.as_str());
            if header_w < width {
                let tail = "─".repeat(width.saturating_sub(header_w).min(24));
                lines.push(Line::from(vec![
                    Span::styled("── ", border),
                    Span::styled(label.to_owned(), muted),
                    Span::styled(format!(" {tail}"), border),
                ]));
            } else {
                lines.extend(plain(label, width, muted));
            }
            idx += 1;
            continue;
        }
        // Aligned GFM Markdown tables: header row + separator row + body rows.
        if idx + 1 < raw_lines.len()
            && let Some(header_cells) = parse_table_row(logical)
            && is_table_separator(raw_lines[idx + 1], header_cells.len())
        {
            let mut body_rows = Vec::new();
            idx += 2;
            while idx < raw_lines.len() {
                if let Some(cells) = parse_table_row(raw_lines[idx]) {
                    body_rows.push(cells);
                    idx += 1;
                } else {
                    break;
                }
            }
            render_table(&mut lines, &header_cells, &body_rows, width, theme);
            continue;
        }
        if trimmed.is_empty() {
            if lines.last().is_some_and(|line: &Line<'_>| !line.spans.is_empty()) {
                lines.push(Line::default());
            }
            idx += 1;
            continue;
        }
        let hashes = trimmed.chars().take_while(|c| *c == '#').count();
        if leading <= 3 && (1..=6).contains(&hashes) && trimmed.as_bytes().get(hashes) == Some(&b' ') {
            if !lines.is_empty() && lines.last().is_some_and(|line| !line.spans.is_empty()) {
                lines.push(Line::default());
            }
            lines.extend(wrap(
                inline(trimmed[hashes + 1..].trim_end(), base.fg(theme.heading).add_modifier(Modifier::BOLD), theme, 0),
                width,
                "",
                muted,
            ));
            idx += 1;
            continue;
        }
        if trimmed.len() >= 3
            && ['-', '*', '_'].iter().any(|marker| trimmed.chars().filter(|c| !c.is_whitespace()).all(|c| c == *marker))
        {
            lines.push(Line::styled("─".repeat(width.min(32)), border));
            idx += 1;
            continue;
        }
        let is_quote = trimmed.starts_with("> ");
        let (prefix, body) = if let Some(body) = trimmed.strip_prefix("> ") {
            ("│ ".to_owned(), body)
        } else if trimmed.starts_with("- ") || trimmed.starts_with("* ") || trimmed.starts_with("+ ") {
            let body = &trimmed[2..];
            let (mark, body) = if let Some(body) = body.strip_prefix("[x] ").or_else(|| body.strip_prefix("[X] ")) {
                ("✓ ", body)
            } else if let Some(body) = body.strip_prefix("[ ] ") {
                ("○ ", body)
            } else {
                ("• ", body)
            };
            (format!("{}{mark}", " ".repeat(leading.min(12))), body)
        } else if let Some(end) = trimmed
            .find(". ")
            .filter(|end| (1..=9).contains(end) && trimmed[..*end].bytes().all(|b| b.is_ascii_digit()))
        {
            (format!("{}{}", " ".repeat(leading.min(12)), &trimmed[..end + 2]), &trimmed[end + 2..])
        } else {
            (String::new(), logical)
        };
        let row_style = if is_quote { base.fg(theme.quote) } else { base };
        let prefix_style = if is_quote { Style::default().fg(theme.quote) } else { muted };
        lines.extend(wrap(inline(body, row_style, theme, 0), width, &prefix, prefix_style));
        idx += 1;
    }
    while lines.last().is_some_and(|line| line.spans.is_empty()) {
        lines.pop();
    }
    lines
}

fn parse_table_row(line: &str) -> Option<Vec<String>> {
    let trimmed = line.trim();
    if !trimmed.contains('|') {
        return None;
    }
    let inner = trimmed.strip_prefix('|').unwrap_or(trimmed);
    let inner = inner.strip_suffix('|').unwrap_or(inner);
    let cells: Vec<String> = inner.split('|').map(|cell| cell.trim().to_owned()).collect();
    (cells.len() >= 2).then_some(cells)
}

fn is_table_separator(line: &str, expected_cols: usize) -> bool {
    let Some(cells) = parse_table_row(line) else {
        return false;
    };
    if cells.len() != expected_cols {
        return false;
    }
    cells.iter().all(|cell| {
        let stripped = cell.trim_matches(':');
        !stripped.is_empty() && stripped.chars().all(|c| c == '-')
    })
}

fn clip_width(text: &str, max_width: usize) -> String {
    if UnicodeWidthStr::width(text) <= max_width {
        return text.to_owned();
    }
    if max_width == 0 {
        return String::new();
    }
    let mut out = String::new();
    let mut used = 0;
    for grapheme in text.graphemes(true) {
        let w = UnicodeWidthStr::width(grapheme);
        if used + w + 1 > max_width {
            break;
        }
        out.push_str(grapheme);
        used += w;
    }
    if used < max_width {
        out.push('…');
    }
    out
}

fn render_table(lines: &mut Vec<Line<'static>>, headers: &[String], rows: &[Vec<String>], width: usize, theme: Theme) {
    let cols = headers.len();
    let sep_total = cols.saturating_sub(1) * 3;
    if width <= sep_total + cols {
        // Too narrow for tabular layout: render cleanly wrapped fallback lines.
        let base = Style::default().fg(theme.text);
        let muted = Style::default().fg(theme.muted);
        lines.extend(wrap(
            inline(&headers.join(" · "), base.fg(theme.accent).add_modifier(Modifier::BOLD), theme, 0),
            width,
            "",
            muted,
        ));
        for row in rows {
            lines.extend(wrap(inline(&row.join(" · "), base, theme, 0), width, "  ", muted));
        }
        return;
    }
    let mut col_widths = vec![1usize; cols];
    for (i, h) in headers.iter().enumerate() {
        col_widths[i] = col_widths[i].max(UnicodeWidthStr::width(h.as_str()));
    }
    for row in rows {
        for (i, cell) in row.iter().take(cols).enumerate() {
            col_widths[i] = col_widths[i].max(UnicodeWidthStr::width(cell.as_str()));
        }
    }
    let budget = width - sep_total;
    while col_widths.iter().sum::<usize>() > budget {
        let Some((widest, _)) = col_widths.iter().enumerate().max_by_key(|(_, w)| **w) else {
            break;
        };
        if col_widths[widest] <= 1 {
            break;
        }
        col_widths[widest] -= 1;
    }
    let border_style = Style::default().fg(theme.border);
    let head_style = Style::default().fg(theme.accent).add_modifier(Modifier::BOLD);
    let cell_style = Style::default().fg(theme.text);

    let push_row = |target: &mut Vec<Line<'static>>, cells: &[String], style: Style| {
        let mut spans = Vec::new();
        for (i, col_w) in col_widths.iter().enumerate() {
            if i > 0 {
                spans.push(Span::styled(" │ ", border_style));
            }
            let raw = cells.get(i).map(String::as_str).unwrap_or("");
            let clipped = clip_width(raw, *col_w);
            let pad = col_w.saturating_sub(UnicodeWidthStr::width(clipped.as_str()));
            spans.push(Span::styled(clipped, style));
            if pad > 0 {
                spans.push(Span::raw(" ".repeat(pad)));
            }
        }
        target.push(Line::from(spans));
    };

    push_row(lines, headers, head_style);
    let mut divider = Vec::new();
    for (i, col_w) in col_widths.iter().enumerate() {
        if i > 0 {
            divider.push(Span::styled("─┼─", border_style));
        }
        divider.push(Span::styled("─".repeat(*col_w), border_style));
    }
    lines.push(Line::from(divider));
    for row in rows {
        push_row(lines, row, cell_style);
    }
}

fn inline(text: &str, style: Style, theme: Theme, depth: usize) -> Vec<Span<'static>> {
    if depth > 8 {
        return vec![Span::styled(text.to_owned(), style)];
    }
    let mut spans = Vec::new();
    let mut literal = String::new();
    let mut cursor = 0;
    let mut next_link = link_end(text, 0);
    while cursor < text.len() {
        let rest = &text[cursor..];
        if let Some(escaped) =
            rest.strip_prefix('\\').and_then(|value| value.chars().next()).filter(|c| "\\`*_{}[]()#+-.!>".contains(*c))
        {
            literal.push(escaped);
            cursor += 1 + escaped.len_utf8();
            continue;
        }
        if rest.starts_with('[') {
            if next_link.is_some_and(|(mid, _)| mid < cursor) {
                next_link = link_end(text, cursor);
            }
            if let Some((mid, end)) = next_link {
                if !literal.is_empty() {
                    spans.push(Span::styled(std::mem::take(&mut literal), style));
                }
                spans.extend(inline(
                    &text[cursor + 1..mid],
                    style.fg(theme.link).add_modifier(Modifier::UNDERLINED),
                    theme,
                    depth + 1,
                ));
                spans.push(Span::styled(format!(" ({})", &text[mid + 2..end]), style.fg(theme.muted)));
                cursor = end + 1;
                next_link = link_end(text, cursor);
                continue;
            }
        }
        let marker = ["**", "__", "~~", "`", "*", "_"].into_iter().find(|marker| rest.starts_with(marker));
        if let Some(marker) = marker {
            let in_word = marker.contains('_') && text[..cursor].chars().next_back().is_some_and(char::is_alphanumeric);
            if !in_word && let Some(end) = rest[marker.len()..].find(marker).filter(|end| *end > 0) {
                let inner = &rest[marker.len()..marker.len() + end];
                if !literal.is_empty() {
                    spans.push(Span::styled(std::mem::take(&mut literal), style));
                }
                let styled = match marker {
                    "**" | "__" => style.add_modifier(Modifier::BOLD),
                    "~~" => style.add_modifier(Modifier::CROSSED_OUT),
                    "`" => style.fg(theme.code).bg(theme.panel),
                    _ => style.add_modifier(Modifier::ITALIC),
                };
                if marker == "`" {
                    spans.push(Span::styled(inner.to_owned(), styled));
                } else {
                    spans.extend(inline(inner, styled, theme, depth + 1));
                }
                cursor += marker.len() * 2 + end;
                continue;
            }
        }
        let character = rest.chars().next().expect("character boundary");
        literal.push(character);
        cursor += character.len_utf8();
    }
    if !literal.is_empty() {
        spans.push(Span::styled(literal, style));
    }
    spans
}

fn link_end(text: &str, start: usize) -> Option<(usize, usize)> {
    let mid = start + text[start..].find("](")?;
    let end = mid + 2 + text[mid + 2..].find(')')?;
    Some((mid, end))
}

#[derive(Clone, Copy)]
struct Glyph<'a> {
    text: &'a str,
    style: Style,
    width: usize,
}
fn wrap(spans: Vec<Span<'static>>, width: usize, prefix: &str, prefix_style: Style) -> Vec<Line<'static>> {
    let width = width.max(1);
    let prefix = if UnicodeWidthStr::width(prefix) < width { prefix } else { "" };
    let available = width - UnicodeWidthStr::width(prefix);
    let continuation = " ".repeat(UnicodeWidthStr::width(prefix));
    let mut lines = Vec::new();
    let mut row: Vec<Glyph<'_>> = Vec::new();
    let mut used = 0;
    for span in &spans {
        for grapheme in span.content.graphemes(true) {
            let size = UnicodeWidthStr::width(grapheme);
            let glyph = if size > available {
                Glyph { text: "�", style: span.style, width: 1 }
            } else {
                Glyph { text: grapheme, style: span.style, width: size }
            };
            while used + glyph.width > available && !row.is_empty() {
                let split = row
                    .iter()
                    .rposition(|glyph| glyph.text.chars().all(char::is_whitespace))
                    .filter(|index| *index > 0);
                let tail = if let Some(split) = split {
                    let tail = row.split_off(split + 1);
                    row.pop();
                    tail
                } else {
                    Vec::new()
                };
                lines.push(glyph_line(&row, if lines.is_empty() { prefix } else { &continuation }, prefix_style));
                row = tail;
                used = row.iter().map(|glyph| glyph.width).sum();
            }
            if row.is_empty() && !lines.is_empty() && glyph.text.chars().all(char::is_whitespace) {
                continue;
            }
            row.push(glyph);
            used += glyph.width;
        }
    }
    if !row.is_empty() || lines.is_empty() {
        lines.push(glyph_line(&row, if lines.is_empty() { prefix } else { &continuation }, prefix_style));
    }
    lines
}
fn glyph_line(glyphs: &[Glyph<'_>], prefix: &str, style: Style) -> Line<'static> {
    let mut spans: Vec<Span<'static>> = Vec::new();
    if !prefix.is_empty() {
        spans.push(Span::styled(prefix.to_owned(), style));
    }
    for glyph in glyphs {
        if let Some(last) = spans.last_mut().filter(|last| last.style == glyph.style) {
            last.content.to_mut().push_str(glyph.text);
        } else {
            spans.push(Span::styled(glyph.text.to_owned(), glyph.style));
        }
    }
    Line::from(spans)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn theme() -> Theme {
        Theme {
            text: Color::White,
            muted: Color::Gray,
            accent: Color::Cyan,
            heading: Color::Cyan,
            code: Color::Yellow,
            link: Color::Blue,
            quote: Color::Gray,
            panel: Color::Black,
            border: Color::DarkGray,
            success: Color::Green,
            danger: Color::Red,
        }
    }
    fn text(lines: &[Line<'_>]) -> String {
        lines
            .iter()
            .map(|line| line.spans.iter().map(|span| span.content.as_ref()).collect::<String>())
            .collect::<Vec<_>>()
            .join("\n")
    }
    #[test]
    fn markdown_is_styled_and_code_content_stays_literal() {
        let lines = markdown(
            "# Result\n**Ready** with *care* and `a_b`.\n- First item\n\n```rust\nlet x = \"**literal**\";\n```",
            60,
            theme(),
        );
        let shown = text(&lines);
        assert!(shown.contains("Result\nReady with care and a_b."));
        assert!(shown.contains("• First item"));
        assert!(shown.contains("**literal**"));
        assert!(!shown.contains("```"));
        assert!(
            lines
                .iter()
                .flat_map(|line| &line.spans)
                .any(|span| span.content == "Ready" && span.style.add_modifier.contains(Modifier::BOLD))
        );
        assert!(
            lines
                .iter()
                .flat_map(|line| &line.spans)
                .any(|span| span.content == "care" && span.style.add_modifier.contains(Modifier::ITALIC))
        );
    }
    #[test]
    fn every_streaming_prefix_and_unicode_width_remains_safe() {
        assert!(plain(" abcdef中", 7, Style::default()).iter().all(|line| line.width() <= 7));
        let source = "**Bold 東京 👨‍👩‍👧‍👦 é** and `code`\n- A long list item\n```rust\nlet x = 1;";
        for end in source.char_indices().map(|(end, _)| end).chain([source.len()]) {
            for width in [1, 8, 20, 80] {
                let lines = markdown(&source[..end], width, theme());
                assert!(lines.iter().all(|line| line.width() <= width), "width {width}, end {end}");
            }
        }
        assert!(text(&markdown("**still streaming", 40, theme())).contains("still streaming"));
        assert!(!text(&markdown("safe\u{1b}[2J\u{7} text", 80, theme())).contains('\u{1b}'));
    }
    #[test]
    fn markdown_tables_diff_blocks_live_stream_and_tool_output_render_cleanly() {
        let md = "| File | Status |\n| --- | --- |\n| ui.rs | Ready |\n\n```diff\n-old\n+new\n```";
        for width in [4, 16, 48, 80] {
            let lines = markdown(md, width, theme());
            assert!(lines.iter().all(|line| line.width() <= width), "overflow at width {width}");
        }
        let wide = markdown(md, 48, theme());
        let rendered = text(&wide);
        assert!(rendered.contains("File") && rendered.contains("Status") && rendered.contains("─┼─"));
        assert!(rendered.contains("ui.rs") && rendered.contains("Ready"));
        assert!(
            wide.iter().flat_map(|l| &l.spans).any(|s| s.content.contains("+new") && s.style.fg == Some(Color::Green))
        );
        assert!(
            wide.iter().flat_map(|l| &l.spans).any(|s| s.content.contains("-old") && s.style.fg == Some(Color::Red))
        );

        // Live streaming formats completed lines as Markdown while keeping trailing unfinished text safe.
        let live = markdown_live("**Done line**\n**still typing", 48, theme());
        assert!(
            live[0].spans.iter().any(|s| s.content == "Done line" && s.style.add_modifier.contains(Modifier::BOLD))
        );
        assert!(text(&live).contains("still typing"));

        // Tool output colorizes diff lines, errors, and test pass lines.
        let out = tool_output("+added\n-removed\nerror: boom\ntest foo ... ok", 60, theme());
        assert!(out[0].spans.iter().any(|s| s.style.fg == Some(Color::Green)));
        assert!(out[1].spans.iter().any(|s| s.style.fg == Some(Color::Red)));
        assert!(out[2].spans.iter().any(|s| s.style.fg == Some(Color::Red)));
        assert!(out[3].spans.iter().any(|s| s.style.fg == Some(Color::Green)));
    }
    #[test]
    fn viewport_reuses_a_frame_until_content_or_geometry_changes() {
        let key = |revision| ViewKey {
            app: 9999,
            revision,
            live_pulse: 0,
            scope: "test".into(),
            width: 20,
            height: 2,
            scroll: 0,
            details: false,
            theme_id: 0,
        };
        visible(key(1), || plain("first\nsecond\nthird", 20, Style::default()));
        assert_eq!(text(&visible(key(1), || panic!("unchanged frame must not rebuild"))), "second\nthird");
        assert_eq!(text(&visible(key(2), || plain("updated", 20, Style::default()))), "updated");
    }
    #[test]
    fn parsed_cache_bounds_short_line_streaming_snapshots() {
        MARKDOWN.with(|cache| cache.borrow_mut().clear());
        let mut source = "a\n".repeat(1024);
        for _ in 0..48 {
            source.push_str("a\n");
            let lines = markdown(&source, 96, theme());
            assert_eq!(lines.len(), source.lines().count());
            MARKDOWN.with(|cache| {
                let cache = cache.borrow();
                let retained = cache.capacity() * size_of::<MarkdownCache>()
                    + cache.iter().map(|entry| retained_bytes(&entry.lines, entry.lines.capacity())).sum::<usize>();
                assert!(retained <= MAX_MARKDOWN_CACHE_BYTES);
                assert!(cache.iter().all(|entry| entry.bytes == retained_bytes(&entry.lines, entry.lines.capacity())));
            });
        }
        MARKDOWN.with(|cache| {
            let cache = cache.borrow();
            assert!(cache.len() < 48, "parsed allocations must evict earlier streaming versions");
            assert_eq!(cache.front().unwrap().hash, blake3::hash(source.as_bytes()));
        });
    }
    #[test]
    fn oversized_parsed_or_source_content_is_returned_without_retaining_a_copy() {
        MARKDOWN.with(|cache| cache.borrow_mut().clear());
        let source = "a\n".repeat(64 * 1024);
        assert!(source.len() < MAX_MARKDOWN_ENTRY_BYTES);
        let lines = markdown(&source, 96, theme());
        assert_eq!(lines.len(), 64 * 1024);
        assert!(retained_bytes(&lines, lines.capacity()) > MAX_MARKDOWN_CACHE_BYTES);
        assert!(MARKDOWN.with(|cache| cache.borrow().is_empty()));

        let source = "a".repeat(MAX_MARKDOWN_ENTRY_BYTES + 1);
        let lines = markdown(&source, 96, theme());
        assert_eq!(lines.iter().map(Line::width).sum::<usize>(), source.len());
        assert!(MARKDOWN.with(|cache| cache.borrow().is_empty()));
    }
    #[test]
    fn long_unmatched_delimiters_do_not_repeat_suffix_searches() {
        let started = std::time::Instant::now();
        for suffix in ["", "](", "](target)"] {
            let source = format!("{}{}", "[".repeat(256 * 1024), suffix);
            let lines = markdown(&source, 96, theme());
            assert!(!lines.is_empty());
            assert!(lines.iter().all(|line| line.width() <= 96));
        }
        assert!(started.elapsed() < std::time::Duration::from_secs(2));
    }
}
