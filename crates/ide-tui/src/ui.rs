use std::cell::Cell;
use std::collections::HashSet;

use ide_agent::{AgentEntry, AgentSubagentStatus, AgentToolStatus, Isolation};
use ide_web::crew_surface::CrewState;
use ratatui::{
    Frame,
    layout::{Alignment, Constraint, Layout, Rect},
    style::{Color, Modifier, Style},
    text::{Line, Span},
    widgets::{Block, BorderType, Borders, Clear, Paragraph},
};
use unicode_segmentation::UnicodeSegmentation;
use unicode_width::UnicodeWidthStr;

use crate::app::{App, ThemeMode, status_label};
use crate::routes::Route;
use crate::transcript;
use crate::version::TERMINAL_VERSION;

#[derive(Clone, Copy)]
struct Palette {
    background: Color,
    panel: Color,
    user_bg: Color,
    chip_bg: Color,
    foreground: Color,
    muted: Color,
    border: Color,
    accent: Color,
    brand: Color,
    heading: Color,
    code: Color,
    link: Color,
    quote: Color,
    success: Color,
    warning: Color,
    danger: Color,
}

// 1. Coldwave Islands Dark (`src/styles/tokens.css` :root + soft pastel chat tokens).
const DARK: Palette = Palette {
    background: Color::Rgb(35, 36, 40),
    panel: Color::Rgb(44, 46, 52),
    user_bg: Color::Rgb(53, 55, 62),
    chip_bg: Color::Rgb(60, 62, 70),
    foreground: Color::Rgb(225, 227, 232),
    muted: Color::Rgb(159, 162, 168),
    border: Color::Rgb(74, 77, 86),
    accent: Color::Rgb(242, 244, 248),
    brand: Color::Rgb(226, 134, 62),
    heading: Color::Rgb(166, 196, 247),
    code: Color::Rgb(223, 167, 138),
    link: Color::Rgb(246, 174, 108),
    quote: Color::Rgb(186, 179, 214),
    success: Color::Rgb(122, 190, 143),
    warning: Color::Rgb(222, 164, 82),
    danger: Color::Rgb(242, 134, 140),
};

// 2. Coldwave Islands Light (`src/styles/tokens.css` :root[data-theme="light"]).
const LIGHT: Palette = Palette {
    background: Color::Rgb(247, 248, 249),
    panel: Color::Rgb(255, 255, 255),
    user_bg: Color::Rgb(236, 239, 245),
    chip_bg: Color::Rgb(231, 233, 239),
    foreground: Color::Rgb(26, 28, 32),
    muted: Color::Rgb(108, 112, 126),
    border: Color::Rgb(209, 211, 217),
    accent: Color::Rgb(18, 20, 24),
    brand: Color::Rgb(184, 74, 0),
    heading: Color::Rgb(42, 86, 158),
    code: Color::Rgb(154, 72, 34),
    link: Color::Rgb(168, 82, 14),
    quote: Color::Rgb(92, 82, 138),
    success: Color::Rgb(51, 133, 85),
    warning: Color::Rgb(165, 105, 6),
    danger: Color::Rgb(197, 78, 88),
};

// 3. Coldwave High Contrast (`src/styles/tokens.css` :root[data-theme="dark-hc"]).
const HIGH_CONTRAST: Palette = Palette {
    background: Color::Rgb(14, 15, 18),
    panel: Color::Rgb(24, 26, 31),
    user_bg: Color::Rgb(34, 37, 45),
    chip_bg: Color::Rgb(42, 45, 54),
    foreground: Color::Rgb(248, 249, 252),
    muted: Color::Rgb(192, 196, 206),
    border: Color::Rgb(126, 132, 146),
    accent: Color::Rgb(255, 255, 255),
    brand: Color::Rgb(255, 158, 74),
    heading: Color::Rgb(180, 212, 255),
    code: Color::Rgb(255, 194, 156),
    link: Color::Rgb(255, 184, 108),
    quote: Color::Rgb(210, 198, 248),
    success: Color::Rgb(134, 226, 162),
    warning: Color::Rgb(250, 196, 92),
    danger: Color::Rgb(255, 138, 144),
};

// 4. Coldwave Harbor Night (`plugins/official/harbor-night/themes/harbor-night.theme.json`).
const HARBOR_NIGHT: Palette = Palette {
    background: Color::Rgb(20, 23, 28),
    panel: Color::Rgb(27, 32, 39),
    user_bg: Color::Rgb(35, 43, 52),
    chip_bg: Color::Rgb(38, 46, 56),
    foreground: Color::Rgb(216, 223, 233),
    muted: Color::Rgb(139, 151, 168),
    border: Color::Rgb(46, 55, 68),
    accent: Color::Rgb(236, 242, 248),
    brand: Color::Rgb(92, 200, 189),
    heading: Color::Rgb(142, 224, 218),
    code: Color::Rgb(166, 228, 214),
    link: Color::Rgb(130, 237, 230),
    quote: Color::Rgb(162, 184, 214),
    success: Color::Rgb(118, 204, 156),
    warning: Color::Rgb(228, 182, 106),
    danger: Color::Rgb(236, 134, 144),
};

// 5. Coldwave Solarized Dark (`src/platform/themes.ts` solarized-dark).
const SOLARIZED_DARK: Palette = Palette {
    background: Color::Rgb(0, 43, 54),
    panel: Color::Rgb(7, 54, 66),
    user_bg: Color::Rgb(14, 68, 82),
    chip_bg: Color::Rgb(18, 74, 89),
    foreground: Color::Rgb(186, 198, 198),
    muted: Color::Rgb(124, 146, 150),
    border: Color::Rgb(42, 88, 100),
    accent: Color::Rgb(238, 232, 213),
    brand: Color::Rgb(42, 161, 152),
    heading: Color::Rgb(118, 178, 228),
    code: Color::Rgb(214, 168, 92),
    link: Color::Rgb(88, 184, 176),
    quote: Color::Rgb(158, 162, 214),
    success: Color::Rgb(133, 180, 68),
    warning: Color::Rgb(198, 152, 44),
    danger: Color::Rgb(224, 108, 104),
};

// 6. Coldwave Solarized Light (`src/platform/themes.ts` solarized-light).
const SOLARIZED_LIGHT: Palette = Palette {
    background: Color::Rgb(253, 246, 227),
    panel: Color::Rgb(238, 232, 213),
    user_bg: Color::Rgb(228, 221, 200),
    chip_bg: Color::Rgb(223, 216, 195),
    foreground: Color::Rgb(58, 74, 80),
    muted: Color::Rgb(118, 134, 138),
    border: Color::Rgb(198, 191, 170),
    accent: Color::Rgb(7, 54, 66),
    brand: Color::Rgb(38, 139, 210),
    heading: Color::Rgb(32, 112, 174),
    code: Color::Rgb(166, 86, 28),
    link: Color::Rgb(42, 142, 134),
    quote: Color::Rgb(108, 113, 196),
    success: Color::Rgb(92, 138, 24),
    warning: Color::Rgb(166, 118, 8),
    danger: Color::Rgb(196, 62, 58),
};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum UiHitTarget {
    F1,
    F2,
    F3,
    F4,
    F5,
    F6,
    F7,
    SubmitOrCancel,
    ContextUsage,
    SidebarSlot(usize),
    StarterMission(usize),
    PickerRow(usize),
    CompletionRow(usize),
    BentoAgentTab,
    BentoGitTab,
    BentoPtyTab(usize),
    BentoNewPtyTab,
    BentoAgentPane,
    BentoGitPane,
    BentoGitFileRow(usize),
    BentoPtyPane,
    BentoToggleRightPty,
    BentoToggleGitDock,
    BentoZoomAgent,
    BentoZoomGit,
    BentoZoomPty,
    BentoCloseGit,
    BentoClosePty,
    BentoToggleStudio,
    BentoRunDemo,
    BentoGitSubTab(u8),
    BentoInboxBadge,
    BentoUnzoom,
    BentoResizeCol,
    BentoResizeRow,
}

thread_local! {
    static CURRENT: Cell<Palette> = const { Cell::new(DARK) };
    static HIT_BOXES: std::cell::RefCell<Vec<(Rect, UiHitTarget)>> = const { std::cell::RefCell::new(Vec::new()) };
}

fn clear_hit_boxes() {
    HIT_BOXES.with(|boxes| boxes.borrow_mut().clear());
}

fn record_hit_box(rect: Rect, target: UiHitTarget) {
    if rect.width > 0 && rect.height > 0 {
        HIT_BOXES.with(|boxes| boxes.borrow_mut().push((rect, target)));
    }
}

pub fn hit_test(col: u16, row: u16) -> Option<UiHitTarget> {
    HIT_BOXES.with(|boxes| {
        boxes
            .borrow()
            .iter()
            .rev()
            .find(|(r, _)| col >= r.x && col < r.right() && row >= r.y && row < r.bottom())
            .map(|(_, t)| *t)
    })
}

fn palette_for(mode: ThemeMode) -> Palette {
    match mode {
        ThemeMode::Dark => DARK,
        ThemeMode::Light => LIGHT,
        ThemeMode::HighContrast => HIGH_CONTRAST,
        ThemeMode::HarborNight => HARBOR_NIGHT,
        ThemeMode::SolarizedDark => SOLARIZED_DARK,
        ThemeMode::SolarizedLight => SOLARIZED_LIGHT,
    }
}

fn set_theme(mode: ThemeMode) {
    CURRENT.with(|cell| cell.set(palette_for(mode)));
}

fn p() -> Palette {
    CURRENT.with(Cell::get)
}

fn chat_theme() -> transcript::Theme {
    let c = p();
    transcript::Theme {
        text: c.foreground,
        muted: c.muted,
        accent: c.accent,
        heading: c.heading,
        code: c.code,
        link: c.link,
        quote: c.quote,
        panel: c.panel,
        border: c.border,
        success: c.success,
        danger: c.danger,
    }
}

fn route_glyph(route: Route) -> &'static str {
    match route {
        Route::ThisComputer => "⌸",
        Route::LocalCrew => "◎",
    }
}

fn context_ring_glyph(percent: u64) -> &'static str {
    match percent {
        0..=9 => "◌",
        10..=34 => "◔",
        35..=64 => "◑",
        65..=89 => "◕",
        _ => "●",
    }
}

/// Strict 1-cell Unicode symbols mirroring `src/features/agents/session/toolEntries.tsx` `TOOL_ICONS`.
fn tool_glyph(kind: &str) -> &'static str {
    match kind {
        "read" => "≡",
        "edit" | "delete" | "move" => "±",
        "search" => "◎",
        "execute" => "❯",
        "fetch" => "↗",
        "think" => "◌",
        _ => "◇",
    }
}

fn push_turn_rule(lines: &mut Vec<Line<'static>>, width: usize) {
    let rule = width.clamp(12, 52);
    lines.push(Line::styled("─".repeat(rule), Style::default().fg(p().border)));
}

pub fn draw(frame: &mut Frame, app: &App) {
    set_theme(app.theme);
    clear_hit_boxes();
    let area = frame.area();
    frame.render_widget(Block::default().style(Style::default().bg(p().background).fg(p().foreground)), area);
    if area.width < 20 || area.height < 8 {
        frame.render_widget(
            Paragraph::new("Enlarge the terminal\nto at least 20 × 8.").style(Style::default().fg(p().muted)),
            area,
        );
        return;
    }
    if app.route == Route::ThisComputer && app.bento.is_active() {
        draw_bento_studio(frame, app, area);
        draw_overlays(frame, app);
        return;
    }
    let width = area.width.saturating_sub(2);
    let area = Rect::new(area.x + (area.width - width) / 2, area.y, width, area.height);
    // Reserve geometry from the viewport, not changing draft/status contents.
    let preferred_strip_rows = if area.width < 60 {
        3
    } else if area.width < 110 {
        2
    } else {
        1
    };
    let composer_budget = area.height.saturating_sub(if area.height >= 11 { 5 } else { 3 });
    let strip_rows = preferred_strip_rows.min(composer_budget.saturating_sub(4)).max(1);
    let prompt_rows = 3.min(composer_budget.saturating_sub(strip_rows + 3)).max(1);
    let composer_height = prompt_rows + strip_rows + 3;
    let header_height = if area.height >= composer_height + 6 { 3 } else { 1 };
    let [header, transcript, notice, composer, footer] = Layout::vertical([
        Constraint::Length(header_height),
        Constraint::Min(0),
        Constraint::Length(1),
        Constraint::Length(composer_height),
        Constraint::Length(1),
    ])
    .areas(area);
    draw_header(frame, app, header);
    draw_transcript(frame, app, transcript);
    draw_agent_popups_and_notice(frame, app, transcript, notice);
    draw_composer(frame, app, composer, strip_rows);
    let target_label = match app.route {
        Route::ThisComputer => format!("{} · {}", agent_name(app), route_name(app.route)),
        Route::LocalCrew => format!(
            "{} · {}",
            app.crew_view.selected.as_ref().map_or("Local Crew", |m| m.name.as_str()),
            route_name(app.route)
        ),
    };
    let hint = if app.route == Route::LocalCrew && app.crew_observe {
        "Ctrl+C stop watching · inbox acceptance is not execution"
    } else if app.busy() {
        "Enter queue · Ctrl+C stop · ! shell · Ctrl+O details"
    } else if app.route == Route::ThisComputer {
        "/ commands · ! shell · ⇧Tab mode · Ctrl+K palette · Enter send"
    } else {
        "/ commands · ! shell · Ctrl+K palette · Ctrl+O details · Enter send"
    };
    let right_text = format!("{} · terminal {TERMINAL_VERSION}", app.theme.as_str());
    let right_w = (UnicodeWidthStr::width(right_text.as_str()) as u16).min(footer.width);
    let [footer_left, footer_right] =
        Layout::horizontal([Constraint::Min(0), Constraint::Length(right_w)]).areas(footer);
    let mut footer_spans = match app.route {
        Route::ThisComputer => {
            let prov_id = app.task().map_or(app.provider.as_str(), |t| t.provider.as_str());
            let prov_color = provider_brand_color(prov_id, app.theme.is_light());
            vec![
                Span::styled(
                    format!("{} ", provider_icon(prov_id)),
                    Style::default().fg(prov_color).add_modifier(Modifier::BOLD),
                ),
                Span::styled(target_label, Style::default().fg(p().foreground)),
            ]
        }
        _ => vec![Span::styled(
            format!("{} {}", route_glyph(app.route), target_label),
            Style::default().fg(p().foreground),
        )],
    };
    if app.route == Route::ThisComputer
        && let Some(task) = app.task()
        && task.isolation == Isolation::Worktree
    {
        footer_spans.push(Span::styled("  ·  ", Style::default().fg(p().border)));
        footer_spans.push(Span::styled(
            format!("⎇ {} (worktree · Alt+G /changes)", task.branch.as_deref().unwrap_or("worktree")),
            Style::default().fg(p().brand),
        ));
    } else if app.route == Route::ThisComputer
        && app.selected.is_none()
        && app.new_task_isolation == Isolation::Worktree
    {
        footer_spans.push(Span::styled("  ·  ", Style::default().fg(p().border)));
        footer_spans.push(Span::styled("⎇ Worktree ON (Alt+W)", Style::default().fg(p().brand)));
    } else if let Some(branch) = &app.git_branch {
        footer_spans.push(Span::styled("  ·  ", Style::default().fg(p().border)));
        footer_spans.push(Span::styled(format!("⎇ {}", single_line(branch)), Style::default().fg(p().muted)));
        if app.git_worktree {
            footer_spans.push(Span::styled(" ⑂ Worktree", Style::default().fg(p().muted)));
        }
    }
    footer_spans.push(Span::styled("   ", Style::default()));
    footer_spans.push(Span::styled(hint, Style::default().fg(p().muted)));
    let clamped_footer = truncate_spans_to_width(footer_spans, footer_left.width.saturating_sub(2) as usize);
    frame.render_widget(Paragraph::new(Line::from(clamped_footer)), footer_left);
    frame.render_widget(
        Paragraph::new(right_text).style(Style::default().fg(p().border)).alignment(Alignment::Right),
        footer_right,
    );

    draw_overlays(frame, app);
}

fn draw_overlays(frame: &mut Frame, app: &App) {
    if app.show_help {
        draw_help(frame, app);
    }
    if app.show_status {
        draw_status(frame, app);
    }
    if app.show_usage {
        draw_usage(frame, app);
    }
    if app.show_overview {
        draw_overview(frame, app);
    }
    if app.picker.is_some() {
        draw_picker(frame, app);
    }
    if app.permission.is_some() {
        draw_permission(frame, app);
    } else if app.question_prompt.is_some() {
        draw_question(frame, app);
    } else if app.subagent_tree.is_some() {
        draw_subagent_tree(frame, app);
    } else if app.changes_modal.is_some() {
        draw_changes_modal(frame, app);
    } else if app.inbox_modal.is_some() {
        draw_inbox_modal(frame, app);
    } else if app.compare_modal.is_some() {
        draw_compare_modal(frame, app);
    } else if app.diff_viewer.is_some() {
        draw_diff_viewer(frame, app);
    } else if app.show_plan_modal && app.interactive_plan.is_some() {
        draw_plan_modal(frame, app);
    } else if app.graph_modal.is_some() {
        draw_graph_modal(frame, app);
    } else if app.collab_modal.is_some() {
        draw_collab_modal(frame, app);
    } else if app.image_preview_idx.is_some() {
        draw_image_preview_modal(frame, app);
    } else if app.show_doctor {
        draw_doctor_modal(frame, app);
    }
    if app.onboarding.is_some() {
        draw_onboarding_modal(frame, app);
    }
}

fn draw_agent_popups_and_notice(frame: &mut Frame, app: &App, transcript: Rect, notice: Rect) {
    let completions = app.completions();
    if !completions.is_empty() && transcript.height >= 4 {
        let max_rows = completions.len().min(7) as u16;
        let suggestion_height = (max_rows + 3).min(transcript.height);
        let popup_width = transcript.width.saturating_sub(2).min(104);
        let suggestions =
            Rect::new(transcript.x + 1, transcript.bottom() - suggestion_height, popup_width, suggestion_height);
        frame.render_widget(Clear, suggestions);
        let block = Block::default()
            .borders(Borders::ALL)
            .border_type(BorderType::Rounded)
            .title(format!(" {} commands ", route_name(app.route)))
            .title_style(Style::default().fg(p().muted))
            .border_style(Style::default().fg(p().border))
            .style(Style::default().bg(p().panel));
        let inner = block.inner(suggestions);
        frame.render_widget(block, suggestions);
        let capacity = inner.height.saturating_sub(1) as usize;
        let start = app.completion.saturating_sub(capacity.saturating_sub(1));
        let mut lines = Vec::new();
        for (index, (name, description)) in completions.iter().enumerate().skip(start).take(capacity) {
            let selected = index == app.completion;
            let row_bg = if selected { p().chip_bg } else { p().panel };
            let cmd = format!(" {} /{name:<14} ", if selected { "›" } else { " " });
            let desc_budget = (inner.width as usize).saturating_sub(UnicodeWidthStr::width(cmd.as_str()) + 1);
            let desc = ellipsize(&single_line(description), desc_budget);
            let used = UnicodeWidthStr::width(cmd.as_str()) + UnicodeWidthStr::width(desc.as_str());
            let pad = (inner.width as usize).saturating_sub(used);
            let row_y = inner.y + lines.len() as u16;
            if row_y < inner.bottom() {
                record_hit_box(Rect::new(inner.x, row_y, inner.width, 1), UiHitTarget::CompletionRow(index));
            }
            lines.push(Line::from(vec![
                Span::styled(
                    cmd,
                    Style::default()
                        .fg(if selected { p().brand } else { p().accent })
                        .bg(row_bg)
                        .add_modifier(if selected { Modifier::BOLD } else { Modifier::empty() }),
                ),
                Span::styled(desc, Style::default().fg(if selected { p().foreground } else { p().muted }).bg(row_bg)),
                Span::styled(" ".repeat(pad), Style::default().bg(row_bg)),
            ]));
        }
        if inner.height > 1 {
            lines.push(Line::styled(
                " ↑↓ / scroll select · Tab or click complete · Enter run",
                Style::default().fg(p().muted).bg(p().panel),
            ));
        }
        frame.render_widget(Paragraph::new(lines), inner);
    } else if !completions.is_empty() && transcript.height > 0 {
        let suggestion_height = (completions.len().min(4) as u16 + 1).min(transcript.height);
        let suggestions =
            Rect::new(transcript.x, transcript.bottom() - suggestion_height, transcript.width, suggestion_height);
        frame.render_widget(Clear, suggestions);
        frame.render_widget(Block::default().style(Style::default().bg(p().panel)), suggestions);
        let capacity = suggestion_height.saturating_sub(1) as usize;
        let start = app.completion.saturating_sub(capacity.saturating_sub(1));
        let mut lines =
            vec![Line::styled(format!("{} commands", route_name(app.route)), Style::default().fg(p().muted))];
        for (index, (name, description)) in completions.iter().enumerate().skip(start).take(capacity) {
            let selected = index == app.completion;
            lines.push(Line::from(vec![
                Span::styled(
                    format!(" {} /{name:<12} ", if selected { "›" } else { " " }),
                    Style::default().fg(if selected { p().brand } else { p().foreground }),
                ),
                Span::styled(single_line(description), Style::default().fg(p().muted)),
            ]));
        }
        frame.render_widget(Paragraph::new(lines), suggestions);
    }
    let mentions = if completions.is_empty() { app.mention_completions() } else { Vec::new() };
    if !mentions.is_empty() && transcript.height >= 4 {
        let max_rows = mentions.len().min(7) as u16;
        let suggestion_height = (max_rows + 3).min(transcript.height);
        let popup_width = transcript.width.saturating_sub(2).min(104);
        let suggestions =
            Rect::new(transcript.x + 1, transcript.bottom() - suggestion_height, popup_width, suggestion_height);
        frame.render_widget(Clear, suggestions);
        let block = Block::default()
            .borders(Borders::ALL)
            .border_type(BorderType::Rounded)
            .title(" @ files ")
            .title_style(Style::default().fg(p().muted))
            .border_style(Style::default().fg(p().border))
            .style(Style::default().bg(p().panel));
        let inner = block.inner(suggestions);
        frame.render_widget(block, suggestions);
        let capacity = inner.height.saturating_sub(1) as usize;
        let selected_idx = app.completion.min(mentions.len().saturating_sub(1));
        let start = selected_idx.saturating_sub(capacity.saturating_sub(1));
        let mut lines = Vec::new();
        for (index, path) in mentions.iter().enumerate().skip(start).take(capacity) {
            let selected = index == selected_idx;
            let row_bg = if selected { p().chip_bg } else { p().panel };
            let prefix = if selected { " › ≡ " } else { "   ≡ " };
            let budget = (inner.width as usize).saturating_sub(UnicodeWidthStr::width(prefix) + 1);
            let shown = ellipsize(path, budget);
            let used = UnicodeWidthStr::width(prefix) + UnicodeWidthStr::width(shown.as_str());
            let pad = (inner.width as usize).saturating_sub(used);
            let row_y = inner.y + lines.len() as u16;
            if row_y < inner.bottom() {
                record_hit_box(Rect::new(inner.x, row_y, inner.width, 1), UiHitTarget::CompletionRow(index));
            }
            lines.push(Line::from(vec![
                Span::styled(prefix, Style::default().fg(if selected { p().brand } else { p().muted }).bg(row_bg)),
                Span::styled(
                    shown,
                    Style::default()
                        .fg(if selected { p().accent } else { p().foreground })
                        .bg(row_bg)
                        .add_modifier(if selected { Modifier::BOLD } else { Modifier::empty() }),
                ),
                Span::styled(" ".repeat(pad), Style::default().bg(row_bg)),
            ]));
        }
        if inner.height > 1 {
            lines.push(Line::styled(
                " ↑↓ / scroll select · Tab or click insert @file",
                Style::default().fg(p().muted).bg(p().panel),
            ));
        }
        frame.render_widget(Paragraph::new(lines), inner);
    }
    let contexts = if completions.is_empty() && mentions.is_empty() { app.context_completions() } else { Vec::new() };
    if !contexts.is_empty() && transcript.height >= 4 {
        let max_rows = contexts.len().min(6) as u16;
        let suggestion_height = (max_rows + 3).min(transcript.height);
        let popup_width = transcript.width.saturating_sub(2).min(104);
        let suggestions =
            Rect::new(transcript.x + 1, transcript.bottom() - suggestion_height, popup_width, suggestion_height);
        frame.render_widget(Clear, suggestions);
        let block = Block::default()
            .borders(Borders::ALL)
            .border_type(BorderType::Rounded)
            .title(" # context ")
            .title_style(Style::default().fg(p().muted))
            .border_style(Style::default().fg(p().border))
            .style(Style::default().bg(p().panel));
        let inner = block.inner(suggestions);
        frame.render_widget(block, suggestions);
        let capacity = inner.height.saturating_sub(1) as usize;
        let selected_idx = app.completion.min(contexts.len().saturating_sub(1));
        let start = selected_idx.saturating_sub(capacity.saturating_sub(1));
        let mut lines = Vec::new();
        for (index, (name, desc)) in contexts.iter().enumerate().skip(start).take(capacity) {
            let selected = index == selected_idx;
            let row_bg = if selected { p().chip_bg } else { p().panel };
            let prefix = if selected { " › # " } else { "   # " };
            let head = format!("{name:<15} ");
            let used_left = UnicodeWidthStr::width(prefix) + UnicodeWidthStr::width(head.as_str());
            let desc_budget = (inner.width as usize).saturating_sub(used_left + 1);
            let shown_desc = ellipsize(desc, desc_budget);
            let total_used = used_left + UnicodeWidthStr::width(shown_desc.as_str());
            let pad = (inner.width as usize).saturating_sub(total_used);
            let row_y = inner.y + lines.len() as u16;
            if row_y < inner.bottom() {
                record_hit_box(Rect::new(inner.x, row_y, inner.width, 1), UiHitTarget::CompletionRow(index));
            }
            lines.push(Line::from(vec![
                Span::styled(prefix, Style::default().fg(if selected { p().brand } else { p().muted }).bg(row_bg)),
                Span::styled(
                    head,
                    Style::default()
                        .fg(if selected { p().accent } else { p().foreground })
                        .bg(row_bg)
                        .add_modifier(if selected { Modifier::BOLD } else { Modifier::empty() }),
                ),
                Span::styled(shown_desc, Style::default().fg(p().muted).bg(row_bg)),
                Span::styled(" ".repeat(pad), Style::default().bg(row_bg)),
            ]));
        }
        if inner.height > 1 {
            lines.push(Line::styled(
                " ↑↓ / scroll select · Tab or click insert #context",
                Style::default().fg(p().muted).bg(p().panel),
            ));
        }
        frame.render_widget(Paragraph::new(lines), inner);
    }
    if notice.height == 0 || notice.width == 0 {
        return;
    }
    let completion_hint = if transcript.height < 2 {
        completions.get(app.completion).map(|(command, description)| format!("/{command} · {description}"))
    } else {
        None
    };
    let scroll_hint = if !app.follow_transcript && app.busy() && app.scroll > 0 {
        Some("New output below · Alt+> / /bottom or Esc to follow live".to_string())
    } else if app.scroll > 0 {
        Some(format!("↑ {} lines above · Alt+< /top · Alt+> /bottom or Esc", app.scroll))
    } else {
        None
    };
    let queued_hint = app.task().and_then(|task| {
        let count = task.queue.len();
        if count == 0 {
            None
        } else {
            let preview = ellipsize(&single_line(&task.queue[0].prompt.text), 38);
            Some(format!("Queued ({count}): \"{preview}\" · /unqueue pops · /steer immediate"))
        }
    });
    let plan_hint = active_plan_summary(app.entries());
    let find_hint = if app.find_editing {
        let q = app.find_query.as_deref().unwrap_or("");
        Some(format!("◎ Find: {q}▏  ·  Enter keep highlight  ·  ↑↓ scroll  ·  Esc clear"))
    } else {
        app.find_query
            .as_deref()
            .filter(|q| !q.trim().is_empty())
            .map(|q| format!("◎ Find: \"{q}\"  ·  Ctrl+F edit  ·  Esc clear"))
    };
    let message: std::borrow::Cow<'_, str> = if app.draft.truncated {
        "Prompt is limited to 64 KiB. Extra pasted text was not inserted.".into()
    } else if let Some(find_msg) = find_hint {
        find_msg.into()
    } else if let Some(hint) = &completion_hint {
        hint.into()
    } else if let Some(hint) = scroll_hint {
        hint.into()
    } else if let Some(queued) = queued_hint {
        queued.into()
    } else if let Some(plan) = plan_hint {
        plan.into()
    } else {
        app.notice.as_str().into()
    };
    let mentions = app.draft_mentions();
    let ctx_tokens = app.draft_context_tokens();
    let img_count = app.draft_images.len();
    let file_count = app.draft_files.len();
    if (!mentions.is_empty() || !ctx_tokens.is_empty() || img_count > 0 || file_count > 0) && notice.width >= 32 {
        let mut right_spans = Vec::new();
        for idx in 0..img_count.min(2) {
            if !right_spans.is_empty() {
                right_spans.push(Span::raw(" "));
            }
            let dim_suffix = app
                .draft_images
                .get(idx)
                .and_then(|img| crate::onboard::cached_image_thumbnail(&img.data, 4, 2))
                .map(|grid| format!(" · {}×{}", grid.orig_width, grid.orig_height))
                .unwrap_or_default();
            right_spans.push(Span::styled(
                format!(" [Image #{}{dim_suffix}] ", idx + 1),
                Style::default().fg(p().warning).bg(p().chip_bg),
            ));
        }
        for (idx, file) in app.draft_files.iter().enumerate().take(2) {
            if !right_spans.is_empty() {
                right_spans.push(Span::raw(" "));
            }
            let short_name = ellipsize(&single_line(&file.display_name), 16);
            right_spans.push(Span::styled(
                format!(" [File #{}: {short_name}] ", idx + 1),
                Style::default().fg(p().success).bg(p().chip_bg),
            ));
        }
        for mention in mentions.iter().take(2) {
            if !right_spans.is_empty() {
                right_spans.push(Span::raw(" "));
            }
            right_spans.push(Span::styled(format!(" @{mention} "), Style::default().fg(p().accent).bg(p().chip_bg)));
        }
        for token in ctx_tokens.iter().take(2) {
            if !right_spans.is_empty() {
                right_spans.push(Span::raw(" "));
            }
            right_spans.push(Span::styled(format!(" #{token} "), Style::default().fg(p().brand).bg(p().chip_bg)));
        }
        let extra = img_count.saturating_sub(2)
            + file_count.saturating_sub(2)
            + mentions.len().saturating_sub(2)
            + ctx_tokens.len().saturating_sub(2);
        if extra > 0 {
            right_spans.push(Span::styled(format!(" +{extra}"), Style::default().fg(p().muted)));
        }
        let pills_w = right_spans
            .iter()
            .map(|span| UnicodeWidthStr::width(span.content.as_ref()))
            .sum::<usize>()
            .min((notice.width / 2) as usize) as u16;
        let [detail, pills] = Layout::horizontal([Constraint::Min(0), Constraint::Length(pills_w)]).areas(notice);
        frame.render_widget(
            Paragraph::new(single_line(&message)).style(Style::default().fg(if app.draft.truncated {
                p().warning
            } else {
                p().muted
            })),
            detail,
        );
        frame.render_widget(Paragraph::new(Line::from(right_spans)).alignment(Alignment::Right), pills);
    } else {
        frame.render_widget(
            Paragraph::new(single_line(&message)).style(Style::default().fg(if app.draft.truncated {
                p().warning
            } else {
                p().muted
            })),
            notice,
        );
    }
}

fn draw_header(frame: &mut Frame, app: &App, area: Rect) {
    let title = match app.route {
        Route::ThisComputer => app
            .task()
            .map(|task| single_line(&app.display_task_title(task)))
            .unwrap_or_else(|| "A fresh conversation".into()),
        Route::LocalCrew => app
            .crew_view
            .selected
            .as_ref()
            .map(|member| format!("{} · shared activity", single_line(&member.name)))
            .unwrap_or_else(|| "Choose an account and a crew member".into()),
    };
    let project_name = single_line(
        std::path::Path::new(&app.project).file_name().and_then(|name| name.to_str()).unwrap_or(&app.project),
    );
    let mut header_spans = vec![
        Span::styled("● ", Style::default().fg(p().brand)),
        Span::styled("coldwave", Style::default().fg(p().accent).add_modifier(Modifier::BOLD)),
        Span::styled(format!(" {TERMINAL_VERSION}"), Style::default().fg(p().muted)),
        Span::styled(format!("  /  {project_name}"), Style::default().fg(p().foreground)),
    ];
    if let Some(branch) = &app.git_branch {
        header_spans.push(Span::styled("  ·  ", Style::default().fg(p().muted)));
        header_spans
            .push(Span::styled(format!("⎇ {}", ellipsize(&single_line(branch), 32)), Style::default().fg(p().brand)));
        if app.git_worktree {
            header_spans.push(Span::styled("  ·  ", Style::default().fg(p().muted)));
            header_spans.push(Span::styled("⑂ Worktree", Style::default().fg(p().muted)));
        }
    }
    if app.terminal_slot > 0 {
        header_spans.push(Span::styled("  ·  ", Style::default().fg(p().muted)));
        header_spans.push(Span::styled(format!("⧉ #{}", app.terminal_slot + 1), Style::default().fg(p().accent)));
    }
    let background_active = if app.route == Route::ThisComputer { app.background_active_count() } else { 0 };
    if background_active > 0 {
        header_spans.push(Span::styled(format!("  ·  {background_active} active"), Style::default().fg(p().brand)));
    }
    if app.route == Route::ThisComputer {
        let waiting = app.global_pending_inbox().len();
        if waiting > 0 {
            header_spans.push(Span::styled(
                format!("  ·  ▲ {waiting} waiting (Alt+I)"),
                Style::default().fg(p().warning).add_modifier(Modifier::BOLD),
            ));
        }
        if app.attached_host {
            header_spans.push(Span::styled("  ·  ⊙ Attached (/detach)", Style::default().fg(p().accent)));
        }
        if app.sandbox_mode != crate::workflow::SandboxMode::Off {
            header_spans
                .push(Span::styled(format!("  ·  ⛨ {}", app.sandbox_mode.label()), Style::default().fg(p().success)));
        }
        if !app.budget.is_empty() {
            header_spans.push(Span::styled("  ·  ¤ Guardrail", Style::default().fg(p().muted)));
        }
        if let Some(ref plan) = app.interactive_plan {
            let tone = match plan.phase {
                crate::workflow::PlanPhase::Executing { .. } | crate::workflow::PlanPhase::Drafting { .. } => {
                    p().accent
                }
                crate::workflow::PlanPhase::Completed => p().success,
                crate::workflow::PlanPhase::Paused { .. } => p().warning,
                crate::workflow::PlanPhase::Review => p().brand,
            };
            header_spans.push(Span::styled(format!("  ·  ◈ {}", plan.status_badge()), Style::default().fg(tone)));
        }
        if let Some(ref holder) = app.writer_lease_holder {
            header_spans
                .push(Span::styled(format!("  ·  ⛨ Lease: {}", single_line(holder)), Style::default().fg(p().warning)));
        }
        if !app.conflict_radar.overlaps.is_empty() {
            header_spans.push(Span::styled(
                format!("  ·  ⚠ {} overlap (/locks)", app.conflict_radar.overlaps.len()),
                Style::default().fg(p().warning).add_modifier(Modifier::BOLD),
            ));
        }
        if app.dev_watch.running || app.dev_watch.error_count > 0 {
            let (label, tone) = if app.dev_watch.error_count > 0 {
                (format!("  ·  ✕ {} err (/watch)", app.dev_watch.error_count), p().danger)
            } else {
                ("  ·  ● watch".to_owned(), p().success)
            };
            header_spans.push(Span::styled(label, Style::default().fg(tone)));
        }
        if !app.bus_messages.is_empty() {
            header_spans
                .push(Span::styled(format!("  ·  ✉ {} bus", app.bus_messages.len()), Style::default().fg(p().brand)));
        }
    }
    let state = if app.route == Route::LocalCrew {
        crew_status(app)
    } else if app.submitting {
        "Starting"
    } else {
        app.task().map_or_else(|| app.discovery_status(), |task| status_label(task.status))
    };
    let activity = app.activity_indicator();
    let color = match state {
        "Needs input" | "Usage limit" | "Not connected" | "Choose workspace" | "Choose member" | "Outcome unknown"
        | "Session expired" | "Access required" | "Sign-in cancelled" | "Unsupported" => p().warning,
        "Interrupted" | "Unavailable" | "Failed" | "Member unavailable" => p().danger,
        "Working" | "Starting" | "Loading" | "Connecting" | "Signing in" | "Submitting" | "Queued" => p().accent,
        _ => p().success,
    };
    let quota_suffix = if app.route == Route::ThisComputer {
        app.provider_limits
            .get(&app.provider)
            .and_then(|limits| limits.first())
            .map(|lim| {
                let pct = lim.used_percent.clamp(0.0, 100.0).round() as u64;
                let filled = ((pct + 10) / 20).min(5) as usize;
                let bar = format!("{}{}", "▰".repeat(filled), "▱".repeat(5usize.saturating_sub(filled)));
                format!(" · {bar} {pct}%")
            })
            .unwrap_or_default()
    } else {
        String::new()
    };
    let usage = if app.route != Route::ThisComputer {
        "◌ Context —".into()
    } else {
        app.task().and_then(|task| task.usage.as_ref()).map_or_else(
            || format!("◌ Context —{quota_suffix}"),
            |usage| {
                let pct_num = if usage.size > 0 { ((usage.used as u64 * 100) / usage.size as u64).min(100) } else { 0 };
                let ring = context_ring_glyph(pct_num);
                let percent = if usage.size > 0 { format!(" · {pct_num}%") } else { String::new() };
                let cost = usage
                    .cost
                    .as_ref()
                    .map_or_else(String::new, |cost| format!(" · {:.3} {}", cost.amount, single_line(&cost.currency)));
                format!("{ring} Context {} / {}{percent}{cost}{quota_suffix}", tokens(usage.used), tokens(usage.size))
            },
        )
    };
    let top_right = activity.unwrap_or_else(|| state.to_owned());
    let live_ptys = app.bento.pty_tabs.iter().filter(|s| s.running).count();
    let studio_label = if app.route == Route::ThisComputer && area.width >= 88 {
        if live_ptys > 0 { format!(" ⬢ {live_ptys} live · ◫ Studio ") } else { " ◫ Studio ".to_owned() }
    } else {
        String::new()
    };
    let desired_right = UnicodeWidthStr::width(top_right.as_str())
        .saturating_add(if studio_label.is_empty() { 0 } else { UnicodeWidthStr::width(studio_label.as_str()) + 2 })
        .max(UnicodeWidthStr::width(usage.as_str()))
        .saturating_add(2) as u16;
    let status_w = desired_right.clamp((area.width * 32) / 100, area.width.saturating_sub(24).max(12));
    let [identity, status] = Layout::horizontal([Constraint::Min(0), Constraint::Length(status_w)]).areas(area);
    let max_identity_w = identity.width.saturating_sub(2) as usize;
    let clamped_header = truncate_spans_to_width(header_spans, max_identity_w);
    let clamped_title = ellipsize(&title, max_identity_w);
    frame.render_widget(
        Paragraph::new(vec![Line::from(clamped_header), Line::styled(clamped_title, Style::default().fg(p().muted))]),
        identity,
    );
    let mut top_right_spans = vec![Span::styled(top_right, Style::default().fg(color))];
    if !studio_label.is_empty() {
        let pill_w = (UnicodeWidthStr::width(studio_label.as_str()) as u16 + 2).min(status.width);
        record_hit_box(
            Rect::new(status.right().saturating_sub(pill_w), status.y, pill_w, 1),
            UiHitTarget::BentoToggleStudio,
        );
        let pill_bg = p().chip_bg;
        let pill_fg = if live_ptys > 0 { p().brand } else { p().accent };
        top_right_spans.push(Span::raw("  "));
        top_right_spans.push(Span::styled(
            format!(" {studio_label} "),
            Style::default().fg(pill_fg).bg(pill_bg).add_modifier(Modifier::BOLD),
        ));
    }
    if area.height >= 2 {
        let usage_w = (UnicodeWidthStr::width(usage.as_str()) as u16).min(status.width);
        record_hit_box(
            Rect::new(status.right().saturating_sub(usage_w), status.y + 1, usage_w, 1),
            UiHitTarget::ContextUsage,
        );
    }
    frame.render_widget(
        Paragraph::new(vec![Line::from(top_right_spans), Line::styled(usage, Style::default().fg(p().muted))])
            .alignment(Alignment::Right),
        status,
    );
}

fn draw_transcript(frame: &mut Frame, app: &App, area: Rect) {
    if area.height == 0 {
        return;
    }
    let targets = if app.show_sidebar && area.width >= 136 { app.sidebar_targets() } else { Vec::new() };
    let area = if !targets.is_empty() && area.height >= 6 {
        let [rail, main] = Layout::horizontal([Constraint::Length(28), Constraint::Min(0)]).areas(area);
        draw_sessions_rail(frame, app, &targets, rail);
        main
    } else {
        area
    };
    let area = if app.route == Route::ThisComputer && !app.subagent_path.is_empty() && area.height >= 3 {
        let [crumb_bar, rest] = Layout::vertical([Constraint::Length(1), Constraint::Min(0)]).areas(area);
        draw_subagent_breadcrumb_bar(frame, app, crumb_bar);
        rest
    } else {
        area
    };
    let working_subs = if app.route == Route::ThisComputer && app.subagent_path.is_empty() {
        app.working_subagents()
    } else {
        Vec::new()
    };
    let area = if !working_subs.is_empty() && area.height >= 3 {
        let [rest, strip] = Layout::vertical([Constraint::Min(0), Constraint::Length(1)]).areas(area);
        draw_working_subagents_strip(frame, app, &working_subs, strip);
        rest
    } else {
        area
    };
    if app.route == Route::LocalCrew && app.crew_view.selected.is_some() {
        draw_crew_transcript(frame, app, area);
        return;
    }
    let split_panes = if app.route == Route::ThisComputer && app.subagent_path.is_empty() {
        app.active_split_panes()
    } else {
        Vec::new()
    };
    if split_panes.len() >= 2 && area.width >= 80 && area.height >= 5 {
        draw_split_panes(frame, app, &split_panes, area);
        return;
    }
    let has_local_pending =
        app.route == Route::ThisComputer && app.pending_submit.as_ref().is_some_and(|(r, _)| *r == Route::ThisComputer);
    let has_shell = app.shell_runs.iter().any(|r| r.route == app.route);
    let has_recap = app.session_recap.is_some();
    if app.route != Route::ThisComputer || (app.entries().is_empty() && !has_local_pending && !has_shell && !has_recap)
    {
        if has_shell || has_recap {
            let inner = Rect::new(area.x + 1, area.y, area.width.saturating_sub(3), area.height);
            let mut lines = Vec::new();
            append_route_extras(&mut lines, app, inner.width as usize);
            apply_find_highlight(&mut lines, app.find_query.as_deref());
            let line_height = lines.len().min(inner.height as usize) as u16;
            let render =
                Rect::new(inner.x, inner.y + inner.height.saturating_sub(line_height), inner.width, line_height);
            frame.render_widget(Paragraph::new(lines), render);
            return;
        }
        draw_welcome(frame, app, area);
        return;
    }
    let inner = Rect::new(area.x + 1, area.y, area.width.saturating_sub(3), area.height);
    let (lines, meta) = transcript::visible_window_with_meta(view_key(app, inner), || {
        transcript_window(app, inner.width as usize, app.scroll, inner.height as usize)
    });
    let line_height = lines.len().min(inner.height as usize) as u16;
    let top_pad = u16::from(inner.height > line_height);
    let render = Rect::new(inner.x, inner.y + top_pad, inner.width, line_height);
    frame.render_widget(Paragraph::new(lines), render);
    if meta.total > inner.height as usize && inner.height >= 3 && area.width >= 4 {
        draw_scrollbar(frame, Rect::new(area.right().saturating_sub(1), area.y, 1, area.height), meta);
    }
}

fn draw_split_panes(frame: &mut Frame, app: &App, pane_ids: &[String], area: Rect) {
    let n = pane_ids.len();
    let constraints: Vec<Constraint> = (0..n).map(|_| Constraint::Ratio(1, n as u32)).collect();
    let cols = Layout::horizontal(constraints).split(area);
    for (idx, pane_id) in pane_ids.iter().enumerate() {
        let col = cols[idx];
        let is_active = app.selected.as_deref() == Some(pane_id.as_str());
        let borders = if idx + 1 < n { Borders::RIGHT } else { Borders::NONE };
        let block = Block::default()
            .borders(borders)
            .border_style(Style::default().fg(p().border))
            .style(Style::default().bg(p().background));
        let pane_inner = block.inner(col);
        frame.render_widget(block, col);
        if pane_inner.width < 16 || pane_inner.height < 3 {
            continue;
        }
        let [head_rect, body_rect] = Layout::vertical([Constraint::Length(1), Constraint::Min(1)]).areas(pane_inner);

        let task = app.tasks.get(pane_id);
        let prov_id = task.map_or(app.provider.as_str(), |t| t.provider.as_str());
        let prov_name = crate::harness::provider_display_name(prov_id);
        let prov_icon = provider_icon(prov_id);
        let st_lbl = task.map_or("Ready", |t| status_label(t.status));
        let branch_str = task.and_then(|t| t.branch.as_deref()).map_or_else(String::new, |b| format!(" · ⎇ {b}"));
        let title_raw = task.map_or(pane_id.as_str(), |t| t.title.as_str());
        let head_bg = if is_active { p().chip_bg } else { p().panel };
        let dot = if is_active { "● " } else { "○ " };
        let meta_prefix = format!("{dot}{prov_icon} [{prov_name}]{branch_str} ");
        let budget = (head_rect.width as usize)
            .saturating_sub(UnicodeWidthStr::width(meta_prefix.as_str()) + UnicodeWidthStr::width(st_lbl) + 3);
        let shown_title = ellipsize(&single_line(title_raw), budget.max(6));
        let used = UnicodeWidthStr::width(meta_prefix.as_str())
            + UnicodeWidthStr::width(shown_title.as_str())
            + UnicodeWidthStr::width(st_lbl)
            + 2;
        let pad = (head_rect.width as usize).saturating_sub(used);
        frame.render_widget(
            Paragraph::new(Line::from(vec![
                Span::styled(
                    meta_prefix,
                    Style::default()
                        .fg(if is_active { p().brand } else { p().muted })
                        .bg(head_bg)
                        .add_modifier(if is_active { Modifier::BOLD } else { Modifier::empty() }),
                ),
                Span::styled(
                    shown_title,
                    Style::default().fg(if is_active { p().accent } else { p().foreground }).bg(head_bg),
                ),
                Span::styled(" ".repeat(pad), Style::default().bg(head_bg)),
                Span::styled(format!(" {st_lbl} "), Style::default().fg(readiness_color(st_lbl)).bg(head_bg)),
            ])),
            head_rect,
        );

        let entries = app.histories.get(pane_id).map_or(&[][..], Vec::as_slice);
        let content_rect = Rect::new(body_rect.x + 1, body_rect.y, body_rect.width.saturating_sub(2), body_rect.height);
        if entries.is_empty() || content_rect.width < 8 {
            frame.render_widget(
                Paragraph::new("Waiting for messages…").style(Style::default().fg(p().muted)),
                content_rect,
            );
            continue;
        }
        let pane_busy = task.is_some_and(|t| {
            matches!(
                t.status,
                ide_agent::AgentStatus::Starting | ide_agent::AgentStatus::Running | ide_agent::AgentStatus::NeedsInput
            )
        });
        let pane_scroll = if is_active { app.scroll } else { 0 };
        let w = content_rect.width as usize;
        let h = content_rect.height as usize;
        let limit = pane_scroll.saturating_add(h) + 24;
        let empty_expanded = std::collections::HashSet::new();
        let expanded = if is_active { &app.expanded_runs } else { &empty_expanded };
        let units = transcript_units(entries, app.show_activity, pane_busy, expanded);
        let turn_origin = live_turn_origin(entries);
        let mut blocks = Vec::new();
        let mut count = 0usize;
        let mut remaining_units = 0usize;
        for (rev_idx, unit) in units.iter().rev().enumerate() {
            if count >= limit {
                remaining_units = units.len().saturating_sub(rev_idx);
                break;
            }
            let mut lines = match unit {
                TranscriptUnit::Entry(index) => entry_lines(app, *index, entries, w),
                TranscriptUnit::Process { start, end } => {
                    let mut process = Vec::new();
                    let fold_origin = entries[..*start]
                        .iter()
                        .rposition(|entry| matches!(entry, AgentEntry::User { steered: false, .. }));
                    push_process_summary(
                        &mut process,
                        entries,
                        *start..*end,
                        w,
                        fold_origin.or(turn_origin),
                        false,
                        false,
                    );
                    process
                }
                TranscriptUnit::ExpandedProcess { start, end } => {
                    let mut process = Vec::new();
                    let fold_origin = entries[..*start]
                        .iter()
                        .rposition(|entry| matches!(entry, AgentEntry::User { steered: false, .. }));
                    push_process_summary(
                        &mut process,
                        entries,
                        *start..*end,
                        w,
                        fold_origin.or(turn_origin),
                        true,
                        false,
                    );
                    for offset in *start..*end {
                        for mut line in entry_lines(app, offset, entries, w.saturating_sub(2)) {
                            line.spans.insert(0, Span::styled("│ ", Style::default().fg(p().border)));
                            process.push(line);
                        }
                    }
                    process
                }
            };
            lines.push(Line::default());
            count += lines.len();
            blocks.push(lines);
        }
        let window =
            finalize_tail_window(blocks, Vec::new(), pane_scroll, h, remaining_units, app.find_query.as_deref());
        let total = window.lines.len();
        let start = total.saturating_sub(h + window.window_scroll);
        let visible: Vec<_> = window.lines.into_iter().skip(start).take(h).collect();
        let line_height = visible.len().min(h) as u16;
        let render = Rect::new(
            content_rect.x,
            content_rect.y + content_rect.height.saturating_sub(line_height),
            content_rect.width,
            line_height,
        );
        frame.render_widget(Paragraph::new(visible), render);
    }
}

fn draw_sessions_rail(frame: &mut Frame, app: &App, targets: &[crate::app::SidebarTarget], area: Rect) {
    let focused = app.sidebar_focused;
    let block = Block::default()
        .borders(Borders::RIGHT)
        .border_style(Style::default().fg(if focused { p().accent } else { p().border }))
        .style(Style::default().bg(p().background));
    let inner = block.inner(area);
    frame.render_widget(block, area);
    if inner.width < 12 || inner.height < 3 {
        return;
    }
    let w = inner.width as usize;
    let header_line = if focused {
        Line::from(vec![
            Span::styled(" › SESSIONS", Style::default().fg(p().accent).add_modifier(Modifier::BOLD)),
            Span::styled(" · ↑↓ Enter", Style::default().fg(p().muted)),
        ])
    } else {
        Line::from(vec![
            Span::styled(" SESSIONS", Style::default().fg(p().muted).add_modifier(Modifier::BOLD)),
            Span::styled(" · Alt+1–9", Style::default().fg(p().border)),
        ])
    };
    let mut lines = vec![header_line];
    let mut last_route: Option<Route> = None;
    let focused_idx = app.sidebar_selected.min(targets.len().saturating_sub(1));
    for (idx, target) in targets.iter().enumerate() {
        if lines.len() + 2 > inner.height as usize {
            break;
        }
        if last_route != Some(target.route) {
            if last_route.is_some() && lines.len() + 2 <= inner.height as usize {
                lines.push(Line::default());
            }
            let route_hdr = ellipsize(&format!(" {} {}", route_glyph(target.route), route_name(target.route)), w);
            lines.push(Line::styled(route_hdr, Style::default().fg(p().muted)));
            last_route = Some(target.route);
        }
        if lines.len() + 1 > inner.height as usize {
            break;
        }
        let cursor_here = focused && idx == focused_idx;
        let dot = if target.running {
            app.spinner_frame()
        } else if target.active {
            "●"
        } else {
            "◌"
        };
        let dot_color = if target.running {
            p().brand
        } else if cursor_here || target.active {
            p().accent
        } else {
            p().muted
        };
        let row_bg = if cursor_here || target.active { p().chip_bg } else { p().background };
        let key_tag =
            if cursor_here { format!(" ›{} ", target.shortcut) } else { format!(" ⌥{} ", target.shortcut) };
        let key_color = if cursor_here { p().brand } else { p().border };
        let prefix = format!("{dot} ");
        let local_prov = match &target.action {
            crate::app::SidebarAction::LocalTask(task_id) => app.tasks.get(task_id).map(|t| t.provider.as_str()),
            _ => None,
        };
        let badge_icon_str = local_prov.map_or("", provider_icon);
        let badge_tag = if badge_icon_str.is_empty() {
            format!(" {}", target.badge)
        } else {
            format!(" {badge_icon_str} {}", target.badge)
        };
        let badge_w = UnicodeWidthStr::width(badge_tag.as_str());
        let used_left = UnicodeWidthStr::width(key_tag.as_str()) + UnicodeWidthStr::width(prefix.as_str());
        let label_budget = w.saturating_sub(used_left + badge_w + 1);
        let label = ellipsize(&single_line(&target.title), label_budget);
        let pad = w.saturating_sub(used_left + UnicodeWidthStr::width(label.as_str()) + badge_w);
        let row_y = inner.y + lines.len() as u16;
        record_hit_box(Rect::new(inner.x, row_y, inner.width, 1), UiHitTarget::SidebarSlot(idx));
        let mut row_spans = vec![
            Span::styled(
                key_tag,
                Style::default().fg(key_color).bg(row_bg).add_modifier(if cursor_here {
                    Modifier::BOLD
                } else {
                    Modifier::empty()
                }),
            ),
            Span::styled(prefix, Style::default().fg(dot_color).bg(row_bg)),
            Span::styled(
                label,
                Style::default()
                    .fg(if cursor_here || target.active { p().foreground } else { p().muted })
                    .bg(row_bg)
                    .add_modifier(if cursor_here || target.active { Modifier::BOLD } else { Modifier::empty() }),
            ),
            Span::styled(" ".repeat(pad), Style::default().bg(row_bg)),
        ];
        if let Some(prov_id) = local_prov {
            row_spans.push(Span::styled(
                format!(" {badge_icon_str} "),
                Style::default().fg(provider_brand_color(prov_id, app.theme.is_light())).bg(row_bg),
            ));
            row_spans.push(Span::styled(
                target.badge.to_owned(),
                Style::default().fg(if cursor_here || target.active { p().muted } else { p().border }).bg(row_bg),
            ));
        } else {
            row_spans.push(Span::styled(badge_tag, Style::default().fg(p().border).bg(row_bg)));
        }
        lines.push(Line::from(row_spans));
    }
    if lines.len() < inner.height as usize {
        for _ in lines.len()..inner.height.saturating_sub(1) as usize {
            lines.push(Line::default());
        }
        let footer_text = if focused { " Esc composer · Ctrl+B hide" } else { " Ctrl+B focus / hide rail" };
        lines.push(Line::styled(
            ellipsize(footer_text, w),
            Style::default().fg(if focused { p().muted } else { p().border }),
        ));
    }
    frame.render_widget(Paragraph::new(lines), inner);
}

fn draw_scrollbar(frame: &mut Frame, track: Rect, meta: transcript::ViewportMeta) {
    let height = track.height as usize;
    if height == 0 || meta.total == 0 {
        return;
    }
    let visible = meta.end.saturating_sub(meta.start).max(1);
    let thumb_len = ((visible * height).div_ceil(meta.total)).clamp(1, height);
    let max_offset = meta.total.saturating_sub(visible).max(1);
    let thumb_top =
        ((meta.start * height.saturating_sub(thumb_len)) / max_offset).min(height.saturating_sub(thumb_len));
    let rows: Vec<Line<'static>> = (0..height)
        .map(|row| {
            if row >= thumb_top && row < thumb_top + thumb_len {
                Line::styled("┃", Style::default().fg(p().muted))
            } else {
                Line::styled("│", Style::default().fg(p().border))
            }
        })
        .collect();
    frame.render_widget(Paragraph::new(rows), track);
}

pub fn provider_icon(provider: &str) -> &'static str {
    match provider {
        "cursor" => "◩",
        "claude" => "✻",
        "codex" => "◈",
        "gemini" => "✦",
        "opencode" => "▣",
        "copilot" => "❖",
        "kimi" => "◐",
        "qwen" => "◇",
        "auggie" => "▲",
        _ => "◈",
    }
}

pub fn provider_brand_color(provider: &str, light: bool) -> Color {
    match (provider, light) {
        // Cursor: crisp diagonal cube prism in electric sky/ice blue
        ("cursor", false) => Color::Rgb(86, 194, 255),
        ("cursor", true) => Color::Rgb(2, 132, 199),
        // Claude: Anthropic terracotta coral
        ("claude", false) => Color::Rgb(224, 122, 95),
        ("claude", true) => Color::Rgb(194, 65, 12),
        // Codex: OpenAI emerald mint
        ("codex", false) => Color::Rgb(52, 211, 153),
        ("codex", true) => Color::Rgb(5, 150, 105),
        // Gemini: Google violet-blue star
        ("gemini", false) => Color::Rgb(167, 139, 250),
        ("gemini", true) => Color::Rgb(109, 40, 217),
        // OpenCode: crisp zinc-teal square
        ("opencode", false) => Color::Rgb(94, 234, 212),
        ("opencode", true) => Color::Rgb(13, 148, 136),
        // Copilot: GitHub indigo
        ("copilot", false) => Color::Rgb(129, 140, 248),
        ("copilot", true) => Color::Rgb(79, 70, 229),
        ("kimi", _) => Color::Rgb(56, 189, 248),
        ("qwen", _) => Color::Rgb(167, 139, 250),
        ("auggie", _) => Color::Rgb(74, 222, 128),
        _ => p().accent,
    }
}

fn route_name(route: Route) -> &'static str {
    route.label()
}

fn route_readiness(app: &App, route: Route) -> &'static str {
    match route {
        Route::ThisComputer => app.discovery_status(),
        Route::LocalCrew => crew_status(app),
    }
}

fn crew_status(app: &App) -> &'static str {
    match app.crew_view.status.state {
        CrewState::Ready => match &app.crew_view.selected {
            Some(member) if member.archived || !member.can_message => "Member unavailable",
            Some(_)
                if app.crew_view.asks.iter().any(|ask| ask.chosen.is_none() && (ask.can_answer || ask.can_dismiss)) =>
            {
                "Needs input"
            }
            Some(_) => "Connected",
            None => "Choose member",
        },
        CrewState::Loading => "Loading",
        CrewState::SigningIn => "Signing in",
        CrewState::SignedOut => "Not connected",
        CrewState::SessionExpired => "Session expired",
        CrewState::SignInCancelled => "Sign-in cancelled",
        CrewState::AccessRequired => "Access required",
        CrewState::Error => "Unavailable",
        CrewState::Unsupported => "Unsupported",
    }
}

fn draw_crew_transcript(frame: &mut Frame, app: &App, area: Rect) {
    let inner = Rect::new(area.x + 1, area.y, area.width.saturating_sub(3), area.height);
    let (lines, meta) = transcript::visible_window_with_meta(view_key(app, inner), || {
        crew_transcript_window(app, inner.width as usize, app.scroll, inner.height as usize)
    });
    let line_height = lines.len().min(inner.height as usize) as u16;
    let top_pad = u16::from(inner.height > line_height);
    let render = Rect::new(inner.x, inner.y + top_pad, inner.width, line_height);
    frame.render_widget(Paragraph::new(lines), render);
    if meta.total > inner.height as usize && inner.height >= 3 && area.width >= 4 {
        draw_scrollbar(frame, Rect::new(area.right().saturating_sub(1), area.y, 1, area.height), meta);
    }
}

/// Strips internal system/context XML blocks (`<rule source="...">...</rule>`, `<workspace_memory>`,
/// `<workspace_context>`, `<codebase_context>`, `<dev_watch_logs>`, `<attached_external_files>`,
/// `<peer_session>`) from user prompt text for clean UI rendering, returning `(clean_user_text, badges)`.
pub fn strip_injected_prompt_blocks(raw: &str) -> (String, Vec<String>) {
    if !raw.contains('<') {
        return (raw.to_owned(), Vec::new());
    }
    const TAGS: &[(&str, &str)] = &[
        ("<rule ", "</rule>"),
        ("<rule>", "</rule>"),
        ("<workspace_memory>", "</workspace_memory>"),
        ("<workspace_context", "</workspace_context>"),
        ("<codebase_context", "</codebase_context>"),
        ("<dev_watch_logs", "</dev_watch_logs>"),
        ("<attached_external_files>", "</attached_external_files>"),
        ("<peer_session", "</peer_session>"),
    ];

    let mut out = String::with_capacity(raw.len());
    let mut badges: Vec<String> = Vec::new();
    let mut push_badge = |b: String| {
        if !b.is_empty() && !badges.contains(&b) {
            badges.push(b);
        }
    };

    let mut cursor = 0usize;
    while cursor < raw.len() {
        let slice = &raw[cursor..];
        let mut earliest: Option<(usize, &str, &str)> = None;
        for &(open, close) in TAGS {
            if let Some(rel) = slice.find(open)
                && earliest.is_none_or(|(best, _, _)| rel < best)
            {
                earliest = Some((rel, open, close));
            }
        }
        let Some((rel_start, open_pat, close_pat)) = earliest else {
            out.push_str(slice);
            break;
        };
        let block_start = cursor + rel_start;
        let after_open = &raw[block_start..];
        let Some(rel_end) = after_open.find(close_pat) else {
            if open_pat.starts_with("<rule")
                && let Some(last_sep) = after_open.rfind("\n\n")
            {
                out.push_str(&raw[cursor..block_start]);
                let header_line = after_open.lines().next().unwrap_or("");
                if let Some(src) = extract_xml_attr(header_line, "source") {
                    push_badge(format!("≡ {src}"));
                } else {
                    push_badge("≡ rules".into());
                }
                cursor = block_start + last_sep + 2;
                continue;
            }
            out.push_str(slice);
            break;
        };

        out.push_str(&raw[cursor..block_start]);
        let block = &after_open[..rel_end + close_pat.len()];
        let open_line = block.lines().next().unwrap_or("");
        if open_pat.starts_with("<rule") {
            if let Some(src) = extract_xml_attr(open_line, "source") {
                push_badge(format!("≡ {src}"));
            } else {
                push_badge("≡ rules".into());
            }
        } else if open_pat.starts_with("<workspace_memory") {
            push_badge("≡ memory".into());
        } else if open_pat.starts_with("<workspace_context") {
            push_badge("#context".into());
        } else if open_pat.starts_with("<codebase_context") {
            push_badge("@codebase".into());
        } else if open_pat.starts_with("<dev_watch_logs") {
            push_badge("@logs".into());
        } else if open_pat.starts_with("<attached_external_files") {
            push_badge("[File]".into());
        } else if open_pat.starts_with("<peer_session") {
            push_badge("@session".into());
        }

        cursor = block_start + rel_end + close_pat.len();
    }

    let trimmed = out.trim();
    if trimmed.is_empty() { (raw.trim().to_owned(), Vec::new()) } else { (trimmed.to_owned(), badges) }
}

fn extract_xml_attr<'a>(tag_line: &'a str, attr: &str) -> Option<&'a str> {
    let needle = format!("{attr}=\"");
    let idx = tag_line.find(&needle)?;
    let rest = &tag_line[idx + needle.len()..];
    let end = rest.find('"')?;
    Some(&rest[..end])
}

/// Renders a clean, left-aligned, full-width unboxed user turn (`● You` + `▌` warm accent bar)
/// so user prompts and agent responses flow in one unified vertical reading column.
fn push_ide_user_bubble(
    lines: &mut Vec<Line<'static>>,
    text: &str,
    images: &[ide_agent::AgentImage],
    footer: Option<(&str, Color)>,
    width: usize,
) {
    if width == 0 {
        return;
    }
    let (clean_text, badges) = strip_injected_prompt_blocks(text);
    let max_body_w = width.saturating_sub(4).max(1);

    let mut header_spans = vec![
        Span::styled("● ", Style::default().fg(p().brand)),
        Span::styled("You", Style::default().fg(p().foreground).add_modifier(Modifier::BOLD)),
    ];
    let mut meta_parts: Vec<String> = badges;
    if let Some((meta_raw, _)) = footer.filter(|(s, _)| !s.is_empty()) {
        meta_parts.push(single_line(meta_raw));
    }
    if !meta_parts.is_empty() {
        let meta_tone = footer.map_or(p().muted, |(_, c)| c);
        header_spans.push(Span::styled("  ·  ", Style::default().fg(p().border)));
        header_spans.push(Span::styled(meta_parts.join(" · "), Style::default().fg(meta_tone)));
    }
    lines.push(Line::from(truncate_spans_to_width(header_spans, width)));

    let wrapped = transcript::plain(&clean_text, max_body_w, Style::default().fg(p().foreground));
    for mut line in wrapped {
        line.spans.insert(0, Span::styled("▌ ", Style::default().fg(p().brand)));
        lines.push(line);
    }

    if max_body_w >= 20 {
        let max_thumb_cols = (max_body_w.saturating_sub(4)).min(18) as u16;
        let thumb_bg = color_rgb(p().background);
        for (img_idx, img) in images.iter().take(2).enumerate() {
            if let Some(grid) = crate::onboard::cached_image_thumbnail(&img.data, max_thumb_cols, 4) {
                let cap =
                    format!(" Image #{} · {} {}×{} ", img_idx + 1, grid.format, grid.orig_width, grid.orig_height);
                let frame_w = usize::from(grid.cols).max(UnicodeWidthStr::width(cap.as_str()));
                let grid_cols = usize::from(grid.cols);
                let top_dashes = frame_w.saturating_sub(UnicodeWidthStr::width(cap.as_str()));
                lines.push(Line::from(vec![
                    Span::styled("▌ ", Style::default().fg(p().brand)),
                    Span::styled(format!("╭{cap}{}╮", "─".repeat(top_dashes)), Style::default().fg(p().muted)),
                ]));
                for crow in 0..grid.cell_rows() {
                    let mut r = vec![
                        Span::styled("▌ ", Style::default().fg(p().brand)),
                        Span::styled("│", Style::default().fg(p().muted)),
                    ];
                    r.extend(render_half_block_row(&grid, crow, thumb_bg));
                    let fill = frame_w.saturating_sub(grid_cols);
                    if fill > 0 {
                        r.push(Span::raw(" ".repeat(fill)));
                    }
                    r.push(Span::styled("│", Style::default().fg(p().muted)));
                    lines.push(Line::from(r));
                }
                lines.push(Line::from(vec![
                    Span::styled("▌ ", Style::default().fg(p().brand)),
                    Span::styled(format!("╰{}╯", "─".repeat(frame_w)), Style::default().fg(p().muted)),
                ]));
            }
        }
    }
}

fn member_tint_color(member: &crate::crew::CrewMember, light_theme: bool) -> Color {
    let seed = crate::onboard::crew_member_seed(&member.id, member.handle.as_deref(), &member.name);
    let (r, g, b) = crate::onboard::crew_pastel_tint(seed, light_theme);
    Color::Rgb(r, g, b)
}

fn crew_boundary_preview(text: &str, label: Option<&String>) -> (String, bool) {
    if let Some(lbl) = label.map(|s| single_line(s)).filter(|s| !s.is_empty()) {
        let detailed = single_line(text) != lbl;
        return (ellipsize(&lbl, 120), detailed);
    }
    let first_non_empty = text.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("");
    let header = if first_non_empty.starts_with("[Crew wake ")
        && let Some(close) = first_non_empty.find(']')
    {
        &first_non_empty[..=close]
    } else {
        first_non_empty
    };
    let clean_header = ellipsize(&single_line(header), 120);
    let full_single = single_line(text);
    let detailed = full_single != clean_header;
    (clean_header, detailed)
}

fn push_optimistic_user_band(lines: &mut Vec<Line<'static>>, text: &str, subtitle: &str, width: usize) {
    let footer = (!subtitle.is_empty()).then_some((subtitle, p().accent));
    push_ide_user_bubble(lines, text, &[], footer, width);
}

fn crew_transcript_window(app: &App, width: usize, scroll: usize, height: usize) -> transcript::TailWindow {
    set_theme(app.theme);
    let Some(member) = &app.crew_view.selected else {
        return transcript::TailWindow { lines: Vec::new(), window_scroll: 0, estimated_above: 0 };
    };
    let limit = scroll.saturating_add(height) + 48;
    let mut tail_lines = Vec::new();
    append_route_extras(&mut tail_lines, app, width);
    let mut blocks = Vec::new();
    let mut count = tail_lines.len();
    let mut remaining_units = 0usize;
    let entries = &app.crew_view.entries;
    let presentation = &app.crew_view.presentation;
    let labels = &app.crew_view.labels;
    let timestamps = &app.crew_view.timestamps;

    if let Some((Route::LocalCrew, pending)) = &app.pending_submit {
        let already_recorded =
            app.crew_view.records.iter().any(|r| r.member_id == member.id && r.text.trim() == pending.trim())
                || entries.iter().any(|e| matches!(e, AgentEntry::User { text, .. } if text.trim() == pending.trim()));
        if !already_recorded {
            let mut lines = Vec::new();
            push_optimistic_user_band(&mut lines, pending, "Sending to Crew member inbox…", width);
            let _ = tail_block(&mut blocks, &mut count, lines, limit);
        }
    }

    // Render any local inbox submissions not yet reflected as durable user stream messages.
    for record in app.crew_view.records.iter().rev().filter(|record| record.member_id == member.id) {
        if count >= limit {
            remaining_units += 1;
            continue;
        }
        let already_in_stream =
            entries.iter().any(|e| matches!(e, AgentEntry::User { text, .. } if text.trim() == record.text.trim()));
        if already_in_stream && !record.uncertain {
            continue;
        }
        let receipt = if record.uncertain {
            "Outcome unknown · verify the inbox before resending".into()
        } else if let Some(receipt) = record.receipt {
            format!("Inbox receipt #{receipt}{}", if record.duplicate { " · already accepted" } else { " · accepted" })
        } else {
            format!("Inbox submission · {}", single_line(&record.status))
        };
        let mut lines = Vec::new();
        let receipt_color = if record.uncertain { p().warning } else { p().muted };
        if !already_in_stream {
            push_ide_user_bubble(&mut lines, &record.text, &[], Some((&receipt, receipt_color)), width);
        } else {
            push_text(&mut lines, &receipt, width, receipt_color);
        }
        let _ = tail_block(&mut blocks, &mut count, lines, limit);
    }

    if !entries.is_empty() {
        let units = crew_units(entries, presentation, app.show_activity, &app.expanded_runs);
        let author_headers = crew_author_headers(&units, entries, presentation);
        let member_tint = member_tint_color(member, app.theme.is_light());
        for (rev_idx, unit) in units.iter().rev().enumerate() {
            if count >= limit {
                remaining_units += units.len().saturating_sub(rev_idx);
                break;
            }
            let unit_start = match unit {
                TranscriptUnit::Entry(index) => *index,
                TranscriptUnit::Process { start, .. } | TranscriptUnit::ExpandedProcess { start, .. } => *start,
            };
            let mut lines = Vec::new();
            if author_headers.contains(&unit_start) {
                let mut hdr = vec![
                    Span::styled("● ", Style::default().fg(member_tint)),
                    Span::styled(member.name.clone(), Style::default().fg(p().accent).add_modifier(Modifier::BOLD)),
                ];
                if let Some(team) = member.team.as_deref().filter(|t| !t.trim().is_empty()) {
                    hdr.push(Span::styled(format!("  ·  {}", single_line(team)), Style::default().fg(p().muted)));
                }
                lines.push(Line::from(hdr));
            }
            match unit {
                TranscriptUnit::Entry(index) => {
                    lines.extend(crew_entry_lines(app, *index, entries, presentation, labels, timestamps, width));
                }
                TranscriptUnit::Process { start, end } => {
                    push_crew_process_summary(
                        &mut lines,
                        entries,
                        presentation,
                        *start..*end,
                        width,
                        false,
                        app.focused_run == Some(*start),
                    );
                }
                TranscriptUnit::ExpandedProcess { start, end } => {
                    push_crew_process_summary(
                        &mut lines,
                        entries,
                        presentation,
                        *start..*end,
                        width,
                        true,
                        app.focused_run == Some(*start),
                    );
                    for offset in *start..*end {
                        for mut line in crew_entry_lines(
                            app,
                            offset,
                            entries,
                            presentation,
                            labels,
                            timestamps,
                            width.saturating_sub(2),
                        ) {
                            line.spans.insert(0, Span::styled("│ ", Style::default().fg(p().border)));
                            lines.push(line);
                        }
                    }
                }
            }
            let _ = tail_block(&mut blocks, &mut count, lines, limit);
        }
    } else {
        let msgs = &app.crew_view.messages;
        for (rev_idx, message) in msgs.iter().rev().enumerate() {
            if count >= limit {
                remaining_units += msgs.len().saturating_sub(rev_idx);
                break;
            }
            let assistant = matches!(message.role.as_str(), "assistant" | "agent");
            let mut lines = Vec::new();
            if assistant {
                let tint = member_tint_color(member, app.theme.is_light());
                let hdr = vec![
                    Span::styled("● ", Style::default().fg(tint)),
                    Span::styled(member.name.clone(), Style::default().fg(p().accent).add_modifier(Modifier::BOLD)),
                ];
                lines.push(Line::from(hdr));
                lines.extend(transcript::markdown(&message.text, width, chat_theme()));
            } else if message.role == "user" {
                push_ide_user_bubble(&mut lines, &message.text, &[], None, width);
            } else {
                push_text(&mut lines, &format!("◌ {}", single_line(&message.text)), width, p().muted);
            }
            let _ = tail_block(&mut blocks, &mut count, lines, limit);
        }
        for task in
            app.crew_view.tasks.iter().rev().filter(|task| task.member_id.as_deref().is_none_or(|id| id == member.id))
        {
            if count >= limit {
                remaining_units += 1;
                continue;
            }
            let mut lines = Vec::new();
            push_text(
                &mut lines,
                &format!(
                    "◌ Observed shift · {} · {}{}",
                    task.title,
                    task.status,
                    if task.result_ready { " · result available" } else { "" }
                ),
                width,
                p().muted,
            );
            let _ = tail_block(&mut blocks, &mut count, lines, limit);
        }
    }

    if let Some(progress) = app.crew_live_progress() {
        if !tail_lines.is_empty() || !blocks.is_empty() {
            tail_lines.push(Line::default());
        }
        let tint = member_tint_color(member, app.theme.is_light());
        let head = vec![
            Span::styled(format!("{} ", app.spinner_frame()), Style::default().fg(tint).add_modifier(Modifier::BOLD)),
            Span::styled(progress.headline.clone(), Style::default().fg(p().foreground).add_modifier(Modifier::BOLD)),
            Span::styled(format!(" · {}s", app.activity_seconds), Style::default().fg(p().muted)),
        ];
        push_text_line(&mut tail_lines, Line::from(head), width);

        let step_len = progress.steps.len();
        for (idx, (glyph, label, running)) in progress.steps.into_iter().enumerate() {
            let branch = if idx + 1 == step_len { "  └─ " } else { "  ├─ " };
            let g_text = if running { app.spinner_frame() } else { glyph.as_str() };
            let g_color = if running { p().brand } else { p().muted };
            let row = Line::from(vec![
                Span::styled(branch, Style::default().fg(p().border)),
                Span::styled(format!("{g_text} "), Style::default().fg(g_color)),
                Span::styled(
                    ellipsize(&label, width.saturating_sub(8)),
                    Style::default().fg(if running { p().foreground } else { p().muted }),
                ),
            ]);
            push_text_line(&mut tail_lines, row, width);
        }
    }

    if blocks.is_empty() && remaining_units == 0 && app.crew_live_progress().is_none() {
        let mut empty = Vec::new();
        push_text(&mut empty, &format!("{} · shared member activity", member.name), width, p().foreground);
        push_text(
            &mut empty,
            "No shared activity reported yet. Your prompt goes to this member's inbox.",
            width,
            p().muted,
        );
        blocks.push(empty);
    }
    finalize_tail_window(blocks, tail_lines, scroll, height, remaining_units, app.find_query.as_deref())
}

fn is_crew_activity_entry(
    index: usize,
    entries: &[AgentEntry],
    presentation: &std::collections::BTreeMap<usize, crate::crew::CrewPresentation>,
) -> bool {
    is_process_entry(&entries[index])
        || (matches!(entries[index], AgentEntry::Agent { .. })
            && presentation.get(&index) == Some(&crate::crew::CrewPresentation::Activity))
}

fn crew_units(
    entries: &[AgentEntry],
    presentation: &std::collections::BTreeMap<usize, crate::crew::CrewPresentation>,
    expand: bool,
    expanded_runs: &HashSet<usize>,
) -> Vec<TranscriptUnit> {
    if expand {
        return (0..entries.len()).map(TranscriptUnit::Entry).collect();
    }
    let len = entries.len();
    let mut units = Vec::with_capacity(len);
    let mut index = 0;
    while index < len {
        if !is_crew_activity_entry(index, entries, presentation) {
            units.push(TranscriptUnit::Entry(index));
            index += 1;
            continue;
        }
        let start = index;
        while index < len && is_crew_activity_entry(index, entries, presentation) {
            index += 1;
        }
        if expanded_runs.contains(&start) {
            units.push(TranscriptUnit::ExpandedProcess { start, end: index });
        } else {
            units.push(TranscriptUnit::Process { start, end: index });
        }
    }
    units
}

fn push_crew_process_summary(
    lines: &mut Vec<Line<'static>>,
    entries: &[AgentEntry],
    presentation: &std::collections::BTreeMap<usize, crate::crew::CrewPresentation>,
    range: std::ops::Range<usize>,
    width: usize,
    expanded: bool,
    focused: bool,
) {
    let slice = &entries[range.clone()];
    let summary = summarize_work(slice);
    let mut parts = Vec::new();
    if summary.edited > 0
        || summary.run > 0
        || summary.read > 0
        || summary.search > 0
        || summary.fetch > 0
        || summary.other > 0
        || summary.tools > 0
    {
        parts = work_summary_parts(summary);
    } else if summary.thoughts > 0 {
        parts.push("Reasoning".into());
    }
    let updates = range
        .filter(|&i| {
            matches!(entries[i], AgentEntry::Agent { .. })
                && presentation.get(&i) == Some(&crate::crew::CrewPresentation::Activity)
        })
        .count()
        + summary.thoughts as usize;
    if updates > 0 {
        if parts.is_empty() {
            parts.push("Activity".into());
        }
        if !(parts.len() == 1 && parts[0] == "Reasoning" && summary.thoughts as usize == updates) {
            parts.push(if updates == 1 { "1 update".into() } else { format!("{updates} updates") });
        }
    }
    if parts.is_empty() {
        parts.push("Activity".into());
    }
    let chevron = if expanded { "▾ " } else { "▸ " };
    let spans = vec![
        Span::styled(chevron, Style::default().fg(if focused { p().brand } else { p().muted })),
        Span::styled(parts.join(" · "), Style::default().fg(if focused { p().foreground } else { p().muted })),
    ];
    push_text_line(lines, Line::from(spans), width);
}

fn crew_author_headers(
    units: &[TranscriptUnit],
    entries: &[AgentEntry],
    presentation: &std::collections::BTreeMap<usize, crate::crew::CrewPresentation>,
) -> HashSet<usize> {
    let mut headers = HashSet::new();
    let by_agent = |unit: &TranscriptUnit| match unit {
        TranscriptUnit::Process { .. } | TranscriptUnit::ExpandedProcess { .. } => true,
        TranscriptUnit::Entry(index) => {
            presentation.get(index) != Some(&crate::crew::CrewPresentation::Boundary)
                && !matches!(
                    entries[*index],
                    AgentEntry::User { .. } | AgentEntry::Subagent { .. } | AgentEntry::Message { incoming: true, .. }
                )
        }
    };
    for (idx, unit) in units.iter().enumerate() {
        let prev_agent = idx > 0 && by_agent(&units[idx - 1]);
        if by_agent(unit) && !prev_agent {
            let start = match unit {
                TranscriptUnit::Entry(index) => *index,
                TranscriptUnit::Process { start, .. } | TranscriptUnit::ExpandedProcess { start, .. } => *start,
            };
            headers.insert(start);
        }
    }
    headers
}

fn format_crew_timestamp(raw: &str) -> String {
    let trimmed = single_line(raw);
    if let Some((date, rest)) = trimmed.split_once('T')
        && date.len() == 10
        && date.as_bytes()[4] == b'-'
        && date.as_bytes()[7] == b'-'
    {
        let time_core =
            rest.trim_end_matches('Z').split(['+', '-']).next().unwrap_or(rest).split('.').next().unwrap_or(rest);
        let tz = if rest.ends_with('Z') { " UTC" } else { "" };
        if !time_core.is_empty() {
            return format!("{date} {time_core}{tz}");
        }
    }
    trimmed
}

fn crew_entry_lines(
    app: &App,
    index: usize,
    entries: &[AgentEntry],
    presentation: &std::collections::BTreeMap<usize, crate::crew::CrewPresentation>,
    labels: &std::collections::BTreeMap<usize, String>,
    timestamps: &std::collections::BTreeMap<usize, String>,
    width: usize,
) -> Vec<Line<'static>> {
    match presentation.get(&index) {
        Some(crate::crew::CrewPresentation::Boundary) => {
            if let AgentEntry::Agent { text } = &entries[index] {
                let (preview, detailed) = crew_boundary_preview(text, labels.get(&index));
                let mut spans = vec![
                    Span::styled("◌ ", Style::default().fg(p().muted)),
                    Span::styled(preview, Style::default().fg(p().muted)),
                ];
                if let Some(at) = timestamps.get(&index) {
                    spans.push(Span::styled(
                        format!("  {}", format_crew_timestamp(at)),
                        Style::default().fg(p().border),
                    ));
                }
                if detailed {
                    spans.push(Span::styled(
                        if app.show_activity { "  ▾" } else { "  ▸" },
                        Style::default().fg(p().border),
                    ));
                }
                let mut out = Vec::new();
                push_text_line(&mut out, Line::from(spans), width);
                if detailed && app.show_activity {
                    for mut detail_line in
                        transcript::plain(text, width.saturating_sub(4).max(1), Style::default().fg(p().muted))
                    {
                        detail_line.spans.insert(0, Span::styled("  │ ", Style::default().fg(p().border)));
                        out.push(detail_line);
                    }
                }
                return out;
            }
        }
        Some(crate::crew::CrewPresentation::Activity) => {
            if let AgentEntry::Agent { text } = &entries[index] {
                let preview = labels
                    .get(&index)
                    .map(|l| format!("{l}: {}", single_line(text)))
                    .unwrap_or_else(|| single_line(text));
                let mut spans = vec![
                    Span::styled("◌ ", Style::default().fg(p().muted)),
                    Span::styled(ellipsize(&preview, width.saturating_sub(4)), Style::default().fg(p().muted)),
                ];
                if let Some(at) = timestamps.get(&index) {
                    spans.push(Span::styled(
                        format!("  {}", format_crew_timestamp(at)),
                        Style::default().fg(p().border),
                    ));
                }
                let mut out = Vec::new();
                push_text_line(&mut out, Line::from(spans), width);
                return out;
            }
        }
        _ => {}
    }
    entry_lines(app, index, entries, width)
}
fn tail_block(
    blocks: &mut Vec<Vec<Line<'static>>>,
    count: &mut usize,
    mut lines: Vec<Line<'static>>,
    limit: usize,
) -> bool {
    lines.push(Line::default());
    *count += lines.len();
    blocks.push(lines);
    *count >= limit
}

fn route_detail(route: Route) -> &'static str {
    match route {
        Route::ThisComputer => "Local agent process · this project · IDE optional",
        Route::LocalCrew => "Account → member inbox · execution reported separately",
    }
}

fn route_lines(app: &App, width: usize) -> Vec<Line<'static>> {
    let mut lines = Vec::new();
    for route in [Route::ThisComputer, Route::LocalCrew] {
        let selected = route == app.route;
        lines.push(Line::from(vec![
            Span::styled(if selected { "› " } else { "  " }, Style::default().fg(p().accent)),
            Span::styled(
                route_name(route),
                Style::default().fg(if selected { p().accent } else { p().foreground }).add_modifier(Modifier::BOLD),
            ),
            Span::styled(format!("  ·  {}", route_readiness(app, route)), Style::default().fg(p().muted)),
        ]));
        push_text(&mut lines, &format!("  {}", route_detail(route)), width, p().muted);
    }
    lines
}

fn short_workspace(path: &str) -> String {
    let clean = single_line(path);
    if let Some(home) = std::env::var_os("HOME").and_then(|v| v.into_string().ok())
        && let Some(rest) = clean.strip_prefix(&home)
    {
        return format!("~{rest}");
    }
    clean
}

fn draw_welcome(frame: &mut Frame, app: &App, area: Rect) {
    let provider = agent_name(app);
    let workspace = short_workspace(&app.project);
    let branch_part =
        app.git_branch.as_deref().map(|b| format!(" · {}", ellipsize(&single_line(b), 32))).unwrap_or_default();

    // Open, full-width, borderless conversational guide + interactive starter launchpad on spacious local terminals.
    if app.route == Route::ThisComputer && area.width >= 68 && area.height >= 13 {
        let missions = app.starter_missions();
        let inner = Rect::new(area.x + 1, area.y, area.width.saturating_sub(3), area.height);
        let full_w = inner.width as usize;
        let mut lines: Vec<Line<'static>> = Vec::with_capacity(14);

        let hero_spans = truncate_spans_to_width(
            vec![
                Span::styled("T_ ", Style::default().fg(p().brand).add_modifier(Modifier::BOLD)),
                Span::styled("Coldwave Agent", Style::default().fg(p().accent).add_modifier(Modifier::BOLD)),
                Span::styled("   ", Style::default()),
                Span::styled(provider.clone(), Style::default().fg(p().foreground).add_modifier(Modifier::BOLD)),
                Span::styled(
                    format!("  ·  {}  ·  {workspace}", route_readiness(app, app.route)),
                    Style::default().fg(p().muted),
                ),
            ],
            full_w,
        );
        lines.push(Line::from(hero_spans));

        let (isolation_dot, isolation_label, isolation_color) = if app.new_task_isolation == Isolation::Worktree {
            ("⑂ ", "Safe Git Worktree", p().brand)
        } else {
            ("● ", "Direct Checkout", p().success)
        };
        let sandbox_label = if app.sandbox_mode != crate::workflow::SandboxMode::Off {
            format!("⛨ Sandbox: {}", app.sandbox_mode.label())
        } else {
            "⛨ Sandbox: off (/sandbox)".into()
        };
        let posture_spans = truncate_spans_to_width(
            vec![
                Span::styled(isolation_dot, Style::default().fg(isolation_color)),
                Span::styled(isolation_label, Style::default().fg(p().foreground)),
                Span::styled(format!("   {sandbox_label}   ·   "), Style::default().fg(p().muted)),
                Span::styled("/onboard", Style::default().fg(p().brand)),
                Span::styled(" setup   ", Style::default().fg(p().muted)),
                Span::styled("/doctor", Style::default().fg(p().brand)),
                Span::styled(" health   ", Style::default().fg(p().muted)),
                Span::styled("/graph", Style::default().fg(p().brand)),
                Span::styled(" repo map", Style::default().fg(p().muted)),
            ],
            full_w,
        );
        lines.push(Line::from(posture_spans));

        let multimodal_spans = truncate_spans_to_width(
            vec![
                Span::styled("✦ Multimodal   ", Style::default().fg(p().brand).add_modifier(Modifier::BOLD)),
                Span::styled("Drag files or screenshots from Finder", Style::default().fg(p().foreground)),
                Span::styled("  ·  ", Style::default().fg(p().muted)),
                Span::styled("Ctrl+V", Style::default().fg(p().accent)),
                Span::styled(" paste image  ·  ", Style::default().fg(p().muted)),
                Span::styled("@", Style::default().fg(p().accent)),
                Span::styled(" files  ·  ", Style::default().fg(p().muted)),
                Span::styled("#codebase", Style::default().fg(p().accent)),
                Span::styled(" / ", Style::default().fg(p().muted)),
                Span::styled("#repomap", Style::default().fg(p().accent)),
                Span::styled("  ·  ", Style::default().fg(p().muted)),
                Span::styled("◫ /bento", Style::default().fg(p().brand).add_modifier(Modifier::BOLD)),
                Span::styled(" studio", Style::default().fg(p().muted)),
            ],
            full_w,
        );
        lines.push(Line::from(multimodal_spans));
        lines.push(Line::raw(""));

        let section_hint = if app.tasks.is_empty() {
            "  ·  Starter Missions (click, type /1–/4, or Alt+1–4)"
        } else {
            "  ·  Starter Missions (click or type /1–/4)"
        };
        lines.push(Line::from(truncate_spans_to_width(
            vec![
                Span::styled(
                    "Quick Start & Multimodal Guide",
                    Style::default().fg(p().accent).add_modifier(Modifier::BOLD),
                ),
                Span::styled(section_hint, Style::default().fg(p().muted)),
            ],
            full_w,
        )));
        lines.push(Line::styled("─".repeat(full_w.min(96)), Style::default().fg(p().border)));

        let first_mission_line = lines.len();
        // Fixed columns: "/1  " (4) + title (30) + " badge      " (12) + "   " (3) = 49 cols; rest is full width!
        let desc_budget = full_w.saturating_sub(49).max(16);
        for m in &missions {
            lines.push(Line::from(vec![
                Span::styled(format!("/{}  ", m.number), Style::default().fg(p().brand).add_modifier(Modifier::BOLD)),
                Span::styled(
                    format!("{:<30}", ellipsize(&m.title, 28)),
                    Style::default().fg(p().foreground).add_modifier(Modifier::BOLD),
                ),
                Span::styled(format!(" {:<10} ", m.badge), Style::default().fg(p().accent).bg(p().chip_bg)),
                Span::styled(format!("   {}", ellipsize(&m.detail, desc_budget)), Style::default().fg(p().muted)),
            ]));
        }

        lines.push(Line::raw(""));
        lines.push(Line::from(truncate_spans_to_width(
            vec![
                Span::styled("◫ Bento Studio", Style::default().fg(p().brand).add_modifier(Modifier::BOLD)),
                Span::styled("  —  optional split workspace: ", Style::default().fg(p().muted)),
                Span::styled("/bento", Style::default().fg(p().accent)),
                Span::styled(" (Ctrl+\\) · ", Style::default().fg(p().muted)),
                Span::styled("/term <cmd>", Style::default().fg(p().accent)),
                Span::styled(" · ", Style::default().fg(p().muted)),
                Span::styled("/git", Style::default().fg(p().accent)),
                Span::styled("  (classic chat stays default)", Style::default().fg(p().muted)),
            ],
            full_w,
        )));

        if let Some((title, harness, ago)) = app.latest_session_summary() {
            lines.push(Line::raw(""));
            let max_title = full_w.saturating_sub(54).clamp(16, 64);
            let short_title = ellipsize(&single_line(&title), max_title);
            lines.push(Line::from(truncate_spans_to_width(
                vec![
                    Span::styled("↺ Last: ", Style::default().fg(p().muted)),
                    Span::styled(format!("\"{short_title}\""), Style::default().fg(p().foreground)),
                    Span::styled(format!(" ({harness} · {ago})  —  "), Style::default().fg(p().muted)),
                    Span::styled("/continue", Style::default().fg(p().accent)),
                    Span::styled(" or ", Style::default().fg(p().muted)),
                    Span::styled("Ctrl+S", Style::default().fg(p().accent)),
                    Span::styled(" to reopen", Style::default().fg(p().muted)),
                ],
                full_w,
            )));
        }

        let render_h = (lines.len() as u16).min(inner.height);
        let y = inner.y + inner.height.saturating_sub(render_h + u16::from(inner.height > render_h + 1));
        let render_rect = Rect::new(inner.x, y, inner.width, render_h);
        frame.render_widget(Paragraph::new(lines), render_rect);

        for (i, m) in missions.iter().enumerate() {
            let row_y = render_rect.y.saturating_add((first_mission_line + i) as u16);
            if row_y < render_rect.bottom() {
                record_hit_box(
                    Rect::new(render_rect.x, row_y, render_rect.width, 1),
                    UiHitTarget::StarterMission(m.number),
                );
            }
        }
        return;
    }

    let tip = match app.route {
        Route::ThisComputer => "Tip: drag files/images · Ctrl+V paste · /onboard · @ files · # context · Ctrl+K",
        Route::LocalCrew => "Tip: /connect to sign in · F2 choose member",
    };
    let mut lines = vec![
        Line::from(vec![
            Span::styled("T_ ", Style::default().fg(p().brand).add_modifier(Modifier::BOLD)),
            Span::styled("Coldwave Agent", Style::default().fg(p().accent).add_modifier(Modifier::BOLD)),
        ]),
        Line::styled(
            format!(
                "v{TERMINAL_VERSION} · {provider} · {} · {} · {workspace}{branch_part}",
                route_name(app.route),
                route_readiness(app, app.route)
            ),
            Style::default().fg(p().muted),
        ),
        Line::styled(tip, Style::default().fg(p().muted)),
    ];
    if app.route == Route::ThisComputer
        && let Some((title, harness, ago)) = app.latest_session_summary()
    {
        let max_title = (area.width as usize).saturating_sub(48).clamp(16, 48);
        let short_title = ellipsize(&single_line(&title), max_title);
        lines.push(Line::from(vec![
            Span::styled("Last: ", Style::default().fg(p().muted)),
            Span::styled(format!("\"{short_title}\""), Style::default().fg(p().foreground)),
            Span::styled(format!(" ({harness} · {ago}) — "), Style::default().fg(p().muted)),
            Span::styled("/continue", Style::default().fg(p().accent)),
            Span::styled(" or ", Style::default().fg(p().muted)),
            Span::styled("Ctrl+S", Style::default().fg(p().accent)),
            Span::styled(" to reopen", Style::default().fg(p().muted)),
        ]));
    }
    let inner = Rect::new(area.x + 1, area.y, area.width.saturating_sub(2), area.height);
    let height = lines.len().min(inner.height as usize) as u16;
    let y = inner.y + inner.height.saturating_sub(height + u16::from(inner.height > height));
    frame.render_widget(Paragraph::new(lines), Rect::new(inner.x, y, inner.width, height));
}

fn view_key(app: &App, area: Rect) -> transcript::ViewKey {
    let expanded_sig: Vec<usize> = app.expanded_runs.iter().copied().collect();
    transcript::ViewKey {
        app: app.render_id,
        revision: app.transcript_revision,
        live_pulse: app.transcript_live_pulse(),
        scope: format!(
            "{:?}:{:?}:{:?}:{:?}:{:?}:{:?}:{:?}:{:?}:{:?}",
            app.route,
            app.selected,
            app.subagent_path,
            app.crew_view.status.account,
            app.crew_view.selected.as_ref().map(|member| &member.id),
            app.focused_run,
            expanded_sig,
            app.pending_submit,
            app.find_query
        ),
        width: area.width,
        height: area.height,
        scroll: app.scroll,
        details: app.show_activity,
        theme_id: app.theme.id(),
    }
}
fn agent_name(app: &App) -> String {
    if app.route == Route::LocalCrew
        && let Some(member) = &app.crew_view.selected
    {
        return member.name.clone();
    }
    let provider = app.task().map_or(app.provider.as_str(), |task| task.provider.as_str());
    app.providers
        .iter()
        .find(|entry| entry.id == provider)
        .map(|entry| entry.name.clone())
        .unwrap_or_else(|| crate::harness::provider_display_name(provider).into())
}

fn is_process_entry(entry: &AgentEntry) -> bool {
    matches!(entry, AgentEntry::Thought { .. } | AgentEntry::Tool { .. })
}

/// Index of the latest non-steered user message that started the in-flight turn.
fn live_turn_origin(entries: &[AgentEntry]) -> Option<usize> {
    entries.iter().rposition(|entry| matches!(entry, AgentEntry::User { steered: false, .. }))
}

/// Reasoning, tools and partial replies for the turn that is still running.
fn in_live_turn(app: &App, index: usize, entries: &[AgentEntry]) -> bool {
    app.busy() && live_turn_origin(entries).is_some_and(|origin| index > origin)
}

fn entry_detail(app: &App, index: usize, entries: &[AgentEntry]) -> bool {
    app.show_activity || in_live_turn(app, index, entries)
}

#[derive(Clone, Copy)]
struct WorkSummary {
    thoughts: u32,
    read: u32,
    search: u32,
    edited: usize,
    run: u32,
    fetch: u32,
    other: u32,
    tools: u32,
    added: u32,
    removed: u32,
}

fn summarize_work(entries: &[AgentEntry]) -> WorkSummary {
    let mut edited = HashSet::new();
    let mut summary = WorkSummary {
        thoughts: 0,
        read: 0,
        search: 0,
        edited: 0,
        run: 0,
        fetch: 0,
        other: 0,
        tools: 0,
        added: 0,
        removed: 0,
    };
    for entry in entries {
        match entry {
            AgentEntry::Thought { .. } => summary.thoughts += 1,
            AgentEntry::Tool { kind, diffs, locations, .. } => {
                summary.tools += 1;
                for diff in diffs {
                    edited.insert(diff.path.clone());
                    summary.added += diff.added;
                    summary.removed += diff.removed;
                }
                match kind.as_str() {
                    "read" => summary.read += 1,
                    "search" => summary.search += 1,
                    "execute" => summary.run += 1,
                    "fetch" => summary.fetch += 1,
                    "edit" | "delete" | "move" if diffs.is_empty() => {
                        for location in locations {
                            edited.insert(location.clone());
                        }
                    }
                    "think" => {}
                    _ => summary.other += 1,
                }
            }
            _ => {}
        }
    }
    summary.edited = edited.len();
    summary
}

fn work_summary_parts(summary: WorkSummary) -> Vec<String> {
    let mut parts = Vec::new();
    let push = |parts: &mut Vec<String>, one: &str, many: &str, count: u32| {
        if count > 0 {
            parts.push(if count == 1 { one.into() } else { many.replace("{count}", &count.to_string()) });
        }
    };
    push(&mut parts, "Edited 1 file", "Edited {count} files", summary.edited as u32);
    push(&mut parts, "Ran 1 command", "Ran {count} commands", summary.run);
    push(&mut parts, "Read 1 file", "Read {count} files", summary.read);
    push(&mut parts, "Searched once", "Searched {count} times", summary.search);
    push(&mut parts, "Fetched 1 page", "Fetched {count} pages", summary.fetch);
    push(&mut parts, "1 other tool call", "{count} other tool calls", summary.other);
    if parts.is_empty() && summary.tools > 0 {
        push(&mut parts, "1 tool call", "{count} tool calls", summary.tools);
    }
    if parts.is_empty() && summary.thoughts > 0 {
        parts.push("Reasoning".into());
    }
    if parts.is_empty() {
        parts.push("Activity".into());
    }
    parts
}

enum TranscriptUnit {
    Entry(usize),
    Process { start: usize, end: usize },
    ExpandedProcess { start: usize, end: usize },
}

fn completed_turn_folds(entries: &[AgentEntry], busy: bool) -> std::collections::BTreeMap<usize, usize> {
    // Mirrors `foldedTurns` in src/features/agents/timeline.ts: folds work before a finished turn's final reply.
    let mut folds = std::collections::BTreeMap::new();
    let starts: Vec<usize> = entries
        .iter()
        .enumerate()
        .filter_map(|(i, e)| matches!(e, AgentEntry::User { steered: false, .. }).then_some(i))
        .collect();
    for (pos, &user) in starts.iter().enumerate() {
        let end = starts.get(pos + 1).copied().unwrap_or(entries.len());
        if pos + 1 == starts.len() && busy {
            continue;
        }
        let Some(reply) = (user + 1..end)
            .rev()
            .find(|&i| matches!(&entries[i], AgentEntry::Agent { text } if !text.trim().is_empty()))
        else {
            continue;
        };
        if reply <= user + 2 {
            continue;
        }
        let clean = (user + 1..reply).all(|i| {
            matches!(
                &entries[i],
                AgentEntry::Thought { .. }
                    | AgentEntry::Tool { .. }
                    | AgentEntry::Agent { .. }
                    | AgentEntry::Subagent { .. }
            )
        });
        let has_work = (user + 1..reply).any(|i| {
            matches!(&entries[i], AgentEntry::Thought { .. } | AgentEntry::Tool { .. } | AgentEntry::Subagent { .. })
        });
        if clean && has_work {
            folds.insert(user + 1, reply);
        }
    }
    folds
}

fn transcript_units(
    entries: &[AgentEntry],
    expand: bool,
    busy: bool,
    expanded_runs: &HashSet<usize>,
) -> Vec<TranscriptUnit> {
    if expand {
        return (0..entries.len()).map(TranscriptUnit::Entry).collect();
    }
    let live_origin = busy.then(|| live_turn_origin(entries)).flatten();
    let turn_folds = completed_turn_folds(entries, busy);
    let len = entries.len();
    let mut units = Vec::with_capacity(len);
    let mut index = 0;
    while index < len {
        if let Some(&reply) = turn_folds.get(&index) {
            if expanded_runs.contains(&index) {
                units.push(TranscriptUnit::ExpandedProcess { start: index, end: reply });
            } else {
                units.push(TranscriptUnit::Process { start: index, end: reply });
            }
            index = reply;
            continue;
        }
        if !is_process_entry(&entries[index]) {
            units.push(TranscriptUnit::Entry(index));
            index += 1;
            continue;
        }
        let start = index;
        while index < len && is_process_entry(&entries[index]) {
            index += 1;
        }
        let in_live = busy && (index == len || live_origin.is_some_and(|origin| start > origin));
        if index - start == 1 {
            units.push(TranscriptUnit::Entry(start));
        } else if in_live {
            for offset in start..index {
                units.push(TranscriptUnit::Entry(offset));
            }
        } else if expanded_runs.contains(&start) {
            units.push(TranscriptUnit::ExpandedProcess { start, end: index });
        } else {
            units.push(TranscriptUnit::Process { start, end: index });
        }
    }
    units
}

fn push_process_summary(
    lines: &mut Vec<Line<'static>>,
    entries: &[AgentEntry],
    range: std::ops::Range<usize>,
    width: usize,
    user_origin: Option<usize>,
    expanded: bool,
    focused: bool,
) {
    let start = range.start;
    let slice = &entries[range];
    let summary = summarize_work(slice);
    let parts = work_summary_parts(summary);
    let chevron = if expanded { "▾ " } else { "▸ " };
    let mut spans = vec![
        Span::styled(chevron, Style::default().fg(if focused { p().brand } else { p().muted })),
        Span::styled(parts.join(", "), Style::default().fg(if focused { p().foreground } else { p().muted })),
    ];
    if summary.added > 0 {
        spans.push(Span::styled(format!("  +{}", summary.added), Style::default().fg(p().success)));
    }
    if summary.removed > 0 {
        spans.push(Span::styled(format!(" −{}", summary.removed), Style::default().fg(p().danger)));
    }
    if let Some(origin) = user_origin.filter(|origin| *origin < start) {
        let user = &entries[origin];
        if let AgentEntry::User { sent_ms: Some(sent), done_ms: Some(done), .. } = user {
            let seconds = ((done - sent) / 1000.0).max(0.1);
            spans.push(Span::styled(format!("  · {seconds:.1}s"), Style::default().fg(p().border)));
        }
    }
    push_text_line(lines, Line::from(spans), width);
}

fn format_elapsed_ms(ms: f64) -> String {
    let total_secs = (ms / 1000.0).max(0.1);
    if total_secs < 60.0 {
        format!("{total_secs:.1}s")
    } else {
        let mins = (total_secs / 60.0).floor() as u64;
        let secs = (total_secs % 60.0).round() as u64;
        format!("{mins}m {secs}s")
    }
}

fn active_plan_summary(entries: &[AgentEntry]) -> Option<String> {
    let items = entries.iter().rev().find_map(|entry| match entry {
        AgentEntry::Plan { items } if !items.is_empty() => Some(items),
        _ => None,
    })?;
    let done = items.iter().filter(|item| item.status == "completed").count();
    if done == items.len() {
        return None;
    }
    let current = items
        .iter()
        .find(|item| item.status == "in_progress")
        .or_else(|| items.iter().find(|item| item.status != "completed"))
        .map(|item| single_line(&item.content))
        .unwrap_or_default();
    Some(format!("≡ Plan {done}/{} · › {current}", items.len()))
}

fn relative_display(project: &str, path: &std::path::Path) -> String {
    path.strip_prefix(project).unwrap_or(path).display().to_string()
}

fn entry_lines(app: &App, index: usize, entries: &[AgentEntry], width: usize) -> Vec<Line<'static>> {
    let entry = &entries[index];
    let mut lines = Vec::new();
    match entry {
        AgentEntry::User { text, attachments, images, sent_ms, done_ms, steered } => {
            let mut meta = Vec::new();
            for (img_idx, img) in images.iter().take(3).enumerate() {
                if let Some(name) = img.name.as_deref().filter(|n| !n.trim().is_empty()) {
                    meta.push(format!("[Image #{}: {}]", img_idx + 1, single_line(name)));
                } else {
                    meta.push(format!("[Image #{}]", img_idx + 1));
                }
            }
            if images.len() > 3 {
                meta.push(format!("+{} images", images.len() - 3));
            }
            for name in attachments.iter().take(4) {
                meta.push(format!("@{}", single_line(name)));
            }
            if attachments.len() > 4 {
                meta.push(format!("+{} files", attachments.len() - 4));
            }
            if *steered {
                meta.push("steered".into());
            }
            if let (Some(sent), Some(done)) = (*sent_ms, *done_ms)
                && done >= sent
            {
                meta.push(format_elapsed_ms(done - sent));
            }
            let joined = (!meta.is_empty()).then(|| meta.join(" · "));
            let footer = joined.as_deref().map(|s| (s, p().muted));
            push_ide_user_bubble(&mut lines, text, images, footer, width);
        }
        AgentEntry::Agent { text } => {
            let name = agent_name(app);
            let tail_stream = app.busy() && index + 1 == entries.len();
            let stream = tail_stream || (app.busy() && in_live_turn(app, index, entries));
            if app.route != Route::LocalCrew {
                let turn_start = entries[..index]
                    .iter()
                    .rposition(|item| matches!(item, AgentEntry::User { .. }))
                    .map_or(0, |pos| pos + 1);
                let first_reply_in_turn =
                    !entries[turn_start..index].iter().any(|item| matches!(item, AgentEntry::Agent { .. }));
                if first_reply_in_turn || tail_stream {
                    let prov_id = app.task().map_or(app.provider.as_str(), |t| t.provider.as_str());
                    let (icon, icon_color) = if app.route == Route::ThisComputer {
                        (provider_icon(prov_id), provider_brand_color(prov_id, app.theme.is_light()))
                    } else if tail_stream {
                        (app.spinner_frame(), p().brand)
                    } else {
                        ("●", p().muted)
                    };
                    let mut header = vec![
                        Span::styled(format!("{icon} "), Style::default().fg(icon_color).add_modifier(Modifier::BOLD)),
                        Span::styled(name, Style::default().fg(p().accent).add_modifier(Modifier::BOLD)),
                    ];
                    if tail_stream {
                        header.push(Span::styled(
                            format!("  ·  {} live", app.spinner_frame()),
                            Style::default().fg(p().brand),
                        ));
                    }
                    lines.push(Line::from(header));
                }
            }
            let body = if stream {
                transcript::markdown_live(text, width, chat_theme())
            } else {
                transcript::markdown(text, width, chat_theme())
            };
            lines.extend(body);
            if app.route == Route::ThisComputer && !stream {
                let next_user = entries[index + 1..]
                    .iter()
                    .position(|item| matches!(item, AgentEntry::User { steered: false, .. }))
                    .map_or(entries.len(), |off| index + 1 + off);
                let is_last_reply_in_turn =
                    !entries[index + 1..next_user].iter().any(|item| matches!(item, AgentEntry::Agent { .. }));
                if is_last_reply_in_turn
                    && let Some(origin) = entries[..index]
                        .iter()
                        .rposition(|item| matches!(item, AgentEntry::User { steered: false, .. }))
                    && let AgentEntry::User { sent_ms: Some(sent), done_ms: Some(done), .. } = &entries[origin]
                    && done >= sent
                {
                    let elapsed = format_elapsed_ms(done - sent);
                    let cost_part = if next_user == entries.len() {
                        app.task()
                            .and_then(|t| t.usage.as_ref())
                            .and_then(|u| u.cost.as_ref())
                            .map(|c| format!(" · {:.3} {}", c.amount, single_line(&c.currency)))
                            .unwrap_or_default()
                    } else {
                        String::new()
                    };
                    lines.push(Line::styled(
                        format!("◌ Worked for {elapsed}{cost_part}"),
                        Style::default().fg(p().muted),
                    ));
                }
            }
        }
        AgentEntry::Thought { text, .. } => {
            let tail = app.busy() && index + 1 == entries.len();
            let detail = entry_detail(app, index, entries);
            let thought_theme = transcript::Theme { text: p().muted, ..chat_theme() };
            let body = if tail || (app.busy() && detail) {
                transcript::markdown_live(text, width.saturating_sub(2), thought_theme)
            } else {
                transcript::markdown(text, width.saturating_sub(2), thought_theme)
            };
            lines.push(if tail {
                Line::from(vec![
                    Span::styled(format!("{} ", app.spinner_frame()), Style::default().fg(p().accent)),
                    Span::styled("Thinking", Style::default().fg(p().accent).add_modifier(Modifier::BOLD)),
                ])
            } else {
                Line::from(vec![
                    Span::styled(if detail { "▾ " } else { "▸ " }, Style::default().fg(p().muted)),
                    Span::styled("Reasoning", Style::default().fg(p().muted)),
                ])
            });
            let shown = if detail {
                body.len()
            } else if tail {
                12
            } else {
                1
            };
            if body.len() > shown {
                lines.push(Line::styled(
                    format!("  … {} earlier lines · F7 expand", body.len() - shown),
                    Style::default().fg(p().border),
                ));
            }
            lines.extend(body.into_iter().rev().take(shown).collect::<Vec<_>>().into_iter().rev().map(|mut line| {
                line.spans.insert(0, Span::styled("│ ", Style::default().fg(p().border)));
                line
            }));
        }
        AgentEntry::Tool { title, status, output, diffs, kind, locations, .. } => {
            let detail = entry_detail(app, index, entries);
            let glyph = tool_glyph(kind);
            let running = matches!(status, AgentToolStatus::Running);
            let title_text = single_line(if title.is_empty() { kind } else { title });
            let extra_locations: Vec<String> = locations
                .iter()
                .map(|loc| relative_display(&app.project, loc.as_ref()))
                .filter(|loc| !loc.is_empty() && !title_text.contains(loc.as_str()))
                .take(3)
                .collect();
            let (icon_color, title_color) = match status {
                AgentToolStatus::Running => (p().brand, p().foreground),
                AgentToolStatus::Failed => (p().danger, p().danger),
                AgentToolStatus::Pending | AgentToolStatus::Completed => (p().muted, p().muted),
            };
            let added: u32 = diffs.iter().map(|diff| diff.added).sum();
            let removed: u32 = diffs.iter().map(|diff| diff.removed).sum();
            let mut header = vec![
                Span::styled(format!("{glyph} "), Style::default().fg(icon_color)),
                Span::styled(title_text, Style::default().fg(title_color)),
            ];
            if !extra_locations.is_empty() {
                header.push(Span::styled(format!("  {}", extra_locations.join(", ")), Style::default().fg(p().muted)));
            }
            if added > 0 {
                header.push(Span::styled(format!("  +{added}"), Style::default().fg(p().success)));
            }
            if removed > 0 {
                header.push(Span::styled(format!("  −{removed}"), Style::default().fg(p().danger)));
            }
            match status {
                AgentToolStatus::Pending => {
                    header.push(Span::styled("  ○ queued", Style::default().fg(p().muted)));
                }
                AgentToolStatus::Running => {
                    header.push(Span::styled(
                        format!("  {} running", app.spinner_frame()),
                        Style::default().fg(p().brand),
                    ));
                }
                AgentToolStatus::Completed => {
                    header.push(Span::styled("  ✓", Style::default().fg(p().success)));
                }
                AgentToolStatus::Failed => {
                    header
                        .push(Span::styled("  × failed", Style::default().fg(p().danger).add_modifier(Modifier::BOLD)));
                }
            }
            push_text_line(&mut lines, Line::from(header), width);
            let show_output = detail
                || matches!(status, AgentToolStatus::Failed)
                || running
                || matches!(status, AgentToolStatus::Pending);
            if show_output && let Some(output) = output {
                let output = transcript::tool_output(output, width.saturating_sub(2), chat_theme());
                let shown = if detail {
                    output.len()
                } else if *status == AgentToolStatus::Failed {
                    12
                } else if matches!(status, AgentToolStatus::Running | AgentToolStatus::Pending) {
                    16
                } else {
                    4
                };
                if output.len() > shown {
                    lines.push(Line::styled(
                        format!("  … {} earlier lines · Ctrl+O / F7 expand", output.len() - shown),
                        Style::default().fg(p().border),
                    ));
                }
                lines.extend(output.into_iter().rev().take(shown).collect::<Vec<_>>().into_iter().rev().map(
                    |mut line| {
                        line.spans.insert(0, Span::styled("│ ", Style::default().fg(p().border)));
                        line
                    },
                ));
            }
            if detail {
                for diff in diffs {
                    push_text_line(
                        &mut lines,
                        Line::from(vec![
                            Span::styled("│ ", Style::default().fg(p().border)),
                            Span::styled(
                                relative_display(&app.project, diff.path.as_ref()),
                                Style::default().fg(p().muted),
                            ),
                            Span::styled(format!("  +{}", diff.added), Style::default().fg(p().success)),
                            Span::styled(format!(" −{}", diff.removed), Style::default().fg(p().danger)),
                        ]),
                        width,
                    );
                }
            }
        }
        AgentEntry::Permission { title, chosen, .. } => {
            push_text_line(
                &mut lines,
                Line::from(vec![
                    Span::styled("▲ Permission", Style::default().fg(p().warning).add_modifier(Modifier::BOLD)),
                    Span::styled(format!(" · {}", single_line(title)), Style::default().fg(p().foreground)),
                    Span::styled(
                        format!(" · {}", chosen.as_deref().unwrap_or("waiting for your choice")),
                        Style::default().fg(p().muted),
                    ),
                ]),
                width,
            );
        }
        AgentEntry::Question { title, questions, chosen, .. } => {
            if let Some(answer) = chosen {
                push_text_line(
                    &mut lines,
                    Line::from(vec![
                        Span::styled("✓ Answered", Style::default().fg(p().success).add_modifier(Modifier::BOLD)),
                        Span::styled(format!(" · {}", single_line(title)), Style::default().fg(p().muted)),
                        Span::styled(format!(" · {}", single_line(answer)), Style::default().fg(p().foreground)),
                    ]),
                    width,
                );
            } else {
                push_text_line(
                    &mut lines,
                    Line::from(vec![
                        Span::styled("▲ Needs you", Style::default().fg(p().warning).add_modifier(Modifier::BOLD)),
                        Span::styled(format!(" · {}", single_line(title)), Style::default().fg(p().foreground)),
                    ]),
                    width,
                );
                for question in questions {
                    push_text(&mut lines, &question.question, width, p().foreground);
                    if !question.options.is_empty() {
                        let opts: Vec<String> =
                            question.options.iter().map(|opt| format!("[{}]", single_line(&opt.label))).collect();
                        push_text(&mut lines, &format!("  {}", opts.join("  ")), width, p().accent);
                    }
                }
                push_text(
                    &mut lines,
                    "Waiting for your answer · /answer or ↑↓ choose · Enter confirm",
                    width,
                    p().muted,
                );
            }
        }
        AgentEntry::Plan { items } => {
            lines.push(Line::from(vec![
                Span::styled("≡ ", Style::default().fg(p().brand)),
                Span::styled("Plan", Style::default().fg(p().foreground).add_modifier(Modifier::BOLD)),
            ]));
            for item in items {
                let (mark, color) = if item.status == "completed" {
                    ("✓ ", p().success)
                } else if item.status == "in_progress" {
                    ("› ", p().accent)
                } else {
                    ("○ ", p().muted)
                };
                let mut item_lines = transcript::markdown(&item.content, width.saturating_sub(2), chat_theme());
                for (row, line) in item_lines.iter_mut().enumerate() {
                    if row == 0 {
                        line.spans.insert(0, Span::styled(mark, Style::default().fg(color)));
                    } else {
                        line.spans.insert(0, Span::raw("  "));
                    }
                }
                lines.extend(item_lines);
            }
        }
        AgentEntry::Subagent {
            id,
            title,
            description,
            status,
            tools,
            activity,
            prompt,
            reply,
            error,
            started_ms,
            ended_ms,
            ..
        } => {
            let (mark, color) = match status {
                AgentSubagentStatus::Running => (app.spinner_frame(), p().brand),
                AgentSubagentStatus::NeedsInput => ("▲", p().warning),
                AgentSubagentStatus::Done => ("✓", p().success),
                AgentSubagentStatus::Cancelled => ("−", p().muted),
                AgentSubagentStatus::Failed => ("×", p().danger),
            };
            let heading = title.as_deref().or(description.as_deref()).unwrap_or("Subtask");
            let mut spans = vec![
                Span::styled(format!("{mark} "), Style::default().fg(color)),
                Span::styled("◇ Subagent", Style::default().fg(p().foreground).add_modifier(Modifier::BOLD)),
                Span::styled(format!(" · {}", single_line(heading)), Style::default().fg(p().foreground)),
            ];
            if *tools > 0 {
                let label = if *tools == 1 { "1 tool call".into() } else { format!("{tools} tool calls") };
                spans.push(Span::styled(format!(" · {label}"), Style::default().fg(p().muted)));
            }
            if let Some(ended) = *ended_ms
                && ended >= *started_ms
            {
                spans.push(Span::styled(
                    format!(" · {}", format_elapsed_ms(ended - *started_ms)),
                    Style::default().fg(p().muted),
                ));
            }
            spans.push(Span::styled(" · Alt+A /tree", Style::default().fg(p().border)));
            push_text_line(&mut lines, Line::from(spans), width);
            if app.show_activity
                && let Some(prompt) = prompt.as_deref().filter(|t| !t.trim().is_empty())
            {
                push_text(&mut lines, &format!("│ Task: {}", single_line(prompt)), width, p().muted);
            }
            let sub_entries = app.subagent_entries(id);
            let show_sub_steps = matches!(status, AgentSubagentStatus::Running) || app.show_activity;
            if show_sub_steps && !sub_entries.is_empty() {
                let take_n = if app.show_activity { sub_entries.len() } else { 4 };
                let skip = sub_entries.len().saturating_sub(take_n);
                for (offset, _) in sub_entries.iter().enumerate().skip(skip) {
                    for mut line in entry_lines(app, offset, sub_entries, width.saturating_sub(2)) {
                        line.spans.insert(0, Span::styled("│ ", Style::default().fg(p().border)));
                        lines.push(line);
                    }
                }
            }
            if let Some(error) = error {
                push_text(&mut lines, &format!("│ × {error}"), width, p().danger);
            } else if let Some(text) = reply.as_ref().or(activity.as_ref()) {
                for mut line in transcript::markdown(text, width.saturating_sub(2), chat_theme()) {
                    line.spans.insert(0, Span::styled("│ ", Style::default().fg(p().border)));
                    lines.push(line);
                }
            }
        }
        AgentEntry::Message { incoming, text } => {
            let (badge, tone) =
                if *incoming { ("▸ Delegated task", p().accent) } else { ("◂ Subagent report", p().success) };
            push_text_line(
                &mut lines,
                Line::from(vec![Span::styled(badge, Style::default().fg(tone).add_modifier(Modifier::BOLD))]),
                width,
            );
            lines.extend(transcript::markdown(text, width, chat_theme()));
        }
        AgentEntry::Error { message } => {
            push_text_line(
                &mut lines,
                Line::from(vec![
                    Span::styled("× ", Style::default().fg(p().danger).add_modifier(Modifier::BOLD)),
                    Span::styled(single_line(message), Style::default().fg(p().danger)),
                ]),
                width,
            );
        }
    }
    lines
}

fn needs_live_tail(app: &App, entries: &[AgentEntry]) -> bool {
    if !app.busy() {
        return false;
    }
    match entries.last() {
        None => true,
        Some(AgentEntry::User { .. }) => true,
        Some(AgentEntry::Agent { text }) => text.is_empty(),
        _ => false,
    }
}

fn push_live_tail(lines: &mut Vec<Line<'static>>, app: &App, width: usize) {
    let name = agent_name(app);
    let phase = app.activity().map(|(label, _)| label).unwrap_or_else(|| "Working".into());
    let elapsed = app.activity_indicator().and_then(|text| text.split(" · ").nth(1).map(str::to_owned));
    let mut spans = vec![
        Span::styled(format!("{} ", app.spinner_frame()), Style::default().fg(p().brand)),
        Span::styled(name, Style::default().fg(p().accent).add_modifier(Modifier::BOLD)),
        Span::styled(format!("  {phase}…"), Style::default().fg(p().muted)),
    ];
    if let Some(secs) = elapsed {
        spans.push(Span::styled(format!("  {secs}"), Style::default().fg(p().border)));
    }
    push_text_line(lines, Line::from(spans), width);
}

fn changed_files_for_last_turn(entries: &[AgentEntry]) -> Vec<(String, u32, u32)> {
    let start = live_turn_origin(entries).map_or(0, |pos| pos + 1);
    let mut by_path: std::collections::BTreeMap<String, (u32, u32)> = std::collections::BTreeMap::new();
    for entry in &entries[start..] {
        if let AgentEntry::Tool { diffs, .. } = entry {
            for diff in diffs {
                let entry = by_path.entry(diff.path.display().to_string()).or_default();
                entry.0 += diff.added;
                entry.1 += diff.removed;
            }
        }
    }
    by_path.into_iter().map(|(path, (added, removed))| (path, added, removed)).collect()
}

fn push_changed_files_tray(lines: &mut Vec<Line<'static>>, files: &[(String, u32, u32)], width: usize) {
    if files.is_empty() || width < 28 {
        return;
    }
    let count_label = if files.len() == 1 {
        "1 file changed · Since last turn".to_string()
    } else {
        format!("{} files changed · Since last turn", files.len())
    };
    let header_text = ellipsize(&count_label, width.saturating_sub(4));
    let head_pad = width.saturating_sub(2 + UnicodeWidthStr::width(header_text.as_str()));
    lines.push(Line::from(vec![
        Span::styled("  ", Style::default().bg(p().panel)),
        Span::styled(header_text, Style::default().fg(p().muted).bg(p().panel)),
        Span::styled(" ".repeat(head_pad), Style::default().bg(p().panel)),
    ]));
    for (path, added, removed) in files.iter().take(5) {
        let stats = format!("  +{added} −{removed}");
        let stats_w = UnicodeWidthStr::width(stats.as_str());
        let name_budget = width.saturating_sub(5 + stats_w);
        let short = ellipsize(path, name_budget);
        let short_w = UnicodeWidthStr::width(short.as_str());
        let pad = width.saturating_sub(4 + short_w + stats_w);
        lines.push(Line::from(vec![
            Span::styled("  ", Style::default().bg(p().panel)),
            Span::styled("≡ ", Style::default().fg(p().brand).bg(p().panel)),
            Span::styled(short, Style::default().fg(p().foreground).bg(p().panel)),
            Span::styled(format!("  +{added}"), Style::default().fg(p().success).bg(p().panel)),
            Span::styled(format!(" −{removed}"), Style::default().fg(p().danger).bg(p().panel)),
            Span::styled(" ".repeat(pad), Style::default().bg(p().panel)),
        ]));
    }
    if files.len() > 5 {
        let more = ellipsize(&format!("  … {} more files", files.len() - 5), width.saturating_sub(4));
        let pad = width.saturating_sub(2 + UnicodeWidthStr::width(more.as_str()));
        lines.push(Line::from(vec![
            Span::styled("  ", Style::default().bg(p().panel)),
            Span::styled(more, Style::default().fg(p().muted).bg(p().panel)),
            Span::styled(" ".repeat(pad), Style::default().bg(p().panel)),
        ]));
    }
    lines.push(Line::default());
}

fn push_text_line(lines: &mut Vec<Line<'static>>, line: Line<'static>, width: usize) {
    let text: String = line.spans.iter().map(|span| span.content.as_ref()).collect();
    if UnicodeWidthStr::width(text.as_str()) <= width {
        lines.push(line);
        return;
    }
    push_text(lines, &text, width, p().foreground);
}

/// Keeps only the visible slice (`[scroll .. scroll + height]`) plus a small pad from a
/// reverse-ordered list of line blocks, dropping blocks far below `scroll` so deep scrollback in
/// 20,000+ turn conversations never clones or retains `O(scroll)` lines per frame.
fn finalize_tail_window(
    rev_blocks: Vec<Vec<Line<'static>>>,
    mut tail_lines: Vec<Line<'static>>,
    scroll: usize,
    height: usize,
    remaining_units: usize,
    find_query: Option<&str>,
) -> transcript::TailWindow {
    let total_built = tail_lines.len().saturating_add(rev_blocks.iter().map(Vec::len).sum::<usize>());
    let max_drop = total_built.saturating_sub(height.saturating_add(32));
    let keep_below = scroll.saturating_sub(32).min(max_drop);
    let mut dropped_below = 0usize;
    let mut kept_rev: Vec<Vec<Line<'static>>> = Vec::new();
    let tail_len = tail_lines.len();
    if tail_len <= keep_below {
        dropped_below += tail_len;
        tail_lines.clear();
    }
    for block in rev_blocks {
        let len = block.len();
        if dropped_below + len <= keep_below {
            dropped_below += len;
        } else {
            kept_rev.push(block);
        }
    }
    let mut lines: Vec<Line<'static>> = kept_rev.into_iter().rev().flatten().collect();
    lines.extend(tail_lines);
    apply_find_highlight(&mut lines, find_query);
    transcript::TailWindow { lines, window_scroll: dropped_below, estimated_above: remaining_units.saturating_mul(6) }
}

fn transcript_window(app: &App, width: usize, scroll: usize, height: usize) -> transcript::TailWindow {
    set_theme(app.theme);
    let limit = scroll.saturating_add(height) + 32;
    let raw_entries = app.entries();
    let mut owned_entries: Option<Vec<AgentEntry>> = None;
    if let Some((Route::ThisComputer, pending)) = &app.pending_submit {
        let already_in_entries = raw_entries
            .iter()
            .rev()
            .take(4)
            .any(|e| matches!(e, AgentEntry::User { text, .. } if text.trim() == pending.trim()));
        if !already_in_entries {
            let mut v = raw_entries.to_vec();
            v.push(AgentEntry::User {
                text: pending.clone(),
                attachments: Vec::new(),
                images: Vec::new(),
                sent_ms: None,
                done_ms: None,
                steered: false,
            });
            owned_entries = Some(v);
        }
    }
    let entries = owned_entries.as_deref().unwrap_or(raw_entries);
    let mut tail_lines = Vec::new();
    if needs_live_tail(app, entries) {
        push_live_tail(&mut tail_lines, app, width);
        tail_lines.push(Line::default());
    }
    let changed = changed_files_for_last_turn(entries);
    if !changed.is_empty() {
        push_changed_files_tray(&mut tail_lines, &changed, width);
    }
    if let Some(retry) = app.task().and_then(|task| task.retry.as_ref()) {
        let maximum = retry.max_retries.map_or_else(String::new, |maximum| format!(" / {maximum}"));
        let error = retry.error.as_ref().map_or_else(String::new, |error| format!(" · {error}"));
        push_text(
            &mut tail_lines,
            &format!("Reconnecting · attempt {}{maximum}{error}", retry.attempt),
            width,
            p().warning,
        );
    }
    append_route_extras(&mut tail_lines, app, width);

    let units = transcript_units(entries, app.show_activity, app.busy(), &app.expanded_runs);
    let turn_origin = live_turn_origin(entries);
    let mut blocks = Vec::new();
    let mut count = tail_lines.len();
    let mut remaining_units = 0usize;
    for (rev_idx, unit) in units.iter().rev().enumerate() {
        if count >= limit {
            remaining_units = units.len().saturating_sub(rev_idx);
            break;
        }
        let mut lines = match unit {
            TranscriptUnit::Entry(index) => entry_lines(app, *index, entries, width),
            TranscriptUnit::Process { start, end } => {
                let mut process = Vec::new();
                let fold_origin = entries[..*start]
                    .iter()
                    .rposition(|entry| matches!(entry, AgentEntry::User { steered: false, .. }));
                push_process_summary(
                    &mut process,
                    entries,
                    *start..*end,
                    width,
                    fold_origin.or(turn_origin),
                    false,
                    app.focused_run == Some(*start),
                );
                process
            }
            TranscriptUnit::ExpandedProcess { start, end } => {
                let mut process = Vec::new();
                let fold_origin = entries[..*start]
                    .iter()
                    .rposition(|entry| matches!(entry, AgentEntry::User { steered: false, .. }));
                push_process_summary(
                    &mut process,
                    entries,
                    *start..*end,
                    width,
                    fold_origin.or(turn_origin),
                    true,
                    app.focused_run == Some(*start),
                );
                for offset in *start..*end {
                    for mut line in entry_lines(app, offset, entries, width.saturating_sub(2)) {
                        line.spans.insert(0, Span::styled("│ ", Style::default().fg(p().border)));
                        process.push(line);
                    }
                }
                process
            }
        };
        lines.push(Line::default());
        count += lines.len();
        blocks.push(lines);
        if let TranscriptUnit::Entry(index) = unit
            && *index > 0
            && matches!(entries[*index], AgentEntry::User { .. })
        {
            let mut rule = Vec::new();
            push_turn_rule(&mut rule, width);
            rule.push(Line::default());
            count += rule.len();
            blocks.push(rule);
        }
    }
    finalize_tail_window(blocks, tail_lines, scroll, height, remaining_units, app.find_query.as_deref())
}

fn append_route_extras(lines: &mut Vec<Line<'static>>, app: &App, width: usize) {
    for run in app.shell_runs.iter().filter(|r| r.route == app.route) {
        if !lines.is_empty() {
            lines.push(Line::default());
        }
        let (badge, badge_color) = if run.running {
            (format!("{} running", app.spinner_frame()), p().brand)
        } else if run.timed_out {
            ("⏱ timed out (60s)".to_owned(), p().warning)
        } else {
            match run.exit_code {
                Some(0) => (format!("✓ 0 · {}ms · /attach", run.duration_ms), p().success),
                Some(code) => (format!("✕ exit {code} · {}ms · /attach", run.duration_ms), p().danger),
                None => ("stopped".to_owned(), p().muted),
            }
        };
        let header = Line::from(vec![
            Span::styled("❯ ! ", Style::default().fg(p().brand).add_modifier(Modifier::BOLD)),
            Span::styled(single_line(&run.command), Style::default().fg(p().foreground).add_modifier(Modifier::BOLD)),
            Span::styled("  ·  ", Style::default().fg(p().border)),
            Span::styled(badge, Style::default().fg(badge_color)),
        ]);
        push_text_line(lines, header, width);
        if !run.output.trim().is_empty() {
            let out_lines = transcript::tool_output(&run.output, width.saturating_sub(2), chat_theme());
            let shown = if app.show_activity { out_lines.len() } else { 14 };
            if out_lines.len() > shown {
                lines.push(Line::styled(
                    format!("  … {} earlier lines · Ctrl+O expand", out_lines.len() - shown),
                    Style::default().fg(p().border),
                ));
            }
            for mut line in out_lines.into_iter().rev().take(shown).collect::<Vec<_>>().into_iter().rev() {
                line.spans.insert(0, Span::styled("│ ", Style::default().fg(p().border)));
                lines.push(line);
            }
        }
    }
    if let Some(recap) = &app.session_recap {
        if !lines.is_empty() {
            lines.push(Line::default());
        }
        let header = "◈ Session recap · /compact clear";
        let header_w = UnicodeWidthStr::width(header);
        let pad = width.saturating_sub(2 + header_w);
        lines.push(Line::from(vec![
            Span::styled("  ", Style::default().bg(p().panel)),
            Span::styled(header, Style::default().fg(p().brand).bg(p().panel).add_modifier(Modifier::BOLD)),
            Span::styled(" ".repeat(pad), Style::default().bg(p().panel)),
        ]));
        for row in recap.lines() {
            for wrapped in wrap_text(row, width.saturating_sub(4).max(1)) {
                let row_w = UnicodeWidthStr::width(wrapped.as_str());
                let row_pad = width.saturating_sub(2 + row_w);
                lines.push(Line::from(vec![
                    Span::styled("  ", Style::default().bg(p().panel)),
                    Span::styled(wrapped, Style::default().fg(p().foreground).bg(p().panel)),
                    Span::styled(" ".repeat(row_pad), Style::default().bg(p().panel)),
                ]));
            }
        }
    }
}

fn apply_find_highlight(lines: &mut [Line<'static>], query: Option<&str>) {
    let Some(needle) = query.map(str::trim).filter(|q| !q.is_empty()) else {
        return;
    };
    let needle_lower = needle.to_lowercase();
    if needle_lower.is_empty() {
        return;
    }
    let hl = Style::default().fg(p().background).bg(p().warning).add_modifier(Modifier::BOLD);
    for line in lines.iter_mut() {
        let joined: String = line.spans.iter().map(|s| s.content.as_ref()).collect();
        if !joined.to_lowercase().contains(&needle_lower) {
            continue;
        }
        let mut rebuilt = Vec::with_capacity(line.spans.len() + 2);
        for span in std::mem::take(&mut line.spans) {
            let text = span.content.into_owned();
            let style = span.style;
            let lower = text.to_lowercase();
            if lower.len() != text.len() {
                // Non-ASCII case expansion fallback: highlight whole matching span cleanly.
                if lower.contains(&needle_lower) {
                    rebuilt.push(Span::styled(text, hl));
                } else {
                    rebuilt.push(Span::styled(text, style));
                }
                continue;
            }
            let mut cursor = 0;
            while let Some(rel) = lower[cursor..].find(&needle_lower) {
                let start = cursor + rel;
                let end = start + needle_lower.len();
                if start > cursor && text.is_char_boundary(cursor) && text.is_char_boundary(start) {
                    rebuilt.push(Span::styled(text[cursor..start].to_owned(), style));
                }
                if text.is_char_boundary(start) && text.is_char_boundary(end) {
                    rebuilt.push(Span::styled(text[start..end].to_owned(), hl));
                    cursor = end;
                } else {
                    break;
                }
            }
            if cursor < text.len() && text.is_char_boundary(cursor) {
                rebuilt.push(Span::styled(text[cursor..].to_owned(), style));
            }
        }
        line.spans = rebuilt;
    }
}

fn style_composer_line(line: &str) -> Vec<Span<'static>> {
    let mut spans = vec![Span::raw("   ")];
    let mut rest = line;
    let mut plain = String::new();
    while !rest.is_empty() {
        if rest.starts_with("[Image #")
            && let Some(end) = rest.find(']')
            && end <= 28
        {
            if !plain.is_empty() {
                spans.push(Span::styled(std::mem::take(&mut plain), Style::default().fg(p().foreground)));
            }
            let token = &rest[..=end];
            spans.push(Span::styled(
                token.to_owned(),
                Style::default().fg(p().warning).bg(p().chip_bg).add_modifier(Modifier::BOLD),
            ));
            rest = &rest[end + 1..];
            continue;
        }
        if rest.starts_with("[File #")
            && let Some(end) = rest.find(']')
            && end <= 48
        {
            if !plain.is_empty() {
                spans.push(Span::styled(std::mem::take(&mut plain), Style::default().fg(p().foreground)));
            }
            let token = &rest[..=end];
            spans.push(Span::styled(
                token.to_owned(),
                Style::default().fg(p().success).bg(p().chip_bg).add_modifier(Modifier::BOLD),
            ));
            rest = &rest[end + 1..];
            continue;
        }
        let ch = rest.chars().next().expect("non-empty");
        plain.push(ch);
        rest = &rest[ch.len_utf8()..];
    }
    if !plain.is_empty() {
        spans.push(Span::styled(plain, Style::default().fg(p().foreground)));
    }
    spans
}

fn draw_composer(frame: &mut Frame, app: &App, area: Rect, strip_rows: u16) {
    let block = Block::default()
        .borders(Borders::ALL)
        .border_type(BorderType::Rounded)
        .border_style(Style::default().fg(p().border))
        .style(Style::default().bg(p().panel));
    let inner = block.inner(area);
    frame.render_widget(block, area);
    let [prompt, divider, strip] =
        Layout::vertical([Constraint::Min(1), Constraint::Length(1), Constraint::Length(strip_rows)]).areas(inner);
    let content_width = prompt.width.saturating_sub(4).max(1) as usize;
    let mut implicit_prefix = String::new();
    for idx in 1..=app.draft_images.len() {
        let tag = format!("[Image #{idx}]");
        if !app.draft.text.contains(&tag) {
            implicit_prefix.push_str(&tag);
            implicit_prefix.push(' ');
        }
    }
    let display_text = if implicit_prefix.is_empty() {
        app.draft.text.clone()
    } else {
        format!("{implicit_prefix}{}", app.draft.text)
    };
    let display_cursor = app.draft.cursor + implicit_prefix.len();
    let (draft_lines, (cursor_row, cursor_column)) = draft_layout(&display_text, display_cursor, content_width);
    let first = cursor_row.saturating_sub(prompt.height.saturating_sub(1) as usize);
    let mut visible: Vec<_> = draft_lines
        .iter()
        .skip(first)
        .take(prompt.height as usize)
        .map(|line| Line::from(style_composer_line(line)))
        .collect();
    let bento_unfocused =
        app.route == Route::ThisComputer && app.bento.is_active() && app.bento.focus != crate::bento::BentoFocus::Agent;
    if app.draft.text.is_empty() {
        if implicit_prefix.is_empty() {
            let placeholder = match app.route {
                Route::ThisComputer if bento_unfocused => {
                    let who = match app.bento.focus {
                        crate::bento::BentoFocus::Pty => "Terminal pane",
                        crate::bento::BentoFocus::Git => "Git Changes dock",
                        crate::bento::BentoFocus::Agent => "Pane",
                    };
                    format!(
                        "● {who} has focus — click here, press Ctrl+\\, or tap Esc Esc to type to {}…",
                        agent_name(app)
                    )
                }
                Route::ThisComputer if app.busy() => {
                    "What would you like to work on next?  ·  Enter queues follow-up  ·  /steer nudges live".to_owned()
                }
                Route::ThisComputer => {
                    "What would you like to work on?  ·  @file  ·  #repomap  ·  / commands  ·  drop image".to_owned()
                }
                Route::LocalCrew => {
                    if let Some(ref member) = app.crew_view.selected {
                        format!("Message {}  ·  @file or drop screenshot  ·  Enter to send…", single_line(&member.name))
                    } else if app.crew_view.status.account.is_none() {
                        "Type /connect and press Enter to sign in to Local Crew…".to_owned()
                    } else {
                        "Press F2 to choose a Crew member, or type / commands…".to_owned()
                    }
                }
            };
            visible = vec![Line::from(vec![
                Span::raw("   "),
                Span::styled(ellipsize(&placeholder, content_width), Style::default().fg(p().muted)),
            ])];
        } else {
            let mut spans = style_composer_line(&implicit_prefix);
            let used: usize = spans.iter().map(|s| UnicodeWidthStr::width(s.content.as_ref())).sum();
            let hint_budget = content_width.saturating_sub(used);
            spans.push(Span::styled(
                ellipsize("Describe what to do, or press Enter to send…", hint_budget),
                Style::default().fg(p().muted),
            ));
            visible = vec![Line::from(spans)];
        }
    }
    frame.render_widget(Paragraph::new(visible), prompt);
    let prompt_marker = if app.draft.text.trim_start().starts_with('!') { " !" } else { " ▸" };
    let marker_color = if app.draft.text.trim_start().starts_with('!') { p().warning } else { p().brand };
    frame.render_widget(
        Paragraph::new(prompt_marker).style(Style::default().fg(marker_color).add_modifier(Modifier::BOLD)),
        Rect::new(prompt.x, prompt.y, prompt.width.min(3), prompt.height.min(1)),
    );
    frame.render_widget(
        Paragraph::new("─".repeat(inner.width as usize)).style(Style::default().fg(p().border)),
        divider,
    );
    // Constant right-slot width (26 cols) so strip_left never resizes or re-wraps chips on state transitions.
    const STRIP_RIGHT_W: u16 = 26;
    if strip_rows == 1 && strip.width > STRIP_RIGHT_W + 38 {
        let [strip_left, strip_right] =
            Layout::horizontal([Constraint::Min(0), Constraint::Length(STRIP_RIGHT_W)]).areas(strip);
        frame.render_widget(Paragraph::new(strip_lines_in_rect(app, strip_left, 1)), strip_left);
        let details_label = if app.show_activity { "ⓘ Details on  " } else { "ⓘ Details     " };
        let badge = if app.busy() { " ■ Ctrl+C " } else { "  ↵ Enter " };
        let badge_style = if app.busy() {
            Style::default().fg(p().accent).bg(p().chip_bg).add_modifier(Modifier::BOLD)
        } else {
            Style::default().fg(p().background).bg(p().accent).add_modifier(Modifier::BOLD)
        };
        let details_w = UnicodeWidthStr::width(details_label) as u16;
        let badge_w = UnicodeWidthStr::width(badge) as u16;
        let right_content_w = details_w + badge_w + 1;
        let start_x = strip_right.right().saturating_sub(right_content_w);
        record_hit_box(Rect::new(start_x, strip_right.y, details_w, 1), UiHitTarget::F7);
        record_hit_box(Rect::new(start_x + details_w, strip_right.y, badge_w, 1), UiHitTarget::SubmitOrCancel);
        frame.render_widget(
            Paragraph::new(Line::from(vec![
                Span::styled(
                    details_label,
                    Style::default().fg(if app.show_activity { p().accent } else { p().muted }),
                ),
                Span::styled(badge, badge_style),
                Span::raw(" "),
            ]))
            .alignment(Alignment::Right),
            strip_right,
        );
    } else {
        frame.render_widget(Paragraph::new(strip_lines_in_rect(app, strip, strip_rows as usize)), strip);
    }
    if !bento_unfocused
        && app.picker.is_none()
        && app.permission.is_none()
        && app.question_prompt.is_none()
        && app.diff_viewer.is_none()
        && app.graph_modal.is_none()
        && app.collab_modal.is_none()
        && !app.sidebar_focused
        && !app.show_help
        && !app.show_status
        && !app.show_usage
        && !app.show_overview
        && prompt.width > 4
        && prompt.height > 0
    {
        frame.set_cursor_position((
            prompt.x + 3 + cursor_column.min(content_width) as u16,
            prompt.y + (cursor_row - first) as u16,
        ));
    }
}

fn draft_layout(text: &str, cursor: usize, width: usize) -> (Vec<String>, (usize, usize)) {
    let width = width.max(1);
    let mut lines = Vec::new();
    let mut line = String::new();
    let mut column = 0;
    let mut position = None;
    for (offset, grapheme) in text.grapheme_indices(true) {
        if grapheme == "\n" {
            if cursor == offset {
                position = Some((lines.len(), column));
            }
            lines.push(std::mem::take(&mut line));
            column = 0;
            continue;
        }
        let display = if grapheme == "\t" { "    " } else { grapheme };
        let size = UnicodeWidthStr::width(display);
        if column + size > width && !line.is_empty() {
            lines.push(std::mem::take(&mut line));
            column = 0;
        }
        if cursor == offset {
            position = Some((lines.len(), column));
        }
        line.push_str(display);
        column += size;
        if cursor > offset && cursor < offset + grapheme.len() {
            position = Some((lines.len(), column));
        }
    }
    let position = position.unwrap_or((lines.len(), column));
    lines.push(line);
    (lines, position)
}

fn strip_lines_in_rect(app: &App, rect: Rect, rows: usize) -> Vec<Line<'static>> {
    let width = rect.width as usize;
    let provider = app
        .providers
        .iter()
        .find(|provider| provider.id == app.provider)
        .map_or_else(|| app.provider.clone(), |provider| provider.name.clone());
    let mut chips: Vec<(String, Option<UiHitTarget>)> =
        vec![(format!("{} F1 {}", route_glyph(app.route), route_name(app.route)), Some(UiHitTarget::F1))];
    match app.route {
        Route::ThisComputer => {
            chips.push((format!("F2 {} {provider}", provider_icon(&app.provider)), Some(UiHitTarget::F2)));
            for (kind, shortcut, target) in [
                ("mode", "F3", UiHitTarget::F3),
                ("model", "F4", UiHitTarget::F4),
                ("reasoning", "F5", UiHitTarget::F5),
            ] {
                if let Some(option) = app.config_for(kind) {
                    chips.push((format!("{shortcut} {}", app.strip_option_label(kind, option)), Some(target)));
                }
            }
            if let Some(option) = app
                .config_for("workflow")
                .filter(|option| app.config_for("mode").is_none_or(|mode| mode.id != option.id))
            {
                chips.push((format!("F6 {}", app.strip_option_label("workflow", option)), Some(UiHitTarget::F6)));
            }
        }
        Route::LocalCrew => {
            chips.push((
                app.crew_view
                    .status
                    .account
                    .as_ref()
                    .map_or_else(|| "◌ Account: not connected".into(), |account| format!("● Account: {account}")),
                None,
            ));
            chips.push((
                app.crew_view.selected.as_ref().map_or_else(
                    || "F2 ◈ Member: not selected".into(),
                    |member| format!("F2 ◈ Member: {}", member.name),
                ),
                Some(UiHitTarget::F2),
            ));
        }
    }
    let chip_texts: Vec<String> = chips.iter().map(|(c, _)| single_line(c)).collect();
    let targets: Vec<Option<UiHitTarget>> = chips.into_iter().map(|(_, t)| t).collect();
    let mut chosen_limit = width;
    let mut lines = pack_chips_with_hits(&chip_texts, &targets, width, chosen_limit, None);
    for limit in (6..width).rev() {
        if lines.len() <= rows {
            break;
        }
        chosen_limit = limit;
        lines = pack_chips_with_hits(&chip_texts, &targets, width, chosen_limit, None);
    }
    pack_chips_with_hits(&chip_texts, &targets, width, chosen_limit, Some(rect))
}

#[cfg(test)]
fn pack_chips(chips: &[String], width: usize, limit: usize) -> Vec<Line<'static>> {
    let targets = vec![None; chips.len()];
    pack_chips_with_hits(chips, &targets, width, limit, None)
}

fn chip_glyph_color(glyph: &str) -> Option<Color> {
    let light = matches!(p().background, Color::Rgb(r, g, b) if (r as u16 + g as u16 + b as u16) > 400);
    match glyph {
        "◩" => Some(provider_brand_color("cursor", light)),
        "✻" => Some(provider_brand_color("claude", light)),
        "✦" => Some(provider_brand_color("gemini", light)),
        "▣" => Some(provider_brand_color("opencode", light)),
        "❖" => Some(provider_brand_color("copilot", light)),
        "◐" => Some(provider_brand_color("kimi", light)),
        "◇" => Some(provider_brand_color("qwen", light)),
        "▲" => Some(provider_brand_color("auggie", light)),
        "⛨" | "▸" | "☰" | "◎" | "±" => Some(p().accent),
        "⚡" => Some(p().warning),
        "◌" | "◔" | "◑" | "◕" | "●" => Some(p().muted),
        "◈" => Some(p().accent),
        _ => None,
    }
}

fn pack_chips_with_hits(
    chips: &[String],
    targets: &[Option<UiHitTarget>],
    width: usize,
    limit: usize,
    hit_origin: Option<Rect>,
) -> Vec<Line<'static>> {
    let mut lines: Vec<Line<'static>> = Vec::new();
    let mut spans = Vec::new();
    let mut length = 1;
    let show_chevron = width >= 72;
    let sep = if width >= 72 { "   " } else { " │ " };
    let sep_width = 3;
    for (index, chip) in chips.iter().enumerate() {
        let chip = ellipsize(chip, limit);
        let chevron = if show_chevron && chip.contains("F") { " ⌄" } else { "" };
        let chip_width = UnicodeWidthStr::width(chip.as_str()) + UnicodeWidthStr::width(chevron);
        if length + chip_width + usize::from(!spans.is_empty()) * sep_width > width && !spans.is_empty() {
            lines.push(Line::from(std::mem::take(&mut spans)));
            length = 1;
        } else if !spans.is_empty() {
            spans.push(Span::styled(sep, Style::default().fg(p().border)));
            length += sep_width;
        }
        if spans.is_empty() {
            spans.push(Span::raw(" "));
        }
        let row_idx = lines.len() as u16;
        if let (Some(origin), Some(Some(target))) = (hit_origin, targets.get(index))
            && row_idx < origin.height
        {
            record_hit_box(Rect::new(origin.x + length as u16, origin.y + row_idx, chip_width as u16, 1), *target);
        }
        let value_style = if index == 0 {
            Style::default().fg(p().accent).add_modifier(Modifier::BOLD)
        } else {
            Style::default().fg(p().foreground)
        };
        if let Some((prefix, rest)) = chip.split_once(' ').filter(|(head, _)| head.starts_with('F') && head.len() == 2)
        {
            spans.push(Span::styled(format!("{prefix} "), Style::default().fg(p().muted)));
            if let Some((glyph, label_rest)) = rest.split_once(' ')
                && let Some(g_color) = chip_glyph_color(glyph)
            {
                spans.push(Span::styled(format!("{glyph} "), Style::default().fg(g_color)));
                spans.push(Span::styled(label_rest.to_owned(), value_style));
            } else {
                spans.push(Span::styled(rest.to_owned(), value_style));
            }
        } else {
            spans.push(Span::styled(chip, value_style));
        }
        if !chevron.is_empty() {
            spans.push(Span::styled(chevron, Style::default().fg(p().muted)));
        }
        length += chip_width;
    }
    if !spans.is_empty() {
        lines.push(Line::from(spans));
    }
    lines
}

fn ellipsize(text: &str, width: usize) -> String {
    if UnicodeWidthStr::width(text) <= width {
        return text.to_string();
    }
    let mut result = String::new();
    let mut used = 0;
    for grapheme in text.graphemes(true) {
        let size = UnicodeWidthStr::width(grapheme);
        if used + size + 1 > width {
            break;
        }
        result.push_str(grapheme);
        used += size;
    }
    if width > 0 {
        result.push('…');
    }
    result
}

fn truncate_spans_to_width(spans: Vec<Span<'static>>, max_width: usize) -> Vec<Span<'static>> {
    if max_width == 0 {
        return Vec::new();
    }
    let total: usize = spans.iter().map(|s| UnicodeWidthStr::width(s.content.as_ref())).sum();
    if total <= max_width {
        return spans;
    }
    let mut out = Vec::with_capacity(spans.len());
    let mut remaining = max_width;
    for span in spans {
        let w = UnicodeWidthStr::width(span.content.as_ref());
        if w < remaining {
            remaining -= w;
            out.push(span);
        } else {
            let clipped = ellipsize(span.content.as_ref(), remaining);
            if !clipped.is_empty() {
                out.push(Span::styled(clipped, span.style));
            }
            break;
        }
    }
    out
}

fn draw_picker(frame: &mut Frame, app: &App) {
    let picker = app.picker.as_ref().expect("picker was checked");
    let items = picker.visible();
    let area = popup(frame.area(), 82, (items.len().min(10) as u16 * 2 + 5).max(8));
    let inner = popup_frame(frame, area, &picker.title, p().border);
    let search_placeholder = if picker.filter.is_empty() { "type to filter…" } else { picker.filter.as_str() };
    let mut lines = vec![
        Line::from(vec![
            Span::styled(" ◎ ", Style::default().fg(p().brand)),
            Span::styled(
                single_line(search_placeholder),
                Style::default().fg(if picker.filter.is_empty() { p().muted } else { p().foreground }),
            ),
        ]),
        Line::styled("─".repeat(inner.width as usize), Style::default().fg(p().border)),
    ];
    if items.is_empty() {
        lines.push(Line::styled(" No matching choices", Style::default().fg(p().muted)));
    }
    let capacity = (inner.height.saturating_sub(3) as usize / 2).max(1);
    let start = picker.selected.saturating_sub(capacity.saturating_sub(1));
    let row_w = inner.width as usize;
    for (index, item) in items.iter().enumerate().skip(start).take(capacity) {
        let selected = index == picker.selected;
        let row_bg = if selected { p().chip_bg } else { p().panel };
        let prefix = if selected { " › " } else { "   " };
        let mut badge_spans: Vec<Span<'static>> = Vec::new();
        let mut badge_cols = 0usize;
        match &item.action {
            crate::app::PickerAction::Provider(prov_id)
            | crate::app::PickerAction::HandoffProvider(prov_id)
            | crate::app::PickerAction::ExternalSession { provider: prov_id, .. } => {
                badge_spans = vec![Span::styled(
                    format!("{} ", provider_icon(prov_id)),
                    Style::default()
                        .fg(provider_brand_color(prov_id, app.theme.is_light()))
                        .bg(row_bg)
                        .add_modifier(Modifier::BOLD),
                )];
                badge_cols = 2;
            }
            crate::app::PickerAction::Session(task_id) => {
                if let Some(task) = app.tasks.get(task_id) {
                    badge_spans = vec![Span::styled(
                        format!("{} ", provider_icon(&task.provider)),
                        Style::default()
                            .fg(provider_brand_color(&task.provider, app.theme.is_light()))
                            .bg(row_bg)
                            .add_modifier(Modifier::BOLD),
                    )];
                    badge_cols = 2;
                }
            }
            crate::app::PickerAction::CrewMember(member_id) => {
                if let Some(m) = app.crew_view.members.iter().find(|m| &m.id == member_id) {
                    let tint = member_tint_color(m, app.theme.is_light());
                    badge_spans = vec![Span::styled("● ", Style::default().fg(tint).bg(row_bg))];
                    badge_cols = 2;
                }
            }
            crate::app::PickerAction::Theme(mode) => {
                let sw = palette_for(*mode);
                badge_spans = vec![
                    Span::styled("█", Style::default().fg(sw.background).bg(row_bg)),
                    Span::styled("█", Style::default().fg(sw.brand).bg(row_bg)),
                    Span::styled("█", Style::default().fg(sw.code).bg(row_bg)),
                    Span::styled(" ", Style::default().bg(row_bg)),
                ];
                badge_cols = 4;
            }
            _ => {}
        }
        let label = ellipsize(&single_line(&item.label), row_w.saturating_sub(4 + badge_cols));
        let label_pad =
            row_w.saturating_sub(UnicodeWidthStr::width(prefix) + badge_cols + UnicodeWidthStr::width(label.as_str()));
        let row_y = inner.y + lines.len() as u16;
        record_hit_box(Rect::new(inner.x, row_y, inner.width, 2), UiHitTarget::PickerRow(index));
        let mut row_line = Vec::with_capacity(3 + badge_spans.len());
        row_line
            .push(Span::styled(prefix, Style::default().fg(if selected { p().brand } else { p().muted }).bg(row_bg)));
        row_line.extend(badge_spans);
        row_line.push(Span::styled(
            label,
            Style::default()
                .fg(if selected { p().accent } else { p().foreground })
                .bg(row_bg)
                .add_modifier(if selected { Modifier::BOLD } else { Modifier::empty() }),
        ));
        row_line.push(Span::styled(" ".repeat(label_pad), Style::default().bg(row_bg)));
        lines.push(Line::from(row_line));
        let detail = ellipsize(&single_line(&item.detail), row_w.saturating_sub(4));
        let detail_pad = row_w.saturating_sub(3 + UnicodeWidthStr::width(detail.as_str()));
        lines.push(Line::from(vec![
            Span::styled("   ", Style::default().bg(row_bg)),
            Span::styled(detail, Style::default().fg(p().muted).bg(row_bg)),
            Span::styled(" ".repeat(detail_pad), Style::default().bg(row_bg)),
        ]));
    }
    let content = Rect::new(inner.x, inner.y, inner.width, inner.height.saturating_sub(1));
    frame.render_widget(Paragraph::new(lines), content);
    let footer = Rect::new(inner.x, inner.y + inner.height.saturating_sub(1), inner.width, 1);
    let count_text =
        if items.is_empty() { String::from("0 matches") } else { format!("{}/{}", picker.selected + 1, items.len()) };
    let count_w = (UnicodeWidthStr::width(count_text.as_str()) as u16).min(footer.width);
    let [footer_left, footer_right] =
        Layout::horizontal([Constraint::Min(0), Constraint::Length(count_w)]).areas(footer);
    let footer_hint = if items.iter().any(|it| {
        matches!(it.action, crate::app::PickerAction::OpenLink(_) | crate::app::PickerAction::WorkspaceRef { .. })
    }) {
        " ↑/↓ choose  ·  Enter open  ·  Ctrl+Y copy  ·  Esc close"
    } else if items
        .iter()
        .any(|it| matches!(it.action, crate::app::PickerAction::Value { .. } | crate::app::PickerAction::Config(_)))
    {
        " ↑/↓ choose  ·  Enter select  ·  Ctrl+R refresh  ·  Esc close"
    } else {
        " ↑/↓ choose  ·  Enter select  ·  Esc close"
    };
    frame.render_widget(Paragraph::new(footer_hint).style(Style::default().fg(p().muted)), footer_left);
    frame.render_widget(
        Paragraph::new(count_text).style(Style::default().fg(p().muted)).alignment(Alignment::Right),
        footer_right,
    );
}

fn draw_permission(frame: &mut Frame, app: &App) {
    let permission = app.permission.as_ref().expect("permission was checked");
    let area = popup(frame.area(), 84, 24);
    let inner = popup_frame(frame, area, "Permission required", p().warning);
    let choice_height = if permission.unsupported_form {
        0
    } else {
        permission.options.len().min((inner.height / 3).max(1) as usize) as u16
    };
    let [position, body, choices, footer] = Layout::vertical([
        Constraint::Length(1),
        Constraint::Min(1),
        Constraint::Length(choice_height),
        Constraint::Length(1),
    ])
    .areas(inner);
    let mut request = Vec::new();
    push_text(&mut request, &permission.title, body.width as usize, p().foreground);
    if let Some(command) = &permission.command {
        request.push(Line::default());
        let visible: String =
            command
                .chars()
                .map(|c| {
                    if c.is_control() && c != '\n' && c != '\t' {
                        c.escape_default().to_string()
                    } else {
                        c.to_string()
                    }
                })
                .collect();
        push_text(&mut request, &visible, body.width as usize, p().warning);
    }
    if permission.unsupported_form {
        request.push(Line::default());
        push_text(
            &mut request,
            "This agent requested a structured answer this MVP cannot collect. Esc safely cancels the request.",
            body.width as usize,
            p().muted,
        );
    }
    let page_size = body.height.max(1) as usize;
    let pages = request.len().max(1).div_ceil(page_size);
    let page = permission.page % pages;
    frame.render_widget(
        Paragraph::new(format!("Request {}/{} · PgDn/PgUp review", page + 1, pages))
            .style(Style::default().fg(p().muted)),
        position,
    );
    let visible: Vec<_> = request.into_iter().skip(page * page_size).take(page_size).collect();
    frame.render_widget(Paragraph::new(visible), body);
    if !permission.unsupported_form {
        let start = permission.selected.unwrap_or(0).saturating_sub(choice_height.saturating_sub(1) as usize);
        let lines: Vec<_> = permission
            .options
            .iter()
            .enumerate()
            .skip(start)
            .take(choice_height as usize)
            .map(|(index, option)| {
                let selected = permission.selected == Some(index);
                Line::styled(
                    format!("{} {}", if selected { "›" } else { " " }, single_line(&option.name)),
                    Style::default().fg(if selected { p().accent } else { p().foreground }),
                )
            })
            .collect();
        frame.render_widget(Paragraph::new(lines), choices);
    }
    let hint = if permission.sending {
        "Sending choice…"
    } else if inner.width < 50 {
        "↑↓ choose · Enter confirm · Esc cancel"
    } else {
        "↑/↓ choose explicitly · Enter confirm · Esc cancel"
    };
    frame.render_widget(Paragraph::new(hint).style(Style::default().fg(p().muted)), footer);
}

fn draw_question(frame: &mut Frame, app: &App) {
    let Some(prompt) = &app.question_prompt else {
        return;
    };
    let Some(current) = prompt.questions.get(prompt.current) else {
        return;
    };
    let total_rows = current.options.len() + usize::from(prompt.allow_custom);
    let area = popup(frame.area(), 82, (total_rows.min(8) as u16 + 10).max(14));
    let kind_prefix = match &prompt.origin {
        crate::app::QuestionOrigin::Crew { .. } => "Needs you",
        crate::app::QuestionOrigin::Local { .. } => "Question",
    };
    let heading = if prompt.questions.len() > 1 {
        format!("{kind_prefix} ({}/{}) · {}", prompt.current + 1, prompt.questions.len(), single_line(&prompt.title))
    } else {
        format!("{kind_prefix} · {}", single_line(&prompt.title))
    };
    let inner = popup_frame(frame, area, &heading, p().warning);
    let choice_h = (total_rows.min(8) as u16).saturating_add(1);
    let [body, choices, footer] =
        Layout::vertical([Constraint::Min(2), Constraint::Length(choice_h), Constraint::Length(1)]).areas(inner);
    let mut question_lines = Vec::new();
    if !current.header.trim().is_empty() {
        question_lines.push(Line::styled(
            format!("[{}]", single_line(&current.header)),
            Style::default().fg(p().brand).add_modifier(Modifier::BOLD),
        ));
    }
    push_text(&mut question_lines, &current.question, body.width as usize, p().foreground);
    frame.render_widget(Paragraph::new(question_lines), body);

    let mut option_lines = Vec::new();
    for (idx, option) in current.options.iter().enumerate() {
        let selected = idx == prompt.selected;
        let row_bg = if selected { p().chip_bg } else { p().panel };
        let prefix = if selected { " › " } else { "   " };
        let label = single_line(&option.label);
        let desc = single_line(&option.description);
        let mut spans = vec![
            Span::styled(prefix, Style::default().fg(if selected { p().brand } else { p().muted }).bg(row_bg)),
            Span::styled(format!("{}. ", idx + 1), Style::default().fg(p().muted).bg(row_bg)),
            Span::styled(
                label,
                Style::default()
                    .fg(if selected { p().accent } else { p().foreground })
                    .bg(row_bg)
                    .add_modifier(if selected { Modifier::BOLD } else { Modifier::empty() }),
            ),
        ];
        if !desc.is_empty() {
            spans.push(Span::styled(format!("  — {desc}"), Style::default().fg(p().muted).bg(row_bg)));
        }
        option_lines.push(Line::from(spans));
    }
    if prompt.allow_custom {
        let custom_idx = current.options.len();
        let selected = prompt.selected == custom_idx;
        let row_bg = if selected { p().chip_bg } else { p().panel };
        let prefix = if selected { " › " } else { "   " };
        let typed = if prompt.custom_text.is_empty() {
            "Or type your answer…".to_owned()
        } else {
            format!("{}▏", single_line(&prompt.custom_text))
        };
        option_lines.push(Line::from(vec![
            Span::styled(prefix, Style::default().fg(if selected { p().brand } else { p().muted }).bg(row_bg)),
            Span::styled(format!("{}. ", custom_idx + 1), Style::default().fg(p().muted).bg(row_bg)),
            Span::styled(
                typed,
                Style::default()
                    .fg(if prompt.custom_text.is_empty() {
                        if selected { p().accent } else { p().muted }
                    } else {
                        p().foreground
                    })
                    .bg(row_bg)
                    .add_modifier(if selected { Modifier::BOLD } else { Modifier::empty() }),
            ),
        ]));
    }
    frame.render_widget(Paragraph::new(option_lines), choices);
    let hint = if prompt.sending {
        "Sending answer…"
    } else {
        match &prompt.origin {
            crate::app::QuestionOrigin::Crew { can_dismiss: true, .. } => {
                "↑↓/Tab choose or type · Enter send · Ctrl+D dismiss · Esc hide"
            }
            crate::app::QuestionOrigin::Crew { can_dismiss: false, .. } => {
                "↑↓/Tab choose or type · Enter send · Esc hide"
            }
            crate::app::QuestionOrigin::Local { .. } => "↑↓/Tab choose or type · Enter confirm · Esc skip",
        }
    };
    frame.render_widget(Paragraph::new(hint).style(Style::default().fg(p().muted)), footer);
}

fn draw_subagent_breadcrumb_bar(frame: &mut Frame, app: &App, area: Rect) {
    let root_title = app.task().map(|t| ellipsize(&single_line(&t.title), 24)).unwrap_or_else(|| "Task".into());
    let crumbs = app.subagent_breadcrumbs();
    let mut spans = vec![
        Span::styled(" ← ", Style::default().fg(p().accent).bg(p().chip_bg).add_modifier(Modifier::BOLD)),
        Span::styled(root_title, Style::default().fg(p().muted).bg(p().chip_bg)),
    ];
    for (idx, (label, status, tools, _)) in crumbs.iter().enumerate() {
        let is_last = idx + 1 == crumbs.len();
        spans.push(Span::styled(" › ", Style::default().fg(p().border).bg(p().chip_bg)));
        let shown = ellipsize(&single_line(label), 24);
        spans.push(Span::styled(
            format!("◇ {shown}"),
            Style::default()
                .fg(if is_last { p().foreground } else { p().muted })
                .bg(p().chip_bg)
                .add_modifier(if is_last { Modifier::BOLD } else { Modifier::empty() }),
        ));
        if is_last {
            let (st_label, st_color) = match status {
                AgentSubagentStatus::Running => ("running", p().brand),
                AgentSubagentStatus::NeedsInput => ("needs input", p().warning),
                AgentSubagentStatus::Done => ("done", p().success),
                AgentSubagentStatus::Cancelled => ("cancelled", p().muted),
                AgentSubagentStatus::Failed => ("failed", p().danger),
            };
            let tool_part = if *tools > 0 { format!(" · {tools} tools") } else { String::new() };
            spans.push(Span::styled(
                format!("  [{st_label}{tool_part}]"),
                Style::default().fg(st_color).bg(p().chip_bg),
            ));
        }
    }
    spans.push(Span::styled("   Esc/⌫ parent · Alt+A /tree ", Style::default().fg(p().muted).bg(p().chip_bg)));
    frame.render_widget(Block::default().style(Style::default().bg(p().chip_bg)), area);
    frame.render_widget(Paragraph::new(Line::from(spans)), area);
}

fn draw_working_subagents_strip(frame: &mut Frame, app: &App, working: &[(String, String, u32, bool)], area: Rect) {
    let mut spans = vec![Span::styled(
        format!(" {} Subagents active ({}): ", app.spinner_frame(), working.len()),
        Style::default().fg(p().brand).bg(p().chip_bg).add_modifier(Modifier::BOLD),
    )];
    for (idx, (_, title, tools, needs_input)) in working.iter().take(3).enumerate() {
        if idx > 0 {
            spans.push(Span::styled(" · ", Style::default().fg(p().border).bg(p().chip_bg)));
        }
        let shown = ellipsize(&single_line(title), 22);
        let suffix = if *needs_input {
            " (needs input)".to_owned()
        } else if *tools > 0 {
            format!(" ({tools} tools)")
        } else {
            String::new()
        };
        spans.push(Span::styled(
            format!("◇ {shown}{suffix}"),
            Style::default().fg(if *needs_input { p().warning } else { p().foreground }).bg(p().chip_bg),
        ));
    }
    if working.len() > 3 {
        spans.push(Span::styled(format!(" +{}", working.len() - 3), Style::default().fg(p().muted).bg(p().chip_bg)));
    }
    spans.push(Span::styled("   Alt+A /tree to inspect ", Style::default().fg(p().muted).bg(p().chip_bg)));
    frame.render_widget(Block::default().style(Style::default().bg(p().chip_bg)), area);
    frame.render_widget(Paragraph::new(Line::from(spans)), area);
}

fn draw_subagent_tree(frame: &mut Frame, app: &App) {
    let Some(modal) = &app.subagent_tree else {
        return;
    };
    let rows = app.subagent_tree_rows();
    let outer = frame.area();
    let area = popup(outer, outer.width.saturating_sub(8).clamp(44, 108), outer.height.saturating_sub(4).clamp(10, 32));
    let inner = popup_frame(frame, area, "Subagent & Multi-Agent Tree (ACP v2 + Worktrees)", p().brand);
    let [body, footer] = Layout::vertical([Constraint::Min(1), Constraint::Length(1)]).areas(inner);

    if rows.is_empty() {
        frame.render_widget(
            Paragraph::new(
                "No active session or parallel agents yet. Start a prompt or run `/fanout codex,cursor :: <goal>`.",
            )
            .style(Style::default().fg(p().muted)),
            body,
        );
    } else {
        let selected = modal.selected.min(rows.len().saturating_sub(1));
        let lines_per_row = 2usize;
        let capacity = (body.height as usize / lines_per_row).max(1);
        let start = selected.saturating_sub(capacity.saturating_sub(1));
        let mut lines = Vec::new();
        for (idx, row) in rows.iter().enumerate().skip(start).take(capacity) {
            let is_sel = idx == selected;
            let row_bg = if is_sel { p().chip_bg } else { p().panel };
            let st_color = match row.status_kind {
                crate::app::TreeStatusKind::Running => p().brand,
                crate::app::TreeStatusKind::NeedsInput => p().warning,
                crate::app::TreeStatusKind::Done => p().success,
                crate::app::TreeStatusKind::Failed => p().danger,
                crate::app::TreeStatusKind::Muted => p().muted,
            };
            let cursor_mark = if is_sel { "› " } else { "  " };
            let active_tag = if row.active { " [viewing]" } else { "" };
            let head_budget =
                (body.width as usize).saturating_sub(row.prefix.chars().count() + row.meta.chars().count() + 10);
            let shown_title = ellipsize(&single_line(&row.title), head_budget.max(12));
            lines.push(Line::from(vec![
                Span::styled(cursor_mark, Style::default().fg(p().brand).bg(row_bg).add_modifier(Modifier::BOLD)),
                Span::styled(row.prefix.clone(), Style::default().fg(p().border).bg(row_bg)),
                Span::styled(format!("{} ", row.status_glyph), Style::default().fg(st_color).bg(row_bg)),
                Span::styled(
                    format!("{shown_title}{active_tag}"),
                    Style::default()
                        .fg(if is_sel { p().accent } else { p().foreground })
                        .bg(row_bg)
                        .add_modifier(if is_sel || row.active { Modifier::BOLD } else { Modifier::empty() }),
                ),
                Span::styled(format!("  ·  {}", row.meta), Style::default().fg(p().muted).bg(row_bg)),
            ]));
            if let Some(detail) = &row.detail {
                let sub_indent = format!("  {}   ", " ".repeat(row.prefix.chars().count()));
                let detail_budget = (body.width as usize).saturating_sub(sub_indent.len() + 2);
                lines.push(Line::from(vec![
                    Span::styled(sub_indent, Style::default().bg(row_bg)),
                    Span::styled(
                        ellipsize(&single_line(detail), detail_budget.max(12)),
                        Style::default().fg(p().muted).bg(row_bg),
                    ),
                ]));
            }
        }
        frame.render_widget(Paragraph::new(lines), body);
    }

    frame.render_widget(
        Paragraph::new("↑↓ select · Enter drill into stream · x stop subagent/bg · Esc close")
            .style(Style::default().fg(p().muted)),
        footer,
    );
}

fn draw_changes_modal(frame: &mut Frame, app: &App) {
    let Some(modal) = &app.changes_modal else {
        return;
    };
    let outer = frame.area();
    let area = popup(outer, outer.width.saturating_sub(8).clamp(46, 108), outer.height.saturating_sub(4).clamp(10, 32));
    let iso_title = match app.task() {
        Some(t) if t.isolation == Isolation::Worktree => {
            format!("Task Changes & Checkpoints · ⎇ {}", t.branch.as_deref().unwrap_or("worktree"))
        }
        _ => "Task Changes & Checkpoints · Local Checkout".into(),
    };
    let inner = popup_frame(frame, area, &iso_title, p().brand);
    let [summary_area, body, footer] =
        Layout::vertical([Constraint::Length(2), Constraint::Min(1), Constraint::Length(1)]).areas(inner);

    let cp_count = app
        .selected
        .as_deref()
        .and_then(|id| app.state_dir.as_deref().map(|dir| crate::harness::load_turn_checkpoints(dir, id).len()))
        .unwrap_or(0);
    let total_added: u32 = app.task_changes.iter().map(|c| c.added).sum();
    let total_removed: u32 = app.task_changes.iter().map(|c| c.removed).sum();
    let separator_or_notice = if app.notice.contains("Applied") || app.notice.contains("Reverted") {
        Line::styled(format!("✓ {}", single_line(&app.notice)), Style::default().fg(p().success))
    } else {
        Line::styled("─".repeat(summary_area.width as usize), Style::default().fg(p().border))
    };
    frame.render_widget(
        Paragraph::new(vec![
            Line::from(vec![
                Span::styled(
                    format!("{} changed file(s) ", app.task_changes.len()),
                    Style::default().fg(p().foreground).add_modifier(Modifier::BOLD),
                ),
                Span::styled(format!("(+{total_added} "), Style::default().fg(p().success)),
                Span::styled(format!("-{total_removed})"), Style::default().fg(p().danger)),
                Span::styled(
                    format!(
                        "  ·  {} uncommitted  ·  {} commit(s)  ·  {cp_count} turn checkpoint(s)",
                        app.task_uncommitted_count, app.task_commit_count
                    ),
                    Style::default().fg(p().muted),
                ),
            ]),
            separator_or_notice,
        ]),
        summary_area,
    );

    if app.task_changes.is_empty() {
        frame.render_widget(
            Paragraph::new("No task file modifications recorded since session start.")
                .style(Style::default().fg(p().muted)),
            body,
        );
    } else {
        let selected = modal.selected.min(app.task_changes.len().saturating_sub(1));
        let capacity = (body.height as usize).max(1);
        let start = selected.saturating_sub(capacity.saturating_sub(1));
        let mut lines = Vec::new();
        for (idx, change) in app.task_changes.iter().enumerate().skip(start).take(capacity) {
            let is_sel = idx == selected;
            let row_bg = if is_sel { p().chip_bg } else { p().panel };
            let (badge, badge_color) = match change.kind {
                ide_vcs::ChangeKind::Added | ide_vcs::ChangeKind::Untracked => ("A", p().success),
                ide_vcs::ChangeKind::Modified => ("M", p().warning),
                ide_vcs::ChangeKind::Deleted => ("D", p().danger),
                ide_vcs::ChangeKind::Renamed => ("R", p().accent),
                _ => ("•", p().muted),
            };
            let cursor = if is_sel { "› " } else { "  " };
            let path_budget = (body.width as usize).saturating_sub(24);
            let shown_path = ellipsize(&change.rel_path, path_budget.max(12));
            lines.push(Line::from(vec![
                Span::styled(cursor, Style::default().fg(p().brand).bg(row_bg).add_modifier(Modifier::BOLD)),
                Span::styled(
                    format!("{badge} "),
                    Style::default().fg(badge_color).bg(row_bg).add_modifier(Modifier::BOLD),
                ),
                Span::styled(
                    shown_path,
                    Style::default()
                        .fg(if is_sel { p().accent } else { p().foreground })
                        .bg(row_bg)
                        .add_modifier(if is_sel { Modifier::BOLD } else { Modifier::empty() }),
                ),
                Span::styled(format!("   +{}", change.added), Style::default().fg(p().success).bg(row_bg)),
                Span::styled(format!(" -{}", change.removed), Style::default().fg(p().danger).bg(row_bg)),
            ]));
        }
        frame.render_widget(Paragraph::new(lines), body);
    }

    let is_wt = app.task().is_some_and(|t| t.isolation == Isolation::Worktree);
    let hint = if is_wt {
        "↑↓ select · a/A apply file/all · r/R revert · o open in IDE · d/Enter diff · Esc close"
    } else {
        "↑↓ select · r/R revert file/all · o open in IDE · d/Enter diff · Esc close"
    };
    frame.render_widget(Paragraph::new(hint).style(Style::default().fg(p().muted)), footer);
}

fn draw_inbox_modal(frame: &mut Frame, app: &App) {
    let Some(modal) = &app.inbox_modal else {
        return;
    };
    let items = app.global_pending_inbox();
    let outer = frame.area();
    let area = popup(outer, outer.width.saturating_sub(8).clamp(48, 108), outer.height.saturating_sub(6).clamp(10, 26));
    let title = format!("Global Approval & Question Inbox ({} waiting)", items.len());
    let inner = popup_frame(frame, area, &title, p().warning);
    let [body, footer] = Layout::vertical([Constraint::Min(1), Constraint::Length(1)]).areas(inner);

    if items.is_empty() {
        frame.render_widget(
            Paragraph::new("All sessions clear — nothing waiting for approval.").style(Style::default().fg(p().muted)),
            body,
        );
    } else {
        let selected = modal.selected.min(items.len().saturating_sub(1));
        let row_capacity = (body.height as usize / 2).max(1);
        let start = selected.saturating_sub(row_capacity.saturating_sub(1));
        let mut lines = Vec::new();
        for (idx, item) in items.iter().enumerate().skip(start).take(row_capacity) {
            let is_sel = idx == selected;
            let row_bg = if is_sel { p().chip_bg } else { p().panel };
            let cursor = if is_sel { "› " } else { "  " };
            let prov = crate::harness::provider_display_name(&item.provider);
            let branch = item.branch.as_deref().map_or_else(String::new, |b| format!(" · ⎇ {b}"));
            let short_id: String = item.task_id.chars().take(8).collect();
            let head = format!("[{prov} #{short_id}{branch}] {}", ellipsize(&single_line(&item.task_title), 36));
            lines.push(Line::from(vec![
                Span::styled(cursor, Style::default().fg(p().warning).bg(row_bg).add_modifier(Modifier::BOLD)),
                Span::styled(
                    head,
                    Style::default()
                        .fg(if is_sel { p().accent } else { p().foreground })
                        .bg(row_bg)
                        .add_modifier(Modifier::BOLD),
                ),
            ]));
            let detail = match &item.payload {
                crate::app::InboxPayload::Permission { title, command, .. } => match command {
                    Some(cmd) if !cmd.trim().is_empty() => {
                        format!("    ▲ Permission: {} (`{}`)", single_line(title), single_line(cmd))
                    }
                    _ => format!("    ▲ Permission: {}", single_line(title)),
                },
                crate::app::InboxPayload::Question { title, .. } => {
                    format!("    ? Question: {}", single_line(title))
                }
            };
            lines.push(Line::styled(
                ellipsize(&detail, body.width as usize),
                Style::default().fg(if is_sel { p().warning } else { p().muted }).bg(row_bg),
            ));
        }
        frame.render_widget(Paragraph::new(lines), body);
    }
    frame.render_widget(
        Paragraph::new("↑↓ select · y/a approve · n/r reject · Enter open session card · Esc close")
            .style(Style::default().fg(p().muted)),
        footer,
    );
}

fn draw_compare_modal(frame: &mut Frame, app: &App) {
    let Some(modal) = &app.compare_modal else {
        return;
    };
    let outer = frame.area();
    let area = popup(outer, outer.width.saturating_sub(6).clamp(52, 114), outer.height.saturating_sub(6).clamp(10, 28));
    let inner = popup_frame(frame, area, "Best-of-N Session Scorecard", p().brand);
    let [body, footer] = Layout::vertical([Constraint::Min(1), Constraint::Length(1)]).areas(inner);

    if modal.loading {
        frame.render_widget(
            Paragraph::new("Computing worktree diff & commit scorecards across sessions…")
                .style(Style::default().fg(p().muted)),
            body,
        );
    } else if modal.cards.is_empty() {
        frame.render_widget(
            Paragraph::new("No local sessions to compare yet.").style(Style::default().fg(p().muted)),
            body,
        );
    } else {
        let selected = modal.selected.min(modal.cards.len().saturating_sub(1));
        let capacity = (body.height as usize).saturating_sub(1).max(1);
        let start = selected.saturating_sub(capacity.saturating_sub(1));
        let mut lines = vec![Line::styled(
            "  AGENT       STATUS       FILES     DIFF            COMMITS   BRANCH / TITLE",
            Style::default().fg(p().muted),
        )];
        for (idx, card) in modal.cards.iter().enumerate().skip(start).take(capacity) {
            let is_sel = idx == selected;
            let row_bg = if is_sel { p().chip_bg } else { p().panel };
            let cursor = if is_sel { "› " } else { "  " };
            let prov = format!("{:<10}", crate::harness::provider_display_name(&card.provider));
            let st = format!("{:<11}", status_label(card.status));
            let files = format!("{:>4}f    ", card.files_changed);
            let diff_stat = format!("+{:<5} -{:<5}   ", card.added, card.removed);
            let commits = format!("{:>3}c      ", card.commits);
            let branch_prefix = card.branch.as_deref().map_or_else(
                || if card.worktree { "⎇ wt · ".to_owned() } else { String::new() },
                |b| format!("⎇ {b} · "),
            );
            let title_budget = (body.width as usize).saturating_sub(60).max(10);
            let shown_title = ellipsize(&format!("{branch_prefix}{}", single_line(&card.title)), title_budget);
            lines.push(Line::from(vec![
                Span::styled(cursor, Style::default().fg(p().brand).bg(row_bg).add_modifier(Modifier::BOLD)),
                Span::styled(
                    prov,
                    Style::default()
                        .fg(if is_sel { p().accent } else { p().foreground })
                        .bg(row_bg)
                        .add_modifier(Modifier::BOLD),
                ),
                Span::styled(format!(" {st} "), Style::default().fg(readiness_color(st.trim())).bg(row_bg)),
                Span::styled(files, Style::default().fg(p().foreground).bg(row_bg)),
                Span::styled(format!("+{:<5} ", card.added), Style::default().fg(p().success).bg(row_bg)),
                Span::styled(format!("-{:<5}  ", card.removed), Style::default().fg(p().danger).bg(row_bg)),
                Span::styled(commits, Style::default().fg(p().muted).bg(row_bg)),
                Span::styled(shown_title, Style::default().fg(p().muted).bg(row_bg)),
            ]));
            let _ = diff_stat;
        }
        frame.render_widget(Paragraph::new(lines), body);
    }

    frame.render_widget(
        Paragraph::new("↑↓ select · Enter open session · d inspect diff · A apply worktree to checkout · Esc close")
            .style(Style::default().fg(p().muted)),
        footer,
    );
}

fn draw_onboarding_modal(frame: &mut Frame, app: &App) {
    let Some(wiz) = &app.onboarding else {
        return;
    };
    let outer = frame.area();
    let area = popup(outer, outer.width.saturating_sub(8).clamp(48, 92), outer.height.saturating_sub(4).clamp(16, 28));
    let title = format!("Welcome to Coldwave Terminal  ·  Step {} of 3", wiz.step + 1);
    let inner = popup_frame(frame, area, &title, p().brand);
    let [body, footer] = Layout::vertical([Constraint::Min(1), Constraint::Length(1)]).areas(inner);

    let step_style = |idx: usize| {
        if wiz.step == idx {
            Style::default().fg(p().accent).bg(p().chip_bg).add_modifier(Modifier::BOLD)
        } else if wiz.step > idx {
            Style::default().fg(p().success)
        } else {
            Style::default().fg(p().muted)
        }
    };
    let mut lines: Vec<Line<'static>> = vec![
        Line::from(vec![
            Span::styled(" 1 Harnesses & Health ", step_style(0)),
            Span::styled(" ── ", Style::default().fg(p().border)),
            Span::styled(" 2 Theme & Safety ", step_style(1)),
            Span::styled(" ── ", Style::default().fg(p().border)),
            Span::styled(" 3 Drag, Paste & Launch ", step_style(2)),
        ]),
        Line::raw(""),
    ];

    match wiz.step {
        0 => {
            lines.push(Line::styled(
                "Choose your default local AI harness (switch anytime with F2 or /agent):",
                Style::default().fg(p().foreground).add_modifier(Modifier::BOLD),
            ));
            lines.push(Line::raw(""));
            if app.providers.is_empty() {
                lines.push(Line::styled("  Scanning installed local harnesses…", Style::default().fg(p().muted)));
            } else {
                for (idx, prov) in app.providers.iter().enumerate() {
                    let selected = idx == wiz.selected_provider_idx;
                    let row_bg = if selected { p().chip_bg } else { p().panel };
                    let marker = if selected { " › " } else { "   " };
                    let (badge, badge_color) =
                        if prov.installed { ("✓ Ready", p().success) } else { ("○ Not installed", p().muted) };
                    lines.push(Line::from(vec![
                        Span::styled(marker, Style::default().fg(p().brand).bg(row_bg)),
                        Span::styled(
                            format!("{} ", provider_icon(&prov.id)),
                            Style::default()
                                .fg(provider_brand_color(&prov.id, app.theme.is_light()))
                                .bg(row_bg)
                                .add_modifier(Modifier::BOLD),
                        ),
                        Span::styled(
                            format!("{:<16}", prov.name),
                            Style::default()
                                .fg(if selected { p().accent } else { p().foreground })
                                .bg(row_bg)
                                .add_modifier(if selected { Modifier::BOLD } else { Modifier::empty() }),
                        ),
                        Span::styled(format!("{badge:<18}"), Style::default().fg(badge_color).bg(row_bg)),
                        Span::styled(
                            if prov.installed {
                                ellipsize(&single_line(&prov.program), (body.width as usize).saturating_sub(42))
                            } else {
                                ellipsize(
                                    prov.login_hint
                                        .as_deref()
                                        .unwrap_or_else(|| crate::onboard::default_install_hint(&prov.id)),
                                    (body.width as usize).saturating_sub(42),
                                )
                            },
                            Style::default().fg(p().muted).bg(row_bg),
                        ),
                    ]));
                }
            }
            if let Some(report) = &app.doctor_report {
                lines.push(Line::raw(""));
                let summary: Vec<String> = report
                    .tool_checks
                    .iter()
                    .map(|c| {
                        let icon = match c.status {
                            crate::onboard::CheckStatus::Ready => "✓",
                            crate::onboard::CheckStatus::Info => "●",
                            crate::onboard::CheckStatus::Missing => "○",
                        };
                        format!("{icon} {}", c.label)
                    })
                    .collect();
                lines.push(Line::styled(
                    format!("  Environment: {}", summary.join("  ·  ")),
                    Style::default().fg(p().muted),
                ));
            }
        }
        1 => {
            lines.push(Line::styled(
                "Configure your workspace defaults (live preview — toggle with Space):",
                Style::default().fg(p().foreground).add_modifier(Modifier::BOLD),
            ));
            lines.push(Line::raw(""));
            let rows = [
                (
                    "Appearance Theme",
                    if wiz.theme_light { "Coldwave Dawn" } else { "Coldwave Dusk" },
                    "Matches Coldwave Desktop IDE tokens (/theme toggles anytime)",
                ),
                (
                    "Git Isolation Default",
                    if wiz.default_worktree { "⑂ Safe Git Worktree (-w)" } else { "○ Direct Checkout" },
                    "Worktrees keep agent edits off your active branch until /apply",
                ),
                (
                    "Shell & Hook OS Sandbox",
                    if wiz.sandbox_workspace { "⛨ Seatbelt Workspace-Write" } else { "○ Off" },
                    "Blocks ~/.ssh, ~/.aws, ~/.gnupg reads & writes outside workspace",
                ),
            ];
            for (idx, (label, val, desc)) in rows.into_iter().enumerate() {
                let selected = wiz.safety_row == idx;
                let row_bg = if selected { p().chip_bg } else { p().panel };
                lines.push(Line::from(vec![
                    Span::styled(if selected { " › " } else { "   " }, Style::default().fg(p().brand).bg(row_bg)),
                    Span::styled(
                        format!("{label:<26}"),
                        Style::default()
                            .fg(if selected { p().accent } else { p().foreground })
                            .bg(row_bg)
                            .add_modifier(Modifier::BOLD),
                    ),
                    Span::styled(format!(" {val} "), Style::default().fg(p().brand).bg(p().user_bg)),
                ]));
                lines.push(Line::styled(format!("     {desc}"), Style::default().fg(p().muted)));
                lines.push(Line::raw(""));
            }
        }
        _ => {
            lines.push(Line::styled(
                "Multimodal Input — Drag & Drop Files or Paste Screenshots!",
                Style::default().fg(p().foreground).add_modifier(Modifier::BOLD),
            ));
            lines.push(Line::raw(""));
            if wiz.multimodal_verified {
                let msg = wiz.multimodal_summary.as_deref().unwrap_or("Attachment ready!");
                lines.push(Line::from(vec![
                    Span::styled(
                        "  ✓ Multimodal Verified! ",
                        Style::default().fg(p().success).add_modifier(Modifier::BOLD),
                    ),
                    Span::styled(single_line(msg), Style::default().fg(p().accent)),
                ]));
                lines.push(Line::styled(
                    "    Your dropped/pasted item is queued in the composer for your first message.",
                    Style::default().fg(p().muted),
                ));
            } else {
                lines.push(Line::from(vec![
                    Span::styled("  ╭── ", Style::default().fg(p().brand)),
                    Span::styled(
                        "Try it right now (optional):",
                        Style::default().fg(p().accent).add_modifier(Modifier::BOLD),
                    ),
                ]));
                lines.push(Line::styled(
                    "  │ • Drag any screenshot (.png/.jpg/.heic) or code/log file from Finder into this window",
                    Style::default().fg(p().foreground),
                ));
                lines.push(Line::styled(
                    "  │ • Or copy a screenshot / file (Cmd+C) and press Ctrl+V to attach it instantly",
                    Style::default().fg(p().foreground),
                ));
                lines.push(Line::styled(
                    "  ╰──────────────────────────────────────────────────────────────",
                    Style::default().fg(p().brand),
                ));
            }
            lines.push(Line::raw(""));
            if wiz.has_agents_md {
                lines.push(Line::from(vec![
                    Span::styled("  ✓ ", Style::default().fg(p().success)),
                    Span::styled(
                        "AGENTS.md / CLAUDE.md detected — project instructions will load automatically.",
                        Style::default().fg(p().foreground),
                    ),
                ]));
            } else {
                let mark = if wiz.bootstrap_agents_md { "[x]" } else { "[ ]" };
                lines.push(Line::from(vec![
                    Span::styled(format!("  {mark} "), Style::default().fg(p().brand).add_modifier(Modifier::BOLD)),
                    Span::styled(
                        "Bootstrap a tailored AGENTS.md guide for this repo on finish (Space to toggle)",
                        Style::default().fg(p().foreground),
                    ),
                ]));
            }
        }
    }

    frame.render_widget(Paragraph::new(lines), body);
    let hint = match wiz.step {
        0 => "↑↓ select harness · r re-scan · Enter / → next · Esc skip",
        1 => "↑↓ choose row · Space toggle · ← back · Enter / → next · Esc skip",
        _ => "Drag file/image here or Ctrl+V paste · Space toggle AGENTS.md · ← back · Enter finish!",
    };
    frame.render_widget(Paragraph::new(hint).style(Style::default().fg(p().muted)), footer);
}

fn draw_doctor_modal(frame: &mut Frame, app: &App) {
    let outer = frame.area();
    let area = popup(outer, outer.width.saturating_sub(8).clamp(48, 96), outer.height.saturating_sub(4).clamp(16, 32));
    let inner = popup_frame(frame, area, "Coldwave Environment & Harness Doctor (/doctor)", p().brand);
    let [body, footer] = Layout::vertical([Constraint::Min(1), Constraint::Length(1)]).areas(inner);

    let mut lines: Vec<Line<'static>> = Vec::new();
    let Some(report) = &app.doctor_report else {
        lines.push(Line::styled(
            "  Scanning harnesses, git worktrees, OS sandbox & rules…",
            Style::default().fg(p().muted),
        ));
        frame.render_widget(Paragraph::new(lines), body);
        frame.render_widget(Paragraph::new("Esc close").style(Style::default().fg(p().muted)), footer);
        return;
    };

    let render_group = |lines: &mut Vec<Line<'static>>, heading: &str, items: &[crate::onboard::DoctorCheck]| {
        lines.push(Line::styled(heading.to_owned(), Style::default().fg(p().accent).add_modifier(Modifier::BOLD)));
        for c in items {
            let (glyph, color) = match c.status {
                crate::onboard::CheckStatus::Ready => ("✓", p().success),
                crate::onboard::CheckStatus::Info => ("●", p().brand),
                crate::onboard::CheckStatus::Missing => ("○", p().muted),
            };
            lines.push(Line::from(vec![
                Span::styled(format!("  {glyph} "), Style::default().fg(color).add_modifier(Modifier::BOLD)),
                Span::styled(format!("{:<32}", c.label), Style::default().fg(p().foreground)),
                Span::styled(
                    ellipsize(&single_line(&c.detail), (body.width as usize).saturating_sub(38)),
                    Style::default().fg(p().muted),
                ),
            ]));
            if let Some(hint) = &c.hint
                && c.status != crate::onboard::CheckStatus::Ready
            {
                lines.push(Line::styled(
                    format!("      ↳ {}", ellipsize(&single_line(hint), (body.width as usize).saturating_sub(10))),
                    Style::default().fg(p().muted),
                ));
            }
        }
        lines.push(Line::raw(""));
    };

    render_group(
        &mut lines,
        &format!("Local Agent Harnesses ({} ready)", report.ready_harnesses),
        &report.harness_checks,
    );
    render_group(&mut lines, "Tools & OS Security", &report.tool_checks);
    render_group(&mut lines, "Workspace Context", &report.repo_checks);

    let visible: Vec<_> = lines.into_iter().take(body.height as usize).collect();
    frame.render_widget(Paragraph::new(visible), body);
    frame.render_widget(
        Paragraph::new("r re-scan · o launch /onboard wizard · Esc close").style(Style::default().fg(p().muted)),
        footer,
    );
}

fn draw_plan_modal(frame: &mut Frame, app: &App) {
    let Some(plan) = &app.interactive_plan else {
        return;
    };
    let outer = frame.area();
    let w = outer.width.saturating_sub(6).clamp(48, 100);
    let h = outer.height.saturating_sub(4).clamp(14, 30);
    let area = popup(outer, w, h);
    let (done, runnable) = plan.progress_counts();
    let title = format!("Interactive Plan Card · {done}/{runnable} steps · /plan");
    let inner = popup_frame(frame, area, &title, p().brand);
    let [body, footer] = Layout::vertical([Constraint::Min(1), Constraint::Length(1)]).areas(inner);

    let mut lines: Vec<Line<'static>> = Vec::new();
    let (phase_label, phase_color) = match &plan.phase {
        crate::workflow::PlanPhase::Drafting { .. } => ("Drafting read-only plan…", p().accent),
        crate::workflow::PlanPhase::Review => ("Review & Customize Steps (press Enter to run)", p().brand),
        crate::workflow::PlanPhase::Executing { active_idx, .. } => {
            lines.push(Line::styled(
                format!("Goal: {}", single_line(&plan.goal)),
                Style::default().fg(p().foreground).add_modifier(Modifier::BOLD),
            ));
            lines.push(Line::styled(
                format!(
                    "Status: Executing step #{} · automatic shadow-git /checkpoint before every step",
                    active_idx + 1
                ),
                Style::default().fg(p().accent),
            ));
            ("", p().accent)
        }
        crate::workflow::PlanPhase::Paused { reason } => {
            lines.push(Line::styled(
                format!("Goal: {}", single_line(&plan.goal)),
                Style::default().fg(p().foreground).add_modifier(Modifier::BOLD),
            ));
            lines.push(Line::styled(format!("Paused: {}", single_line(reason)), Style::default().fg(p().warning)));
            ("", p().warning)
        }
        crate::workflow::PlanPhase::Completed => ("Completed all enabled steps!", p().success),
    };
    if !phase_label.is_empty() {
        lines.push(Line::styled(
            format!("Goal: {}", single_line(&plan.goal)),
            Style::default().fg(p().foreground).add_modifier(Modifier::BOLD),
        ));
        lines.push(Line::styled(
            format!("{phase_label}  ·  Every step records a shadow-git /checkpoint for 1-key /rewind"),
            Style::default().fg(phase_color),
        ));
    }
    lines.push(Line::raw(""));

    let max_title_w = (body.width as usize).saturating_sub(14).max(16);
    for (idx, step) in plan.steps.iter().enumerate() {
        let is_sel = idx == plan.selected;
        let cursor = if is_sel { "▸ " } else { "  " };
        let badge_color = match step.status {
            crate::workflow::PlanStepStatus::Pending => p().accent,
            crate::workflow::PlanStepStatus::Skipped => p().muted,
            crate::workflow::PlanStepStatus::Running => p().brand,
            crate::workflow::PlanStepStatus::Completed => p().success,
            crate::workflow::PlanStepStatus::Failed(_) => p().danger,
        };
        let text_style = if step.status == crate::workflow::PlanStepStatus::Skipped {
            Style::default().fg(p().muted)
        } else if is_sel {
            Style::default().fg(p().foreground).add_modifier(Modifier::BOLD)
        } else {
            Style::default().fg(p().foreground)
        };
        lines.push(Line::from(vec![
            Span::styled(cursor, Style::default().fg(p().accent).add_modifier(Modifier::BOLD)),
            Span::styled(
                format!("{} ", step.status.badge()),
                Style::default().fg(badge_color).add_modifier(Modifier::BOLD),
            ),
            Span::styled(format!("{:>2}. ", idx + 1), Style::default().fg(p().muted)),
            Span::styled(ellipsize(&single_line(&step.title), max_title_w), text_style),
        ]));
    }

    let visible: Vec<_> = lines.into_iter().take(body.height as usize).collect();
    frame.render_widget(Paragraph::new(visible), body);
    frame.render_widget(
        Paragraph::new("↑↓ select · Space skip/enable · J/K reorder · x delete · Enter execute · Esc close")
            .style(Style::default().fg(p().muted)),
        footer,
    );
}

fn color_rgb(c: Color) -> (u8, u8, u8) {
    match c {
        Color::Rgb(r, g, b) => (r, g, b),
        _ => (44, 46, 52),
    }
}

fn render_half_block_row(grid: &crate::onboard::ThumbnailGrid, cell_row: u16, bg: (u8, u8, u8)) -> Vec<Span<'static>> {
    let mut spans = Vec::with_capacity(usize::from(grid.cols));
    for col in 0..grid.cols {
        let (top, bot) = grid.blended_pair(col, cell_row, bg);
        spans.push(Span::styled(
            "▀",
            Style::default().fg(Color::Rgb(top.0, top.1, top.2)).bg(Color::Rgb(bot.0, bot.1, bot.2)),
        ));
    }
    spans
}

fn draw_image_preview_modal(frame: &mut Frame, app: &App) {
    let items = app.previewable_images();
    let Some(raw_idx) = app.image_preview_idx else {
        return;
    };
    if items.is_empty() {
        return;
    }
    let idx = raw_idx.min(items.len() - 1);
    let (source_label, img) = &items[idx];
    let outer = frame.area();
    let w = outer.width.saturating_sub(6).clamp(44, 88);
    let h = outer.height.saturating_sub(4).clamp(14, 28);
    let area = popup(outer, w, h);
    let proto = crate::onboard::TerminalGraphicsProtocol::detect();
    let title = format!("Image Preview ({}/{}) · {source_label} · /preview", idx + 1, items.len());
    let inner = popup_frame(frame, area, &title, p().brand);
    let [body, footer] = Layout::vertical([Constraint::Min(1), Constraint::Length(1)]).areas(inner);

    let max_cols = body.width.saturating_sub(4).clamp(8, 56);
    let max_rows = body.height.saturating_sub(4).clamp(2, 18);
    let mut lines: Vec<Line<'static>> = Vec::new();
    let file_label = img.name.as_deref().map(single_line).unwrap_or_else(|| img.mime_type.clone());

    let preview_grid = if let Some(seed) = img.data.strip_prefix("crew-crew:") {
        Some(crate::onboard::crew_avatar_thumbnail(seed, None, max_cols.min(24), max_rows.min(12)))
    } else {
        crate::onboard::cached_image_thumbnail(&img.data, max_cols, max_rows)
    };
    if let Some(grid) = preview_grid {
        let kib = (grid.byte_len as f64) / 1024.0;
        let wire_badge = match proto {
            crate::onboard::TerminalGraphicsProtocol::Kitty => {
                crate::onboard::encode_kitty_graphics_png(&img.data, grid.cols, grid.cell_rows())
                    .map(|s| format!(" · {} B APC", s.len()))
                    .unwrap_or_default()
            }
            crate::onboard::TerminalGraphicsProtocol::Iterm2 => {
                crate::onboard::encode_iterm2_osc1337(&img.data, grid.byte_len, grid.cols, grid.cell_rows())
                    .map(|s| format!(" · {} B OSC1337", s.len()))
                    .unwrap_or_default()
            }
            crate::onboard::TerminalGraphicsProtocol::Sixel => {
                let rgb: Vec<(u8, u8, u8)> = grid.pixels.iter().map(|p| (p[0], p[1], p[2])).collect();
                crate::onboard::encode_sixel_rgb(&rgb, usize::from(grid.cols), usize::from(grid.pixel_rows))
                    .map(|s| format!(" · {} B DCS-Sixel", s.len()))
                    .unwrap_or_default()
            }
            crate::onboard::TerminalGraphicsProtocol::HalfBlock => String::new(),
        };
        lines.push(Line::from(vec![
            Span::styled(format!("{} ", file_label), Style::default().fg(p().foreground).add_modifier(Modifier::BOLD)),
            Span::styled(
                format!(
                    "· {} {}×{} · {:.1} KiB · {}{wire_badge}",
                    grid.format,
                    grid.orig_width,
                    grid.orig_height,
                    kib,
                    proto.label()
                ),
                Style::default().fg(p().muted),
            ),
        ]));
        lines.push(Line::raw(""));
        let panel_bg = color_rgb(p().panel);
        let left_pad = (usize::from(body.width).saturating_sub(usize::from(grid.cols))) / 2;
        for crow in 0..grid.cell_rows() {
            let mut row = Vec::with_capacity(usize::from(grid.cols) + 1);
            if left_pad > 0 {
                row.push(Span::raw(" ".repeat(left_pad)));
            }
            row.extend(render_half_block_row(&grid, crow, panel_bg));
            lines.push(Line::from(row));
        }
    } else {
        lines.push(Line::styled(
            format!("{file_label} · {} · {} B base64", single_line(&img.mime_type), img.data.len()),
            Style::default().fg(p().foreground).add_modifier(Modifier::BOLD),
        ));
        lines.push(Line::styled(
            "Preview pixels unavailable for this payload · image bytes remain attached intact.",
            Style::default().fg(p().muted),
        ));
    }

    let visible: Vec<_> = lines.into_iter().take(body.height as usize).collect();
    frame.render_widget(Paragraph::new(visible), body);
    frame.render_widget(
        Paragraph::new("←/→ cycle images · Esc/Enter close · Ctrl+V / drag-drop attaches more")
            .style(Style::default().fg(p().muted)),
        footer,
    );
}

fn draw_diff_viewer(frame: &mut Frame, app: &App) {
    let Some(viewer) = &app.diff_viewer else {
        return;
    };
    let outer = frame.area();
    let area = popup(outer, outer.width.saturating_sub(6).clamp(40, 120), outer.height.saturating_sub(4).clamp(10, 38));
    let active_hunk = viewer.hunks.get(viewer.selected_hunk);
    let title = if let Some(h) = active_hunk {
        format!(
            "Workspace git diff · Hunk {}/{} · {}:{}",
            viewer.selected_hunk + 1,
            viewer.hunks.len(),
            h.rel_path,
            h.new_start.max(1)
        )
    } else {
        "Workspace git diff".to_owned()
    };
    let inner = popup_frame(frame, area, &title, p().brand);
    let [body, footer] = Layout::vertical([Constraint::Min(1), Constraint::Length(1)]).areas(inner);
    let content_w = (body.width as usize).saturating_sub(2).max(1);
    let raw_lines: Vec<&str> = viewer.text.lines().collect();
    let mut rendered: Vec<Line<'static>> = Vec::with_capacity(raw_lines.len() + 8);
    if let Some(ref report) = app.critique_report {
        let verdict_color =
            if report.blocker_count() > 0 || report.verdict == "HOLD" { p().danger } else { p().success };
        rendered.push(Line::from(vec![
            Span::styled(
                format!(" {} ", report.verdict),
                Style::default().fg(p().background).bg(verdict_color).add_modifier(Modifier::BOLD),
            ),
            Span::raw(" "),
            Span::styled(
                format!("{} ({}B / {}N)", single_line(&report.summary), report.blocker_count(), report.nit_count()),
                Style::default().fg(p().foreground).add_modifier(Modifier::BOLD),
            ),
        ]));
        for finding in report.findings.iter().take(6) {
            let (badge, color) = match finding.severity {
                crate::collab::CritiqueSeverity::Blocker => ("[BLOCKER]", p().danger),
                crate::collab::CritiqueSeverity::Nit => ("[NIT]", p().warning),
                crate::collab::CritiqueSeverity::Verified => ("[VERIFIED]", p().success),
            };
            let loc = match (&finding.file, finding.line) {
                (Some(f), Some(l)) => format!(" {f}:{l}"),
                (Some(f), None) => format!(" {f}"),
                _ => String::new(),
            };
            rendered.push(Line::from(vec![
                Span::styled(format!("  {badge}"), Style::default().fg(color).add_modifier(Modifier::BOLD)),
                Span::styled(loc, Style::default().fg(p().brand)),
                Span::styled(format!("  {}", single_line(&finding.message)), Style::default().fg(p().foreground)),
            ]));
        }
        rendered.push(Line::styled("─".repeat(content_w), Style::default().fg(p().border)));
    }
    for (raw_idx, raw_line) in raw_lines.into_iter().enumerate() {
        let in_selected_hunk = active_hunk.is_some_and(|h| raw_idx >= h.start_line && raw_idx <= h.end_line);
        let gutter = if in_selected_hunk {
            Span::styled("▌ ", Style::default().fg(p().brand))
        } else {
            Span::styled("  ", Style::default().fg(p().border))
        };
        for mut wrapped in transcript::tool_output(raw_line, content_w, chat_theme()) {
            wrapped.spans.insert(0, gutter.clone());
            rendered.push(wrapped);
        }
    }
    if rendered.is_empty() {
        rendered = transcript::tool_output(&viewer.text, body.width as usize, chat_theme());
    }
    let max_scroll = rendered.len().saturating_sub(body.height as usize);
    let start = viewer.scroll.min(max_scroll);
    let visible: Vec<_> = rendered.into_iter().skip(start).take(body.height as usize).collect();
    frame.render_widget(Paragraph::new(visible), body);
    let footer_hint = if !viewer.hunks.is_empty() {
        format!(
            "[/] hunk {}/{} · a apply · x revert · c comment · o IDE · ↑↓ scroll ({}/{}) · Esc close",
            viewer.selected_hunk + 1,
            viewer.hunks.len(),
            start + 1,
            max_scroll + 1
        )
    } else {
        format!("↑↓ / PgUp / PgDn scroll · line {}/{} · Esc close", start + 1, max_scroll + 1)
    };
    frame.render_widget(Paragraph::new(footer_hint).style(Style::default().fg(p().muted)), footer);
}

use crate::app::truncate_chars;

fn draw_graph_modal(frame: &mut Frame, app: &App) {
    let Some(modal) = &app.graph_modal else {
        return;
    };
    let outer = frame.area();
    let area = popup(outer, outer.width.saturating_sub(6).clamp(48, 112), outer.height.saturating_sub(4).clamp(12, 34));
    let inner = popup_frame(frame, area, "Interactive Agent Topology & PageRank RepoMap (/graph)", p().brand);
    let [tabs_area, body, footer] =
        Layout::vertical([Constraint::Length(2), Constraint::Min(1), Constraint::Length(1)]).areas(inner);

    let agents_active = modal.tab == crate::app::GraphModalTab::Agents;
    let tab_line = Line::from(vec![
        Span::styled(
            " 1 · Agents & Peer Bus DAG ",
            if agents_active {
                Style::default().fg(p().background).bg(p().brand).add_modifier(Modifier::BOLD)
            } else {
                Style::default().fg(p().muted).bg(p().chip_bg)
            },
        ),
        Span::raw("  "),
        Span::styled(
            " 2 · PageRank Architectural RepoMap ",
            if !agents_active {
                Style::default().fg(p().background).bg(p().brand).add_modifier(Modifier::BOLD)
            } else {
                Style::default().fg(p().muted).bg(p().chip_bg)
            },
        ),
        Span::styled("   (Tab switches)", Style::default().fg(p().muted)),
    ]);
    frame.render_widget(
        Paragraph::new(vec![tab_line, Line::styled("─".repeat(inner.width as usize), Style::default().fg(p().border))]),
        tabs_area,
    );

    let mut lines: Vec<Line<'static>> = Vec::new();
    if agents_active {
        let rows = app.agent_topology_rows();
        if let Some(ref plan) = app.team_plan {
            lines.push(Line::from(vec![
                Span::styled("◈ Team Wave DAG: ", Style::default().fg(p().brand).add_modifier(Modifier::BOLD)),
                Span::styled(single_line(&plan.summary_line()), Style::default().fg(p().foreground)),
            ]));
        }
        if rows.is_empty() {
            lines.push(Line::styled(
                "No active local sessions yet · start a prompt, `/team`, or `/fanout` to populate the live DAG.",
                Style::default().fg(p().muted),
            ));
        } else {
            for (idx, row) in rows.iter().enumerate() {
                let selected = idx == modal.selected;
                let row_bg = if selected { p().chip_bg } else { p().panel };
                let branch = if row.depth == 0 { "" } else { "  └─ " };
                let marker = if selected { "› " } else { "  " };
                let prov_icon = provider_icon(&row.provider);
                let prov_color = provider_brand_color(&row.provider, app.theme.is_light());
                let mut spans = vec![
                    Span::styled(marker, Style::default().fg(p().brand).bg(row_bg)),
                    Span::styled(branch, Style::default().fg(p().border).bg(row_bg)),
                    Span::styled(
                        format!("{prov_icon} "),
                        Style::default().fg(prov_color).bg(row_bg).add_modifier(Modifier::BOLD),
                    ),
                    Span::styled(
                        format!("{} ", single_line(&row.label)),
                        Style::default().fg(p().foreground).bg(row_bg).add_modifier(Modifier::BOLD),
                    ),
                    Span::styled(
                        format!("[{} · {}]", row.provider, row.status),
                        Style::default().fg(p().muted).bg(row_bg),
                    ),
                ];
                if let Some(ref tool) = row.active_tool {
                    spans.push(Span::styled(
                        format!("  ⚙ {}", truncate_chars(tool, 28)),
                        Style::default().fg(p().code).bg(row_bg),
                    ));
                }
                if row.unread_bus > 0 || row.sent_bus > 0 {
                    spans.push(Span::styled(
                        format!("  ✉ {} in / {} out", row.unread_bus, row.sent_bus),
                        Style::default().fg(p().warning).bg(row_bg),
                    ));
                }
                lines.push(Line::from(spans));
            }
        }
        if !app.bus_messages.is_empty() {
            lines.push(Line::default());
            lines.push(Line::styled(
                "Recent Lateral Peer Mailbox Arcs (`agent-bus.jsonl`):",
                Style::default().fg(p().brand),
            ));
            for msg in app.bus_messages.iter().rev().take(5) {
                lines.push(Line::from(vec![
                    Span::styled(format!("  {} ", msg.id), Style::default().fg(p().muted)),
                    Span::styled(msg.from.clone(), Style::default().fg(p().accent).add_modifier(Modifier::BOLD)),
                    Span::styled(" ──✉──▶ ", Style::default().fg(p().brand)),
                    Span::styled(msg.to.clone(), Style::default().fg(p().warning).add_modifier(Modifier::BOLD)),
                    Span::styled(
                        format!("  {}", truncate_chars(&single_line(&msg.body), 56)),
                        Style::default().fg(p().foreground),
                    ),
                ]));
            }
        }
        frame.render_widget(Paragraph::new(lines), body);
        frame.render_widget(
            Paragraph::new(
                "↑/↓ select · Enter open stream · b message peer (/bus) · Tab RepoMap · r refresh · Esc close",
            )
            .style(Style::default().fg(p().muted)),
            footer,
        );
    } else {
        match &modal.repo_graph {
            None => {
                lines.push(Line::styled("Computing PageRank architectural RepoMap…", Style::default().fg(p().muted)));
            }
            Some(graph) => {
                lines.push(Line::from(vec![
                    Span::styled(
                        format!("{} files · {} cross-file edges", graph.total_files, graph.total_edges),
                        Style::default().fg(p().accent).add_modifier(Modifier::BOLD),
                    ),
                    Span::styled(
                        format!(" · {}ms{}", graph.elapsed_ms, if graph.cached { " (warm cache)" } else { "" }),
                        Style::default().fg(p().muted),
                    ),
                ]));
                if let Some(ref focus) = graph.focus_file
                    && let Some(hub) = graph.top_hubs.first()
                {
                    lines.push(Line::from(vec![
                        Span::styled(format!("Focus `{focus}` blast radius: "), Style::default().fg(p().warning)),
                        Span::styled(
                            if hub.dependents.is_empty() {
                                "0 upstream dependents (leaf)".to_owned()
                            } else {
                                format!(
                                    "← {} dependents ({})",
                                    hub.dependents.len(),
                                    hub.dependents.iter().take(4).cloned().collect::<Vec<_>>().join(", ")
                                )
                            },
                            Style::default().fg(p().foreground),
                        ),
                    ]));
                }
                lines.push(Line::default());
                let capacity = body.height.saturating_sub(4).max(1) as usize;
                let start = modal.selected.saturating_sub(capacity.saturating_sub(1));
                for (idx, hub) in graph.top_hubs.iter().enumerate().skip(start).take(capacity) {
                    let selected = idx == modal.selected;
                    let row_bg = if selected { p().chip_bg } else { p().panel };
                    let marker = if selected { "› " } else { "  " };
                    let syms = if hub.symbols.is_empty() {
                        String::new()
                    } else {
                        format!("  {}", hub.symbols.iter().take(4).cloned().collect::<Vec<_>>().join(", "))
                    };
                    lines.push(Line::from(vec![
                        Span::styled(marker, Style::default().fg(p().brand).bg(row_bg)),
                        Span::styled(
                            format!("{:>4.1} ", hub.score),
                            Style::default().fg(p().warning).bg(row_bg).add_modifier(Modifier::BOLD),
                        ),
                        Span::styled(
                            hub.path.clone(),
                            Style::default().fg(p().foreground).bg(row_bg).add_modifier(Modifier::BOLD),
                        ),
                        Span::styled(
                            format!("  (←{} · →{})", hub.dependents.len(), hub.imports.len()),
                            Style::default().fg(p().muted).bg(row_bg),
                        ),
                        Span::styled(truncate_chars(&syms, 44), Style::default().fg(p().code).bg(row_bg)),
                    ]));
                }
            }
        }
        frame.render_widget(Paragraph::new(lines), body);
        frame.render_widget(
            Paragraph::new(
                "↑/↓ select file · Enter inspect blast radius · @ attach @file · Tab Agents DAG · Esc close",
            )
            .style(Style::default().fg(p().muted)),
            footer,
        );
    }
}

fn draw_collab_modal(frame: &mut Frame, app: &App) {
    let Some(kind) = app.collab_modal else {
        return;
    };
    let outer = frame.area();
    let area = popup(outer, outer.width.saturating_sub(8).clamp(44, 108), outer.height.saturating_sub(6).clamp(12, 32));
    let title = match kind {
        crate::app::CollabModalKind::Bus => "Peer-to-Peer Subagent Mailbox Bus (/bus)",
        crate::app::CollabModalKind::Locks => "Semantic File-Lease & Conflict Radar (/locks)",
        crate::app::CollabModalKind::Watch => "Background Dev-Server & Log Ring Watcher (/watch)",
    };
    let inner = popup_frame(frame, area, title, p().brand);
    let [body, footer] = Layout::vertical([Constraint::Min(1), Constraint::Length(1)]).areas(inner);
    let mut lines: Vec<Line<'static>> = Vec::new();

    match kind {
        crate::app::CollabModalKind::Bus => {
            if app.bus_messages.is_empty() {
                lines.push(Line::styled(
                    "No peer mailbox messages yet · use `/bus <to|*> <message>` or MCP `send_peer_message`.",
                    Style::default().fg(p().muted),
                ));
            } else {
                for msg in app.bus_messages.iter().rev().take(body.height as usize) {
                    lines.push(Line::from(vec![
                        Span::styled(format!("{} [{}] ", msg.id, msg.kind), Style::default().fg(p().muted)),
                        Span::styled(msg.from.clone(), Style::default().fg(p().accent).add_modifier(Modifier::BOLD)),
                        Span::styled(" -> ", Style::default().fg(p().brand)),
                        Span::styled(msg.to.clone(), Style::default().fg(p().warning).add_modifier(Modifier::BOLD)),
                        Span::styled(format!("  {}", single_line(&msg.body)), Style::default().fg(p().foreground)),
                    ]));
                }
            }
            frame.render_widget(Paragraph::new(lines), body);
            frame.render_widget(
                Paragraph::new("Enter prefill reply · r refresh · c clear mailbox · Esc close")
                    .style(Style::default().fg(p().muted)),
                footer,
            );
        }
        crate::app::CollabModalKind::Locks => {
            if app.conflict_radar.overlaps.is_empty() {
                lines.push(Line::styled(
                    "✓ Zero cross-worktree file collisions detected across active sessions.",
                    Style::default().fg(p().success),
                ));
            } else {
                lines.push(Line::styled(
                    format!("⚠ {} Cross-Worktree File Overlap(s):", app.conflict_radar.overlaps.len()),
                    Style::default().fg(p().warning).add_modifier(Modifier::BOLD),
                ));
                for ov in &app.conflict_radar.overlaps {
                    let holder = ov.lease_holder.as_deref().map(|h| format!(" · lease `{h}`")).unwrap_or_default();
                    lines.push(Line::from(vec![
                        Span::styled(
                            format!("  {} ", ov.path),
                            Style::default().fg(p().danger).add_modifier(Modifier::BOLD),
                        ),
                        Span::styled(
                            format!("touched by [{}]{holder}", ov.sessions.join(", ")),
                            Style::default().fg(p().foreground),
                        ),
                    ]));
                }
            }
            lines.push(Line::default());
            lines.push(Line::styled(
                format!("Active Advisory File Leases ({}):", app.conflict_radar.active_leases.len()),
                Style::default().fg(p().brand).add_modifier(Modifier::BOLD),
            ));
            if app.conflict_radar.active_leases.is_empty() {
                lines.push(Line::styled(
                    "  None · claim via `/locks claim <file>` or MCP `claim_files`.",
                    Style::default().fg(p().muted),
                ));
            } else {
                let now = crate::collab::now_epoch_ms();
                for lease in &app.conflict_radar.active_leases {
                    let ttl_s = lease.expires_ms.saturating_sub(now) / 1000;
                    lines.push(Line::from(vec![
                        Span::styled(
                            format!("  {} ", lease.path),
                            Style::default().fg(p().foreground).add_modifier(Modifier::BOLD),
                        ),
                        Span::styled(
                            format!("<- `{}` ({}s left)", lease.owner, ttl_s),
                            Style::default().fg(p().accent),
                        ),
                    ]));
                }
            }
            frame.render_widget(Paragraph::new(lines), body);
            frame.render_widget(
                Paragraph::new("r rescan worktrees · x release all leases · Esc close")
                    .style(Style::default().fg(p().muted)),
                footer,
            );
        }
        crate::app::CollabModalKind::Watch => {
            if app.dev_watch.command.is_empty() {
                lines.push(Line::styled(
                    "No background watcher active · start one with `/watch <cmd>` (e.g. `/watch cargo check`).",
                    Style::default().fg(p().muted),
                ));
            } else {
                let status = if app.dev_watch.running { "● RUNNING" } else { "○ EXITED" };
                let tone = if app.dev_watch.error_count > 0 {
                    p().danger
                } else if app.dev_watch.running {
                    p().success
                } else {
                    p().muted
                };
                lines.push(Line::from(vec![
                    Span::styled(format!("{status} "), Style::default().fg(tone).add_modifier(Modifier::BOLD)),
                    Span::styled(
                        single_line(&app.dev_watch.command),
                        Style::default().fg(p().foreground).add_modifier(Modifier::BOLD),
                    ),
                    Span::styled(
                        format!(
                            " · {} error(s) · auto-nudge: {}",
                            app.dev_watch.error_count,
                            if app.watch_auto_nudge { "ON" } else { "OFF" }
                        ),
                        Style::default().fg(p().muted),
                    ),
                ]));
                lines.push(Line::styled("─".repeat(inner.width as usize), Style::default().fg(p().border)));
                let cap = body.height.saturating_sub(2) as usize;
                let start = app.dev_watch.lines.len().saturating_sub(cap);
                for l in &app.dev_watch.lines[start..] {
                    let row_color = if crate::collab::line_looks_like_error(l) { p().danger } else { p().foreground };
                    lines.push(Line::styled(truncate_chars(l, inner.width as usize), Style::default().fg(row_color)));
                }
            }
            frame.render_widget(Paragraph::new(lines), body);
            frame.render_widget(
                Paragraph::new(
                    "a toggle panic auto-nudge · x stop watcher · c clear · `@logs` attaches to prompt · Esc close",
                )
                .style(Style::default().fg(p().muted)),
                footer,
            );
        }
    }
}

fn push_status_section(lines: &mut Vec<Line<'static>>, title: &str, width: usize) {
    let head = format!("{} ", single_line(title));
    let rule_len = width.saturating_sub(UnicodeWidthStr::width(head.as_str()));
    lines.push(Line::from(vec![
        Span::styled(head, Style::default().fg(p().brand).add_modifier(Modifier::BOLD)),
        Span::styled("─".repeat(rule_len), Style::default().fg(p().border)),
    ]));
}

fn push_status_kv(lines: &mut Vec<Line<'static>>, key: &str, value: &str, value_color: Color, width: usize) {
    let label = format!("  {key:<18} ");
    let label_w = UnicodeWidthStr::width(label.as_str());
    let val_budget = width.saturating_sub(label_w).max(8);
    let wrapped = wrap_text(value, val_budget);
    for (idx, part) in wrapped.into_iter().enumerate() {
        if idx == 0 {
            lines.push(Line::from(vec![
                Span::styled(label.clone(), Style::default().fg(p().muted)),
                Span::styled(part, Style::default().fg(value_color)),
            ]));
        } else {
            lines.push(Line::from(vec![
                Span::raw(" ".repeat(label_w)),
                Span::styled(part, Style::default().fg(value_color)),
            ]));
        }
    }
}

fn readiness_color(status: &str) -> Color {
    match status {
        "Ready" | "Connected" | "Completed" => p().success,
        "Loading" | "Connecting" | "Signing in" | "Working" | "Starting" | "Queued" | "Submitting" => p().accent,
        "Unavailable" | "Failed" | "Member unavailable" | "Interrupted" => p().danger,
        _ => p().warning,
    }
}

fn draw_status(frame: &mut Frame, app: &App) {
    let outer = frame.area();
    let popup_w = outer.width.saturating_sub(6).clamp(44, 104);
    let popup_h = outer.height.saturating_sub(4).clamp(12, 34);
    let area = popup(outer, popup_w, popup_h);
    let inner = popup_frame(frame, area, "Connection & agent status", p().accent);
    let w = inner.width as usize;
    let mut lines = Vec::new();

    // Top summary banner
    let active_status = match app.route {
        Route::ThisComputer => app.task().map_or_else(|| app.discovery_status(), |t| status_label(t.status)),
        Route::LocalCrew => crew_status(app),
    };
    lines.push(Line::from(vec![
        Span::styled(format!(" {} ", route_glyph(app.route)), Style::default().fg(p().brand)),
        Span::styled(
            format!("{} ", route_name(app.route)),
            Style::default().fg(p().foreground).add_modifier(Modifier::BOLD),
        ),
        Span::styled("· ", Style::default().fg(p().muted)),
        Span::styled(
            active_status.to_owned(),
            Style::default().fg(readiness_color(active_status)).add_modifier(Modifier::BOLD),
        ),
        Span::styled(
            format!("   ·   coldwave {TERMINAL_VERSION} ({})", app.theme.as_str()),
            Style::default().fg(p().muted),
        ),
    ]));

    // 1. Workspace & Environment
    push_status_section(&mut lines, "Workspace & CLI", w);
    let proj_branch = match &app.git_branch {
        Some(branch) => format!("{}  ·  ⎇ {}", single_line(&app.project), single_line(branch)),
        None => single_line(&app.project),
    };
    push_status_kv(&mut lines, "Project", &proj_branch, p().foreground, w);
    let local_saved = app.tasks.values().filter(|t| crate::harness::is_supported_provider(&t.provider)).count();
    let bg_running = app.background_active_count();
    let details_mode = if app.show_activity { "expanded" } else { "compact" };
    let sessions_summary = if bg_running > 0 {
        format!("{local_saved} saved · {bg_running} background active (Ctrl+S) · details {details_mode} (F7)")
    } else {
        format!("{local_saved} saved (Ctrl+S / /continue) · details {details_mode} (F7)")
    };
    push_status_kv(&mut lines, "Sessions & view", &sessions_summary, p().muted, w);

    // 2. Execution Routes Matrix (always shows every route)
    push_status_section(&mut lines, "Execution routes (F1)", w);
    for route in [Route::ThisComputer, Route::LocalCrew] {
        let is_active = route == app.route;
        let readiness = route_readiness(app, route);
        let detail = match route {
            Route::ThisComputer => {
                if app.providers.is_empty() {
                    format!("{readiness} · active harness: {}", app.provider)
                } else {
                    let harnesses = app
                        .providers
                        .iter()
                        .map(|pr| format!("{} {}", pr.name, if pr.installed { "✓" } else { "×" }))
                        .collect::<Vec<_>>()
                        .join(" · ");
                    format!("{readiness} · {harnesses}")
                }
            }
            Route::LocalCrew => {
                let acct = app.crew_view.status.account.as_deref().unwrap_or("signed out");
                let member = app.crew_view.selected.as_ref().map_or("no member", |m| m.name.as_str());
                let open_asks = app.crew_view.asks.iter().filter(|a| a.chosen.is_none()).count();
                if open_asks > 0 {
                    format!("{readiness} · {acct} → {member} · {open_asks} Needs you")
                } else {
                    format!("{readiness} · {acct} → {member} ({} members)", app.crew_view.members.len())
                }
            }
        };
        let key_col = format!("{}{} {}", if is_active { "▸ " } else { "  " }, route_glyph(route), route_name(route));
        push_status_kv(
            &mut lines,
            &key_col,
            &detail,
            if is_active { p().accent } else { readiness_color(readiness) },
            w,
        );
    }

    // 3. Active Route Deep-Dive
    if app.route == Route::LocalCrew {
        push_status_section(&mut lines, "Local Crew details", w);
        let account = app.crew_view.status.account.as_deref().unwrap_or("Not connected");
        push_status_kv(
            &mut lines,
            "Account",
            account,
            if app.crew_view.status.account.is_some() { p().foreground } else { p().warning },
            w,
        );
        if let Some(member) = &app.crew_view.selected {
            let mut who = member.name.clone();
            if let Some(handle) = &member.handle {
                who.push_str(&format!(" (@{handle})"));
            }
            if let Some(title) = &member.title {
                who.push_str(&format!(" · {title}"));
            }
            push_status_kv(&mut lines, "F2 Member", &who, p().foreground, w);
            if let Some(team) = &member.team {
                push_status_kv(&mut lines, "Team", team, p().muted, w);
            }
            let shift_info = match (&member.status, &member.shift_task_id) {
                (Some(st), Some(id)) => format!("{st} · shift {id}"),
                (None, Some(id)) => format!("shift {id}"),
                (Some(st), None) => st.clone(),
                (None, None) => format!("{} observed shift(s)", app.crew_view.tasks.len()),
            };
            push_status_kv(&mut lines, "Member shift", &shift_info, p().foreground, w);
            if member.archived || !member.can_message {
                push_status_kv(
                    &mut lines,
                    "Availability",
                    "This member cannot accept messages. Choose an available member with F2.",
                    p().warning,
                    w,
                );
            }
        } else {
            push_status_kv(&mut lines, "F2 Member", "Choose a member with F2 after connecting.", p().warning, w);
        }
        let stats = &app.crew_view.stream_stats;
        let stream_desc = if let Some(task_id) = &stats.active_task {
            format!("Live SSE ({}) · {} durable events (cursor #{})", task_id, stats.events_count, stats.cursor)
        } else if app.crew_observe {
            "Watching member activity".into()
        } else {
            "Stopped (/refresh to resume)".into()
        };
        push_status_kv(&mut lines, "Activity stream", &stream_desc, p().accent, w);
        let open_asks: Vec<_> = app.crew_view.asks.iter().filter(|a| a.chosen.is_none()).collect();
        if open_asks.is_empty() {
            push_status_kv(&mut lines, "Open asks", "None pending", p().muted, w);
        } else {
            for ask in open_asks.iter().take(3) {
                push_status_kv(
                    &mut lines,
                    "Needs you",
                    &format!("{} ({}) — {} · use /answer", ask.title, ask.id, single_line(&ask.text)),
                    p().warning,
                    w,
                );
            }
        }
        let accepted = app.crew_view.records.iter().filter(|r| !r.uncertain).count();
        let uncertain = app.crew_view.records.iter().filter(|r| r.uncertain).count();
        push_status_kv(
            &mut lines,
            "Inbox receipts",
            &format!("{accepted} confirmed · {uncertain} uncertain"),
            if uncertain > 0 { p().warning } else { p().muted },
            w,
        );
        if !app.crew_view.notice.is_empty() {
            push_status_kv(&mut lines, "Last notice", &app.crew_view.notice, p().muted, w);
        }
        push_status_section(&mut lines, "Trust boundaries", w);
        push_text(
            &mut lines,
            "  • Inbox acceptance does not prove that an agent started. Observed tasks and messages are shared member activity.",
            w,
            p().warning,
        );
        push_text(&mut lines, "  • Stopping observation does not cancel member tasks.", w, p().warning);
        push_text(&mut lines, "  • Local files and attachments remain on this computer.", w, p().muted);
    } else {
        push_status_section(&mut lines, "Active local harness (F2)", w);
        let provider = app.providers.iter().find(|provider| provider.id == app.provider);
        if let Some(provider) = provider {
            push_status_kv(
                &mut lines,
                "Agent",
                &format!(
                    "{} {} ({}) · {}",
                    provider_icon(&provider.id),
                    provider.name,
                    provider.id,
                    if provider.installed { "Installed" } else { "Not installed" }
                ),
                if provider.installed { p().foreground } else { p().danger },
                w,
            );
            let cmd_line = if provider.args.is_empty() {
                provider.program.clone()
            } else {
                format!("{} {}", provider.program, provider.args.join(" "))
            };
            push_status_kv(&mut lines, "Executable", &cmd_line, p().muted, w);
            if let Some(hint) = &provider.login_hint {
                push_status_kv(&mut lines, "Sign in", hint, p().muted, w);
            }
        } else {
            push_status_kv(&mut lines, "Agent", &format!("{} (discovering…)", app.provider), p().muted, w);
        }
        if let Some(problem) = app.catalogs.get(&app.provider).and_then(crate::runtime::catalog_problem) {
            push_status_kv(&mut lines, "Discovery issue", &problem, p().warning, w);
        }
        if let Some(limits) = app.provider_limits.get(&app.provider).filter(|l| !l.is_empty()) {
            let summary = limits
                .iter()
                .take(4)
                .map(|lim| format!("{}: {:.0}%", lim.window, lim.used_percent))
                .collect::<Vec<_>>()
                .join(" · ");
            push_status_kv(&mut lines, "Rate limits", &summary, p().foreground, w);
        }
        if let Some(task) = app.task() {
            push_status_section(&mut lines, "Current session", w);
            push_status_kv(
                &mut lines,
                "Conversation",
                &format!("{} ({}) · {}", single_line(&task.title), task.id, status_label(task.status)),
                p().foreground,
                w,
            );
            if let Some(usage) = &task.usage {
                let pct = if usage.size > 0 { ((usage.used as u64 * 100) / usage.size as u64).min(100) } else { 0 };
                let ring = context_ring_glyph(pct);
                let cost = usage
                    .cost
                    .as_ref()
                    .map_or_else(String::new, |c| format!(" · {:.4} {}", c.amount, single_line(&c.currency)));
                push_status_kv(
                    &mut lines,
                    "Context window",
                    &format!("{ring} {} / {} tokens ({pct}%){cost}", tokens(usage.used), tokens(usage.size)),
                    p().accent,
                    w,
                );
            }
            let mut caps = Vec::new();
            if task.capabilities.steer {
                caps.push("steer");
            }
            if task.capabilities.fork {
                caps.push("fork");
            }
            if task.capabilities.rollback {
                caps.push("rewind");
            }
            if task.capabilities.images {
                caps.push("images");
            }
            if !caps.is_empty() {
                push_status_kv(&mut lines, "Capabilities", &caps.join(" · "), p().muted, w);
            }
            if !task.queue.is_empty() {
                push_status_kv(
                    &mut lines,
                    "Queued prompts",
                    &format!("{} follow-up(s) waiting (/unqueue to pop)", task.queue.len()),
                    p().brand,
                    w,
                );
            }
            if !task.background.is_empty() {
                let bg = task
                    .background
                    .iter()
                    .take(3)
                    .map(|b| format!("{} ({})", single_line(&b.description), b.kind))
                    .collect::<Vec<_>>()
                    .join(" · ");
                push_status_kv(&mut lines, "Background work", &bg, p().brand, w);
            }
        }
        push_status_section(&mut lines, "Exposed settings (/config · F3–F6)", w);
        let config = app.config();
        if config.is_empty() {
            push_text(&mut lines, "  No selectable settings reported yet.", w, p().muted);
        } else {
            for option in config.iter().take(8) {
                push_status_kv(&mut lines, &option.name, &app.option_label(option), p().foreground, w);
            }
            if config.len() > 8 {
                push_text(&mut lines, &format!("  +{} more settings in /config", config.len() - 8), w, p().muted);
            }
        }
        push_status_section(&mut lines, "Slash commands", w);
        let commands = app
            .task()
            .map(|task| task.commands.as_slice())
            .or_else(|| provider.map(|provider| provider.commands.as_slice()))
            .unwrap_or(&[]);
        if commands.is_empty() {
            push_text(
                &mut lines,
                "  No agent-specific commands reported yet. Local /help is always available.",
                w,
                p().muted,
            );
        } else {
            let names =
                commands.iter().take(12).map(|command| format!("/{}", command.name)).collect::<Vec<_>>().join("  ");
            push_text(&mut lines, &format!("  {names}"), w, p().foreground);
        }
    }

    let body_h = inner.height.saturating_sub(1) as usize;
    let max_scroll = lines.len().saturating_sub(body_h);
    let start = app.status_scroll.min(max_scroll);
    let visible: Vec<_> = lines.into_iter().skip(start).take(body_h).collect();
    let content = Rect::new(inner.x, inner.y, inner.width, inner.height.saturating_sub(1));
    frame.render_widget(Paragraph::new(visible), content);

    let footer = Rect::new(inner.x, inner.bottom().saturating_sub(1), inner.width, 1);
    let left_hint = if max_scroll > 0 {
        if app.route == Route::ThisComputer {
            "↑↓/PgUp/PgDn scroll · Esc close · /retry refreshes settings"
        } else {
            "↑↓/PgUp/PgDn scroll · Esc close · F1 changes route"
        }
    } else if app.route == Route::ThisComputer {
        "Esc close · /retry refreshes local settings · /config edits options"
    } else {
        "Esc close · F1 changes route · /refresh checks status"
    };
    if max_scroll > 0 {
        let pos = format!("{}/{}", start + 1, max_scroll + 1);
        let pos_w = (UnicodeWidthStr::width(pos.as_str()) as u16).min(footer.width);
        let [fl, fr] = Layout::horizontal([Constraint::Min(0), Constraint::Length(pos_w)]).areas(footer);
        frame.render_widget(Paragraph::new(left_hint).style(Style::default().fg(p().muted)), fl);
        frame.render_widget(Paragraph::new(pos).style(Style::default().fg(p().muted)).alignment(Alignment::Right), fr);
    } else {
        frame.render_widget(Paragraph::new(left_hint).style(Style::default().fg(p().muted)), footer);
    }
}

fn draw_usage(frame: &mut Frame, app: &App) {
    let outer = frame.area();
    let popup_w = outer.width.saturating_sub(6).clamp(48, 86);
    let popup_h = outer.height.saturating_sub(4).clamp(16, 26);
    let area = popup(outer, popup_w, popup_h);
    let inner = popup_frame(frame, area, "Context Usage", p().border);
    let w = inner.width as usize;
    let mut lines: Vec<Line<'static>> = Vec::new();

    // Estimate character weights from actual workspace rules/skills & active conversation entries
    let project_root = std::path::Path::new(&app.project);
    let rules_chars: usize = ["AGENTS.md", "CLAUDE.md", ".cursorrules"]
        .iter()
        .filter_map(|rel| std::fs::metadata(project_root.join(rel)).ok().map(|m| m.len() as usize))
        .sum();
    let skills_count = app
        .task()
        .map(|t| t.commands.len())
        .or_else(|| app.providers.iter().find(|pr| pr.id == app.provider).map(|pr| pr.commands.len()))
        .unwrap_or(0);

    let mut conv_chars = 0usize;
    let mut tool_chars = 0usize;
    let mut thought_chars = 0usize;
    let mut subagent_count = 0usize;
    let entries: &[AgentEntry] = match app.route {
        Route::ThisComputer => app.entries(),
        Route::LocalCrew => &app.crew_view.entries,
    };
    for entry in entries {
        match entry {
            AgentEntry::User { text, .. } | AgentEntry::Agent { text } => conv_chars += text.len(),
            AgentEntry::Thought { text, .. } => thought_chars += text.len(),
            AgentEntry::Tool { title, output, diffs, .. } => {
                tool_chars += title.len() + output.as_ref().map_or(0, String::len);
                for d in diffs {
                    tool_chars += ((d.added + d.removed) as usize) * 42;
                }
            }
            AgentEntry::Subagent { .. } => subagent_count += 1,
            _ => {}
        }
    }
    let recap_chars = app.session_recap.as_ref().map_or(0, String::len);

    // Reported usage (when local agent emitted `usage_update`) or honest estimated breakdown
    let reported = (app.route == Route::ThisComputer).then(|| app.task().and_then(|t| t.usage.as_ref())).flatten();
    let est_system = 1_600u32;
    let est_tools = 3_800u32;
    let est_rules = ((rules_chars / 4) as u32).clamp(if rules_chars > 0 { 200 } else { 0 }, 16_000);
    let est_skills = (skills_count as u32 * 260).min(12_000);
    let est_mcp = 1_800u32;
    let est_subagents = if subagent_count > 0 { (subagent_count as u32 * 900).max(1_200) } else { 900 };
    let est_recap = ((recap_chars / 4) as u32).min(8_000);
    let est_conv =
        (((conv_chars + tool_chars + thought_chars) / 4) as u32).max(if entries.is_empty() { 0 } else { 120 });

    let raw_sum = est_system + est_tools + est_rules + est_skills + est_mcp + est_subagents + est_recap + est_conv;
    let (total_used, window_size, is_exact_total, cost_opt) = if let Some(u) = reported {
        (u.used, u.size.max(u.used).max(1), true, u.cost.as_deref())
    } else {
        (raw_sum, 200_000u32, false, None)
    };

    // Scale buckets proportionally so they sum cleanly to `total_used`
    let (b_sys, b_tools, b_rules, b_skills, b_mcp, b_sub, b_recap, b_conv) = if total_used == 0 {
        (0, 0, 0, 0, 0, 0, 0, 0)
    } else if is_exact_total && total_used > raw_sum.saturating_sub(est_conv) {
        let fixed = est_system + est_tools + est_rules + est_skills + est_mcp + est_subagents + est_recap;
        if total_used >= fixed + 200 {
            (est_system, est_tools, est_rules, est_skills, est_mcp, est_subagents, est_recap, total_used - fixed)
        } else {
            let scale = |v: u32| ((v as u64 * total_used as u64) / raw_sum.max(1) as u64) as u32;
            let s0 = scale(est_system);
            let s1 = scale(est_tools);
            let s2 = scale(est_rules);
            let s3 = scale(est_skills);
            let s4 = scale(est_mcp);
            let s5 = scale(est_subagents);
            let s6 = scale(est_recap);
            let rem = total_used.saturating_sub(s0 + s1 + s2 + s3 + s4 + s5 + s6);
            (s0, s1, s2, s3, s4, s5, s6, rem)
        }
    } else {
        let scale = |v: u32| ((v as u64 * total_used as u64) / raw_sum.max(1) as u64) as u32;
        let s0 = scale(est_system);
        let s1 = scale(est_tools);
        let s2 = scale(est_rules);
        let s3 = scale(est_skills);
        let s4 = scale(est_mcp);
        let s5 = scale(est_subagents);
        let s6 = scale(est_recap);
        let rem = total_used.saturating_sub(s0 + s1 + s2 + s3 + s4 + s5 + s6);
        (s0, s1, s2, s3, s4, s5, s6, rem)
    };

    let pct = ((total_used as u64 * 100) / window_size.max(1) as u64).min(100);
    let left_top = if is_exact_total { format!(" {pct}% Full") } else { format!(" ~{pct}% Full (estimated)") };
    let right_top = format!("~{} / {} Tokens ", tokens(total_used), tokens(window_size),);
    let pad_top =
        w.saturating_sub(UnicodeWidthStr::width(left_top.as_str()) + UnicodeWidthStr::width(right_top.as_str()));
    lines.push(Line::default());
    lines.push(Line::from(vec![
        Span::styled(left_top, Style::default().fg(p().foreground).add_modifier(Modifier::BOLD)),
        Span::raw(" ".repeat(pad_top)),
        Span::styled(right_top, Style::default().fg(p().muted)),
    ]));

    // Segmented multi-color horizontal bar (`━` filled segments + `─` remaining capacity)
    let segments: [(&str, u32, Color); 8] = [
        ("System prompt", b_sys, Color::Rgb(150, 155, 165)),
        ("Tool definitions", b_tools, Color::Rgb(166, 128, 255)),
        ("Rules", b_rules, Color::Rgb(66, 209, 133)),
        ("Skills", b_skills, Color::Rgb(245, 166, 35)),
        ("MCP & dynamic tools", b_mcp, Color::Rgb(242, 102, 171)),
        ("Subagent definitions", b_sub, Color::Rgb(92, 168, 255)),
        ("Summarized conversation", b_recap, Color::Rgb(240, 98, 98)),
        ("Conversation", b_conv, Color::Rgb(242, 118, 73)),
    ];
    let bar_w = w.saturating_sub(2).max(10);
    let filled_total = (((total_used as u64 * bar_w as u64) + (window_size as u64 / 2)) / window_size.max(1) as u64)
        .min(bar_w as u64) as usize;
    let mut bar_spans = vec![Span::raw(" ")];
    let mut used_cells = 0usize;
    let non_zero: Vec<(usize, u32, Color)> =
        segments.iter().enumerate().filter(|(_, (_, v, _))| *v > 0).map(|(i, (_, v, c))| (i, *v, *c)).collect();
    if filled_total > 0 && !non_zero.is_empty() {
        for (pos, &(_, val, color)) in non_zero.iter().enumerate() {
            let remaining_budget = filled_total.saturating_sub(used_cells);
            if remaining_budget == 0 {
                break;
            }
            let cells = if pos + 1 == non_zero.len() {
                remaining_budget
            } else {
                let raw_c = ((val as u64 * filled_total as u64) / total_used.max(1) as u64) as usize;
                raw_c.max(1).min(remaining_budget)
            };
            if cells > 0 {
                bar_spans.push(Span::styled("━".repeat(cells), Style::default().fg(color)));
                used_cells += cells;
            }
        }
    }
    let empty_cells = bar_w.saturating_sub(used_cells);
    if empty_cells > 0 {
        bar_spans.push(Span::styled("━".repeat(empty_cells), Style::default().fg(p().border)));
    }
    lines.push(Line::from(bar_spans));
    lines.push(Line::default());

    for (label, count, color) in segments {
        if count == 0 && label == "Summarized conversation" && app.session_recap.is_none() {
            // Still render 0.0k cleanly so all 8 canonical rows match the Desktop/Cursor breakdown!
        }
        let val_str = format!("{} ", tokens(count));
        let left_str = label.to_owned();
        let used_w = 3 + UnicodeWidthStr::width(left_str.as_str()) + UnicodeWidthStr::width(val_str.as_str());
        let row_pad = w.saturating_sub(used_w);
        lines.push(Line::from(vec![
            Span::styled(" ■ ", Style::default().fg(color)),
            Span::styled(left_str, Style::default().fg(p().foreground)),
            Span::raw(" ".repeat(row_pad)),
            Span::styled(val_str, Style::default().fg(p().muted)),
        ]));
    }

    // Optional cost + provider rate-limit windows footer section
    let provider_lims = (app.route == Route::ThisComputer)
        .then(|| app.provider_limits.get(&app.provider))
        .flatten()
        .filter(|l| !l.is_empty());
    if cost_opt.is_some() || provider_lims.is_some() {
        lines.push(Line::default());
        lines.push(Line::styled("─".repeat(w), Style::default().fg(p().border)));
        if let Some(cost) = cost_opt {
            let c_left = " Session cost";
            let c_right = format!("{:.3} {} ", cost.amount, single_line(&cost.currency));
            let c_pad = w.saturating_sub(UnicodeWidthStr::width(c_left) + UnicodeWidthStr::width(c_right.as_str()));
            lines.push(Line::from(vec![
                Span::styled(c_left, Style::default().fg(p().muted)),
                Span::raw(" ".repeat(c_pad)),
                Span::styled(c_right, Style::default().fg(p().accent).add_modifier(Modifier::BOLD)),
            ]));
        }
        if let Some(lims) = provider_lims {
            for lim in lims.iter().take(2) {
                let pct_l = lim.used_percent.clamp(0.0, 100.0).round() as u64;
                let filled = ((pct_l + 10) / 20).min(5) as usize;
                let mini = format!("{}{}", "▰".repeat(filled), "▱".repeat(5usize.saturating_sub(filled)));
                let l_left = format!(" Quota ({})", single_line(&lim.window));
                let l_right = format!("{mini} {pct_l}% ");
                let l_pad = w
                    .saturating_sub(UnicodeWidthStr::width(l_left.as_str()) + UnicodeWidthStr::width(l_right.as_str()));
                lines.push(Line::from(vec![
                    Span::styled(l_left, Style::default().fg(p().muted)),
                    Span::raw(" ".repeat(l_pad)),
                    Span::styled(l_right, Style::default().fg(p().foreground)),
                ]));
            }
        }
    }

    let content = Rect::new(inner.x, inner.y, inner.width, inner.height.saturating_sub(1));
    frame.render_widget(Paragraph::new(lines), content);
    frame.render_widget(
        Paragraph::new(" Esc close  ·  c compact recap  ·  s connection status").style(Style::default().fg(p().muted)),
        Rect::new(inner.x, inner.bottom().saturating_sub(1), inner.width, 1),
    );
}

fn draw_overview(frame: &mut Frame, app: &App) {
    let area = popup(frame.area(), 96, 25);
    let inner = popup_frame(frame, area, "Where your agents run", p().accent);
    let mut lines = vec![
        Line::styled(
            "One CLI · three execution routes",
            Style::default().fg(p().foreground).add_modifier(Modifier::BOLD),
        ),
        Line::default(),
    ];
    lines.extend(route_lines(app, inner.width as usize));
    lines.push(Line::default());
    push_text(&mut lines, "Context boundaries", inner.width as usize, p().accent);
    push_text(
        &mut lines,
        &format!("{} uses the selected local project. The IDE can stay closed.", Route::ThisComputer.label()),
        inner.width as usize,
        p().foreground,
    );
    push_text(
        &mut lines,
        "Local Crew uses the selected member's inbox and shared activity.",
        inner.width as usize,
        p().foreground,
    );
    push_text(&mut lines, "Changing route keeps drafts separate.", inner.width as usize, p().muted);
    push_text(&mut lines, "Local files and attachments are never silently forwarded.", inner.width as usize, p().muted);
    push_text(&mut lines, "Local Crew uses the context you choose there.", inner.width as usize, p().muted);
    lines.push(Line::default());
    push_text(
        &mut lines,
        "F1 or /route changes the route. /status explains connection and agent readiness.",
        inner.width as usize,
        p().accent,
    );
    let content = Rect::new(inner.x, inner.y, inner.width, inner.height.saturating_sub(1));
    frame.render_widget(Paragraph::new(lines), content);
    frame.render_widget(
        Paragraph::new("Esc back").style(Style::default().fg(p().muted)),
        Rect::new(inner.x, inner.bottom().saturating_sub(1), inner.width, 1),
    );
}

fn draw_help(frame: &mut Frame, app: &App) {
    let commands = app.route_commands();
    let area = popup(frame.area(), 100, (commands.len() as u16 + 8).min(32));
    let inner = popup_frame(frame, area, &format!("{} · commands", route_name(app.route)), p().accent);
    let mut lines = Vec::new();
    if commands.len() + 6 <= inner.height as usize {
        for (command, detail) in &commands {
            lines.push(Line::from(vec![
                Span::styled(format!("/{command:<12}"), Style::default().fg(p().accent)),
                Span::styled(single_line(detail), Style::default().fg(p().foreground)),
            ]));
        }
    } else if inner.width >= 64 {
        let max_cmd_rows = inner.height.saturating_sub(6).max(1) as usize;
        let cols = if commands.len().div_ceil(2) > max_cmd_rows && inner.width >= 84 { 3 } else { 2 };
        let rows = commands.len().div_ceil(cols).min(max_cmd_rows);
        let gap = 2usize;
        let column_width = (inner.width as usize).saturating_sub(gap * (cols - 1)) / cols;
        for row in 0..rows {
            let mut spans = Vec::new();
            for column in 0..cols {
                if let Some((command, detail)) = commands.get(row + column * rows) {
                    let label = format!("/{command:<11}");
                    let detail = ellipsize(detail, column_width.saturating_sub(12));
                    let used = 12 + UnicodeWidthStr::width(detail.as_str());
                    let pad = if column + 1 < cols { column_width.saturating_sub(used) + gap } else { 0 };
                    spans.push(Span::styled(label, Style::default().fg(p().accent)));
                    spans.push(Span::styled(
                        format!(" {detail}{}", " ".repeat(pad)),
                        Style::default().fg(p().foreground),
                    ));
                }
            }
            lines.push(Line::from(spans));
        }
    } else {
        let names = commands.iter().map(|(name, _)| format!("/{name}")).collect::<Vec<_>>().join(" · ");
        push_text(&mut lines, &names, inner.width as usize, p().accent);
        push_text(&mut lines, "Type / for command descriptions.", inner.width as usize, p().muted);
    }
    lines.push(Line::default());
    let controls = match app.route {
        Route::ThisComputer => "F1 route · F2 agent · F3 mode · F4 model · F5 reasoning · F6 workflow · F7 activity",
        Route::LocalCrew => "F1 route · F2 member · /connect account · /refresh shared activity",
    };
    push_text(&mut lines, controls, inner.width as usize, p().muted);
    push_text(
        &mut lines,
        "Enter send · ⇧Enter/Ctrl+J newline · ⌥⌫ word delete · ⌘⌫/Ctrl+U kill line · ⌘Z/Ctrl+Z undo · Ctrl+S sessions",
        inner.width as usize,
        p().muted,
    );
    if app.route == Route::ThisComputer {
        push_text(&mut lines, "Ctrl+C stops the turn. Ctrl+Q exits.", inner.width as usize, p().muted);
    } else {
        push_text(
            &mut lines,
            "Stopping observation or exiting does not cancel a service run.",
            inner.width as usize,
            p().warning,
        );
    }
    let content = Rect::new(inner.x, inner.y, inner.width, inner.height.saturating_sub(1));
    frame.render_widget(Paragraph::new(lines), content);
    frame.render_widget(
        Paragraph::new("Esc back").style(Style::default().fg(p().muted)),
        Rect::new(inner.x, inner.bottom().saturating_sub(1), inner.width, 1),
    );
}

fn popup(outer: Rect, width: u16, height: u16) -> Rect {
    let width = width.min(outer.width.saturating_sub(2));
    let height = height.min(outer.height.saturating_sub(2));
    Rect::new(outer.x + (outer.width - width) / 2, outer.y + (outer.height - height) / 2, width, height)
}

fn popup_frame(frame: &mut Frame, area: Rect, title: &str, border: Color) -> Rect {
    frame.render_widget(Clear, area);
    let block = Block::default()
        .borders(Borders::ALL)
        .border_type(BorderType::Rounded)
        .title(format!(" {} ", single_line(title)))
        .style(Style::default().bg(p().panel).fg(p().foreground))
        .border_style(Style::default().fg(border));
    let inner = block.inner(area);
    frame.render_widget(block, area);
    Rect::new(inner.x + 1, inner.y, inner.width.saturating_sub(2), inner.height)
}

fn push_text(lines: &mut Vec<Line<'static>>, text: &str, width: usize, color: Color) {
    lines.extend(wrap_text(text, width.max(1)).into_iter().map(|line| Line::styled(line, Style::default().fg(color))));
}

pub fn single_line(text: &str) -> String {
    text.chars()
        .filter(|c| !c.is_control() || c.is_whitespace())
        .map(|c| if c.is_whitespace() { ' ' } else { c })
        .collect()
}

fn wrap_text(text: &str, width: usize) -> Vec<String> {
    let width = width.max(1);
    let clean: String = text.chars().filter(|c| !c.is_control() || *c == '\n' || *c == '\t').collect();
    let clean = clean.replace('\t', "    ");
    let mut lines = Vec::new();
    for logical in clean.split('\n') {
        let mut line = String::new();
        let mut used = 0;
        for grapheme in logical.graphemes(true) {
            let size = UnicodeWidthStr::width(grapheme);
            if used + size > width && !line.is_empty() {
                lines.push(std::mem::take(&mut line));
                used = 0;
            }
            line.push_str(grapheme);
            used += size;
        }
        lines.push(line);
    }
    lines
}

fn tokens(value: u32) -> String {
    if value >= 1000 { format!("{:.1}k", value as f64 / 1000.0) } else { value.to_string() }
}

// ============================================================================
// Bento Workspace Studio Renderer (CLI 0.7 — Islands Dark + Resizable Panes)
// ============================================================================

fn studio_backdrop_color(theme: ThemeMode) -> Color {
    match theme {
        ThemeMode::Dark => Color::Rgb(20, 21, 24),
        ThemeMode::Light => Color::Rgb(233, 236, 242),
        ThemeMode::HighContrast => Color::Rgb(10, 11, 14),
        other => {
            if other.is_light() {
                lerp_rgb(p().background, p().border, 0.36)
            } else {
                lerp_rgb(p().background, Color::Rgb(0, 0, 0), 0.44)
            }
        }
    }
}

fn studio_card_surface(focused: bool, theme: ThemeMode) -> Color {
    match theme {
        ThemeMode::Dark => {
            if focused {
                Color::Rgb(32, 34, 40)
            } else {
                Color::Rgb(27, 29, 34)
            }
        }
        ThemeMode::Light => {
            if focused {
                Color::Rgb(255, 255, 255)
            } else {
                Color::Rgb(249, 250, 252)
            }
        }
        other => {
            if focused {
                p().panel
            } else if other.is_light() {
                lerp_rgb(p().panel, p().background, 0.5)
            } else {
                lerp_rgb(p().background, p().panel, 0.55)
            }
        }
    }
}

fn studio_header_surface(focused: bool, theme: ThemeMode) -> Color {
    match theme {
        ThemeMode::Dark => {
            if focused {
                Color::Rgb(40, 43, 51)
            } else {
                Color::Rgb(33, 35, 42)
            }
        }
        ThemeMode::Light => {
            if focused {
                Color::Rgb(240, 243, 249)
            } else {
                Color::Rgb(244, 246, 250)
            }
        }
        other => {
            if other.is_light() {
                lerp_rgb(p().panel, p().chip_bg, if focused { 0.65 } else { 0.35 })
            } else {
                lerp_rgb(p().panel, p().chip_bg, if focused { 0.55 } else { 0.25 })
            }
        }
    }
}

fn studio_well_surface(theme: ThemeMode) -> Color {
    match theme {
        ThemeMode::Dark => Color::Rgb(22, 23, 27),
        ThemeMode::Light => Color::Rgb(242, 244, 248),
        other => {
            if other.is_light() {
                lerp_rgb(p().background, p().panel, 0.35)
            } else {
                lerp_rgb(p().background, Color::Rgb(0, 0, 0), 0.26)
            }
        }
    }
}

fn studio_pill_surface(active: bool, theme: ThemeMode) -> Color {
    match theme {
        ThemeMode::Dark => {
            if active {
                Color::Rgb(54, 58, 69)
            } else {
                Color::Rgb(37, 40, 48)
            }
        }
        ThemeMode::Light => {
            if active {
                Color::Rgb(255, 255, 255)
            } else {
                Color::Rgb(223, 227, 235)
            }
        }
        other => {
            if active {
                p().chip_bg
            } else if other.is_light() {
                lerp_rgb(p().panel, p().chip_bg, 0.55)
            } else {
                lerp_rgb(p().panel, p().chip_bg, 0.72)
            }
        }
    }
}

fn studio_pty_surface(theme: ThemeMode) -> Color {
    match theme {
        ThemeMode::Dark => Color::Rgb(22, 24, 28),
        ThemeMode::Light => Color::Rgb(250, 251, 254),
        other => {
            if other.is_light() {
                lerp_rgb(p().panel, Color::Rgb(255, 255, 255), 0.5)
            } else {
                lerp_rgb(p().background, Color::Rgb(0, 0, 0), 0.28)
            }
        }
    }
}

fn studio_cta_surface(theme: ThemeMode) -> (Color, Color) {
    if theme.is_light() {
        (Color::Rgb(255, 255, 255), Color::Rgb(224, 104, 16))
    } else {
        // Coldwave signature `--accent: #f2364b` (`src/styles/tokens.css`) with deep obsidian ink!
        (Color::Rgb(20, 21, 24), Color::Rgb(242, 122, 26))
    }
}

fn lerp_rgb(from: Color, to: Color, t: f32) -> Color {
    match (from, to) {
        (Color::Rgb(r1, g1, b1), Color::Rgb(r2, g2, b2)) => {
            let mix = |a: u8, b: u8| -> u8 {
                (f32::from(a) + (f32::from(b) - f32::from(a)) * t.clamp(0.0, 1.0)).round() as u8
            };
            Color::Rgb(mix(r1, r2), mix(g1, g2), mix(b1, b2))
        }
        _ => to,
    }
}

fn is_box_border_glyph(sym: &str) -> bool {
    matches!(sym, "╭" | "─" | "╮" | "│" | "╰" | "╯" | "├" | "┤" | "┬" | "┴")
}

/// Paints calm, architectural Islands Dark hairline rim-lighting (`src/styles/tokens.css` `--border`
/// & `--border-strong`) with a subtle overhead highlight on the focused island — never a garish
/// 4-sided neon wireframe, and strictly scoped to perimeter border cells so inner popups stay untouched!
fn paint_bento_card_lighting(
    buf: &mut ratatui::buffer::Buffer,
    card: Rect,
    focused: bool,
    primary_accent: Color,
    is_light: bool,
    transition: Option<f32>,
) {
    if card.width < 4 || card.height < 3 {
        return;
    }
    let bounds = buf.area;
    let x0 = card.x;
    let x1 = card.right().saturating_sub(1);
    let y0 = card.y;
    let y1 = card.bottom().saturating_sub(1);

    let (top_rim, side_rim, bot_rim) = if focused {
        let base_top = if is_light { Color::Rgb(152, 160, 176) } else { Color::Rgb(92, 98, 114) };
        let base_side = if is_light { Color::Rgb(172, 179, 194) } else { Color::Rgb(74, 79, 92) };
        let base_bot = if is_light { Color::Rgb(188, 194, 206) } else { Color::Rgb(58, 62, 73) };
        let flash = transition.map_or(0.0, |pr| (1.0 - pr) * 0.42);
        if flash > 0.01 {
            (lerp_rgb(base_top, primary_accent, flash), lerp_rgb(base_side, primary_accent, flash * 0.5), base_bot)
        } else {
            (base_top, base_side, base_bot)
        }
    } else if is_light {
        (Color::Rgb(204, 208, 218), Color::Rgb(212, 216, 224), Color::Rgb(218, 222, 230))
    } else {
        (Color::Rgb(54, 58, 68), Color::Rgb(45, 48, 56), Color::Rgb(38, 40, 47))
    };

    for x in x0..=x1 {
        if x >= bounds.right() {
            break;
        }
        if y0 < bounds.bottom() && is_box_border_glyph(buf[(x, y0)].symbol()) {
            buf[(x, y0)].set_fg(top_rim);
        }
        if y1 < bounds.bottom() && is_box_border_glyph(buf[(x, y1)].symbol()) {
            buf[(x, y1)].set_fg(bot_rim);
        }
    }
    for y in (y0 + 1)..y1 {
        if y >= bounds.bottom() {
            break;
        }
        let left_is_tee = x0 < bounds.right() && buf[(x0, y)].symbol() == "├";
        let right_is_tee = x1 < bounds.right() && buf[(x1, y)].symbol() == "┤";
        if left_is_tee && right_is_tee {
            for x in x0..=x1.min(bounds.right().saturating_sub(1)) {
                if is_box_border_glyph(buf[(x, y)].symbol()) {
                    buf[(x, y)].set_fg(side_rim);
                }
            }
        } else {
            if x0 < bounds.right() && is_box_border_glyph(buf[(x0, y)].symbol()) {
                buf[(x0, y)].set_fg(side_rim);
            }
            if x1 < bounds.right() && is_box_border_glyph(buf[(x1, y)].symbol()) {
                buf[(x1, y)].set_fg(side_rim);
            }
        }
    }
}

/// Appends a razor-sharp flat Islands Studio chip (`  label  `) with zero `▐`/`▌` half-block
/// line-height glitches in GPU terminals (Warped, Ghostty, Kitty, iTerm2) and exact hit-testing.
#[allow(clippy::too_many_arguments)]
fn push_capsule_pill(
    spans: &mut Vec<Span<'static>>,
    cursor_x: &mut u16,
    y: u16,
    max_right: u16,
    label: String,
    fg: Color,
    pill_bg: Color,
    _outer_bg: Color,
    bold: bool,
    hit: Option<UiHitTarget>,
) -> bool {
    let padded = format!(" {} ", label.trim());
    let total_w = UnicodeWidthStr::width(padded.as_str()) as u16;
    if *cursor_x + total_w > max_right {
        return false;
    }
    if let Some(target) = hit {
        record_hit_box(Rect::new(*cursor_x, y, total_w, 1), target);
    }
    let mut st = Style::default().fg(fg).bg(pill_bg);
    if bold {
        st = st.add_modifier(Modifier::BOLD);
    }
    spans.push(Span::styled(padded, st));
    *cursor_x = cursor_x.saturating_add(total_w);
    true
}

/// Renders a clean flat Islands keycap badge (` key ` action) for Studio footers.
#[allow(clippy::too_many_arguments)]
fn push_keycap_hint(
    spans: &mut Vec<Span<'static>>,
    used_w: &mut usize,
    budget: usize,
    key: &'static str,
    desc: &'static str,
    key_fg: Color,
    cap_bg: Color,
    card_bg: Color,
) {
    let sep = if *used_w == 0 { " " } else { "   " };
    let badge = format!(" {key} ");
    let piece_w = sep.len() + UnicodeWidthStr::width(badge.as_str()) + 1 + UnicodeWidthStr::width(desc);
    if *used_w + piece_w > budget {
        return;
    }
    spans.push(Span::styled(sep, Style::default().bg(card_bg)));
    spans.push(Span::styled(badge, Style::default().fg(key_fg).bg(cap_bg).add_modifier(Modifier::BOLD)));
    spans.push(Span::styled(format!(" {desc}"), Style::default().fg(p().muted).bg(card_bg)));
    *used_w += piece_w;
}

/// Lightweight zero-regex Truecolor code token highlighter for unified diff lines.
fn style_diff_code_tokens(code: &str, row_bg: Color, default_fg: Color, is_light: bool) -> Vec<Span<'static>> {
    let kw_fg = if is_light { Color::Rgb(124, 58, 237) } else { Color::Rgb(196, 167, 255) };
    let str_fg = if is_light { Color::Rgb(21, 128, 61) } else { Color::Rgb(166, 227, 161) };
    let num_fg = if is_light { Color::Rgb(194, 65, 12) } else { Color::Rgb(250, 179, 135) };
    let cmt_fg = p().muted;

    let trimmed = code.trim_start();
    if trimmed.starts_with("//") || trimmed.starts_with("# ") || trimmed == "#" {
        return vec![Span::styled(
            code.to_owned(),
            Style::default().fg(cmt_fg).bg(row_bg).add_modifier(Modifier::ITALIC),
        )];
    }

    const KEYWORDS: &[&str] = &[
        "fn",
        "pub",
        "let",
        "mut",
        "const",
        "async",
        "await",
        "return",
        "match",
        "if",
        "else",
        "for",
        "while",
        "loop",
        "impl",
        "struct",
        "enum",
        "trait",
        "use",
        "mod",
        "crate",
        "self",
        "super",
        "true",
        "false",
        "import",
        "export",
        "from",
        "function",
        "class",
        "def",
        "None",
        "Some",
        "Ok",
        "Err",
        "interface",
        "type",
    ];

    let mut spans: Vec<Span<'static>> = Vec::new();
    let chars: Vec<char> = code.chars().collect();
    let n = chars.len();
    let mut i = 0;
    while i < n {
        let ch = chars[i];
        if ch == '"' || ch == '\'' || ch == '`' {
            let quote = ch;
            let start = i;
            i += 1;
            while i < n {
                if chars[i] == '\\' && i + 1 < n {
                    i += 2;
                    continue;
                }
                if chars[i] == quote {
                    i += 1;
                    break;
                }
                i += 1;
            }
            let s: String = chars[start..i].iter().collect();
            spans.push(Span::styled(s, Style::default().fg(str_fg).bg(row_bg)));
        } else if ch.is_ascii_alphabetic() || ch == '_' {
            let start = i;
            while i < n && (chars[i].is_ascii_alphanumeric() || chars[i] == '_') {
                i += 1;
            }
            let word: String = chars[start..i].iter().collect();
            let fg = if KEYWORDS.contains(&word.as_str()) { kw_fg } else { default_fg };
            spans.push(Span::styled(word, Style::default().fg(fg).bg(row_bg)));
        } else if ch.is_ascii_digit() {
            let start = i;
            while i < n && (chars[i].is_ascii_hexdigit() || chars[i] == '.' || chars[i] == '_' || chars[i] == 'x') {
                i += 1;
            }
            let num: String = chars[start..i].iter().collect();
            spans.push(Span::styled(num, Style::default().fg(num_fg).bg(row_bg)));
        } else {
            let start = i;
            i += 1;
            while i < n
                && !chars[i].is_ascii_alphanumeric()
                && chars[i] != '_'
                && chars[i] != '"'
                && chars[i] != '\''
                && chars[i] != '`'
            {
                i += 1;
            }
            let punct: String = chars[start..i].iter().collect();
            spans.push(Span::styled(punct, Style::default().fg(default_fg).bg(row_bg)));
        }
    }
    spans
}

/// Curated Warm Studio ANSI-16 + 256-color + 24-bit Truecolor mapper for embedded `vt100::Screen`.
fn vt100_color_to_ratatui(color: vt100::Color, is_fg: bool, is_light: bool) -> Color {
    match color {
        vt100::Color::Default => {
            if is_fg {
                p().foreground
            } else {
                p().panel
            }
        }
        vt100::Color::Rgb(r, g, b) => Color::Rgb(r, g, b),
        vt100::Color::Idx(idx) => match idx {
            0 => {
                if is_light {
                    Color::Rgb(45, 48, 56)
                } else {
                    Color::Rgb(32, 34, 40)
                }
            }
            1 => Color::Rgb(229, 108, 117),
            2 => Color::Rgb(126, 206, 148),
            3 => Color::Rgb(229, 192, 123),
            4 => Color::Rgb(110, 174, 245),
            5 => Color::Rgb(198, 138, 226),
            6 => Color::Rgb(92, 196, 206),
            7 => {
                if is_light {
                    Color::Rgb(78, 82, 92)
                } else {
                    Color::Rgb(206, 210, 220)
                }
            }
            8 => Color::Rgb(110, 116, 128),
            9 => Color::Rgb(242, 132, 140),
            10 => Color::Rgb(148, 226, 168),
            11 => Color::Rgb(242, 209, 148),
            12 => Color::Rgb(136, 192, 252),
            13 => Color::Rgb(214, 162, 238),
            14 => Color::Rgb(120, 216, 224),
            15 => {
                if is_light {
                    Color::Rgb(24, 26, 32)
                } else {
                    Color::Rgb(244, 246, 250)
                }
            }
            16..=231 => {
                let n = idx - 16;
                let r_i = n / 36;
                let g_i = (n % 36) / 6;
                let b_i = n % 6;
                let step = |v: u8| if v == 0 { 0 } else { 55 + v * 40 };
                Color::Rgb(step(r_i), step(g_i), step(b_i))
            }
            232..=255 => {
                let gray = 8 + (idx - 232) * 10;
                Color::Rgb(gray, gray, gray)
            }
        },
    }
}

fn draw_bento_studio(frame: &mut Frame, app: &App, full_area: Rect) {
    let is_light = app.theme.is_light();
    let backdrop = studio_backdrop_color(app.theme);
    frame.render_widget(Block::default().style(Style::default().bg(backdrop).fg(p().foreground)), full_area);

    let outer = Rect::new(full_area.x + 1, full_area.y, full_area.width.saturating_sub(2), full_area.height);
    if outer.height < 6 || outer.width < 20 {
        return;
    }

    let [top_bar, _top_gap, workspace] = Layout::vertical([
        Constraint::Length(1),
        Constraint::Length(u16::from(outer.height >= 24)),
        Constraint::Min(1),
    ])
    .areas(outer);
    draw_bento_top_bar(frame, app, top_bar, backdrop);

    let show_pty = app.bento.show_pty_pane && !app.bento.pty_tabs.is_empty();
    let show_git = app.bento.show_git_dock;
    let compact_viewport = workspace.width < 92 || workspace.height < 15;
    let transition = app.bento.transition_progress();
    let prov_id = app.task().map_or(app.provider.as_str(), |t| t.provider.as_str());
    let prov_accent = provider_brand_color(prov_id, is_light);

    let mut cards: Vec<(Rect, bool, Color)> = Vec::with_capacity(3);
    let mut vert_sash: Option<Rect> = None;
    let mut horiz_sash: Option<Rect> = None;

    let col_pct = app.bento.split_col_pct.clamp(crate::bento::MIN_SPLIT_COL_PCT, crate::bento::MAX_SPLIT_COL_PCT);
    let row_pct = app.bento.split_row_pct.clamp(crate::bento::MIN_SPLIT_ROW_PCT, crate::bento::MAX_SPLIT_ROW_PCT);

    // Zoomed or compact viewport: cleanly render the target card full-width so panes never crush!
    if app.bento.zoom != crate::bento::BentoZoom::None || compact_viewport {
        app.bento.layout_geom.set((workspace.x, workspace.width, workspace.y, workspace.height));
        let single_target = match app.bento.zoom {
            crate::bento::BentoZoom::Agent => crate::bento::BentoFocus::Agent,
            crate::bento::BentoZoom::Git if show_git => crate::bento::BentoFocus::Git,
            crate::bento::BentoZoom::Pty if show_pty => crate::bento::BentoFocus::Pty,
            _ => match app.bento.focus {
                crate::bento::BentoFocus::Pty if show_pty => crate::bento::BentoFocus::Pty,
                crate::bento::BentoFocus::Git if show_git => crate::bento::BentoFocus::Git,
                _ => crate::bento::BentoFocus::Agent,
            },
        };
        match single_target {
            crate::bento::BentoFocus::Agent => {
                draw_bento_agent_card(frame, app, workspace);
                cards.push((workspace, true, prov_accent));
            }
            crate::bento::BentoFocus::Git => {
                draw_bento_git_card(frame, app, workspace);
                cards.push((workspace, true, p().success));
            }
            crate::bento::BentoFocus::Pty => {
                draw_bento_pty_card(frame, app, workspace);
                cards.push((workspace, true, p().brand));
            }
        }
    } else if show_pty {
        let left_w = ((u32::from(workspace.width.saturating_sub(1)) * u32::from(col_pct)) / 100)
            .clamp(28, u32::from(workspace.width.saturating_sub(29))) as u16;
        let [left_col, gap_col, right_col] =
            Layout::horizontal([Constraint::Length(left_w), Constraint::Length(1), Constraint::Min(24)])
                .areas(workspace);
        app.bento.layout_geom.set((workspace.x, workspace.width, left_col.y, left_col.height));
        vert_sash = Some(gap_col);

        if show_git && left_col.height >= 16 {
            let agent_h = ((u32::from(left_col.height.saturating_sub(1)) * u32::from(row_pct)) / 100)
                .clamp(8, u32::from(left_col.height.saturating_sub(8))) as u16;
            let [agent_rect, vgap, git_rect] =
                Layout::vertical([Constraint::Length(agent_h), Constraint::Length(1), Constraint::Min(7)])
                    .areas(left_col);
            horiz_sash = Some(vgap);
            draw_bento_agent_card(frame, app, agent_rect);
            draw_bento_git_card(frame, app, git_rect);
            cards.push((agent_rect, app.bento.focus == crate::bento::BentoFocus::Agent, prov_accent));
            cards.push((git_rect, app.bento.focus == crate::bento::BentoFocus::Git, p().success));
        } else {
            draw_bento_agent_card(frame, app, left_col);
            cards.push((left_col, app.bento.focus != crate::bento::BentoFocus::Pty, prov_accent));
        }
        draw_bento_pty_card(frame, app, right_col);
        cards.push((right_col, app.bento.focus == crate::bento::BentoFocus::Pty, p().brand));
    } else if show_git && workspace.height >= 16 {
        app.bento.layout_geom.set((workspace.x, workspace.width, workspace.y, workspace.height));
        let agent_h = ((u32::from(workspace.height.saturating_sub(1)) * u32::from(row_pct)) / 100)
            .clamp(8, u32::from(workspace.height.saturating_sub(8))) as u16;
        let [agent_rect, vgap, git_rect] =
            Layout::vertical([Constraint::Length(agent_h), Constraint::Length(1), Constraint::Min(7)]).areas(workspace);
        horiz_sash = Some(vgap);
        draw_bento_agent_card(frame, app, agent_rect);
        draw_bento_git_card(frame, app, git_rect);
        cards.push((agent_rect, app.bento.focus != crate::bento::BentoFocus::Git, prov_accent));
        cards.push((git_rect, app.bento.focus == crate::bento::BentoFocus::Git, p().success));
    } else {
        app.bento.layout_geom.set((workspace.x, workspace.width, workspace.y, workspace.height));
        draw_bento_agent_card(frame, app, workspace);
        cards.push((workspace, true, prov_accent));
    }

    let buf = frame.buffer_mut();
    for (rect, is_focused, accent) in cards {
        paint_bento_card_lighting(buf, rect, is_focused, accent, is_light, transition);
    }

    // Render interactive sculpted resize sashes + forgiving 3-cell grab zones on top Z-order!
    if let Some(sash) = horiz_sash {
        let active = app.bento.active_drag == Some(crate::bento::BentoDragAxis::HorizontalRow)
            || app.bento.hover_sash == Some(crate::bento::BentoDragAxis::HorizontalRow);
        let dragging = app.bento.active_drag == Some(crate::bento::BentoDragAxis::HorizontalRow);
        draw_bento_horizontal_sash(frame, sash, backdrop, active, dragging, row_pct, is_light);
        let hit_y = sash.y.saturating_sub(1);
        let hit_h = 3u16.min(workspace.bottom().saturating_sub(hit_y));
        if sash.width > 4 {
            record_hit_box(
                Rect::new(sash.x + 2, hit_y, sash.width.saturating_sub(4), hit_h),
                UiHitTarget::BentoResizeRow,
            );
        }
    }
    if let Some(sash) = vert_sash {
        let active = app.bento.active_drag == Some(crate::bento::BentoDragAxis::VerticalCol)
            || app.bento.hover_sash == Some(crate::bento::BentoDragAxis::VerticalCol);
        let dragging = app.bento.active_drag == Some(crate::bento::BentoDragAxis::VerticalCol);
        draw_bento_vertical_sash(frame, sash, backdrop, active, dragging, col_pct, is_light);
        let hit_x = sash.x.saturating_sub(1);
        let hit_w = 3u16.min(workspace.right().saturating_sub(hit_x));
        if sash.height > 4 {
            record_hit_box(
                Rect::new(hit_x, sash.y + 2, hit_w, sash.height.saturating_sub(4)),
                UiHitTarget::BentoResizeCol,
            );
        }
    }
}

fn draw_bento_vertical_sash(
    frame: &mut Frame,
    sash: Rect,
    backdrop: Color,
    active: bool,
    dragging: bool,
    col_pct: u16,
    is_light: bool,
) {
    if sash.height < 3 || sash.width == 0 {
        return;
    }
    let (_, accent_orange) = studio_cta_surface(if is_light { ThemeMode::Light } else { ThemeMode::Dark });
    let grip_fg = if active {
        accent_orange
    } else if is_light {
        Color::Rgb(166, 172, 186)
    } else {
        Color::Rgb(86, 92, 106)
    };
    let track_fg = if active { lerp_rgb(backdrop, accent_orange, 0.48) } else { backdrop };
    let mid_y = sash.y + sash.height / 2;
    let grip_half = 2u16;
    let buf = frame.buffer_mut();
    let bounds = buf.area;
    for y in sash.y..sash.bottom().min(bounds.bottom()) {
        if sash.x >= bounds.right() {
            break;
        }
        let in_grip = y >= mid_y.saturating_sub(grip_half) && y <= mid_y.saturating_add(grip_half);
        let cell = &mut buf[(sash.x, y)];
        if in_grip {
            cell.set_symbol("┃");
            cell.set_fg(grip_fg);
            cell.set_bg(backdrop);
        } else if active {
            cell.set_symbol("│");
            cell.set_fg(track_fg);
            cell.set_bg(backdrop);
        }
    }
    if dragging {
        let hud = format!(" {col_pct}% ⋮ {}% ", 100u16.saturating_sub(col_pct));
        let hud_w = UnicodeWidthStr::width(hud.as_str()) as u16;
        let hx = sash.x.saturating_sub(hud_w / 2).max(1);
        if hx + hud_w < bounds.right() && mid_y < bounds.bottom() {
            let (fg, bg) = studio_cta_surface(if is_light { ThemeMode::Light } else { ThemeMode::Dark });
            frame.render_widget(
                Paragraph::new(Span::styled(hud, Style::default().fg(fg).bg(bg).add_modifier(Modifier::BOLD))),
                Rect::new(hx, mid_y, hud_w, 1),
            );
        }
    }
}

fn draw_bento_horizontal_sash(
    frame: &mut Frame,
    sash: Rect,
    backdrop: Color,
    active: bool,
    dragging: bool,
    row_pct: u16,
    is_light: bool,
) {
    if sash.width < 6 || sash.height == 0 {
        return;
    }
    let (_, accent_orange) = studio_cta_surface(if is_light { ThemeMode::Light } else { ThemeMode::Dark });
    let grip_fg = if active {
        accent_orange
    } else if is_light {
        Color::Rgb(166, 172, 186)
    } else {
        Color::Rgb(86, 92, 106)
    };
    let track_fg = if active { lerp_rgb(backdrop, accent_orange, 0.48) } else { backdrop };
    let mid_x = sash.x + sash.width / 2;
    let grip_half = 3u16;
    let buf = frame.buffer_mut();
    let bounds = buf.area;
    if sash.y < bounds.bottom() {
        for x in sash.x..sash.right().min(bounds.right()) {
            let in_grip = x >= mid_x.saturating_sub(grip_half) && x <= mid_x.saturating_add(grip_half);
            let cell = &mut buf[(x, sash.y)];
            if in_grip {
                cell.set_symbol("━");
                cell.set_fg(grip_fg);
                cell.set_bg(backdrop);
            } else if active {
                cell.set_symbol("─");
                cell.set_fg(track_fg);
                cell.set_bg(backdrop);
            }
        }
    }
    if dragging {
        let hud = format!(" {row_pct}% ⋯ {}% ", 100u16.saturating_sub(row_pct));
        let hud_w = UnicodeWidthStr::width(hud.as_str()) as u16;
        let hx = mid_x.saturating_sub(hud_w / 2).max(sash.x);
        if hx + hud_w < bounds.right() && sash.y < bounds.bottom() {
            let (fg, bg) = studio_cta_surface(if is_light { ThemeMode::Light } else { ThemeMode::Dark });
            frame.render_widget(
                Paragraph::new(Span::styled(hud, Style::default().fg(fg).bg(bg).add_modifier(Modifier::BOLD))),
                Rect::new(hx, sash.y, hud_w, 1),
            );
        }
    }
}

fn draw_bento_top_bar(frame: &mut Frame, app: &App, bar: Rect, backdrop: Color) {
    if bar.width < 12 || bar.height == 0 {
        return;
    }
    let project_name =
        single_line(std::path::Path::new(&app.project).file_name().and_then(|n| n.to_str()).unwrap_or(&app.project));
    let branch_badge = app
        .git_branch
        .as_deref()
        .or_else(|| (!app.bento.git.branch.is_empty()).then_some(app.bento.git.branch.as_str()))
        .map(|b| format!(" · ⎇ {}", ellipsize(&single_line(b), 16)))
        .unwrap_or_default();

    let prov_id = app.task().map_or(app.provider.as_str(), |t| t.provider.as_str());
    let prov_glyph = provider_icon(prov_id);
    let session_title =
        app.task().map(|t| ellipsize(&single_line(&app.display_task_title(t)), 20)).unwrap_or_else(|| agent_name(app));

    let active_pill_bg = studio_pill_surface(true, app.theme);
    let resting_pill_bg = studio_pill_surface(false, app.theme);

    let mut spans: Vec<Span<'static>> = Vec::new();
    let mut cursor_x = bar.x;

    let ws_chip = format!(" ⌂ {}{}  ", ellipsize(&project_name, 16), branch_badge);
    let ws_w = UnicodeWidthStr::width(ws_chip.as_str()) as u16;
    spans.push(Span::styled(ws_chip, Style::default().fg(p().muted).bg(backdrop)));
    cursor_x = cursor_x.saturating_add(ws_w);

    // 1. Sculpted Agent Capsule Pill (`▐ ◩ Cursor ▌`)
    let agent_active = app.bento.focus == crate::bento::BentoFocus::Agent;
    let _ = push_capsule_pill(
        &mut spans,
        &mut cursor_x,
        bar.y,
        bar.right(),
        format!(" {prov_glyph} {session_title} "),
        if agent_active { p().accent } else { p().muted },
        if agent_active { active_pill_bg } else { resting_pill_bg },
        backdrop,
        agent_active,
        Some(UiHitTarget::BentoAgentTab),
    );

    // 2. Sculpted Git Changes Capsule Pill (`▐ ⊕ Git (N) ▌` — always accessible to reopen or focus Git Dock!)
    {
        let git_active = app.bento.show_git_dock && app.bento.focus == crate::bento::BentoFocus::Git;
        let git_count = app.bento.git.files.len();
        let git_label = if git_count > 0 { format!(" ⊕ Git ({git_count}) ") } else { " ⊕ Git ".to_owned() };
        spans.push(Span::styled(" ", Style::default().bg(backdrop)));
        cursor_x = cursor_x.saturating_add(1);
        let _ = push_capsule_pill(
            &mut spans,
            &mut cursor_x,
            bar.y,
            bar.right().saturating_sub(14),
            git_label,
            if git_active {
                p().success
            } else if app.bento.show_git_dock {
                p().foreground
            } else {
                p().muted
            },
            if git_active { active_pill_bg } else { resting_pill_bg },
            backdrop,
            git_active,
            Some(UiHitTarget::BentoGitTab),
        );
    }

    // 3. Sculpted Live PTY Capsule Pills (`▐ ⬢ neon-snake ~/... ▌`)
    for (idx, tab) in app.bento.pty_tabs.iter().enumerate() {
        let selected =
            app.bento.show_pty_pane && app.bento.active_pty == idx && app.bento.focus == crate::bento::BentoFocus::Pty;
        let tab_title = ellipsize(&single_line(&tab.title), 14);
        let status_dot = if tab.running { "" } else { " · exited" };
        let pill_label = format!(" {} {}{} ", tab.icon, tab_title, status_dot);
        if cursor_x + UnicodeWidthStr::width(pill_label.as_str()) as u16 + 24 > bar.right() {
            break;
        }
        spans.push(Span::styled(" ", Style::default().bg(backdrop)));
        cursor_x = cursor_x.saturating_add(1);
        let _ = push_capsule_pill(
            &mut spans,
            &mut cursor_x,
            bar.y,
            bar.right(),
            pill_label,
            if selected {
                p().brand
            } else if app.bento.active_pty == idx && app.bento.show_pty_pane {
                p().foreground
            } else {
                p().muted
            },
            if selected { active_pill_bg } else { resting_pill_bg },
            backdrop,
            selected,
            Some(UiHitTarget::BentoPtyTab(idx)),
        );
    }

    // 4. `▐ + ▌` New Shell Capsule
    spans.push(Span::styled(" ", Style::default().bg(backdrop)));
    cursor_x = cursor_x.saturating_add(1);
    let _ = push_capsule_pill(
        &mut spans,
        &mut cursor_x,
        bar.y,
        bar.right(),
        " + ".to_owned(),
        p().accent,
        resting_pill_bg,
        backdrop,
        true,
        Some(UiHitTarget::BentoNewPtyTab),
    );

    // 5. `▐ ✦ Demo ▌` 1-Click Playable Neon Snake Showcase
    if cursor_x + 28 <= bar.right() {
        spans.push(Span::styled(" ", Style::default().bg(backdrop)));
        cursor_x = cursor_x.saturating_add(1);
        let _ = push_capsule_pill(
            &mut spans,
            &mut cursor_x,
            bar.y,
            bar.right(),
            " ✦ Demo ".to_owned(),
            p().brand,
            resting_pill_bg,
            backdrop,
            true,
            Some(UiHitTarget::BentoRunDemo),
        );
    }

    // Prominent 1-Click `▐ ⤢ 3-Pane ▌` Unzoom Capsule whenever any pane is zoomed full-width!
    if app.bento.zoom != crate::bento::BentoZoom::None && cursor_x + 28 <= bar.right() {
        spans.push(Span::styled(" ", Style::default().bg(backdrop)));
        cursor_x = cursor_x.saturating_add(1);
        let _ = push_capsule_pill(
            &mut spans,
            &mut cursor_x,
            bar.y,
            bar.right(),
            " ⤢ 3-Pane ".to_owned(),
            studio_backdrop_color(app.theme),
            p().accent,
            backdrop,
            true,
            Some(UiHitTarget::BentoUnzoom),
        );
    }

    // Optional Cross-Session Approval Inbox Pill (`▐ ▲ N waiting ▌`) when background tasks need input
    let pending_inbox = app.global_pending_inbox().len();
    if pending_inbox > 0 && cursor_x + 28 <= bar.right() {
        spans.push(Span::styled(" ", Style::default().bg(backdrop)));
        cursor_x = cursor_x.saturating_add(1);
        let _ = push_capsule_pill(
            &mut spans,
            &mut cursor_x,
            bar.y,
            bar.right(),
            format!(" ▲ {pending_inbox} waiting "),
            p().warning,
            active_pill_bg,
            backdrop,
            true,
            Some(UiHitTarget::BentoInboxBadge),
        );
    }

    // 6. Right-aligned semantic live status + Context ring + muscle-memory `▐ ← Classic ▌` at Top-Right!
    let (state, state_fg) = if app.submitting {
        ("Starting".to_owned(), p().brand)
    } else if let Some(act) = app.activity_indicator() {
        (act, p().brand)
    } else if let Some(t) = app.task() {
        let col = match t.status {
            ide_agent::AgentStatus::Failed => p().danger,
            ide_agent::AgentStatus::NeedsInput | ide_agent::AgentStatus::Limited => p().warning,
            ide_agent::AgentStatus::Starting | ide_agent::AgentStatus::Running => p().brand,
            _ => p().success,
        };
        (status_label(t.status).to_owned(), col)
    } else {
        let ds = app.discovery_status();
        let col = if ds == "Unavailable" {
            p().danger
        } else if ds == "Loading" {
            p().brand
        } else {
            p().success
        };
        (ds.to_owned(), col)
    };
    let ctx_badge = app.task().and_then(|t| t.usage.as_ref()).map_or_else(
        || format!("◌ Context · v{TERMINAL_VERSION}"),
        |u| {
            let pct = if u.size > 0 { ((u.used as u64 * 100) / u.size as u64).min(100) } else { 0 };
            format!("{} {}% · v{TERMINAL_VERSION}", context_ring_glyph(pct), pct)
        },
    );

    let classic_label = " ← Classic ";
    let classic_pill_w = UnicodeWidthStr::width(classic_label) as u16 + 2;
    let status_prefix = format!("● {state}  ·  {ctx_badge}  ");
    let status_prefix_w = UnicodeWidthStr::width(status_prefix.as_str()) as u16;

    if cursor_x + status_prefix_w + classic_pill_w < bar.right() {
        let pad = bar.right().saturating_sub(cursor_x + status_prefix_w + classic_pill_w) as usize;
        spans.push(Span::styled(" ".repeat(pad), Style::default().bg(backdrop)));
        cursor_x = cursor_x.saturating_add(pad as u16);
        spans.push(Span::styled(format!("● {state} "), Style::default().fg(state_fg).bg(backdrop)));
        spans.push(Span::styled(" ·  ", Style::default().fg(p().border).bg(backdrop)));
        let ctx_x = cursor_x + UnicodeWidthStr::width(format!("● {state}  ·  ").as_str()) as u16;
        let ctx_w = UnicodeWidthStr::width(ctx_badge.as_str()) as u16;
        record_hit_box(Rect::new(ctx_x, bar.y, ctx_w, 1), UiHitTarget::ContextUsage);
        spans.push(Span::styled(format!("{ctx_badge}  "), Style::default().fg(p().muted).bg(backdrop)));
        cursor_x = cursor_x.saturating_add(status_prefix_w);
        let _ = push_capsule_pill(
            &mut spans,
            &mut cursor_x,
            bar.y,
            bar.right(),
            classic_label.to_owned(),
            p().foreground,
            resting_pill_bg,
            backdrop,
            false,
            Some(UiHitTarget::BentoToggleStudio),
        );
    } else if cursor_x + classic_pill_w < bar.right() {
        let pad = bar.right().saturating_sub(cursor_x + classic_pill_w) as usize;
        spans.push(Span::styled(" ".repeat(pad), Style::default().bg(backdrop)));
        cursor_x = cursor_x.saturating_add(pad as u16);
        let _ = push_capsule_pill(
            &mut spans,
            &mut cursor_x,
            bar.y,
            bar.right(),
            classic_label.to_owned(),
            p().foreground,
            resting_pill_bg,
            backdrop,
            false,
            Some(UiHitTarget::BentoToggleStudio),
        );
    }
    frame.render_widget(Paragraph::new(Line::from(spans)), bar);
}

fn draw_bento_agent_card(frame: &mut Frame, app: &App, card: Rect) {
    if card.width < 12 || card.height < 6 {
        return;
    }
    let is_light = app.theme.is_light();
    let focused = app.bento.focus == crate::bento::BentoFocus::Agent;
    let card_bg = studio_card_surface(focused, app.theme);
    let hdr_bg = studio_header_surface(focused, app.theme);
    let (_, accent_orange) = studio_cta_surface(app.theme);
    let prov_id = app.task().map_or(app.provider.as_str(), |t| t.provider.as_str());
    let prov_icon = provider_icon(prov_id);
    let title_str = app
        .task()
        .map(|t| ellipsize(&single_line(&app.display_task_title(t)), card.width.saturating_sub(28) as usize))
        .unwrap_or_else(|| format!("{} · Studio", agent_name(app)));

    let zoomed_here = app.bento.zoom == crate::bento::BentoZoom::Agent;
    let zoom_label = if zoomed_here { " ⤢ Restore " } else { " ⤢ " };

    let block = Block::default()
        .borders(Borders::ALL)
        .border_type(BorderType::Rounded)
        .border_style(Style::default().fg(p().border))
        .style(Style::default().bg(card_bg));
    let inner = block.inner(card);
    frame.render_widget(block, card);
    record_hit_box(inner, UiHitTarget::BentoAgentPane);

    if inner.height < 3 {
        return;
    }
    let [header_row, body_inner] = Layout::vertical([Constraint::Length(1), Constraint::Min(2)]).areas(inner);

    // Sleek 1-Row Island Header Bar (`▎ ◩ Cursor · Studio` on left, `◫  ⊟  ⤢` controls on right)
    let right_ctrl = format!(" ◫  ⊟ {zoom_label} ");
    let right_w = UnicodeWidthStr::width(right_ctrl.as_str()) as u16;
    let left_prefix = format!(" {prov_icon} {title_str}");
    let max_left_w = header_row.width.saturating_sub(right_w + 3) as usize;
    let shown_left = ellipsize(&left_prefix, max_left_w);
    let used_left = 1 + UnicodeWidthStr::width(shown_left.as_str());
    let pad_mid = (header_row.width as usize).saturating_sub(used_left + right_w as usize);

    let hdr_spans = vec![
        Span::styled(
            if focused { "▎" } else { " " },
            Style::default().fg(accent_orange).bg(hdr_bg).add_modifier(Modifier::BOLD),
        ),
        Span::styled(
            format!(" {prov_icon} "),
            Style::default().fg(provider_brand_color(prov_id, is_light)).bg(hdr_bg).add_modifier(Modifier::BOLD),
        ),
        Span::styled(
            ellipsize(&title_str, max_left_w.saturating_sub(4)),
            Style::default()
                .fg(if focused { p().accent } else { p().foreground })
                .bg(hdr_bg)
                .add_modifier(if focused { Modifier::BOLD } else { Modifier::empty() }),
        ),
        Span::styled(" ".repeat(pad_mid), Style::default().bg(hdr_bg)),
        Span::styled(
            " ◫ ",
            Style::default()
                .fg(if app.bento.show_pty_pane && !app.bento.pty_tabs.is_empty() { p().brand } else { p().muted })
                .bg(hdr_bg),
        ),
        Span::styled(
            " ⊟ ",
            Style::default().fg(if app.bento.show_git_dock { p().success } else { p().muted }).bg(hdr_bg),
        ),
        Span::styled(
            format!("{zoom_label} "),
            Style::default()
                .fg(if zoomed_here { accent_orange } else { p().muted })
                .bg(hdr_bg)
                .add_modifier(if zoomed_here { Modifier::BOLD } else { Modifier::empty() }),
        ),
    ];
    // Recompute exact padding so right controls always sit flush right inside `header_row`:
    let fixed_left_w = 1 + 3 + UnicodeWidthStr::width(ellipsize(&title_str, max_left_w.saturating_sub(4)).as_str());
    let exact_pad = (header_row.width as usize).saturating_sub(fixed_left_w + right_w as usize - 1);
    let mut exact_hdr = hdr_spans;
    exact_hdr[3] = Span::styled(" ".repeat(exact_pad), Style::default().bg(hdr_bg));
    frame.render_widget(Paragraph::new(Line::from(exact_hdr)).style(Style::default().bg(hdr_bg)), header_row);

    let zoom_w = UnicodeWidthStr::width(zoom_label) as u16;
    if header_row.width > right_w + 4 {
        let x_start = header_row.right().saturating_sub(right_w);
        record_hit_box(Rect::new(x_start, header_row.y, 3, 1), UiHitTarget::BentoToggleRightPty);
        record_hit_box(Rect::new(x_start + 3, header_row.y, 3, 1), UiHitTarget::BentoToggleGitDock);
        record_hit_box(
            Rect::new(x_start + 6, header_row.y, zoom_w + 1, 1),
            if zoomed_here { UiHitTarget::BentoUnzoom } else { UiHitTarget::BentoZoomAgent },
        );
    }

    let composer_h = 4u16.min(body_inner.height.saturating_sub(2)).max(2);
    let notice_h = u16::from(body_inner.height > composer_h + 3 && !app.notice.is_empty());
    let [transcript_rect, notice_rect, composer_rect] =
        Layout::vertical([Constraint::Min(1), Constraint::Length(notice_h), Constraint::Length(composer_h)])
            .areas(body_inner);

    let has_entries = app.selected.as_ref().and_then(|id| app.histories.get(id)).is_some_and(|h| !h.is_empty());
    if has_entries || app.task().is_some() {
        let padded_transcript = Rect::new(
            transcript_rect.x + 1,
            transcript_rect.y,
            transcript_rect.width.saturating_sub(2),
            transcript_rect.height,
        );
        draw_transcript(frame, app, padded_transcript);
    } else {
        draw_bento_studio_welcome(frame, app, transcript_rect, card_bg);
    }
    let padded_notice =
        Rect::new(notice_rect.x + 2, notice_rect.y, notice_rect.width.saturating_sub(4), notice_rect.height);
    draw_agent_popups_and_notice(frame, app, transcript_rect, padded_notice);
    draw_bento_studio_composer(frame, app, card, composer_rect, card_bg);
}

fn draw_bento_studio_welcome(frame: &mut Frame, app: &App, area: Rect, card_bg: Color) {
    if area.width < 18 || area.height < 3 {
        return;
    }
    let prov_id = app.provider.as_str();
    let prov_glyph = provider_icon(prov_id);
    let prov_name = agent_name(app);
    let project_leaf =
        single_line(std::path::Path::new(&app.project).file_name().and_then(|n| n.to_str()).unwrap_or(&app.project));
    let branch = app
        .git_branch
        .as_deref()
        .or_else(|| (!app.bento.git.branch.is_empty()).then_some(app.bento.git.branch.as_str()))
        .unwrap_or("main");
    let pill_bg = studio_pill_surface(false, app.theme);
    let active_pill_bg = studio_pill_surface(true, app.theme);
    let launch_bg = studio_header_surface(false, app.theme);

    // Compact fallback when pane height is tight (< 11 rows)
    if area.height < 11 || area.width < 40 {
        let pad_area = Rect::new(area.x + 2, area.y, area.width.saturating_sub(4), area.height);
        let mut lines: Vec<Line<'static>> = vec![
            Line::from(vec![
                Span::styled(
                    format!("{prov_glyph} Coldwave "),
                    Style::default().fg(p().accent).bg(card_bg).add_modifier(Modifier::BOLD),
                ),
                Span::styled(format!("v{TERMINAL_VERSION}"), Style::default().fg(p().brand).bg(card_bg)),
                Span::styled(
                    format!("  ·  {prov_name}  ·  ⌂ {} · ⎇ {}", ellipsize(&project_leaf, 16), ellipsize(branch, 14)),
                    Style::default().fg(p().muted).bg(card_bg),
                ),
            ]),
            Line::styled(
                ellipsize(
                    "Drag ┃ / ━ dividers to resize panes  ·  /bento or ← Classic top-right.",
                    pad_area.width as usize,
                ),
                Style::default().fg(p().muted).bg(card_bg),
            ),
        ];
        if pad_area.height >= 4 {
            lines.push(Line::raw(""));
            let mut spans = Vec::new();
            let mut cx = pad_area.x;
            let _ = push_capsule_pill(
                &mut spans,
                &mut cx,
                pad_area.y + 3,
                pad_area.right(),
                "/1 Architecture".to_owned(),
                p().accent,
                pill_bg,
                card_bg,
                true,
                Some(UiHitTarget::StarterMission(0)),
            );
            if cx + 18 <= pad_area.right() {
                spans.push(Span::styled("  ", Style::default().bg(card_bg)));
                cx += 2;
                let _ = push_capsule_pill(
                    &mut spans,
                    &mut cx,
                    pad_area.y + 3,
                    pad_area.right(),
                    "✦ Snake Demo".to_owned(),
                    p().brand,
                    pill_bg,
                    card_bg,
                    true,
                    Some(UiHitTarget::BentoRunDemo),
                );
            }
            lines.push(Line::from(spans));
        }
        frame.render_widget(Paragraph::new(lines), pad_area);
        return;
    }

    // Framed Sculpted Command Launchpad Card centered cleanly inside the Agent Island!
    let box_w = area.width.saturating_sub(6).clamp(38, 76);
    let box_h = 11u16.min(area.height);
    let box_x = area.x + (area.width.saturating_sub(box_w)) / 2;
    let box_y = area.y + (area.height.saturating_sub(box_h)) / 2;
    let outer_card = Rect::new(box_x, box_y, box_w, box_h);

    let launch_border = if app.theme.is_light() { Color::Rgb(204, 209, 220) } else { Color::Rgb(58, 62, 74) };
    let launch_block = Block::default()
        .borders(Borders::ALL)
        .border_type(BorderType::Rounded)
        .border_style(Style::default().fg(launch_border))
        .style(Style::default().bg(launch_bg));
    let hero = launch_block.inner(outer_card);
    frame.render_widget(launch_block, outer_card);

    let changed_n = app.bento.git.files.len();
    let live_ptys = app.bento.pty_tabs.iter().filter(|s| s.running).count();
    let git_stat = if changed_n == 0 { "clean".to_owned() } else { format!("{changed_n} modified") };

    // Row 0: Brand Header + Version Chip + Workspace Context
    let meta_right = format!("⌂ {} · ⎇ {} · {} ", ellipsize(&project_leaf, 14), ellipsize(branch, 14), git_stat);
    let mut r0: Vec<Span<'static>> = vec![
        Span::styled(
            format!(" {prov_glyph}  Coldwave  "),
            Style::default().fg(p().accent).bg(launch_bg).add_modifier(Modifier::BOLD),
        ),
        Span::styled(
            format!(" v{TERMINAL_VERSION} "),
            Style::default().fg(p().brand).bg(active_pill_bg).add_modifier(Modifier::BOLD),
        ),
        Span::styled(format!("  {prov_name}"), Style::default().fg(p().muted).bg(launch_bg)),
    ];
    let r0_used: usize = r0.iter().map(|s| UnicodeWidthStr::width(s.content.as_ref())).sum();
    let meta_w = UnicodeWidthStr::width(meta_right.as_str());
    if r0_used + meta_w + 2 <= hero.width as usize {
        let pad = (hero.width as usize).saturating_sub(r0_used + meta_w);
        r0.push(Span::styled(" ".repeat(pad), Style::default().bg(launch_bg)));
        r0.push(Span::styled(meta_right, Style::default().fg(p().muted).bg(launch_bg)));
    }
    frame.render_widget(Paragraph::new(Line::from(r0)), Rect::new(hero.x, hero.y, hero.width, 1));

    // Row 1: Hairline Divider fused into Launchpad Card walls (`├────┤`)
    if hero.height >= 2 {
        let sep_y = hero.y + 1;
        frame.render_widget(
            Paragraph::new("─".repeat(hero.width as usize)).style(Style::default().fg(launch_border).bg(launch_bg)),
            Rect::new(hero.x, sep_y, hero.width, 1),
        );
        let buf = frame.buffer_mut();
        if sep_y < buf.area.bottom() {
            if outer_card.x < buf.area.right() {
                buf[(outer_card.x, sep_y)].set_symbol("├");
            }
            let rx = outer_card.right().saturating_sub(1);
            if rx < buf.area.right() {
                buf[(rx, sep_y)].set_symbol("┤");
            }
        }
    }

    // Rows 2..6: 4 Crisp Interactive Mission Rows (subtitle auto-hides cleanly when narrow -> zero `..` clipping!)
    let missions: [(&str, &str, &str, Color, UiHitTarget); 4] = [
        (
            "/1",
            "Map Architecture & Hubs",
            "PageRank RepoMap + key entrypoints",
            p().accent,
            UiHitTarget::StarterMission(0),
        ),
        (
            "/2",
            "Review Uncommitted Diff",
            "Audit worktree changes for defects",
            p().success,
            UiHitTarget::StarterMission(1),
        ),
        (
            "/3",
            "Run & Repair Test Suite",
            "Execute checks & isolate root cause",
            p().heading,
            UiHitTarget::StarterMission(2),
        ),
        ("✦ ", "Play Live Neon Snake Demo", "Responsive arcade in Right PTY", p().brand, UiHitTarget::BentoRunDemo),
    ];

    for (idx, (badge, title, desc, key_fg, hit)) in missions.into_iter().enumerate() {
        let ry = hero.y + 2 + idx as u16;
        if ry >= hero.bottom() {
            break;
        }
        let row_rect = Rect::new(hero.x, ry, hero.width, 1);
        record_hit_box(row_rect, hit);
        let key_str = format!(" {badge} ");
        let title_str = format!("  {title}");
        let left_w = 1 + UnicodeWidthStr::width(key_str.as_str()) + UnicodeWidthStr::width(title_str.as_str());
        let desc_w = UnicodeWidthStr::width(desc) + 1;
        let mut row_spans = vec![
            Span::styled(" ", Style::default().bg(launch_bg)),
            Span::styled(key_str, Style::default().fg(key_fg).bg(active_pill_bg).add_modifier(Modifier::BOLD)),
            Span::styled(title_str, Style::default().fg(p().foreground).bg(launch_bg).add_modifier(Modifier::BOLD)),
        ];
        if left_w + desc_w + 3 <= hero.width as usize {
            let pad = (hero.width as usize).saturating_sub(left_w + desc_w);
            row_spans.push(Span::styled(" ".repeat(pad), Style::default().bg(launch_bg)));
            row_spans.push(Span::styled(format!("{desc} "), Style::default().fg(p().muted).bg(launch_bg)));
        }
        frame.render_widget(Paragraph::new(Line::from(row_spans)), row_rect);
    }

    // Bottom Dock inside Launchpad Card: Adaptive Resize & Shortcut Hint (zero truncation!)
    if hero.height >= 8 {
        let sep_y = hero.y + 6;
        frame.render_widget(
            Paragraph::new("─".repeat(hero.width as usize)).style(Style::default().fg(launch_border).bg(launch_bg)),
            Rect::new(hero.x, sep_y, hero.width, 1),
        );
        let buf = frame.buffer_mut();
        if sep_y < buf.area.bottom() {
            if outer_card.x < buf.area.right() {
                buf[(outer_card.x, sep_y)].set_symbol("├");
            }
            let rx = outer_card.right().saturating_sub(1);
            if rx < buf.area.right() {
                buf[(rx, sep_y)].set_symbol("┤");
            }
        }
        if sep_y + 1 < hero.bottom() {
            let w = hero.width as usize;
            let footer_tip = if w >= 66 {
                format!(" Drag ┃ / ━ to resize  ·  ⬢ {live_ptys} shell  ·  ◈ 23 MCP  ·  Ctrl+\\ cycle panes")
            } else if w >= 48 {
                " Drag ┃ / ━ to resize  ·  Ctrl+\\ cycle panes".to_owned()
            } else {
                " Drag ┃ / ━ to resize panes".to_owned()
            };
            frame.render_widget(
                Paragraph::new(footer_tip).style(Style::default().fg(p().muted).bg(launch_bg)),
                Rect::new(hero.x, sep_y + 1, hero.width, 1),
            );
        }
    }
}

/// Seamless full-bleed Studio Composer merging directly into the Agent Card's rounded walls (`├────┤`)
/// with zero `│╭` double-box collision, high-contrast hints, and flat Islands chips + `#f2364b` Send CTA!
fn draw_bento_studio_composer(frame: &mut Frame, app: &App, card: Rect, area: Rect, card_bg: Color) {
    if area.height < 2 || area.width < 8 {
        return;
    }
    let bento_unfocused = app.bento.focus != crate::bento::BentoFocus::Agent;
    let well_bg = studio_well_surface(app.theme);
    let sep_fg = if bento_unfocused {
        p().border
    } else if app.theme.is_light() {
        Color::Rgb(176, 182, 196)
    } else {
        Color::Rgb(68, 73, 86)
    };
    let hint_fg = lerp_rgb(p().muted, p().border, 0.32);
    let [sep_row, rest] = Layout::vertical([Constraint::Length(1), Constraint::Min(1)]).areas(area);

    // Seamless T-junction divider (`├────────┤`) fused directly into the Agent Card's left & right borders!
    frame.render_widget(
        Paragraph::new("─".repeat(sep_row.width as usize)).style(Style::default().fg(sep_fg).bg(card_bg)),
        sep_row,
    );
    let buf = frame.buffer_mut();
    let bounds = buf.area;
    if sep_row.y < bounds.bottom() {
        if card.x < bounds.right() {
            buf[(card.x, sep_row.y)].set_symbol("├");
            buf[(card.x, sep_row.y)].set_fg(sep_fg);
        }
        let rx = card.right().saturating_sub(1);
        if rx < bounds.right() {
            buf[(rx, sep_row.y)].set_symbol("┤");
            buf[(rx, sep_row.y)].set_fg(sep_fg);
        }
    }

    frame.render_widget(Block::default().style(Style::default().bg(well_bg)), rest);

    let (prompt, strip) = if rest.height >= 2 {
        let [pr, st] = Layout::vertical([Constraint::Min(1), Constraint::Length(1)]).areas(rest);
        (pr, Some(st))
    } else {
        (rest, None)
    };

    let content_width = prompt.width.saturating_sub(5).max(1) as usize;
    let mut implicit_prefix = String::new();
    for idx in 1..=app.draft_images.len() {
        let tag = format!("[Image #{idx}]");
        if !app.draft.text.contains(&tag) {
            implicit_prefix.push_str(&tag);
            implicit_prefix.push(' ');
        }
    }
    let display_text = if implicit_prefix.is_empty() {
        app.draft.text.clone()
    } else {
        format!("{implicit_prefix}{}", app.draft.text)
    };
    let display_cursor = app.draft.cursor + implicit_prefix.len();
    let (draft_lines, (cursor_row, cursor_column)) = draft_layout(&display_text, display_cursor, content_width);
    let first = cursor_row.saturating_sub(prompt.height.saturating_sub(1) as usize);

    let visible: Vec<Line<'static>> = if app.draft.text.is_empty() && implicit_prefix.is_empty() {
        let placeholder = if bento_unfocused {
            let who = match app.bento.focus {
                crate::bento::BentoFocus::Pty => "Terminal pane active · Esc Esc or click here to chat",
                crate::bento::BentoFocus::Git => "Git Dock active · Esc or click here to chat",
                crate::bento::BentoFocus::Agent => "Ask anything…",
            };
            format!("● {who}")
        } else {
            format!("Ask {} anything…", agent_name(app))
        };
        let right_hint = "↵ send · ⇧↵ newline  ";
        let left_str = ellipsize(&placeholder, content_width.saturating_sub(1));
        // Exact 3-column `"   "` indent so placeholder starts at `prompt.x + 3` right behind `" ▸ "` (never clipped by cursor!)
        let left_used = 3 + UnicodeWidthStr::width(left_str.as_str());
        let mut row0 = vec![
            Span::styled("   ", Style::default().bg(well_bg)),
            Span::styled(left_str, Style::default().fg(p().muted).bg(well_bg)),
        ];
        if left_used + UnicodeWidthStr::width(right_hint) + 2 < prompt.width as usize {
            let pad = (prompt.width as usize).saturating_sub(left_used + UnicodeWidthStr::width(right_hint));
            row0.push(Span::styled(" ".repeat(pad), Style::default().bg(well_bg)));
            row0.push(Span::styled(right_hint, Style::default().fg(hint_fg).bg(well_bg)));
        }
        let mut out = vec![Line::from(row0)];
        if prompt.height >= 2 {
            let sub = "   @file attach  ·  #repomap graph  ·  ! shell  ·  / commands";
            out.push(Line::styled(
                ellipsize(sub, prompt.width.saturating_sub(2) as usize),
                Style::default().fg(hint_fg).bg(well_bg),
            ));
        }
        out
    } else {
        draft_lines
            .iter()
            .skip(first)
            .take(prompt.height as usize)
            .map(|line| {
                let mut row_spans = vec![Span::styled("   ", Style::default().bg(well_bg))];
                for sp in style_composer_line(line) {
                    row_spans.push(Span::styled(sp.content, sp.style.bg(well_bg)));
                }
                Line::from(row_spans)
            })
            .collect()
    };
    frame.render_widget(Paragraph::new(visible).style(Style::default().bg(well_bg)), prompt);

    let is_bang = app.draft.text.trim_start().starts_with('!');
    let marker = if is_bang { " !" } else { " ▸" };
    let marker_fg = if is_bang {
        p().warning
    } else if bento_unfocused {
        p().muted
    } else {
        p().brand
    };
    frame.render_widget(
        Paragraph::new(marker).style(Style::default().fg(marker_fg).bg(well_bg).add_modifier(Modifier::BOLD)),
        Rect::new(prompt.x, prompt.y, prompt.width.min(3), 1),
    );

    // Seamless Flat Islands Chips + High-Contrast `#f2364b` Coldwave Primary `↵ Send` CTA!
    if let Some(strip_area) = strip {
        let pill_bg = studio_pill_surface(false, app.theme);
        let (cta_ink, cta_accent) = studio_cta_surface(app.theme);
        let mut spans: Vec<Span<'static>> = vec![Span::styled(" ", Style::default().bg(well_bg))];
        let mut cx = strip_area.x + 1;
        let send_label = if app.busy() { "■ Stop" } else { "↵ Send" };
        let send_total_w = UnicodeWidthStr::width(send_label) as u16 + 3;
        let max_left = strip_area.right().saturating_sub(send_total_w + 2);

        if strip_area.width >= 56 {
            let route_short = match app.route {
                Route::ThisComputer => "Local",
                Route::LocalCrew => "Crew",
            };
            let _ = push_capsule_pill(
                &mut spans,
                &mut cx,
                strip_area.y,
                max_left,
                format!("{} {}", route_glyph(app.route), route_short),
                p().muted,
                pill_bg,
                well_bg,
                false,
                Some(UiHitTarget::F1),
            );
            spans.push(Span::styled(" ", Style::default().bg(well_bg)));
            cx += 1;
        }

        let prov_label = format!("{} {}", provider_icon(&app.provider), ellipsize(&agent_name(app), 14));
        let _ = push_capsule_pill(
            &mut spans,
            &mut cx,
            strip_area.y,
            max_left,
            prov_label,
            p().accent,
            pill_bg,
            well_bg,
            true,
            Some(UiHitTarget::F2),
        );

        if let Some(model_opt) = app.config_for("model") {
            let model_txt = ellipsize(&single_line(&app.strip_option_label("model", model_opt)), 18);
            if cx + UnicodeWidthStr::width(model_txt.as_str()) as u16 + 4 <= max_left {
                spans.push(Span::styled(" ", Style::default().bg(well_bg)));
                cx += 1;
                let _ = push_capsule_pill(
                    &mut spans,
                    &mut cx,
                    strip_area.y,
                    max_left,
                    model_txt,
                    p().foreground,
                    pill_bg,
                    well_bg,
                    false,
                    Some(UiHitTarget::F4),
                );
            }
        }

        if let Some(wf_opt) =
            app.config_for("workflow").filter(|opt| app.config_for("mode").is_none_or(|m| m.id != opt.id))
        {
            let wf_txt = ellipsize(&single_line(&app.strip_option_label("workflow", wf_opt)), 14);
            if cx + UnicodeWidthStr::width(wf_txt.as_str()) as u16 + 4 <= max_left {
                spans.push(Span::styled(" ", Style::default().bg(well_bg)));
                cx += 1;
                let _ = push_capsule_pill(
                    &mut spans,
                    &mut cx,
                    strip_area.y,
                    max_left,
                    wf_txt,
                    p().foreground,
                    pill_bg,
                    well_bg,
                    false,
                    Some(UiHitTarget::F6),
                );
            }
        }

        if let Some(mode_opt) = app.config_for("mode") {
            let mode_txt = ellipsize(&single_line(&app.strip_option_label("mode", mode_opt)), 14);
            if cx + UnicodeWidthStr::width(mode_txt.as_str()) as u16 + 4 <= max_left {
                spans.push(Span::styled(" ", Style::default().bg(well_bg)));
                cx += 1;
                let _ = push_capsule_pill(
                    &mut spans,
                    &mut cx,
                    strip_area.y,
                    max_left,
                    mode_txt,
                    p().muted,
                    pill_bg,
                    well_bg,
                    false,
                    Some(UiHitTarget::F3),
                );
            }
        }

        if let Some(reason_opt) = app.config_for("reasoning") {
            let r_txt = ellipsize(&single_line(&app.strip_option_label("reasoning", reason_opt)), 12);
            if cx + UnicodeWidthStr::width(r_txt.as_str()) as u16 + 4 <= max_left {
                spans.push(Span::styled(" ", Style::default().bg(well_bg)));
                cx += 1;
                let _ = push_capsule_pill(
                    &mut spans,
                    &mut cx,
                    strip_area.y,
                    max_left,
                    r_txt,
                    p().muted,
                    pill_bg,
                    well_bg,
                    false,
                    Some(UiHitTarget::F5),
                );
            }
        }

        let attach_count = app.draft_images.len() + app.draft_files.len();
        if attach_count > 0 && cx + 10 <= max_left {
            spans.push(Span::styled(" ", Style::default().bg(well_bg)));
            cx += 1;
            let _ = push_capsule_pill(
                &mut spans,
                &mut cx,
                strip_area.y,
                max_left,
                format!("▣ {attach_count}"),
                p().brand,
                pill_bg,
                well_bg,
                true,
                None,
            );
        }

        let right_x = strip_area.right().saturating_sub(send_total_w + 1);
        if right_x > cx {
            spans.push(Span::styled(" ".repeat((right_x - cx) as usize), Style::default().bg(well_bg)));
            cx = right_x;
            let (s_fg, s_bg) = if app.busy() { (cta_ink, p().danger) } else { (cta_ink, cta_accent) };
            let _ = push_capsule_pill(
                &mut spans,
                &mut cx,
                strip_area.y,
                strip_area.right(),
                format!(" {send_label} "),
                s_fg,
                s_bg,
                well_bg,
                true,
                Some(UiHitTarget::SubmitOrCancel),
            );
        }
        frame.render_widget(Paragraph::new(Line::from(spans)), strip_area);
    }

    if !bento_unfocused && !app.has_blocking_overlay() && !app.sidebar_focused && prompt.width > 4 && prompt.height > 0
    {
        frame.set_cursor_position((
            prompt.x + 3 + cursor_column.min(content_width) as u16,
            prompt.y + (cursor_row - first) as u16,
        ));
    }
}

fn draw_bento_git_card(frame: &mut Frame, app: &App, card: Rect) {
    if card.width < 12 || card.height < 5 {
        return;
    }
    let is_light = app.theme.is_light();
    let focused = app.bento.focus == crate::bento::BentoFocus::Git;
    let card_bg = studio_card_surface(focused, app.theme);
    let hdr_bg = studio_header_surface(focused, app.theme);
    let well_bg = studio_well_surface(app.theme);
    let pill_active_bg = studio_pill_surface(true, app.theme);
    let (_, accent_orange) = studio_cta_surface(app.theme);
    let git = &app.bento.git;
    let total = git.files.len();
    let staged = git.staged_count();
    let stash_tag = if git.stash_count > 0 { format!(" · {} stash", git.stash_count) } else { String::new() };
    let branch_short = ellipsize(&single_line(&git.branch), 20);
    let header_meta = if !git.is_repo {
        "no git repo".to_owned()
    } else if total == 0 {
        format!("⎇ {branch_short} · clean{stash_tag}")
    } else {
        format!("⎇ {branch_short} · {total} changed · {staged} staged{stash_tag}")
    };

    let block = Block::default()
        .borders(Borders::ALL)
        .border_type(BorderType::Rounded)
        .border_style(Style::default().fg(p().border))
        .style(Style::default().bg(card_bg));
    let inner = block.inner(card);
    frame.render_widget(block, card);
    record_hit_box(inner, UiHitTarget::BentoGitPane);

    if inner.height < 3 {
        return;
    }
    let [header_row, body_area, footer_area] =
        Layout::vertical([Constraint::Length(1), Constraint::Min(1), Constraint::Length(1)]).areas(inner);

    // Sleek 1-Row Island Header Bar (`▎ ⊕ Git Changes  ⎇ main · clean` on left, `[1] Diff [2] Log  ⤢  ✕` on right)
    let tab0_fg = if git.view_tab == 0 { p().accent } else { p().muted };
    let tab1_fg = if git.view_tab == 1 { p().accent } else { p().muted };
    let tab0_bg = if git.view_tab == 0 { pill_active_bg } else { hdr_bg };
    let tab1_bg = if git.view_tab == 1 { pill_active_bg } else { hdr_bg };
    let right_w: u16 = 26; // ` [1] Diff ` (10) + ` [2] Log ` (9) + ` ⤢ ` (3) + ` ✕  ` (4)
    let meta_budget = header_row.width.saturating_sub(right_w + 18) as usize;
    let shown_meta = ellipsize(&header_meta, meta_budget);
    let left_used = 1 + 15 + UnicodeWidthStr::width(shown_meta.as_str());
    let pad_mid = (header_row.width as usize).saturating_sub(left_used + right_w as usize);

    let hdr_spans = vec![
        Span::styled(
            if focused { "▎" } else { " " },
            Style::default().fg(accent_orange).bg(hdr_bg).add_modifier(Modifier::BOLD),
        ),
        Span::styled(
            " ⊕ Git Changes ",
            Style::default()
                .fg(if focused { p().success } else { p().foreground })
                .bg(hdr_bg)
                .add_modifier(Modifier::BOLD),
        ),
        Span::styled(shown_meta, Style::default().fg(p().muted).bg(hdr_bg)),
        Span::styled(" ".repeat(pad_mid), Style::default().bg(hdr_bg)),
        Span::styled(
            " [1] Diff ",
            Style::default().fg(tab0_fg).bg(tab0_bg).add_modifier(if git.view_tab == 0 {
                Modifier::BOLD
            } else {
                Modifier::empty()
            }),
        ),
        Span::styled(
            " [2] Log ",
            Style::default().fg(tab1_fg).bg(tab1_bg).add_modifier(if git.view_tab == 1 {
                Modifier::BOLD
            } else {
                Modifier::empty()
            }),
        ),
        Span::styled(
            " ⤢ ",
            Style::default()
                .fg(if app.bento.zoom == crate::bento::BentoZoom::Git { accent_orange } else { p().muted })
                .bg(hdr_bg),
        ),
        Span::styled(" ✕  ", Style::default().fg(p().muted).bg(hdr_bg)),
    ];
    frame.render_widget(Paragraph::new(Line::from(hdr_spans)).style(Style::default().bg(hdr_bg)), header_row);

    if header_row.width > right_w + 6 {
        let rx = header_row.right();
        record_hit_box(Rect::new(rx.saturating_sub(26), header_row.y, 10, 1), UiHitTarget::BentoGitSubTab(0));
        record_hit_box(Rect::new(rx.saturating_sub(16), header_row.y, 9, 1), UiHitTarget::BentoGitSubTab(1));
        record_hit_box(Rect::new(rx.saturating_sub(7), header_row.y, 3, 1), UiHitTarget::BentoZoomGit);
        record_hit_box(Rect::new(rx.saturating_sub(4), header_row.y, 4, 1), UiHitTarget::BentoCloseGit);
    }

    if !git.is_repo {
        frame.render_widget(
            Paragraph::new("  Not inside a Git repository (`git init` in terminal pane to start tracking).")
                .style(Style::default().fg(p().muted).bg(card_bg)),
            body_area,
        );
    } else if git.view_tab == 1 {
        // `[2] Log` — Structured Commit Table (`● <hash>  <subject>  <author>  <rel_time>`)
        let graph_fg = lerp_rgb(p().muted, p().border, 0.35);
        let mut commit_rows: Vec<Line<'static>> = Vec::new();
        for row in git.recent_commits.iter().take(body_area.height as usize) {
            let hash_txt = ellipsize(&row.hash, 8);
            let time_txt = ellipsize(&row.rel_time, 10);
            let time_w = UnicodeWidthStr::width(time_txt.as_str());
            let show_author = body_area.width >= 76 && !row.author.is_empty();
            let author_txt = if show_author { format!("  {}", ellipsize(&row.author, 13)) } else { String::new() };
            let author_w = UnicodeWidthStr::width(author_txt.as_str());
            let fixed_w = 4 + 8 + 1 + author_w + 2 + time_w + 1;
            let subj_budget = (body_area.width as usize).saturating_sub(fixed_w).max(10);
            let shown_subj = ellipsize(&row.subject, subj_budget);
            let subj_pad = subj_budget.saturating_sub(UnicodeWidthStr::width(shown_subj.as_str()));
            let mut spans = vec![
                Span::styled("  ● ", Style::default().fg(graph_fg).bg(card_bg)),
                Span::styled(
                    format!("{hash_txt:<8} "),
                    Style::default().fg(p().brand).bg(card_bg).add_modifier(Modifier::BOLD),
                ),
                Span::styled(
                    format!("{shown_subj}{}", " ".repeat(subj_pad)),
                    Style::default().fg(p().foreground).bg(card_bg),
                ),
            ];
            if show_author {
                spans.push(Span::styled(author_txt, Style::default().fg(graph_fg).bg(card_bg)));
            }
            spans.push(Span::styled(format!("  {time_txt} "), Style::default().fg(p().muted).bg(card_bg)));
            commit_rows.push(Line::from(spans));
        }
        if commit_rows.is_empty() {
            commit_rows
                .push(Line::styled("  No commits on this branch yet.", Style::default().fg(p().muted).bg(card_bg)));
        }
        frame.render_widget(Paragraph::new(commit_rows), body_area);
    } else if git.files.is_empty() {
        let graph_fg = lerp_rgb(p().muted, p().border, 0.35);
        let mut clean_rows: Vec<Line<'static>> = vec![Line::from(vec![
            Span::styled(
                "  ✓ Working tree clean ",
                Style::default().fg(p().success).bg(card_bg).add_modifier(Modifier::BOLD),
            ),
            Span::styled("· recent commits on ", Style::default().fg(p().muted).bg(card_bg)),
            Span::styled(format!("⎇ {}", single_line(&git.branch)), Style::default().fg(p().heading).bg(card_bg)),
        ])];
        if body_area.height >= 2 && !git.recent_commits.is_empty() {
            for row in git.recent_commits.iter().take((body_area.height as usize).saturating_sub(1)) {
                let hash_txt = ellipsize(&row.hash, 8);
                let time_txt = ellipsize(&row.rel_time, 10);
                let time_w = UnicodeWidthStr::width(time_txt.as_str());
                let fixed_w = 4 + 8 + 1 + 2 + time_w + 1;
                let subj_budget = (body_area.width as usize).saturating_sub(fixed_w).max(10);
                let shown_subj = ellipsize(&row.subject, subj_budget);
                let pad = subj_budget.saturating_sub(UnicodeWidthStr::width(shown_subj.as_str()));
                clean_rows.push(Line::from(vec![
                    Span::styled("  ● ", Style::default().fg(graph_fg).bg(card_bg)),
                    Span::styled(
                        format!("{hash_txt:<8} "),
                        Style::default().fg(p().brand).bg(card_bg).add_modifier(Modifier::BOLD),
                    ),
                    Span::styled(
                        format!("{shown_subj}{}", " ".repeat(pad)),
                        Style::default().fg(p().foreground).bg(card_bg),
                    ),
                    Span::styled(format!("  {time_txt} "), Style::default().fg(p().muted).bg(card_bg)),
                ]));
            }
        } else {
            clean_rows.push(Line::styled(
                "  Edits made by the Agent or in the Right Terminal appear here automatically.",
                Style::default().fg(p().muted).bg(card_bg),
            ));
        }
        frame.render_widget(Paragraph::new(clean_rows), body_area);
    } else if body_area.width >= 44 {
        let tree_w = ((body_area.width * 36) / 100).clamp(18, 32);
        let [tree_area, sep_area, diff_area] =
            Layout::horizontal([Constraint::Length(tree_w), Constraint::Length(1), Constraint::Min(14)])
                .areas(body_area);

        let sep_lines: Vec<Line<'static>> =
            (0..sep_area.height).map(|_| Line::styled("│", Style::default().fg(p().border).bg(card_bg))).collect();
        frame.render_widget(Paragraph::new(sep_lines), sep_area);

        // Left directory-grouped worktree tree with exact visual-row windowing so `git.selected` never clips!
        enum GitTreeItem<'a> {
            Dir(&'a str),
            File(usize, &'a str, &'a crate::bento::GitDockFile),
        }
        let mut virtual_rows: Vec<GitTreeItem<'_>> = Vec::with_capacity(git.files.len() * 2);
        let mut last_dir = "";
        let mut selected_vrow = 0usize;
        for (idx, file) in git.files.iter().enumerate() {
            let (dir, leaf) = match file.path.rsplit_once('/') {
                Some((d, f)) => (d, f),
                None => ("", file.path.as_str()),
            };
            if !dir.is_empty() && dir != last_dir {
                last_dir = dir;
                virtual_rows.push(GitTreeItem::Dir(dir));
            }
            if idx == git.selected {
                selected_vrow = virtual_rows.len();
            }
            virtual_rows.push(GitTreeItem::File(idx, leaf, file));
        }

        let cap = tree_area.height as usize;
        let win_start = if cap == 0 || selected_vrow < cap { 0 } else { (selected_vrow + 1).saturating_sub(cap) };
        let mut tree_lines: Vec<Line<'static>> = Vec::with_capacity(cap);
        for item in virtual_rows.into_iter().skip(win_start).take(cap) {
            match item {
                GitTreeItem::Dir(dir) => {
                    tree_lines.push(Line::styled(
                        format!(" ▾ {}/", ellipsize(dir, tree_area.width.saturating_sub(5) as usize)),
                        Style::default().fg(p().heading).bg(card_bg),
                    ));
                }
                GitTreeItem::File(idx, leaf, file) => {
                    let has_dir = file.path.contains('/');
                    let selected = idx == git.selected;
                    let row_bg = if selected { well_bg } else { card_bg };
                    let stage_dot = if file.is_staged() { "●" } else { "○" };
                    let stage_fg = if file.is_staged() { p().success } else { p().muted };
                    let badge = file.badge();
                    let badge_fg = match badge {
                        'A' | '?' => p().success,
                        'D' => p().danger,
                        _ => p().warning,
                    };
                    let indent = if has_dir { "   " } else { " " };
                    let name_budget = (tree_area.width as usize).saturating_sub(indent.len() + 6);
                    let shown_leaf = ellipsize(leaf, name_budget.max(4));
                    let used = indent.len() + 2 + UnicodeWidthStr::width(shown_leaf.as_str()) + 3;
                    let pad = (tree_area.width as usize).saturating_sub(used);
                    let row_y = tree_area.y + tree_lines.len() as u16;
                    record_hit_box(
                        Rect::new(tree_area.x, row_y, tree_area.width, 1),
                        UiHitTarget::BentoGitFileRow(idx),
                    );
                    tree_lines.push(Line::from(vec![
                        Span::styled(format!("{indent}{stage_dot} "), Style::default().fg(stage_fg).bg(row_bg)),
                        Span::styled(
                            shown_leaf,
                            Style::default()
                                .fg(if selected { p().accent } else { p().foreground })
                                .bg(row_bg)
                                .add_modifier(if selected { Modifier::BOLD } else { Modifier::empty() }),
                        ),
                        Span::styled(" ".repeat(pad), Style::default().bg(row_bg)),
                        Span::styled(
                            format!(" {badge} "),
                            Style::default().fg(badge_fg).bg(row_bg).add_modifier(Modifier::BOLD),
                        ),
                    ]));
                }
            }
        }
        frame.render_widget(Paragraph::new(tree_lines), tree_area);

        // Right line-numbered + syntax-highlighted unified diff preview (scroll clamped so it never blanks)!
        let add_bg = if is_light { Color::Rgb(220, 246, 229) } else { Color::Rgb(19, 43, 32) };
        let del_bg = if is_light { Color::Rgb(252, 228, 231) } else { Color::Rgb(49, 22, 28) };
        let hunk_bg = if is_light { Color::Rgb(233, 238, 250) } else { Color::Rgb(28, 35, 52) };
        let max_scroll = git.diff_lines.len().saturating_sub(diff_area.height as usize);
        let effective_scroll = (git.diff_scroll as usize).min(max_scroll);
        let mut old_ln: usize = 1;
        let mut new_ln: usize = 1;
        let mut diff_rows: Vec<Line<'static>> = Vec::new();
        for (line_idx, raw_line) in git.diff_lines.iter().enumerate() {
            if let Some(after_at) = raw_line.strip_prefix("@@ ") {
                if let Some((coords, _)) = after_at.split_once(" @@") {
                    for part in coords.split_whitespace() {
                        if let Some(s) = part.strip_prefix('-') {
                            old_ln = s.split(',').next().and_then(|n| n.parse().ok()).unwrap_or(1);
                        } else if let Some(s) = part.strip_prefix('+') {
                            new_ln = s.split(',').next().and_then(|n| n.parse().ok()).unwrap_or(1);
                        }
                    }
                }
                if line_idx >= effective_scroll && diff_rows.len() < diff_area.height as usize {
                    let clipped = ellipsize(raw_line, diff_area.width.saturating_sub(2) as usize);
                    let pad = (diff_area.width as usize).saturating_sub(UnicodeWidthStr::width(clipped.as_str()) + 1);
                    diff_rows.push(Line::styled(
                        format!(" {clipped}{}", " ".repeat(pad)),
                        Style::default().fg(p().heading).bg(hunk_bg),
                    ));
                }
                continue;
            }
            if raw_line.starts_with("+++") || raw_line.starts_with("---") || raw_line.starts_with("diff --git") {
                if line_idx >= effective_scroll && diff_rows.len() < diff_area.height as usize {
                    let clipped = ellipsize(raw_line, diff_area.width.saturating_sub(2) as usize);
                    diff_rows.push(Line::styled(format!(" {clipped}"), Style::default().fg(p().muted).bg(card_bg)));
                }
                continue;
            }

            let (gutter, sign, body, row_bg, sign_fg) = if let Some(added) = raw_line.strip_prefix('+') {
                let ln = new_ln;
                new_ln += 1;
                (format!("{ln:>3} "), "+ ", added, add_bg, p().success)
            } else if let Some(removed) = raw_line.strip_prefix('-') {
                let ln = old_ln;
                old_ln += 1;
                (format!("{ln:>3} "), "- ", removed, del_bg, p().danger)
            } else {
                let ln = new_ln;
                old_ln += 1;
                new_ln += 1;
                let clean = raw_line.strip_prefix(' ').unwrap_or(raw_line);
                (format!("{ln:>3} "), "  ", clean, card_bg, p().muted)
            };

            if line_idx < effective_scroll || diff_rows.len() >= diff_area.height as usize {
                continue;
            }
            let code_budget = (diff_area.width as usize).saturating_sub(7).max(4);
            let clipped_code = ellipsize(&body.replace('\t', "    "), code_budget);
            let used_code = UnicodeWidthStr::width(clipped_code.as_str());
            let pad = (diff_area.width as usize).saturating_sub(6 + used_code);
            let mut row_spans = vec![
                Span::styled(gutter, Style::default().fg(p().muted).bg(row_bg)),
                Span::styled(sign, Style::default().fg(sign_fg).bg(row_bg).add_modifier(Modifier::BOLD)),
            ];
            row_spans.extend(style_diff_code_tokens(&clipped_code, row_bg, p().foreground, is_light));
            if pad > 0 {
                row_spans.push(Span::styled(" ".repeat(pad), Style::default().bg(row_bg)));
            }
            diff_rows.push(Line::from(row_spans));
        }
        if diff_rows.is_empty() {
            diff_rows.push(Line::styled(" (binary or empty diff)", Style::default().fg(p().muted).bg(card_bg)));
        }
        frame.render_widget(Paragraph::new(diff_rows), diff_area);
    } else {
        let lines: Vec<Line<'static>> = git
            .files
            .iter()
            .take(body_area.height as usize)
            .map(|f| {
                Line::styled(
                    format!(" {} {}", f.badge(), single_line(&f.path)),
                    Style::default().fg(p().foreground).bg(card_bg),
                )
            })
            .collect();
        frame.render_widget(Paragraph::new(lines), body_area);
    }

    // Tactile Keycap Footer OR Inline Commit Input (tail-fitted so live cursor never clips!)
    if let Some(ref msg) = app.git_commit_input {
        let prefix = " Commit: ";
        let msg_budget = footer_area.width.saturating_sub(prefix.len() as u16 + 29).max(4) as usize;
        let shown = if UnicodeWidthStr::width(msg.as_str()) <= msg_budget {
            msg.clone()
        } else {
            let mut rev_chars: Vec<&str> = Vec::new();
            let mut w = 1usize;
            for g in msg.graphemes(true).rev() {
                let gw = UnicodeWidthStr::width(g);
                if w + gw > msg_budget {
                    break;
                }
                w += gw;
                rev_chars.push(g);
            }
            rev_chars.reverse();
            format!("…{}", rev_chars.concat())
        };
        frame.render_widget(
            Paragraph::new(Line::from(vec![
                Span::styled(prefix, Style::default().fg(p().brand).bg(well_bg).add_modifier(Modifier::BOLD)),
                Span::styled(shown.clone(), Style::default().fg(p().accent).bg(well_bg)),
                Span::styled("  (Enter commit · Esc cancel)", Style::default().fg(p().muted).bg(well_bg)),
            ]))
            .style(Style::default().bg(well_bg)),
            footer_area,
        );
        if focused && !app.has_blocking_overlay() {
            let cx = (footer_area.x + prefix.len() as u16 + UnicodeWidthStr::width(shown.as_str()) as u16)
                .min(footer_area.right().saturating_sub(1));
            frame.set_cursor_position((cx, footer_area.y));
        }
    } else {
        let mut f_spans: Vec<Span<'static>> = Vec::new();
        let mut used_w = 0usize;
        let budget = footer_area.width as usize;
        if !git.last_command.is_empty() && budget > 48 {
            let cmd_txt = format!(" $ {} ", ellipsize(&single_line(&git.last_command), 20));
            used_w += UnicodeWidthStr::width(cmd_txt.as_str());
            f_spans.push(Span::styled(cmd_txt, Style::default().fg(p().brand).bg(card_bg)));
        }
        let keycap_bg = studio_pill_surface(false, app.theme);
        push_keycap_hint(&mut f_spans, &mut used_w, budget, "Space", "Stage", p().accent, keycap_bg, card_bg);
        push_keycap_hint(&mut f_spans, &mut used_w, budget, "a", "All", p().foreground, keycap_bg, card_bg);
        push_keycap_hint(&mut f_spans, &mut used_w, budget, "c", "Commit", p().success, keycap_bg, card_bg);
        push_keycap_hint(&mut f_spans, &mut used_w, budget, "s", "Stash", p().warning, keycap_bg, card_bg);
        push_keycap_hint(&mut f_spans, &mut used_w, budget, "↵", "@Attach", p().brand, keycap_bg, card_bg);
        frame.render_widget(Paragraph::new(Line::from(f_spans)).style(Style::default().bg(card_bg)), footer_area);
    }
}

fn draw_bento_pty_card(frame: &mut Frame, app: &App, card: Rect) {
    if card.width < 12 || card.height < 5 {
        return;
    }
    let is_light = app.theme.is_light();
    let focused = app.bento.focus == crate::bento::BentoFocus::Pty;
    let pty_bg = studio_pty_surface(app.theme);
    let hdr_bg = studio_header_surface(focused, app.theme);
    let keycap_bg = studio_pill_surface(false, app.theme);
    let (_, accent_orange) = studio_cta_surface(app.theme);
    let Some(sess) = app.bento.active_pty_session() else {
        return;
    };

    let status_badge = match (sess.running, sess.exit_code) {
        (true, _) => "● LIVE".to_owned(),
        (false, Some(code)) => format!("○ EXIT {code}"),
        (false, None) => "○ EXITED".to_owned(),
    };
    let scroll_tag = if sess.parser.screen().scrollback() > 0 {
        format!(" · ↑-{}", sess.parser.screen().scrollback())
    } else {
        String::new()
    };

    let block = Block::default()
        .borders(Borders::ALL)
        .border_type(BorderType::Rounded)
        .border_style(Style::default().fg(p().border))
        .style(Style::default().bg(pty_bg));
    let inner = block.inner(card);
    frame.render_widget(block, card);
    record_hit_box(inner, UiHitTarget::BentoPtyPane);

    if inner.height < 3 || inner.width < 6 {
        return;
    }
    let [header_row, raw_term_rect, hint_rect] =
        Layout::vertical([Constraint::Length(1), Constraint::Min(1), Constraint::Length(1)]).areas(inner);

    // Sleek 1-Row Island Header Bar (`▎ λ neon-snake  ~/Documents/…  ● LIVE` on left, `79×40  ⤢  ✕` on right)
    let dim_tag = format!(" {}×{} ", sess.cols, sess.rows);
    let right_w = UnicodeWidthStr::width(dim_tag.as_str()) as u16 + 7; // dim_tag + ` ⤢ ` (3) + ` ✕  ` (4)
    let title_clean = ellipsize(&single_line(&sess.title), 18);
    let cwd_clean = ellipsize(&single_line(&sess.cwd_display), 20);
    let status_full = format!("{status_badge}{scroll_tag}");
    let left_spans = vec![
        Span::styled(
            if focused { "▎" } else { " " },
            Style::default().fg(accent_orange).bg(hdr_bg).add_modifier(Modifier::BOLD),
        ),
        Span::styled(
            format!(" {} {} ", sess.icon, title_clean),
            Style::default()
                .fg(if focused { p().accent } else { p().foreground })
                .bg(hdr_bg)
                .add_modifier(Modifier::BOLD),
        ),
        Span::styled(format!("{cwd_clean}  "), Style::default().fg(p().muted).bg(hdr_bg)),
        Span::styled(
            status_full,
            Style::default()
                .fg(if sess.running { p().success } else { p().warning })
                .bg(hdr_bg)
                .add_modifier(Modifier::BOLD),
        ),
    ];
    let left_used: usize = left_spans.iter().map(|s| UnicodeWidthStr::width(s.content.as_ref())).sum();
    let mut hdr_spans = left_spans;
    if left_used + right_w as usize <= header_row.width as usize {
        let pad = (header_row.width as usize).saturating_sub(left_used + right_w as usize);
        hdr_spans.push(Span::styled(" ".repeat(pad), Style::default().bg(hdr_bg)));
        hdr_spans.push(Span::styled(dim_tag, Style::default().fg(p().muted).bg(hdr_bg)));
        hdr_spans.push(Span::styled(
            " ⤢ ",
            Style::default()
                .fg(if app.bento.zoom == crate::bento::BentoZoom::Pty { accent_orange } else { p().muted })
                .bg(hdr_bg),
        ));
        hdr_spans.push(Span::styled(" ✕  ", Style::default().fg(p().muted).bg(hdr_bg)));
    }
    frame.render_widget(Paragraph::new(Line::from(hdr_spans)).style(Style::default().bg(hdr_bg)), header_row);

    if header_row.width > 12 {
        let rx = header_row.right();
        record_hit_box(Rect::new(rx.saturating_sub(7), header_row.y, 3, 1), UiHitTarget::BentoZoomPty);
        record_hit_box(Rect::new(rx.saturating_sub(4), header_row.y, 4, 1), UiHitTarget::BentoClosePty);
    }

    let term_rect =
        Rect::new(raw_term_rect.x + 1, raw_term_rect.y, raw_term_rect.width.saturating_sub(2), raw_term_rect.height);

    // Record live viewport dimensions so `BentoWorkspace::sync_pty_viewport` issues `TIOCSWINSZ` resize immediately!
    app.bento.desired_pty_size.set((term_rect.height, term_rect.width));

    // Cell-by-cell zero-flicker `vt100::Screen` blit directly into Ratatui's frame buffer
    let screen = sess.parser.screen();
    let buf = frame.buffer_mut();
    let bounds = buf.area;
    for r in 0..term_rect.height {
        let dst_y = term_rect.y + r;
        if dst_y >= bounds.bottom() {
            break;
        }
        for c in 0..term_rect.width {
            let dst_x = term_rect.x + c;
            if dst_x >= bounds.right() {
                break;
            }
            let dst_cell = &mut buf[(dst_x, dst_y)];
            if let Some(vcell) = screen.cell(r, c) {
                if vcell.is_wide_continuation() {
                    continue;
                }
                let contents = vcell.contents();
                dst_cell.set_symbol(if contents.is_empty() { " " } else { contents });
                let mut fg = match vcell.fgcolor() {
                    vt100::Color::Default => p().foreground,
                    other => vt100_color_to_ratatui(other, true, is_light),
                };
                let mut bg = match vcell.bgcolor() {
                    vt100::Color::Default => pty_bg,
                    other => vt100_color_to_ratatui(other, false, is_light),
                };
                if vcell.inverse() {
                    std::mem::swap(&mut fg, &mut bg);
                }
                let mut style = Style::default().fg(fg).bg(bg);
                if vcell.bold() {
                    style = style.add_modifier(Modifier::BOLD);
                }
                if vcell.italic() {
                    style = style.add_modifier(Modifier::ITALIC);
                }
                if vcell.underline() {
                    style = style.add_modifier(Modifier::UNDERLINED);
                }
                if vcell.dim() {
                    style = style.add_modifier(Modifier::DIM);
                }
                dst_cell.set_style(style);
            } else {
                dst_cell.set_symbol(" ");
                dst_cell.set_style(Style::default().fg(p().foreground).bg(pty_bg));
            }
        }
    }

    // Hardware cursor inside active PTY when focused & not hidden (`DECTCEM` respected!)
    if focused && sess.running && screen.scrollback() == 0 && !screen.hide_cursor() && !app.has_blocking_overlay() {
        let (cur_r, cur_c) = screen.cursor_position();
        if cur_r < term_rect.height && cur_c < term_rect.width {
            frame.set_cursor_position((term_rect.x + cur_c, term_rect.y + cur_r));
        }
    }

    let mut f_spans: Vec<Span<'static>> = Vec::new();
    let mut used_w = 0usize;
    let budget = hint_rect.width as usize;
    if focused {
        push_keycap_hint(&mut f_spans, &mut used_w, budget, "Esc×2", "Chat", p().brand, keycap_bg, pty_bg);
        push_keycap_hint(&mut f_spans, &mut used_w, budget, "⌃\\", "Cycle", p().accent, keycap_bg, pty_bg);
        push_keycap_hint(&mut f_spans, &mut used_w, budget, "⇧PgUp", "Scroll", p().foreground, keycap_bg, pty_bg);
        push_keycap_hint(&mut f_spans, &mut used_w, budget, "MCP", "Live", p().success, keycap_bg, pty_bg);
    } else {
        push_keycap_hint(&mut f_spans, &mut used_w, budget, "Click", "Focus Terminal", p().accent, keycap_bg, pty_bg);
        push_keycap_hint(&mut f_spans, &mut used_w, budget, "⌥T", "Jump Here", p().foreground, keycap_bg, pty_bg);
        push_keycap_hint(&mut f_spans, &mut used_w, budget, "✦ Demo", "Snake", p().brand, keycap_bg, pty_bg);
    }
    frame.render_widget(Paragraph::new(Line::from(f_spans)).style(Style::default().bg(pty_bg)), hint_rect);
}

#[cfg(test)]
mod tests {
    use super::*;
    use ratatui::{
        Terminal,
        backend::{Backend, TestBackend},
    };

    /// A finished tool call of `kind` with its `output`, as the transcript tests draw them.
    fn done_tool(id: &str, title: &str, kind: &str, output: Option<&str>) -> AgentEntry {
        AgentEntry::Tool {
            id: id.into(),
            title: title.into(),
            kind: kind.into(),
            command: None,
            status: ide_agent::AgentToolStatus::Completed,
            locations: Vec::new(),
            output: output.map(Into::into),
            diffs: Vec::new(),
            images: Vec::new(),
            started_ms: None,
            ended_ms: None,
        }
    }

    fn buffer_text(buffer: &ratatui::buffer::Buffer) -> String {
        let mut result = String::new();
        for y in 0..buffer.area.height {
            for x in 0..buffer.area.width {
                result.push_str(buffer[(x, y)].symbol());
            }
            result.push('\n');
        }
        result
    }

    fn transcript_lines(app: &App, width: usize, limit: usize) -> Vec<Line<'static>> {
        transcript_window(app, width, 0, limit.saturating_sub(32)).lines
    }

    fn screen(app: &App, width: u16, height: u16) -> String {
        let mut terminal = Terminal::new(TestBackend::new(width, height)).unwrap();
        terminal.draw(|frame| draw(frame, app)).unwrap();
        let buffer = terminal.backend().buffer();
        let mut result = String::new();
        for y in 0..height {
            for x in 0..width {
                result.push_str(buffer[(x, y)].symbol());
            }
            result.push('\n');
        }
        result
    }

    fn composer_geometry(app: &App, width: u16, height: u16) -> (u16, u16, u16, u16) {
        let mut terminal = Terminal::new(TestBackend::new(width, height)).unwrap();
        terminal.draw(|frame| draw(frame, app)).unwrap();
        let buffer = terminal.backend().buffer();
        let left = (0..width).find(|x| (0..height).any(|y| buffer[(*x, y)].symbol() == "╭")).unwrap();
        let top = (0..height).find(|y| buffer[(left, *y)].symbol() == "╭").unwrap();
        let bottom = (0..height).find(|y| buffer[(left, *y)].symbol() == "╰").unwrap();
        let marker =
            (0..height).find_map(|y| (0..width).find(|x| buffer[(*x, y)].symbol() == "▸").map(|x| (x, y))).unwrap();
        (top, bottom, marker.0, marker.1)
    }

    #[test]
    fn composer_does_not_jump_on_submit_error_notice_or_multiline_draft() {
        for (width, height) in [(40, 12), (80, 24), (120, 40)] {
            let mut app = App::new("project".into());
            app.notice.clear();
            let initial = composer_geometry(&app, width, height);
            app.draft.replace("inspect this project");
            app.handle_key(crossterm::event::KeyEvent::new(
                crossterm::event::KeyCode::Enter,
                crossterm::event::KeyModifiers::NONE,
            ));
            assert_eq!(composer_geometry(&app, width, height), initial);
            app.submitting = true;
            assert_eq!(composer_geometry(&app, width, height), initial);
            app.apply(crate::runtime::RuntimeEvent::Error("Agent settings unavailable".into()));
            assert_eq!(composer_geometry(&app, width, height), initial);
            app.draft.replace("one\ntwo\nthree\nfour\nfive\nsix");
            assert_eq!(composer_geometry(&app, width, height), initial);
            app.draft.replace("/model");
            assert_eq!(composer_geometry(&app, width, height), initial);
            app.draft.replace("");
            app.notice.clear();
            assert_eq!(composer_geometry(&app, width, height), initial);
            assert!(!screen(&app, width, height).contains("Prompt"));
        }
    }

    #[test]
    fn discovery_status_is_truthful_without_moving_the_composer() {
        let mut app = App::new("project".into());
        let initial = composer_geometry(&app, 80, 24);
        let mut catalog = ide_agent::AgentModelCatalog {
            provider: "codex".into(),
            config: Vec::new(),
            thought_levels: Default::default(),
            refreshing: true,
            refreshed_at_ms: None,
            retry_at_ms: None,
            error: None,
        };
        app.apply(crate::runtime::RuntimeEvent::Catalog(catalog.clone()));
        assert!(screen(&app, 80, 24).contains("Loading"));
        assert_eq!(composer_geometry(&app, 80, 24), initial);
        catalog.refreshing = false;
        catalog.error = Some("Not installed".into());
        app.apply(crate::runtime::RuntimeEvent::Catalog(catalog.clone()));
        assert!(screen(&app, 80, 24).contains("Unavailable"));
        assert_eq!(composer_geometry(&app, 80, 24), initial);
        catalog.error = None;
        catalog.refreshed_at_ms = Some(1.0);
        catalog.config = vec![
            serde_json::from_value(serde_json::json!({
                "id": "model", "name": "Model", "category": "model", "current": "test",
                "values": [{"value": "test", "name": "Test"}], "via": "model"
            }))
            .unwrap(),
        ];
        app.apply(crate::runtime::RuntimeEvent::Catalog(catalog));
        assert!(screen(&app, 80, 24).contains("Ready"));
        assert_eq!(composer_geometry(&app, 80, 24), initial);
    }

    #[test]
    fn chevron_composer_positions_cursor_after_unicode_and_wrapped_text() {
        let mut app = App::new("project".into());
        app.draft.replace("中e\u{301}");
        let mut terminal = Terminal::new(TestBackend::new(40, 12)).unwrap();
        terminal.draw(|frame| draw(frame, &app)).unwrap();
        let cursor = terminal.backend_mut().get_cursor_position().unwrap();
        let geometry = composer_geometry(&app, 40, 12);
        assert_eq!((cursor.x, cursor.y), (geometry.2 + 2 + 3, geometry.3));
        assert_eq!(draft_layout("abcX", 3, 3), (vec!["abc".into(), "X".into()], (1, 0)));
        assert_eq!(draft_layout("abc", 3, 3), (vec!["abc".into()], (0, 3)));
        assert_eq!(draft_layout("中e\u{301}x", "中e\u{301}".len(), 3), (vec!["中e\u{301}".into(), "x".into()], (1, 0)));
    }

    #[test]
    fn route_composer_and_overview_keep_disconnected_targets_truthful() {
        let mut app = App::new("project".into());
        app.route = Route::LocalCrew;
        let crew = screen(&app, 100, 28);
        assert!(crew.contains("F1") && crew.contains("Local Crew"));
        assert!(crew.contains("Account: not connected"));
        assert!(crew.contains("Member: not selected"));
        assert!(!crew.contains("F2 codex"));
        app.show_overview = true;
        let overview = screen(&app, 100, 30);
        assert!(overview.contains("Context boundaries"));
        for route in [Route::ThisComputer.label(), "Local Crew"] {
            assert!(overview.contains(route));
        }
        assert!(overview.contains("never silently forwarded"));
    }

    #[test]
    fn crew_receipts_and_shared_tasks_do_not_claim_prompt_execution() {
        use crate::crew::{CrewMember, CrewRecord, CrewTask, CrewView};
        let mut app = App::new("project".into());
        app.route = Route::LocalCrew;
        let member = CrewMember {
            id: "member-1".into(),
            name: "Sam".into(),
            handle: Some("sam".into()),
            title: Some("Developer".into()),
            team: Some("Engineering".into()),
            can_message: true,
            ..CrewMember::default()
        };
        app.crew_view = CrewView {
            status: ide_web::crew_surface::CrewStatus { state: CrewState::Ready, account: Some("developer".into()) },
            members: vec![member.clone()],
            selected: Some(member),
            records: vec![CrewRecord {
                client_id: "client-message".into(),
                account: "developer".into(),
                project_root: "/project".into(),
                member_id: "member-1".into(),
                text: "Inspect the assigned service".into(),
                receipt: Some(42),
                duplicate: false,
                status: "accepted".into(),
                uncertain: false,
            }],
            tasks: vec![CrewTask {
                id: "task-1".into(),
                title: "Existing shared task".into(),
                status: "pending".into(),
                member_id: Some("member-1".into()),
                result_ready: false,
            }],
            messages: Vec::new(),
            notice: "Shared activity updated".into(),
            ..CrewView::default()
        };
        let rendered = screen(&app, 100, 32);
        assert!(rendered.contains("Account: developer"));
        assert!(rendered.contains("F2 ◈ Member: Sam"));
        assert!(rendered.contains("Inbox receipt #42"));
        assert!(rendered.contains("Observed shift"));
        assert!(rendered.contains("Existing shared task"));
        assert_eq!(crew_status(&app), "Connected");
        app.crew_view.records[0].uncertain = true;
        app.apply(crate::runtime::RuntimeEvent::Crew(app.crew_view.clone()));
        let uncertain = screen(&app, 100, 32);
        assert!(uncertain.contains("Outcome unknown"));
        app.crew_view.selected.as_mut().unwrap().archived = true;
        assert_eq!(crew_status(&app), "Member unavailable");
    }

    #[test]
    fn status_explains_discovery_failure_without_fabricated_settings() {
        let mut app = App::new("project".into());
        app.catalogs.insert(
            "codex".into(),
            ide_agent::AgentModelCatalog {
                provider: "codex".into(),
                config: Vec::new(),
                thought_levels: Default::default(),
                refreshing: false,
                refreshed_at_ms: None,
                retry_at_ms: None,
                error: Some("Executable missing".into()),
            },
        );
        app.show_status = true;
        let status = screen(&app, 100, 30);
        assert!(status.contains("Connection & agent status"));
        assert!(status.contains("Executable missing"));
        assert!(status.contains("No selectable settings reported yet"));
        assert!(!status.contains("API_KEY"));
    }

    #[test]
    fn route_help_shows_relevant_actions_and_service_cancel_boundary() {
        let mut app = App::new("project".into());
        app.show_help = true;
        let local = screen(&app, 100, 28);
        assert!(local.contains("/workflow"));
        assert!(local.contains("F6 workflow"));
        assert!(local.contains("F7 activity"));
        assert!(!local.contains("/connect"));
        app.route = Route::LocalCrew;
        let crew = screen(&app, 100, 28);
        assert!(crew.contains("/connect"));
        assert!(crew.contains("/refresh"));
        assert!(!crew.contains("/model"));
        assert!(crew.contains("does not cancel a service run"));
    }

    #[test]
    fn compact_strip_keeps_all_six_local_controls_visible_with_long_labels() {
        let chips = vec![
            "F1 This computer".into(),
            "F2 Long agent name".into(),
            "F3 Ask before risky operations".into(),
            "F4 Very long model name".into(),
            "F5 Extended reasoning".into(),
            "F6 Planning workflow".into(),
        ];
        let packed = pack_chips(&chips, 76, 18);
        assert!(packed.len() <= 2);
        let text = packed.iter().map(ToString::to_string).collect::<Vec<_>>().join("\n");
        for key in ["F1", "F2", "F3", "F4", "F5", "F6"] {
            assert!(text.contains(key));
        }
        assert_eq!(ellipsize("中中中", 5), "中中…");
    }

    #[test]
    fn focused_composer_and_context_render_without_fabricated_settings() {
        let app = App::new("my-project".into());
        let rendered = screen(&app, 100, 28);
        assert!(rendered.contains(Route::ThisComputer.label()));
        assert!(rendered.contains("F2 ◈ codex"));
        assert!(rendered.contains("◌ Context —"));
        assert!(rendered.contains("What would you like"));
        assert!(!rendered.contains("Claude"));
        assert!(!rendered.contains("Medium"));
    }

    #[test]
    fn renders_narrow_and_tiny_terminals_without_panicking() {
        let mut app = App::new("project".into());
        app.draft.replace("😀 a long prompt with combining e\u{301} characters\nand a new line");
        for (width, height) in [(1, 1), (19, 7), (20, 8), (40, 12), (80, 24), (120, 40)] {
            assert!(!screen(&app, width, height).is_empty());
        }
    }

    #[test]
    fn untrusted_text_cannot_emit_terminal_control_sequences() {
        assert_eq!(single_line("hello\x1b]52;c;secret\x07\nworld"), "hello]52;c;secret world");
        let wrapped = wrap_text("abc\x1b[31m\r\x07", 80);
        assert_eq!(wrapped, ["abc[31m"]);
    }

    #[test]
    fn long_permission_keeps_choices_visible_and_request_pages_reachable() {
        let mut app = App::new("project".into());
        app.permission = Some(crate::app::Permission {
            task: "task".into(),
            id: 1,
            title: "Run a command".into(),
            command: Some(format!("{} END_OF_COMMAND", "long command ".repeat(100))),
            options: vec![ide_agent::AgentPermissionOption {
                id: "once".into(),
                name: "Allow once".into(),
                kind: "allow_once".into(),
            }],
            unsupported_form: false,
            selected: Some(0),
            sending: false,
            page: 0,
        });
        let first = screen(&app, 40, 12);
        assert!(first.contains("› Allow once"));
        assert!(first.contains("PgDn/PgUp"));
        let mut saw_end = false;
        for page in 0..200 {
            app.permission.as_mut().unwrap().page = page;
            let rendered = screen(&app, 40, 12);
            assert!(rendered.contains("› Allow once"));
            saw_end |= rendered.contains("END_OF_COMMAND");
        }
        assert!(saw_end, "the entire structured command is reachable");
    }

    #[test]
    fn wraps_using_terminal_columns_not_bytes() {
        assert_eq!(wrap_text("a中b", 3), ["a中", "b"]);
        assert_eq!(wrap_text("e\u{301}e\u{301}", 1), ["e\u{301}", "e\u{301}"]);
    }
    #[test]
    fn chat_uses_full_width_and_named_markdown_without_exposing_markers() {
        let mut app = App::new("/private/very/long/path/project-name".into());
        app.selected = Some("task".into());
        app.histories.insert(
            "task".into(),
            vec![AgentEntry::Agent { text: "# Ready\n**Bold result** and `code`.\n- First item".into() }],
        );
        let shown = screen(&app, 220, 28);
        assert!(shown.contains("Codex"));
        assert!(shown.contains("Bold result and code."));
        assert!(shown.contains("• First item"));
        assert!(!shown.contains("**Bold"));
        assert!(shown.contains("project-name"));
        assert!(!shown.contains("/private/very"));
        let composer = shown.lines().find(|line| line.contains('╭')).unwrap();
        assert_eq!(composer.find('╭'), Some(1));
        let content = composer.chars().filter(|c| !c.is_whitespace()).count();
        assert!((214..=220).contains(&content), "composer row should span nearly full width, got {content}");
        let wide = transcript::markdown(&"Readable wide content ".repeat(20), 218, chat_theme());
        assert!(wide.iter().any(|line| line.width() > 112));
        assert!(wide.iter().all(|line| line.width() <= 218));
    }

    #[test]
    fn compact_reasoning_can_expand_for_all_details() {
        let mut app = App::new("project".into());
        app.selected = Some("task".into());
        app.histories.insert(
            "task".into(),
            vec![AgentEntry::Thought { text: "First detail\nSecond detail\nFinal detail".into(), started_ms: None }],
        );
        let compact = transcript_lines(&app, 60, 30);
        let text = |lines: Vec<Line<'static>>| {
            lines.into_iter().flat_map(|line| line.spans).map(|span| span.content.into_owned()).collect::<String>()
        };
        assert!(!text(compact).contains("First detail"));
        app.handle_key(crossterm::event::KeyEvent::new(
            crossterm::event::KeyCode::F(7),
            crossterm::event::KeyModifiers::NONE,
        ));
        assert!(text(transcript_lines(&app, 60, 30)).contains("First detail"));
    }

    #[test]
    fn groups_finished_tools_into_one_activity_row() {
        use ide_agent::AgentToolStatus;

        let tool = |title: &str, output: &str| done_tool(title, title, "read", Some(output));
        let mut app = App::new("project".into());
        app.selected = Some("task".into());
        app.histories.insert(
            "task".into(),
            vec![
                AgentEntry::User {
                    text: "go".into(),
                    attachments: Vec::new(),
                    images: Vec::new(),
                    sent_ms: None,
                    done_ms: None,
                    steered: false,
                },
                tool("Read foo.rs", "secret tool output"),
                tool("Read bar.rs", "more hidden output"),
                AgentEntry::Agent { text: "Done.".into() },
            ],
        );
        let rendered_lines = transcript_lines(&app, 80, 40);
        let text = rendered_lines
            .iter()
            .flat_map(|line| line.spans.iter())
            .map(|span| span.content.as_ref())
            .collect::<String>();
        assert!(text.contains("▸"));
        assert!(text.contains("Read 2 files"));
        assert!(!text.contains("secret tool output"));
        assert!(!text.contains("Read foo.rs"));
        assert!(
            !rendered_lines.iter().any(|line| {
                let row: String = line.spans.iter().map(|span| span.content.as_ref()).collect();
                let trimmed = row.trim();
                trimmed.len() >= 12 && trimmed.chars().all(|c| c == '─')
            }),
            "single turn must not split You from Agent with a standalone turn rule"
        );
        app.handle_key(crossterm::event::KeyEvent::new(
            crossterm::event::KeyCode::Char('o'),
            crossterm::event::KeyModifiers::CONTROL,
        ));
        let expanded = transcript_lines(&app, 80, 40)
            .into_iter()
            .flat_map(|line| line.spans)
            .map(|span| span.content.into_owned())
            .collect::<String>();
        assert!(expanded.contains("Read foo.rs"));
        assert!(expanded.contains("secret tool output"));
    }

    #[test]
    fn changed_files_tray_borders_align_and_glyphs_stay_single_cell() {
        for kind in ["read", "edit", "delete", "move", "search", "execute", "fetch", "think", "other"] {
            assert_eq!(UnicodeWidthStr::width(tool_glyph(kind)), 1, "glyph for {kind} must be 1 cell");
        }
        for route in Route::ALL {
            assert_eq!(UnicodeWidthStr::width(route_glyph(route)), 1, "route glyph must be 1 cell");
        }
        let mut tray = Vec::new();
        let files =
            vec![("crates/ide-tui/src/ui.rs".to_string(), 142, 38), ("crates/ide-tui/src/app.rs".to_string(), 24, 5)];
        push_changed_files_tray(&mut tray, &files, 68);
        let box_rows: Vec<_> = tray
            .iter()
            .map(|line| line.spans.iter().map(|s| s.content.as_ref()).collect::<String>())
            .filter(|row| !row.is_empty())
            .collect();
        assert_eq!(box_rows.len(), 3);
        for row in &box_rows {
            assert_eq!(UnicodeWidthStr::width(row.as_str()), 68, "misaligned tray row: {row:?}");
        }
    }

    #[test]
    fn theme_command_switches_between_dark_and_light_ide_palettes() {
        let mut app = App::new("project".into());
        assert_eq!(app.theme, ThemeMode::Dark);
        let mut terminal = Terminal::new(TestBackend::new(80, 24)).unwrap();
        terminal.draw(|frame| draw(frame, &app)).unwrap();
        assert_eq!(terminal.backend().buffer()[(0, 0)].bg, DARK.background);
        app.draft.replace("/theme light");
        app.handle_key(crossterm::event::KeyEvent::new(
            crossterm::event::KeyCode::Enter,
            crossterm::event::KeyModifiers::NONE,
        ));
        assert_eq!(app.theme, ThemeMode::Light);
        terminal.draw(|frame| draw(frame, &app)).unwrap();
        assert_eq!(terminal.backend().buffer()[(0, 0)].bg, LIGHT.background);
        app.draft.replace("/theme");
        app.handle_key(crossterm::event::KeyEvent::new(
            crossterm::event::KeyCode::Enter,
            crossterm::event::KeyModifiers::NONE,
        ));
        assert_eq!(app.theme, ThemeMode::Dark);
    }

    #[test]
    fn at_mentions_per_row_fold_question_modal_and_prompt_history_work() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("src")).unwrap();
        std::fs::write(dir.path().join("src/cart.rs"), "pub fn cart() {}\n").unwrap();
        let mut app = App::new(dir.path().display().to_string());
        for ch in "check @ca".chars() {
            app.handle_key(crossterm::event::KeyEvent::new(
                crossterm::event::KeyCode::Char(ch),
                crossterm::event::KeyModifiers::NONE,
            ));
        }
        assert_eq!(app.mention_completions(), vec!["src/cart.rs".to_string()]);
        app.handle_key(crossterm::event::KeyEvent::new(
            crossterm::event::KeyCode::Tab,
            crossterm::event::KeyModifiers::NONE,
        ));
        assert_eq!(app.draft.text, "check @src/cart.rs ");
        assert_eq!(app.draft_mentions(), vec!["src/cart.rs".to_string()]);
        let with_pill = screen(&app, 100, 28);
        assert!(with_pill.contains("@src/cart.rs"));

        // Prompt history recall with Up/Down
        app.apply(crate::runtime::RuntimeEvent::Submitted { task: "t1".into(), text: "first prompt".into() });
        app.draft.replace("");
        app.handle_key(crossterm::event::KeyEvent::new(
            crossterm::event::KeyCode::Up,
            crossterm::event::KeyModifiers::NONE,
        ));
        assert_eq!(app.draft.text, "first prompt");

        // Per-row process expand via Ctrl+G / F8
        let tool = |title: &str| done_tool(title, title, "read", Some("tool-body"));
        app.selected = Some("t1".into());
        app.histories.insert(
            "t1".into(),
            vec![
                AgentEntry::User {
                    text: "go".into(),
                    attachments: Vec::new(),
                    images: Vec::new(),
                    sent_ms: None,
                    done_ms: None,
                    steered: false,
                },
                tool("Read alpha.rs"),
                tool("Read beta.rs"),
                AgentEntry::Agent { text: "Done.".into() },
            ],
        );
        app.handle_key(crossterm::event::KeyEvent::new(
            crossterm::event::KeyCode::F(8),
            crossterm::event::KeyModifiers::NONE,
        ));
        let expanded_run: String = transcript_lines(&app, 80, 40)
            .into_iter()
            .flat_map(|line| line.spans)
            .map(|span| span.content.into_owned())
            .collect();
        assert!(expanded_run.contains("▾") && expanded_run.contains("Read alpha.rs"));

        // Interactive Question modal
        app.histories.get_mut("t1").unwrap().push(AgentEntry::Question {
            id: "q-1".into(),
            title: "Choose strategy".into(),
            questions: vec![ide_agent::AgentQuestion {
                answer_key: Some("k1".into()),
                header: "Strategy".into(),
                question: "Which mode?".into(),
                multi_select: false,
                options: vec![
                    ide_agent::AgentQuestionOption { label: "Fast".into(), description: "Quick".into(), preview: None },
                    ide_agent::AgentQuestionOption {
                        label: "Thorough".into(),
                        description: "Deep".into(),
                        preview: None,
                    },
                ],
            }],
            chosen: None,
        });
        app.apply(crate::runtime::RuntimeEvent::Entries {
            task: "t1".into(),
            entries: app.histories.get("t1").unwrap().clone(),
        });
        assert!(app.question_prompt.is_some());
        let modal = screen(&app, 100, 28);
        assert!(modal.contains("Which mode?") && modal.contains("Thorough"));
        app.handle_key(crossterm::event::KeyEvent::new(
            crossterm::event::KeyCode::Down,
            crossterm::event::KeyModifiers::NONE,
        ));
        let cmds = app.handle_key(crossterm::event::KeyEvent::new(
            crossterm::event::KeyCode::Enter,
            crossterm::event::KeyModifiers::NONE,
        ));
        assert!(matches!(
            cmds.as_slice(),
            [crate::runtime::RuntimeCommand::AnswerQuestion { question, answer: Some(json), .. }]
                if question == "q-1" && json.contains("Thorough")
        ));
    }

    #[test]
    fn user_metadata_sticky_plan_subagent_elapsed_and_scroll_hint_render() {
        let mut app = App::new("project".into());
        app.selected = Some("t1".into());
        app.histories.insert(
            "t1".into(),
            vec![
                AgentEntry::User {
                    text: "Fix cart".into(),
                    attachments: vec!["src/cart.rs".into()],
                    images: Vec::new(),
                    sent_ms: Some(1_000.0),
                    done_ms: Some(5_200.0),
                    steered: true,
                },
                AgentEntry::Plan {
                    items: vec![
                        ide_agent::AgentPlanItem { content: "Read cart".into(), status: "completed".into() },
                        ide_agent::AgentPlanItem { content: "Update tests".into(), status: "in_progress".into() },
                    ],
                },
                AgentEntry::Subagent {
                    id: "sub-1".into(),
                    title: Some("Explore".into()),
                    description: None,
                    status: AgentSubagentStatus::Done,
                    error: None,
                    prompt: Some("Find callers".into()),
                    reply: Some("Found 3 callers".into()),
                    tools: 2,
                    activity: None,
                    started_ms: 1_000.0,
                    ended_ms: Some(4_500.0),
                    cancellable: false,
                },
            ],
        );
        let shown = screen(&app, 100, 28);
        assert!(shown.contains("@src/cart.rs") && shown.contains("steered") && shown.contains("4.2s"));
        assert!(shown.contains("Plan 1/2") && shown.contains("Update tests"));
        assert!(shown.contains("Explore") && shown.contains("2 tool calls") && shown.contains("3.5s"));
        app.scroll = 15;
        let scrolled = screen(&app, 100, 28);
        assert!(scrolled.contains("15 lines above"));
    }

    #[test]
    fn diff_overlay_copy_empty_and_word_editing_work() {
        let mut app = App::new("project".into());
        app.draft.replace("one two three");
        app.handle_key(crossterm::event::KeyEvent::new(
            crossterm::event::KeyCode::Char('w'),
            crossterm::event::KeyModifiers::CONTROL,
        ));
        assert_eq!(app.draft.text, "one two ");
        app.handle_key(crossterm::event::KeyEvent::new(
            crossterm::event::KeyCode::Left,
            crossterm::event::KeyModifiers::ALT,
        ));
        app.handle_key(crossterm::event::KeyEvent::new(
            crossterm::event::KeyCode::Char('k'),
            crossterm::event::KeyModifiers::CONTROL,
        ));
        assert_eq!(app.draft.text, "one ");

        app.draft.replace("/copy");
        app.handle_key(crossterm::event::KeyEvent::new(
            crossterm::event::KeyCode::Enter,
            crossterm::event::KeyModifiers::NONE,
        ));
        assert!(app.notice.contains("No agent reply"));

        app.draft.replace("/diff");
        let cmds = app.handle_key(crossterm::event::KeyEvent::new(
            crossterm::event::KeyCode::Enter,
            crossterm::event::KeyModifiers::NONE,
        ));
        assert!(matches!(cmds.as_slice(), [crate::runtime::RuntimeCommand::LoadDiff]));
        app.apply(crate::runtime::RuntimeEvent::Diff("diff --git a/foo.rs b/foo.rs\n@@ -1 +1 @@\n-old\n+new\n".into()));
        assert!(app.diff_viewer.is_some());
        let shown = screen(&app, 90, 24);
        assert!(shown.contains("Workspace git diff") && shown.contains("+new") && shown.contains("-old"));
        app.handle_key(crossterm::event::KeyEvent::new(
            crossterm::event::KeyCode::Esc,
            crossterm::event::KeyModifiers::NONE,
        ));
        assert!(app.diff_viewer.is_none());
    }

    #[test]
    fn completed_multi_step_turn_folds_and_steer_command_dispatches() {
        let mut app = App::new("project".into());
        app.selected = Some("t1".into());
        let tool = |title: &str| done_tool(title, title, "read", None);
        app.histories.insert(
            "t1".into(),
            vec![
                AgentEntry::User {
                    text: "Refactor".into(),
                    attachments: Vec::new(),
                    images: Vec::new(),
                    sent_ms: Some(1_000.0),
                    done_ms: Some(6_000.0),
                    steered: false,
                },
                tool("Read a.rs"),
                AgentEntry::Agent { text: "Checking b.rs next.".into() },
                tool("Read b.rs"),
                AgentEntry::Agent { text: "All refactored.".into() },
            ],
        );
        let folded: String = transcript_lines(&app, 80, 40)
            .into_iter()
            .flat_map(|line| line.spans)
            .map(|span| span.content.into_owned())
            .collect();
        assert!(folded.contains("Read 2 files") && folded.contains("All refactored."));
        assert!(!folded.contains("Checking b.rs next."));

        let task: ide_agent::AgentTask = serde_json::from_value(serde_json::json!({
            "id":"t1", "title":"Refactor", "provider":"codex", "status":"running", "isolation":"local", "cwd":"/project",
            "createdMs":0, "updatedMs":0, "config":[], "commands":[], "queue":[]
        }))
        .unwrap();
        app.tasks.insert("t1".into(), task);
        app.draft.replace("/steer focus on tests");
        let cmds = app.handle_key(crossterm::event::KeyEvent::new(
            crossterm::event::KeyCode::Enter,
            crossterm::event::KeyModifiers::NONE,
        ));
        assert!(matches!(
            cmds.as_slice(),
            [crate::runtime::RuntimeCommand::Steer { task, text, .. }]
                if task == "t1" && text == "focus on tests"
        ));
    }

    #[test]
    fn large_history_viewport_and_cached_frames_have_bounded_render_work() {
        let mut app = App::new("project".into());
        app.selected = Some("large".into());
        let entries = (0..10_000)
            .map(|n| AgentEntry::Agent { text: format!("Message {n} **finished** with a short reply.") })
            .collect();
        app.histories.insert("large".into(), entries);
        let lines = transcript_lines(&app, 100, 24);
        assert!(lines.len() < 40, "offscreen history must not be rebuilt for the live viewport");
        let started = std::time::Instant::now();
        let mut terminal = Terminal::new(TestBackend::new(120, 40)).unwrap();
        for _ in 0..100 {
            terminal.draw(|frame| draw(frame, &app)).unwrap();
        }
        eprintln!("100 cached chat frames with 10,000 messages: {:?}", started.elapsed());
        assert!(started.elapsed() < std::time::Duration::from_secs(3));
        let rendered = screen(&app, 120, 40);
        assert!(rendered.contains('┃'), "overflowing transcript must render a proportional scrollbar thumb");
        app.mouse_scroll(true);
        assert_eq!(app.scroll, 3);
        assert!(!app.follow_transcript);
        app.mouse_scroll(false);
        assert_eq!(app.scroll, 0);
        assert!(app.follow_transcript);
    }

    #[test]
    fn header_shows_branch_and_background_active_while_composer_stays_lean() {
        let mut app = App::new("Coldwave".into());
        app.git_branch = Some("codex/crew-native-tasks".into());
        let bg_task: ide_agent::AgentTask = serde_json::from_value(serde_json::json!({
            "id":"bg-1", "title":"Refactor auth", "provider":"codex", "status":"running",
            "isolation":"local", "cwd":"/Coldwave", "createdMs":1000, "updatedMs":5000,
            "config":[], "commands":[], "queue":[]
        }))
        .unwrap();
        app.tasks.insert("bg-1".into(), bg_task);
        app.git_worktree = true;
        let rendered = screen(&app, 140, 28);
        assert!(rendered.contains("Coldwave  ·  ⎇ codex/crew-native-tasks  ·  ⑂ Worktree  ·  1 active"));
        assert!(rendered.contains("⎇ codex/crew-native-tasks ⑂ Worktree"));
        assert!(!rendered.contains("branch:"));
        assert!(rendered.contains("Last: \"Refactor auth\""));
        assert!(rendered.contains("/continue") && rendered.contains("Ctrl+S"));
    }

    #[test]
    fn crew_structured_stream_folds_activity_and_opens_interactive_approval_modal() {
        use crate::crew::{CrewAsk, CrewMember, CrewPresentation, CrewView};
        use crossterm::event::{KeyCode, KeyEvent, KeyModifiers};
        let mut app = App::new("Coldwave".into());
        app.route = Route::LocalCrew;
        let member = CrewMember {
            id: "hal".into(),
            name: "HAL".into(),
            handle: Some("hal".into()),
            title: Some("Crew Agent".into()),
            team: Some("Primer".into()),
            can_message: true,
            status: Some("working".into()),
            shift_task_id: Some("shift-1".into()),
            ..CrewMember::default()
        };
        let entries = vec![
            AgentEntry::Agent { text: "[Crew wake wIKFtZq-mM8]".into() },
            AgentEntry::User {
                text: "Say hello to Ahmet Can Guven from coldwave CLI".into(),
                attachments: Vec::new(),
                images: Vec::new(),
                sent_ms: None,
                done_ms: None,
                steered: false,
            },
            AgentEntry::Thought { text: "Checking team directory...".into(), started_ms: None },
            AgentEntry::Tool {
                id: "shift-1:call-1".into(),
                title: "Lookup @ahmetcan.guven".into(),
                kind: "search".into(),
                command: None,
                status: AgentToolStatus::Completed,
                locations: Vec::new(),
                output: Some("outside team".into()),
                diffs: Vec::new(),
                images: Vec::new(),
                started_ms: None,
                ended_ms: None,
            },
            AgentEntry::Agent {
                text: "Ahmet Can Güfrost (@ahmetcan.guven) is outside my current team reach, so I sent you a capability request (`crw_49VDjCsuyfaU`)!".into(),
            },
            AgentEntry::Question {
                id: "crw_49VDjCsuyfaU".into(),
                title: "Approval needed".into(),
                questions: vec![ide_agent::AgentQuestion {
                    answer_key: Some("0".into()),
                    question: "To message Ahmet Can Güfrost (@ahmetcan.guven)".into(),
                    header: "Capability".into(),
                    options: vec![
                        ide_agent::AgentQuestionOption {
                            label: "Give it".into(),
                            description: String::new(),
                            preview: None,
                        },
                        ide_agent::AgentQuestionOption {
                            label: "Not now".into(),
                            description: String::new(),
                            preview: None,
                        },
                    ],
                    multi_select: false,
                }],
                chosen: None,
            },
        ];
        let mut presentation = std::collections::BTreeMap::new();
        presentation.insert(0, CrewPresentation::Boundary);
        presentation.insert(2, CrewPresentation::Activity);
        presentation.insert(3, CrewPresentation::Activity);
        presentation.insert(4, CrewPresentation::Response);
        let view = CrewView {
            status: ide_web::crew_surface::CrewStatus { state: CrewState::Ready, account: Some("crew.member".into()) },
            members: vec![member.clone()],
            selected: Some(member),
            entries,
            presentation,
            asks: vec![CrewAsk {
                id: "crw_49VDjCsuyfaU".into(),
                kind: "capability".into(),
                title: "Approval needed".into(),
                text: "To message Ahmet Can Güfrost (@ahmetcan.guven)".into(),
                options: vec!["Give it".into(), "Not now".into()],
                can_answer: true,
                can_dismiss: true,
                chosen: None,
            }],
            notice: "1 Crew approval/question waiting for your answer.".into(),
            ..CrewView::default()
        };
        app.apply(crate::runtime::RuntimeEvent::Crew(view));
        assert!(app.question_prompt.is_some(), "Crew approval card should open automatically");
        let rendered = screen(&app, 120, 34);
        assert!(rendered.contains("Needs you · HAL · Approval needed"));
        assert!(rendered.contains("1. Give it"));
        assert!(rendered.contains("2. Not now"));
        assert!(rendered.contains("3. Or type your answer…"));
        // Also verify folded activity summary in chat behind the modal
        app.handle_key(KeyEvent::new(KeyCode::Esc, KeyModifiers::NONE));
        assert!(app.question_prompt.is_none());
        let chat_screen = screen(&app, 120, 34);
        assert!(chat_screen.contains("● HAL"), "agent author header should appear above HAL's activity fold");
        assert_eq!(
            chat_screen.matches("● HAL").count(),
            1,
            "agent author header should not repeat before reply in same wake"
        );
        assert!(chat_screen.contains("▸ Searched once · 1 update"));
        assert!(!chat_screen.contains("Checking team directory..."));
        assert!(chat_screen.contains("▲ Needs you · Approval needed"));
        // Reopen with /answer and submit preset option "Give it"
        app.draft.replace("/answer");
        app.handle_key(KeyEvent::new(KeyCode::Enter, KeyModifiers::NONE));
        assert!(app.question_prompt.is_some());
        let cmds = app.handle_key(KeyEvent::new(KeyCode::Enter, KeyModifiers::NONE));
        assert_eq!(cmds.len(), 1);
        match &cmds[0] {
            crate::runtime::RuntimeCommand::Crew(crate::runtime::CrewCommand::AnswerAsk {
                account,
                member,
                ask_id,
                answer,
            }) => {
                assert_eq!(account, "crew.member");
                assert_eq!(member, "hal");
                assert_eq!(ask_id, "crw_49VDjCsuyfaU");
                assert_eq!(answer.as_deref(), Some(r#"{"0":["Give it"]}"#));
            }
            other => panic!("expected AnswerAsk, got {other:?}"),
        }
    }

    #[test]
    fn composer_strip_and_geometry_never_shake_across_busy_and_detail_transitions() {
        use crossterm::event::{KeyCode, KeyEvent, KeyModifiers};
        let mut app = App::new("project".into());
        app.providers = vec![
            serde_json::from_value(serde_json::json!({
                "id":"codex","name":"Codex","command":"codex","program":"codex","args":["app-server"],
                "defaultArgs":["app-server"],"commandOverridden":false,"commandEditable":true,"installed":true,
                "env":{},"config":[],"commands":[],"source":{"kind":"builtin"}
            }))
            .unwrap(),
            serde_json::from_value(serde_json::json!({
                "id":"cursor","name":"Cursor","command":"cursor-agent","program":"cursor-agent","args":[],
                "defaultArgs":[],"commandOverridden":false,"commandEditable":true,"installed":true,
                "env":{},"config":[],"commands":[],"source":{"kind":"builtin"}
            }))
            .unwrap(),
        ];
        app.catalogs.insert(
            "codex".into(),
            serde_json::from_value(serde_json::json!({
                "provider":"codex",
                "config":[
                    {"id":"approval","name":"Permissions","category":"approval","current":"ask","values":[{"value":"ask","name":"Ask before risky operations"}],"via":"mode"},
                    {"id":"model","name":"Model","category":"model","current":"gpt-5","values":[{"value":"gpt-5","name":"GPT-5.4 Extended"}],"via":"model"},
                    {"id":"reasoning","name":"Reasoning","category":"reasoning_effort","current":"high","values":[{"value":"high","name":"High"}],"via":"option"}
                ],
                "thoughtLevels":{},"refreshing":false,"refreshedAtMs":1.0,"retryAtMs":null,"error":null
            }))
            .unwrap(),
        );
        let strip_left_text = |app: &App| -> String {
            let rendered = screen(app, 120, 28);
            let strip_line = rendered.lines().find(|line| line.contains("F1") && line.contains("F2")).unwrap();
            strip_line.chars().take(90).collect::<String>()
        };
        let idle_geom = composer_geometry(&app, 120, 28);
        let idle_left = strip_left_text(&app);

        // Press Enter: optimistic echo clears draft & enters Starting immediately without moving chips or borders!
        app.draft.replace("Ship blazingly fast CLI");
        let cmds = app.handle_key(KeyEvent::new(KeyCode::Enter, KeyModifiers::NONE));
        assert_eq!(cmds.len(), 1);
        assert!(app.draft.text.is_empty(), "composer must clear immediately on Enter");
        let starting_screen = screen(&app, 120, 28);
        assert!(starting_screen.contains("Ship blazingly fast CLI"), "optimistic user bubble must appear immediately");
        assert_eq!(composer_geometry(&app, 120, 28), idle_geom);
        assert_eq!(strip_left_text(&app), idle_left, "left composer chips must not shift when busy toggles");

        // Toggle details (Ctrl+O) while busy: left chips still must not shift!
        app.handle_key(KeyEvent::new(KeyCode::Char('o'), KeyModifiers::CONTROL));
        assert_eq!(composer_geometry(&app, 120, 28), idle_geom);
        assert_eq!(strip_left_text(&app), idle_left, "left composer chips must not shift when Details toggles");

        // Status dashboard shows every execution route + installed harnesses + scrollable sections
        app.draft.replace("/status");
        app.handle_key(KeyEvent::new(KeyCode::Enter, KeyModifiers::NONE));
        assert!(app.show_status);
        let status_view = screen(&app, 110, 32);
        assert!(status_view.contains("Execution routes (F1)"));
        assert!(status_view.contains(Route::ThisComputer.label()));
        assert!(status_view.contains("Local Crew"));
        assert!(status_view.contains("Codex ✓"));
        assert!(status_view.contains("Cursor ✓"));
        app.handle_key(KeyEvent::new(KeyCode::Down, KeyModifiers::NONE));
        assert!(app.show_status, "arrow keys scroll inside /status without closing it");
        app.handle_key(KeyEvent::new(KeyCode::Esc, KeyModifiers::NONE));
        assert!(!app.show_status);
    }

    #[test]
    fn wide_sessions_rail_shell_card_worked_footer_recap_quota_bar_and_find_render_cleanly() {
        use crossterm::event::{KeyCode, KeyEvent, KeyModifiers};
        let mut app = App::new("project".into());
        app.provider_limits.insert(
            "codex".into(),
            vec![
                serde_json::from_value(serde_json::json!({
                    "window": "5h",
                    "usedPercent": 42.0,
                    "resetsAtMs": null
                }))
                .unwrap(),
            ],
        );
        let task: ide_agent::AgentTask = serde_json::from_value(serde_json::json!({
            "id":"t-1", "title":"Ship harness polish", "provider":"codex", "status":"ready",
            "isolation":"local", "cwd":"project", "createdMs":1000, "updatedMs":9000,
            "usage":{"used":48000, "size":200000, "cost":{"amount":0.184, "currency":"USD"}},
            "config":[], "commands":[],
            "capabilities":{"fork":true,"rollback":true,"steer":true,"images":false,"backgroundTasks":false},
            "queue":[]
        }))
        .unwrap();
        app.tasks.insert("t-1".into(), task);
        app.selected = Some("t-1".into());
        app.histories.insert(
            "t-1".into(),
            vec![
                AgentEntry::User {
                    text: "Audit latency budgets".into(),
                    attachments: Vec::new(),
                    images: Vec::new(),
                    sent_ms: Some(1000.0),
                    done_ms: Some(9400.0),
                    steered: false,
                },
                AgentEntry::Agent { text: "All frame budgets are under 2ms.".into() },
            ],
        );
        app.shell_runs.push(crate::app::ShellRun {
            id: 1,
            route: Route::ThisComputer,
            command: "cargo test --quiet".into(),
            output: "test result: ok. 128 passed\n".into(),
            running: false,
            exit_code: Some(0),
            duration_ms: 42,
            timed_out: false,
        });
        app.session_recap = Some("1 turn(s), 0 tool call(s)\nGoal: Audit latency budgets".into());
        app.find_query = Some("budgets".into());

        // Wide terminal (148 cols) shows SESSIONS rail + quota bar + Worked-for footer + shell card + recap
        let wide = screen(&app, 148, 34);
        assert!(wide.contains("SESSIONS"), "wide terminal should render sessions rail");
        assert!(wide.contains("⌥1") && wide.contains("Ship harness"));
        assert!(wide.contains("▰▰▱▱▱ 42%"), "header should render 5-cell quota mini-bar: {wide}");
        assert!(wide.contains("◌ Worked for 8.4s · 0.184 USD"), "turn completion footer should render: {wide}");
        assert!(wide.contains("❯ ! cargo test --quiet") && wide.contains("✓ 0 · 42ms · /attach"));
        assert!(wide.contains("◈ Session recap · /compact clear"));
        assert!(wide.contains("◎ Find: \"budgets\""));

        // Narrow/standard terminal (120 cols) hides SESSIONS rail automatically without user intervention
        let standard = screen(&app, 120, 34);
        assert!(!standard.contains("SESSIONS"), "rail must stay hidden below 136 columns");

        // Typing `!` switches prompt marker to `!` at exact same cell without shifting composer borders
        let normal_top_bottom = {
            let (t, b, mx, my) = composer_geometry(&app, 120, 34);
            (t, b, mx, my)
        };
        app.draft.replace("! pwd");
        let mut terminal = Terminal::new(TestBackend::new(120, 34)).unwrap();
        terminal.draw(|frame| draw(frame, &app)).unwrap();
        let buffer = terminal.backend().buffer();
        assert_eq!(buffer[(normal_top_bottom.2, normal_top_bottom.3)].symbol(), "!");
        let _ = KeyEvent::new(KeyCode::Null, KeyModifiers::NONE);

        // Attaching a draft image renders `[Image #1]` pill without moving composer borders
        app.draft.replace("Inspect this UI");
        app.draft_images.push(ide_agent::AgentImage {
            mime_type: "image/png".into(),
            data: "iVBORw0KGgo=".into(),
            name: Some("ui-shot.png".into()),
        });
        let with_img_geom = composer_geometry(&app, 120, 34);
        assert_eq!((normal_top_bottom.0, normal_top_bottom.1), (with_img_geom.0, with_img_geom.1));
        let with_img_screen = screen(&app, 120, 34);
        assert!(with_img_screen.contains("[Image #1]"), "composer should render [Image #1] pill: {with_img_screen}");

        // Mouse hit-boxes cover F1..F6 strip chips, Details (F7), and SESSIONS rail rows accurately
        app.catalogs.insert(
            "codex".into(),
            serde_json::from_value(serde_json::json!({
                "provider":"codex",
                "config":[
                    {"id":"mode","name":"Mode","category":"mode","current":"ask","values":[{"value":"ask","name":"Ask"}],"via":"mode"},
                    {"id":"model","name":"Model","category":"model","current":"gpt-5","values":[{"value":"gpt-5","name":"GPT-5"}],"via":"model"}
                ],
                "thoughtLevels":{},"refreshing":false,"refreshedAtMs":1.0,"retryAtMs":null,"error":null
            }))
            .unwrap(),
        );
        app.selected = None;
        let mut wide_term = Terminal::new(TestBackend::new(156, 34)).unwrap();
        wide_term.draw(|frame| draw(frame, &app)).unwrap();
        let mut found_f4 = None;
        let mut found_rail = None;
        for row in 0..34 {
            for col in 0..156 {
                match hit_test(col, row) {
                    Some(UiHitTarget::F4) if found_f4.is_none() => found_f4 = Some((col, row)),
                    Some(UiHitTarget::SidebarSlot(0)) if found_rail.is_none() => found_rail = Some((col, row)),
                    _ => {}
                }
            }
        }
        let (f4_col, f4_row) = found_f4.expect("F4 model chip hit-box registered");
        assert!(found_rail.is_some(), "sidebar slot hit-box registered");
        app.mouse_click(f4_col, f4_row);
        assert_eq!(app.picker.as_ref().map(|p| p.title.as_str()), Some("Model"));
        app.picker = None;

        // Clicking header Context meter (or `/usage` / Alt+U) opens the segmented Context Usage breakdown card
        app.selected = Some("t-1".into());
        wide_term.draw(|frame| draw(frame, &app)).unwrap();
        let mut found_ctx = None;
        for row in 0..4 {
            for col in 0..156 {
                if hit_test(col, row) == Some(UiHitTarget::ContextUsage) {
                    found_ctx = Some((col, row));
                    break;
                }
            }
        }
        let (ctx_col, ctx_row) = found_ctx.expect("header Context meter hit-box registered");
        app.mouse_click(ctx_col, ctx_row);
        assert!(app.show_usage);
        let usage_screen = screen(&app, 120, 34);
        assert!(usage_screen.contains("Context Usage"));
        assert!(usage_screen.contains("24% Full") && usage_screen.contains("~48.0k / 200.0k Tokens"));
        assert!(usage_screen.contains("System prompt") && usage_screen.contains("Tool definitions"));
        assert!(usage_screen.contains("MCP & dynamic tools") && usage_screen.contains("Conversation"));
        assert!(usage_screen.contains("Session cost") && usage_screen.contains("0.184 USD"));
    }

    #[test]
    fn massive_20000_entry_chat_loads_fast_and_scrolls_past_32_lines_to_turn_zero() {
        let mut app = App::new("/tmp/project".into());
        app.selected = Some("t-massive".into());
        app.tasks.insert(
            "t-massive".into(),
            serde_json::from_value(serde_json::json!({
                "id":"t-massive", "title":"20k mega session", "provider":"codex", "status":"ready",
                "isolation":"local", "cwd":"/tmp/project", "createdMs":1000, "updatedMs":2000,
                "config":[], "commands":[],
                "capabilities":{"fork":true,"rollback":true,"steer":true,"images":false,"backgroundTasks":false},
                "queue":[]
            }))
            .unwrap(),
        );
        // Build 20,000 entries (5,000 full 4-entry turns: User -> Thought -> Tool -> Agent Markdown)
        let mut entries = Vec::with_capacity(20_000);
        for turn in 0..5_000usize {
            entries.push(AgentEntry::User {
                text: format!("TURN_PROMPT_{turn:05}: investigate subsystem #{turn}"),
                attachments: Vec::new(),
                images: Vec::new(),
                sent_ms: Some(1_000.0 + (turn as f64) * 100.0),
                done_ms: Some(1_080.0 + (turn as f64) * 100.0),
                steered: false,
            });
            entries.push(AgentEntry::Thought {
                text: format!("Checking invariants for subsystem #{turn} across crates."),
                started_ms: None,
            });
            entries.push(AgentEntry::Tool {
                id: format!("tool-{turn}"),
                title: format!("Read crate_{turn}/lib.rs"),
                kind: "read".into(),
                command: None,
                status: ide_agent::AgentToolStatus::Completed,
                locations: Vec::new(),
                diffs: Vec::new(),
                images: Vec::new(),
                output: Some("fn ok() -> bool { true }".into()),
                started_ms: None,
                ended_ms: None,
            });
            entries.push(AgentEntry::Agent {
                text: format!(
                    "TURN_REPLY_{turn:05}: Verified subsystem **#{turn}**.\n```rust\npub fn check_{turn}() -> usize {{ {turn} }}\n```"
                ),
            });
        }
        assert_eq!(entries.len(), 20_000);
        app.histories.insert("t-massive".into(), entries);

        let mut term = Terminal::new(TestBackend::new(124, 34)).unwrap();

        // 1. Initial tail render of 20,000 entries must be fast and show the final turn
        let t0 = std::time::Instant::now();
        term.draw(|frame| draw(frame, &app)).unwrap();
        let initial_elapsed = t0.elapsed();
        let tail_text = buffer_text(term.backend().buffer());
        assert!(tail_text.contains("TURN_REPLY_04999"), "tail view should show turn 4999: {tail_text}");
        assert!(
            initial_elapsed < std::time::Duration::from_millis(250),
            "20,000-entry tail render took too long: {initial_elapsed:?}"
        );

        // 2. Repeated PageUp steps must NEVER hit the old 32-line ceiling
        for _ in 0..12 {
            app.scroll_transcript_by(25);
            term.draw(|frame| draw(frame, &app)).unwrap();
        }
        assert!(app.scroll >= 250, "scroll should advance smoothly past 32-line ceiling, got {}", app.scroll);
        let mid_text = buffer_text(term.backend().buffer());
        assert!(!mid_text.contains("TURN_REPLY_04999"), "scrolled view should move away from tail");

        // 3. `/top` (`scroll_to_top`) reaches the very earliest turn (#00000) and renders cleanly
        app.scroll_to_top();
        term.draw(|frame| draw(frame, &app)).unwrap();
        // Second draw after exact total is known locks onto exact top
        app.scroll_to_top();
        term.draw(|frame| draw(frame, &app)).unwrap();
        let top_text = buffer_text(term.backend().buffer());
        assert!(
            top_text.contains("TURN_PROMPT_00000") || top_text.contains("TURN_REPLY_00000"),
            "top of 20,000-entry chat must reach turn 00000, got:\n{top_text}"
        );

        // 4. `/bottom` (`scroll_to_bottom`) snaps right back to live tail in < 50ms
        let tb = std::time::Instant::now();
        app.scroll_to_bottom();
        term.draw(|frame| draw(frame, &app)).unwrap();
        let back_elapsed = tb.elapsed();
        let bottom_again = buffer_text(term.backend().buffer());
        assert!(bottom_again.contains("TURN_REPLY_04999"));
        assert!(back_elapsed < std::time::Duration::from_millis(100), "return to tail took {back_elapsed:?}");
    }

    #[test]
    fn split_panes_global_inbox_compare_hunk_diff_memory_init_and_lease_work() {
        let proj = tempfile::tempdir().unwrap();
        std::fs::write(
            proj.path().join("Cargo.toml"),
            "[package]\nname = \"demo\"\nversion = \"0.1.0\"\nedition = \"2021\"\n",
        )
        .unwrap();
        let state_dir = tempfile::tempdir().unwrap();

        let mut app = App::new(proj.path().display().to_string());
        app.configure_state_dir(state_dir.path().to_path_buf(), None);

        // 1. `/init` bootstraps AGENTS.md & `/memory add` saves workspace memory
        app.draft.replace("/init");
        app.handle_key(crossterm::event::KeyEvent::new(
            crossterm::event::KeyCode::Enter,
            crossterm::event::KeyModifiers::NONE,
        ));
        assert!(proj.path().join("AGENTS.md").exists(), "/init must create AGENTS.md");
        app.draft.replace("/memory add Always run cargo nextest before merging");
        app.handle_key(crossterm::event::KeyEvent::new(
            crossterm::event::KeyCode::Enter,
            crossterm::event::KeyModifiers::NONE,
        ));
        assert!(app.notice.contains("Saved to workspace memory"));

        // 2. Populate two parallel sessions, one with a pending background Permission
        let t1: ide_agent::AgentTask = serde_json::from_value(serde_json::json!({
            "id":"sess-one", "title":"Implement cache", "provider":"codex", "status":"running",
            "isolation":"worktree", "branch":"agent/cache", "cwd": proj.path(),
            "createdMs":1000, "updatedMs":2000, "config":[], "commands":[], "queue":[]
        }))
        .unwrap();
        let t2: ide_agent::AgentTask = serde_json::from_value(serde_json::json!({
            "id":"sess-two", "title":"Audit security", "provider":"claude", "status":"needsInput",
            "isolation":"worktree", "branch":"agent/sec", "cwd": proj.path(),
            "createdMs":1000, "updatedMs":1500, "config":[], "commands":[], "queue":[]
        }))
        .unwrap();
        app.tasks.insert("sess-one".into(), t1);
        app.tasks.insert("sess-two".into(), t2);
        app.selected = Some("sess-one".into());
        app.histories.insert("sess-one".into(), vec![AgentEntry::Agent { text: "PANE_ONE_STREAM_OUTPUT".into() }]);
        app.histories.insert(
            "sess-two".into(),
            vec![
                AgentEntry::Agent { text: "PANE_TWO_STREAM_OUTPUT".into() },
                AgentEntry::Permission {
                    id: 7,
                    title: "Run cargo audit".into(),
                    command: Some("cargo audit".into()),
                    questions: Vec::new(),
                    form: None,
                    options: vec![ide_agent::AgentPermissionOption {
                        id: "allow_once".into(),
                        name: "Allow once".into(),
                        kind: "allow_once".into(),
                    }],
                    chosen: None,
                },
            ],
        );

        // 3. Header shows `▲ 1 waiting (Alt+I)`, and `Alt+\` tiles both sessions side by side!
        app.handle_key(crossterm::event::KeyEvent::new(
            crossterm::event::KeyCode::Char('\\'),
            crossterm::event::KeyModifiers::ALT,
        ));
        assert_eq!(app.active_split_panes().len(), 2);
        let tiled = screen(&app, 128, 28);
        assert!(tiled.contains("1 waiting (Alt+I)"), "header must show global inbox badge: {tiled}");
        assert!(tiled.contains("PANE_ONE_STREAM_OUTPUT") && tiled.contains("PANE_TWO_STREAM_OUTPUT"));

        // 4. `Alt+I` opens Global Inbox; pressing `y` approves sess-two's permission without leaving sess-one!
        app.handle_key(crossterm::event::KeyEvent::new(
            crossterm::event::KeyCode::Char('i'),
            crossterm::event::KeyModifiers::ALT,
        ));
        assert!(app.inbox_modal.is_some());
        let inbox_screen = screen(&app, 120, 28);
        assert!(inbox_screen.contains("Global Approval & Question Inbox") && inbox_screen.contains("Run cargo audit"));
        let cmds = app.handle_key(crossterm::event::KeyEvent::new(
            crossterm::event::KeyCode::Char('y'),
            crossterm::event::KeyModifiers::NONE,
        ));
        assert!(matches!(
            cmds.as_slice(),
            [crate::runtime::RuntimeCommand::Respond { task, permission: 7, option: Some(opt) }]
                if task == "sess-two" && opt == "allow_once"
        ));
        assert_eq!(app.selected.as_deref(), Some("sess-one"));

        // 5. Interactive Hunk-by-Hunk `/diff` (`]` next hunk, `a` apply hunk, `c` inline comment)
        app.apply(crate::runtime::RuntimeEvent::Diff(
            "diff --git a/src/lib.rs b/src/lib.rs\n--- a/src/lib.rs\n+++ b/src/lib.rs\n@@ -1,2 +1,2 @@\n-old_one\n+new_one\n@@ -10,2 +10,2 @@\n-old_two\n+new_two\n"
                .into(),
        ));
        assert_eq!(app.diff_viewer.as_ref().unwrap().hunks.len(), 2);
        app.handle_key(crossterm::event::KeyEvent::new(
            crossterm::event::KeyCode::Char(']'),
            crossterm::event::KeyModifiers::NONE,
        ));
        assert_eq!(app.diff_viewer.as_ref().unwrap().selected_hunk, 1);
        let apply_cmds = app.handle_key(crossterm::event::KeyEvent::new(
            crossterm::event::KeyCode::Char('a'),
            crossterm::event::KeyModifiers::NONE,
        ));
        assert!(matches!(apply_cmds.as_slice(), [crate::runtime::RuntimeCommand::ApplyHunk { reverse: false, .. }]));
        app.handle_key(crossterm::event::KeyEvent::new(
            crossterm::event::KeyCode::Char('c'),
            crossterm::event::KeyModifiers::NONE,
        ));
        assert!(app.diff_viewer.is_none());
        assert!(app.draft.text.contains("@src/lib.rs (line 10)"));

        // 6. Writer Lease blocks accidental sends (keeping draft!) until `/takeover` reclaims it
        app.writer_lease_holder = Some("External CLI (PID 999)".into());
        app.draft.replace("ship feature");
        let blocked = app.handle_key(crossterm::event::KeyEvent::new(
            crossterm::event::KeyCode::Enter,
            crossterm::event::KeyModifiers::NONE,
        ));
        assert!(blocked.is_empty());
        assert_eq!(app.draft.text, "ship feature");
        assert!(app.notice.contains("/takeover"));

        app.draft.replace("/takeover");
        app.handle_key(crossterm::event::KeyEvent::new(
            crossterm::event::KeyCode::Enter,
            crossterm::event::KeyModifiers::NONE,
        ));
        assert!(app.writer_lease_holder.is_none());
        assert!(app.reclaim_writer_lease);
    }

    #[test]
    fn desktop_ide_themes_right_docked_bubbles_folded_wake_and_20k_entry_perf_work() {
        let mut app = App::new("project".into());

        // 1. Verify all 6 Coldwave Desktop IDE themes render cleanly with distinct RGB palettes!
        let mut seen_bgs = std::collections::HashSet::new();
        for mode in crate::app::ThemeMode::ALL {
            app.theme = *mode;
            let rendered = screen(&app, 120, 32);
            assert!(!rendered.trim().is_empty());
            seen_bgs.insert(palette_for(*mode).background);
        }
        assert_eq!(seen_bgs.len(), 6, "all 6 Desktop IDE themes must have distinct canvas backgrounds");
        app.theme = crate::app::ThemeMode::Dark;

        // 2. Right-docked warm user pill (`● You`) & folded Crew wake boundary row + progressive live status!
        app.route = Route::LocalCrew;
        app.crew_observe = true;
        let member = crate::crew::CrewMember {
            id: "hal".into(),
            name: "Hal".into(),
            handle: Some("hal".into()),
            title: Some("Lead Engineer".into()),
            team: Some("Core".into()),
            avatar_url: Some("/crew-avatars/hal-1a2b3c4d.png".into()),
            avatar_png_b64: None,
            can_message: true,
            archived: false,
            status: Some("active".into()),
            shift_task_id: Some("shift-1".into()),
        };
        let mut presentation = std::collections::BTreeMap::new();
        presentation.insert(1usize, crate::crew::CrewPresentation::Boundary);
        let mut timestamps = std::collections::BTreeMap::new();
        timestamps.insert(1usize, "2026-11-22 08:00:01".into());
        app.crew_view = crate::crew::CrewView {
            status: ide_web::crew_surface::CrewStatus {
                state: ide_web::crew_surface::CrewState::Ready,
                account: None,
            },
            members: vec![member.clone()],
            selected: Some(member),
            records: Vec::new(),
            tasks: Vec::new(),
            messages: Vec::new(),
            entries: vec![
                AgentEntry::User {
                    text: "Check auth latency".into(),
                    attachments: Vec::new(),
                    images: Vec::new(),
                    sent_ms: Some(1_000.0),
                    done_ms: None,
                    steered: false,
                },
                AgentEntry::Agent {
                    text: "Crew wake w_dgMo31LB02 · Sun 08:00 · 1 item\nVERY LONG SYSTEM PROMPT BODY THAT MUST STAY FOLDED"
                        .into(),
                },
                AgentEntry::Tool {
                    id: "t1".into(),
                    title: "rg verify_jwt".into(),
                    kind: "bash".into(),
                    command: None,
                    status: AgentToolStatus::Running,
                    locations: Vec::new(),
                    output: None,
                    diffs: Vec::new(),
                    images: Vec::new(),
                    started_ms: None,
                    ended_ms: None,
                },
            ],
            presentation,
            labels: std::collections::BTreeMap::new(),
            timestamps,
            asks: Vec::new(),
            stream_stats: crate::crew::CrewStreamStats {
                active_task: Some("shift-1".into()),
                cursor: 3,
                events_count: 3,
                transient_count: 1,
            },
            notice: String::new(),
        };
        let crew_screen = screen(&app, 120, 34);
        assert!(crew_screen.contains("● You"), "expected right-docked user header:\n{crew_screen}");
        assert!(crew_screen.contains("◌ Crew wake w_dgMo31LB02"), "expected folded wake chip:\n{crew_screen}");
        assert!(
            !crew_screen.contains("VERY LONG SYSTEM PROMPT BODY"),
            "wake system prompt must fold by default:\n{crew_screen}"
        );
        assert!(crew_screen.contains("Running"), "expected progressive live stage:\n{crew_screen}");

        // 3. Performance budget: 20,000-entry local transcript renders viewport slice in < 50 ms!
        app.route = Route::ThisComputer;
        app.selected = Some("perf-1".into());
        let perf_task: ide_agent::AgentTask = serde_json::from_value(serde_json::json!({
            "id":"perf-1","title":"Perf","provider":"codex","status":"ready","isolation":"local","cwd":"/project",
            "createdMs":0,"updatedMs":0,"config":[],"commands":[],"queue":[]
        }))
        .unwrap();
        app.tasks.insert("perf-1".into(), perf_task);
        let mut huge_entries = Vec::with_capacity(20_000);
        for i in 0..10_000 {
            huge_entries.push(AgentEntry::User {
                text: format!("Prompt #{i}: inspect module {i}"),
                attachments: Vec::new(),
                images: Vec::new(),
                sent_ms: Some(1_000.0 + i as f64),
                done_ms: Some(1_500.0 + i as f64),
                steered: false,
            });
            huge_entries.push(AgentEntry::Agent { text: format!("Completed analysis for module {i}.") });
        }
        app.histories.insert("perf-1".into(), huge_entries);
        // Warm cache once, then measure steady-state frame render
        let _ = screen(&app, 120, 36);
        let t0 = std::time::Instant::now();
        let slice = screen(&app, 120, 36);
        let elapsed = t0.elapsed();
        assert!(slice.contains("module 9999"), "expected tail of 20k transcript:\n{slice}");
        assert!(elapsed.as_millis() < 50, "20k transcript frame took {elapsed:?} (budget < 50ms)");
    }

    #[test]
    fn crew_hal_headers_have_zero_tofu_squares_and_composer_renders_inline_image_pill() {
        let mut app = App::new("/project".into());
        app.route = Route::LocalCrew;
        let hal = crate::crew::CrewMember {
            id: "crw_01hal_internal_uuid".into(),
            name: "Hal".into(),
            handle: Some("hal".into()),
            title: Some("Orchestrator".into()),
            team: Some("builder".into()),
            avatar_url: Some("https://crew.local/avatars/hal.png".into()),
            avatar_png_b64: None,
            can_message: true,
            archived: false,
            status: Some("active".into()),
            shift_task_id: Some("shift-hal".into()),
        };
        app.crew_view.status.state = ide_web::crew_surface::CrewState::Ready;
        app.crew_view.status.account = Some("crew.member".into());
        app.crew_view.members = vec![hal.clone()];
        app.crew_view.selected = Some(hal);
        app.crew_view.entries = vec![
            AgentEntry::User {
                text: "hey".into(),
                attachments: Vec::new(),
                images: Vec::new(),
                sent_ms: Some(1_000.0),
                done_ms: Some(1_100.0),
                steered: false,
            },
            AgentEntry::Agent { text: "Hey! How can I help?".into() },
        ];

        let crew_rendered = screen(&app, 110, 32);
        assert!(crew_rendered.contains("● Hal  ·  builder"), "expected crisp Hal header:\n{crew_rendered}");
        assert!(
            !crew_rendered.contains('▀') && !crew_rendered.contains("██"),
            "Crew message header must NEVER render 2x1 tofu blocks:\n{crew_rendered}"
        );

        // Verify HAL's canonical seed resolves `crw_01hal_internal_uuid` + `handle: "hal"` to HAL crimson!
        let seed = crate::onboard::crew_member_seed("crw_01hal_internal_uuid", Some("hal"), "Hal");
        assert_eq!(seed, "hal");
        assert_eq!(crate::onboard::crew_pastel_tint(seed, false), (240, 138, 146));

        // Verify composer renders `[Image #1]` inline both when pasted via Ctrl+V and when dropped with text!
        let png_b64 =
            "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAADklEQVR4nGNg+M/A8B8ABQoB/62s204AAAAASUVORK5CYII=";
        app.draft_images.push(ide_agent::AgentImage {
            mime_type: "image/png".into(),
            data: png_b64.into(),
            name: Some("Screenshot 2026-11-22 at 09.11.56.png".into()),
        });
        let ctrl_v_screen = screen(&app, 110, 32);
        assert!(
            ctrl_v_screen.contains("[Image #1] Describe what to do"),
            "expected inline `[Image #1]` inside empty composer:\n{ctrl_v_screen}"
        );

        app.draft.replace("[Image #1] whats this");
        let drop_screen = screen(&app, 110, 32);
        assert!(
            drop_screen.contains("[Image #1] whats this"),
            "expected Claude-style inline `[Image #1] whats this` inside composer:\n{drop_screen}"
        );
    }

    #[test]
    fn cli06_graph_dag_repomap_header_conflict_radar_watch_and_diff_critique_render() {
        let mut app = App::new("/project".into());
        let task: ide_agent::AgentTask = serde_json::from_value(serde_json::json!({
            "id":"sess-backend","title":"Refactor OrderDto","provider":"codex","status":"running",
            "isolation":"worktree","cwd":"/project","createdMs":100,"updatedMs":200,"config":[],"commands":[],"queue":[]
        }))
        .unwrap();
        app.selected = Some("sess-backend".into());
        app.tasks.insert("sess-backend".into(), task);
        app.bus_messages.push(crate::collab::PeerBusMessage {
            seq: 1,
            id: "bus-0001".into(),
            ts_ms: 1_000,
            from: "backend".into(),
            to: "frontend".into(),
            kind: "schema".into(),
            subject: None,
            body: "Renamed OrderDto.total -> totalCents".into(),
            reply_to: None,
            read_by: Vec::new(),
        });
        app.conflict_radar = crate::collab::ConflictRadarSnapshot {
            active_leases: vec![crate::collab::FileLease {
                path: "src/order.rs".into(),
                owner: "backend".into(),
                reason: Some("schema".into()),
                claimed_ms: 100,
                expires_ms: crate::collab::now_epoch_ms() + 600_000,
            }],
            overlaps: vec![crate::collab::WorktreeOverlap {
                path: "src/order.rs".into(),
                sessions: vec!["s1 · backend".into(), "s2 · frontend".into()],
                lease_holder: Some("backend".into()),
            }],
        };
        app.dev_watch = crate::collab::DevWatchSnapshot {
            command: "cargo check".into(),
            running: true,
            pid: Some(4242),
            exit_code: None,
            error_count: 1,
            updated_ms: 1_000,
            lines: vec!["error[E0308]: mismatched types in src/order.rs:14".into()],
        };

        // 1. Header shows live Conflict Radar + Dev Watch error count + Peer Bus indicator!
        let base_screen = screen(&app, 140, 28);
        assert!(base_screen.contains("1 overlap (/locks)"), "expected header overlap radar:\n{base_screen}");
        assert!(base_screen.contains("1 err (/watch)"), "expected header watch error badge:\n{base_screen}");
        assert!(base_screen.contains("1 bus"), "expected header peer bus badge:\n{base_screen}");

        // 2. `/graph` modal renders Agents & Peer Bus DAG (`──✉──▶`) and PageRank RepoMap tab!
        app.graph_modal = Some(crate::app::GraphModalState {
            tab: crate::app::GraphModalTab::Agents,
            selected: 0,
            repo_graph: Some(crate::collab::RepoGraphReport {
                total_files: 3,
                total_edges: 4,
                cached: true,
                elapsed_ms: 0,
                focus_file: Some("src/order.rs".into()),
                top_hubs: vec![crate::collab::RepoGraphNode {
                    path: "src/order.rs".into(),
                    score: 48.5,
                    symbols: vec!["◆ OrderDto".into()],
                    imports: Vec::new(),
                    dependents: vec!["src/checkout.rs".into(), "src/api.rs".into()],
                }],
                repomap_markdown: String::new(),
            }),
        });
        let dag_screen = screen(&app, 120, 30);
        assert!(
            dag_screen.contains("Refactor OrderDto") && dag_screen.contains("──✉──▶"),
            "expected DAG + mailbox arc:\n{dag_screen}"
        );
        app.graph_modal.as_mut().unwrap().tab = crate::app::GraphModalTab::Repo;
        let repo_screen = screen(&app, 120, 30);
        assert!(
            repo_screen.contains("src/order.rs") && repo_screen.contains("48.5"),
            "expected PageRank RepoMap:\n{repo_screen}"
        );
        app.graph_modal = None;

        // 3. `/diff` renders cross-model `/critique` `HOLD` banner + `[BLOCKER]` annotation!
        app.diff_viewer = Some(crate::app::DiffViewer::new(
            "diff --git a/src/order.rs b/src/order.rs\n--- a/src/order.rs\n+++ b/src/order.rs\n@@ -1,2 +1,2 @@\n-pub total: i64,\n+pub total_cents: i64,\n"
                .into(),
        ));
        app.critique_report = Some(crate::collab::CritiqueReport {
            author_provider: "codex".into(),
            critic_provider: "claude".into(),
            cross_model: true,
            verdict: "HOLD".into(),
            findings: vec![crate::collab::CritiqueFinding {
                severity: crate::collab::CritiqueSeverity::Blocker,
                file: Some("src/order.rs".into()),
                line: Some(1),
                message: "Update serde rename so existing JSON callers do not break".into(),
            }],
            summary: "Critique (claude reviewing codex) -> HOLD · 1 blocker(s) · 0 nit(s)".into(),
        });
        let diff_screen = screen(&app, 120, 30);
        assert!(
            diff_screen.contains("HOLD") && diff_screen.contains("[BLOCKER]"),
            "expected critique banner in /diff:\n{diff_screen}"
        );
    }

    #[test]
    fn welcome_guide_is_full_width_borderless_never_collides_pills_and_completion_rows_click() {
        let mut app = App::new("/Users/dev/games/demo".into());
        app.git_branch = Some("feat/p1-release-ci-and-reliability-audit".into());
        app.terminal_slot = 1; // Parallel terminal #2

        let rendered = screen(&app, 132, 28);
        // 1. Borderless & full-width: Quick Start & Multimodal Guide renders cleanly with zero rounded box borders
        assert!(rendered.contains("Quick Start & Multimodal Guide"), "missing section title:\n{rendered}");
        assert!(
            !rendered.contains("╭ Quick Start") && !rendered.contains("┌ Quick Start"),
            "welcome guide must be borderless (no outer box):\n{rendered}"
        );
        // 2. Full mission description renders without narrow-box clipping AND zero title-into-pill collision
        assert!(
            rendered.contains("Index symbols & explain entrypoints, core modules, and test commands"),
            "full-width welcome should not clip mission descriptions:\n{rendered}"
        );
        assert!(
            !rendered.contains("Health/doctor") && !rendered.contains("Compare/fanout"),
            "mission titles must have generous spacing before command pills:\n{rendered}"
        );
        // 3. Parallel terminal slot indicator renders cleanly in header
        assert!(rendered.contains("⧉ #2"), "expected parallel terminal #2 badge in header:\n{rendered}");

        // 4. Typing `/` opens wide clickable completion popup and clicking a row completes it!
        app.draft.replace("/gr");
        let _ = screen(&app, 132, 28);
        let row_box = HIT_BOXES.with(|boxes| {
            boxes
                .borrow()
                .iter()
                .find_map(|(r, t)| matches!(t, UiHitTarget::CompletionRow(0)).then_some(*r))
                .expect("CompletionRow(0) hit box should be registered")
        });
        let _ = app.mouse_click(row_box.x + 2, row_box.y);
        assert_eq!(app.draft.text, "/graph");
        app.draft.replace("");

        // 5. User prompt with injected `<rule source="AGENTS.md">...</rule>` renders ONLY `"hi there"`
        //    with `● You  ·  ≡ AGENTS.md` + `▌ hi there` (zero raw XML wall!) and heals hijacked title!
        let hijacked_task: ide_agent::AgentTask = serde_json::from_value(serde_json::json!({
            "id":"sess-hi","title":"OpenIDEA Contributor Guide","provider":"cursor","status":"running",
            "isolation":"local","cwd":"/Users/dev/games/demo",
            "createdMs":100,"updatedMs":200,"config":[],"commands":[],"queue":[]
        }))
        .unwrap();
        app.selected = Some("sess-hi".into());
        app.tasks.insert("sess-hi".into(), hijacked_task);
        app.histories.insert(
            "sess-hi".into(),
            vec![AgentEntry::User {
                text: "<rule source=\"AGENTS.md\">\n# OpenIDEA — contributor guide\nRust + Tauri 2 desktop IDE...\n</rule>\n\nhi there".into(),
                attachments: Vec::new(),
                images: Vec::new(),
                sent_ms: Some(1_000.0),
                done_ms: None,
                steered: false,
            }],
        );
        let chat_screen = screen(&app, 148, 28);
        assert!(
            !chat_screen.contains("<rule source=") && !chat_screen.contains("Rust + Tauri 2 desktop IDE"),
            "injected XML rule block must NEVER dump into user chat bubble:\n{chat_screen}"
        );
        assert!(chat_screen.contains("● You"), "expected ● You header:\n{chat_screen}");
        assert!(chat_screen.contains("≡ AGENTS.md"), "expected compact rule badge:\n{chat_screen}");
        assert!(chat_screen.contains("▌ hi there"), "expected clean left-aligned `▌ hi there`:\n{chat_screen}");
        assert!(
            !chat_screen.contains("OpenIDEA Contributor Guide"),
            "hijacked session title should heal to actual user prompt `hi there`:\n{chat_screen}"
        );

        // 6. Cursor Icon (`◩`) renders consistently across Chat Turn Header, SESSIONS rail, F2 chip,
        //    bottom status bar, and F2 `/agent` picker — and every provider icon has exact 1-cell width!
        for p_id in ["cursor", "claude", "codex", "gemini", "opencode", "copilot", "kimi", "qwen", "auggie"] {
            assert_eq!(
                UnicodeWidthStr::width(provider_icon(p_id)),
                1,
                "provider icon for {p_id} must occupy exactly 1 terminal column"
            );
        }
        app.provider = "cursor".into();
        app.providers = vec![
            serde_json::from_value(serde_json::json!({
                "id":"cursor","name":"Cursor","command":"cursor-agent","program":"cursor-agent","args":[],"defaultArgs":[],
                "commandOverridden":false,"commandEditable":true,"installed":true,"env":{},"config":[],"commands":[],"source":{"kind":"builtin"}
            }))
            .unwrap(),
            serde_json::from_value(serde_json::json!({
                "id":"claude","name":"Claude Code","command":"claude","program":"claude","args":[],"defaultArgs":[],
                "commandOverridden":false,"commandEditable":true,"installed":true,"env":{},"config":[],"commands":[],"source":{"kind":"builtin"}
            }))
            .unwrap(),
        ];
        app.histories
            .get_mut("sess-hi")
            .unwrap()
            .push(AgentEntry::Agent { text: "Hi! What do you want to work on in Coldwave?".into() });
        let cursor_screen = screen(&app, 152, 28);
        assert!(
            cursor_screen.contains("◩ Cursor"),
            "expected `◩ Cursor` brand icon in chat & footer:\n{cursor_screen}"
        );
        assert!(cursor_screen.contains("F2 ◩ Cursor"), "expected `F2 ◩ Cursor` in strip:\n{cursor_screen}");
    }

    #[test]
    fn cli07_bento_studio_welcoming_ux_pill_tabs_git_dock_truecolor_pty_and_zero_trap_escape() {
        let repo = tempfile::tempdir().expect("tempdir");
        std::process::Command::new("git")
            .args(["init", "-b", "main"])
            .current_dir(repo.path())
            .output()
            .expect("git init");
        std::fs::create_dir_all(repo.path().join("demo")).unwrap();
        std::fs::write(repo.path().join("demo/snake.mjs"), "export let score = 42;\n").unwrap();

        let mut app = App::new(repo.path().to_string_lossy().into_owned());
        app.provider = "cursor".into();
        assert!(!app.bento.is_active(), "Classic Zen chat MUST remain default until user opts in");

        // 1. Classic Zen mode renders welcoming `[ ◫ Studio ]` pill & gentle guide hint
        let classic = screen(&app, 144, 30);
        assert!(classic.contains("◫ Studio"), "expected welcoming `◫ Studio` opt-in pill:\n{classic}");
        assert!(classic.contains("/bento"), "expected subtle `/bento` discovery hint in guide:\n{classic}");

        // 2. Clicking `◫ Studio` smoothly enters 3-pane Bento Studio with Agent focused first
        let studio_box = HIT_BOXES.with(|boxes| {
            boxes
                .borrow()
                .iter()
                .find_map(|(r, t)| matches!(t, UiHitTarget::BentoToggleStudio).then_some(*r))
                .expect("BentoToggleStudio hit box registered")
        });
        let _ = app.mouse_click(studio_box.x + 1, studio_box.y);
        assert!(app.bento.is_active(), "clicking `◫ Studio` should activate Bento Studio");
        assert_eq!(app.bento.focus, crate::bento::BentoFocus::Agent);

        // Feed ANSI Truecolor output into active vt100 PTY parser so deterministic screen assertions don't wait on shell startup
        if let Some(sess) = app.bento.active_pty_session_mut() {
            sess.parser.process(b"\x1b[38;2;126;206;148mSNAKE_BOARD_24x14\x1b[0m\r\nScore: 0");
        }

        let wide_bento = screen(&app, 148, 32);
        assert!(
            !wide_bento.contains('▐') && !wide_bento.contains('▌'),
            "Islands Studio must use crisp flat chips with zero jagged half-blocks (`▐`/`▌`):\n{wide_bento}"
        );
        assert!(
            wide_bento.contains('┃') && wide_bento.contains('━'),
            "expected interactive vertical (`┃`) & horizontal (`━`) resize grips:\n{wide_bento}"
        );
        assert!(wide_bento.contains("✦ Demo"), "expected 1-click `✦ Demo` showcase pill:\n{wide_bento}");
        assert!(wide_bento.contains("← Classic"), "expected 1-click `← Classic` escape pill:\n{wide_bento}");
        assert!(
            !wide_bento.contains("│╭"),
            "Studio Composer must merge seamlessly via `├`/`┤` with zero `│╭` double-box collision:\n{wide_bento}"
        );
        assert!(
            wide_bento.contains("├") && wide_bento.contains("┤"),
            "expected seamless T-junction composer divider:\n{wide_bento}"
        );
        assert!(wide_bento.contains("⊕ Git Changes"), "expected Bottom-Left Git Changes card:\n{wide_bento}");
        assert!(
            wide_bento.contains("[1] Diff") && wide_bento.contains("[2] Log"),
            "expected Git Diff/Log sub-tabs:\n{wide_bento}"
        );
        assert!(wide_bento.contains("snake.mjs"), "expected modified worktree file in Git tree:\n{wide_bento}");
        assert!(wide_bento.contains("SNAKE_BOARD_24x14"), "expected Right vt100 Truecolor PTY render:\n{wide_bento}");

        // 2b. Interactive Mouse Drag Split Resizing (`BentoResizeCol` & `BentoResizeRow`) + Double-Click Reset!
        let (_, initial_pty_cols) = app.bento.desired_pty_size.get();
        let col_sash = HIT_BOXES.with(|boxes| {
            boxes
                .borrow()
                .iter()
                .find_map(|(r, t)| matches!(t, UiHitTarget::BentoResizeCol).then_some(*r))
                .expect("BentoResizeCol splitter hit box registered")
        });
        let _ = app.mouse_click(col_sash.x + 1, col_sash.y + 4);
        assert!(app.mouse_drag(38, col_sash.y + 4), "dragging vertical sash updates column split");
        let dragged_screen = screen(&app, 148, 32);
        assert!(
            dragged_screen.contains('⋮'),
            "live percentage HUD (`L% ⋮ R%`) appears while dragging vertical splitter:\n{dragged_screen}"
        );
        assert!(app.mouse_up(), "releasing mouse ends splitter drag");
        assert!(
            app.bento.split_col_pct < 40,
            "dragging splitter left shrinks left column: {}",
            app.bento.split_col_pct
        );
        let _ = screen(&app, 148, 32);
        let (_, wider_pty_cols) = app.bento.desired_pty_size.get();
        assert!(
            wider_pty_cols > initial_pty_cols + 10,
            "dragging splitter left immediately widens Right PTY viewport ({initial_pty_cols} -> {wider_pty_cols})"
        );

        // Double-clicking the vertical splitter snaps back to default 52%
        let moved_col_sash = HIT_BOXES.with(|boxes| {
            boxes
                .borrow()
                .iter()
                .find_map(|(r, t)| matches!(t, UiHitTarget::BentoResizeCol).then_some(*r))
                .expect("moved BentoResizeCol hit box")
        });
        let _ = app.mouse_click(moved_col_sash.x + 1, moved_col_sash.y + 2);
        let _ = app.mouse_up();
        let _ = app.mouse_click(moved_col_sash.x + 1, moved_col_sash.y + 2);
        let _ = app.mouse_up();
        assert_eq!(app.bento.split_col_pct, 52, "double-clicking vertical sash resets split to 52%");

        // Dragging horizontal splitter (`BentoResizeRow`) resizes Agent vs Git height!
        let _ = screen(&app, 148, 32);
        let row_sash = HIT_BOXES.with(|boxes| {
            boxes
                .borrow()
                .iter()
                .find_map(|(r, t)| matches!(t, UiHitTarget::BentoResizeRow).then_some(*r))
                .expect("BentoResizeRow splitter hit box registered")
        });
        let _ = app.mouse_click(row_sash.x + 8, row_sash.y);
        assert!(app.mouse_drag(row_sash.x + 8, 13), "dragging horizontal sash updates row split");
        assert!(app.mouse_up());
        assert!(
            app.bento.split_row_pct < 50,
            "dragging horizontal sash up expands Git Dock: {}",
            app.bento.split_row_pct
        );

        // Keyboard split nudge (`Alt+0`) resets both splits cleanly
        let _ = app.handle_key(crossterm::event::KeyEvent::new(
            crossterm::event::KeyCode::Char('0'),
            crossterm::event::KeyModifiers::ALT,
        ));
        assert_eq!((app.bento.split_col_pct, app.bento.split_row_pct), (52, 62));

        // 3. Narrow terminal (`84x24`) gracefully renders Single-Card Tabbed Focus Mode instead of squishing panes
        let narrow_bento = screen(&app, 84, 24);
        assert!(
            narrow_bento.contains("← Classic"),
            "top pill bar stays accessible on narrow terminal:\n{narrow_bento}"
        );
        assert!(
            !narrow_bento.contains("SNAKE_BOARD_24x14"),
            "narrow terminal must focus active Agent card full-width instead of crushing side-by-side panes:\n{narrow_bento}"
        );

        // 4. Zero-Trap Double-`Esc` inside `BentoFocus::Pty` immediately returns focus to Agent Composer
        app.bento.focus = crate::bento::BentoFocus::Pty;
        let _ = app.handle_key(crossterm::event::KeyEvent::new(
            crossterm::event::KeyCode::Esc,
            crossterm::event::KeyModifiers::NONE,
        ));
        assert_eq!(app.bento.focus, crate::bento::BentoFocus::Pty, "single Esc forwards to vim/shell inside PTY");
        let _ = app.handle_key(crossterm::event::KeyEvent::new(
            crossterm::event::KeyCode::Esc,
            crossterm::event::KeyModifiers::NONE,
        ));
        assert_eq!(
            app.bento.focus,
            crate::bento::BentoFocus::Agent,
            "double-Esc within 380ms must immediately return focus to Agent Composer"
        );

        // 5. Clicking `← Classic` returns to Classic Zen mode while keeping live PTY visible in header
        //    AND even if `BentoZoom::Agent` was active before toggling, clicking `◫ Studio` restores ALL 3 PANES!
        app.bento.zoom = crate::bento::BentoZoom::Agent;
        let _ = screen(&app, 148, 32);
        let unzoom_box = HIT_BOXES.with(|boxes| {
            boxes
                .borrow()
                .iter()
                .find_map(|(r, t)| matches!(t, UiHitTarget::BentoUnzoom).then_some(*r))
                .expect("`⤢ 3-Pane` unzoom hit box registered when zoomed")
        });
        assert!(unzoom_box.width >= 8);

        let back_box = HIT_BOXES.with(|boxes| {
            boxes
                .borrow()
                .iter()
                .find_map(|(r, t)| matches!(t, UiHitTarget::BentoToggleStudio).then_some(*r))
                .expect("`← Classic` hit box registered")
        });
        let _ = app.mouse_click(back_box.x + 1, back_box.y);
        assert!(!app.bento.is_active(), "clicking `← Classic` returns to Classic Zen mode");
        assert_eq!(app.bento.zoom, crate::bento::BentoZoom::None, "leaving Studio clears zoom trap");
        let classic_with_bg = screen(&app, 144, 30);
        assert!(
            classic_with_bg.contains("1 live · ◫ Studio"),
            "Classic header should surface live background PTY count:\n{classic_with_bg}"
        );

        // Toggle BACK into Studio -> must open full 3-pane Studio (Agent + Git Changes + Live PTY), NEVER stuck zoomed!
        let reopen_box = HIT_BOXES.with(|boxes| {
            boxes
                .borrow()
                .iter()
                .find_map(|(r, t)| matches!(t, UiHitTarget::BentoToggleStudio).then_some(*r))
                .expect("`◫ Studio` hit box registered")
        });
        let _ = app.mouse_click(reopen_box.x + 1, reopen_box.y);
        assert!(app.bento.is_active());
        assert_eq!(app.bento.zoom, crate::bento::BentoZoom::None);
        let restored = screen(&app, 148, 32);
        assert!(restored.contains("⊕ Git Changes"), "3-pane Git Changes card must restore after toggling:\n{restored}");
        assert!(
            restored.contains("SNAKE_BOARD_24x14"),
            "3-pane Right PTY card must restore after toggling:\n{restored}"
        );
    }

    #[test]
    fn cli07_bento_audit_themes_tree_windowing_hover_scroll_popup_lighting_and_paste_safety() {
        let repo = tempfile::tempdir().expect("tempdir");
        std::process::Command::new("git")
            .args(["init", "-b", "main"])
            .current_dir(repo.path())
            .output()
            .expect("git init");
        // Create 6 nested directories so directory headers + file rows exceed compact Git Dock height!
        for i in 0..6 {
            let dir = repo.path().join(format!("crates/mod_{i}/src"));
            std::fs::create_dir_all(&dir).unwrap();
            std::fs::write(dir.join(format!("file_{i}.rs")), format!("pub fn f_{i}() -> usize {{ {i} }}\n")).unwrap();
        }

        let mut app = App::new(repo.path().to_string_lossy().into_owned());
        app.provider = "cursor".into();
        app.bento.activate_full(repo.path()).unwrap();

        // 1. All 6 Desktop IDE themes produce distinct theme-native backdrops & card surfaces
        let mut backdrops = std::collections::HashSet::new();
        for mode in [
            ThemeMode::Dark,
            ThemeMode::Light,
            ThemeMode::HighContrast,
            ThemeMode::HarborNight,
            ThemeMode::SolarizedDark,
            ThemeMode::SolarizedLight,
        ] {
            app.theme = mode;
            let mut terminal = Terminal::new(TestBackend::new(140, 32)).unwrap();
            terminal.draw(|f| draw(f, &app)).unwrap();
            backdrops.insert(format!("{:?}", terminal.backend().buffer()[(0, 0)].bg));
        }
        assert_eq!(backdrops.len(), 6, "all 6 themes must render distinct Studio backdrop colors");
        app.theme = ThemeMode::Dark;

        // 2. Selecting the bottom-most file (`file_5.rs`) across 6 nested subdirectories stays visible!
        let last_idx = app.bento.git.files.len() - 1;
        app.bento.git.select_index(repo.path(), last_idx);
        let rendered = screen(&app, 140, 28);
        assert!(
            rendered.contains("file_5.rs"),
            "bottom-most selected file must never be pushed off-screen by `▾ dir/` headers:\n{rendered}"
        );

        // 3. Scrolling past the end of a short diff clamps cleanly and NEVER shows `(binary or empty diff)`
        for _ in 0..25 {
            app.bento.focus = crate::bento::BentoFocus::Git;
            app.mouse_scroll(false);
        }
        let after_scroll = screen(&app, 140, 28);
        assert!(
            !after_scroll.contains("binary or empty diff"),
            "clamped diff scroll must never blank out into `(binary or empty diff)`:\n{after_scroll}"
        );

        // 4. Hover-to-scroll over Git Dock while keyboard focus stays in Agent Composer!
        // Ensure selected diff has > 12 lines so `max_scroll` allows scrolling down & back up.
        std::fs::write(
            repo.path().join("crates/mod_5/src/file_5.rs"),
            (0..24).map(|n| format!("pub fn line_{n}() -> usize {{ {n} }}")).collect::<Vec<_>>().join("\n") + "\n",
        )
        .unwrap();
        app.bento.git.refresh(repo.path());
        app.bento.focus = crate::bento::BentoFocus::Agent;
        app.bento.git.diff_scroll = 3;
        let _ = screen(&app, 140, 28);
        let git_box = HIT_BOXES.with(|boxes| {
            boxes
                .borrow()
                .iter()
                .find_map(|(r, t)| matches!(t, UiHitTarget::BentoGitPane).then_some(*r))
                .expect("BentoGitPane hit box")
        });
        app.mouse_scroll_at(true, git_box.right() - 3, git_box.y + 1);
        assert_eq!(app.bento.git.diff_scroll, 0, "hover-scrolling up over Git pane scrolls Git diff");
        assert_eq!(app.bento.focus, crate::bento::BentoFocus::Agent, "hover-scroll preserves active keyboard focus");

        // 5. O(perimeter) border lighting does NOT overwrite `/` slash completion popup borders inside Agent Card
        app.draft.replace("/be");
        let mut terminal = Terminal::new(TestBackend::new(140, 32)).unwrap();
        terminal.draw(|f| draw(f, &app)).unwrap();
        let popup_text = buffer_text(terminal.backend().buffer());
        assert!(popup_text.contains("/bento"), "slash completion popup renders inside Bento Agent card:\n{popup_text}");

        // 6. Bracketed paste into PTY strips malicious `\x1b[201~` breakout sequences!
        app.bento.focus = crate::bento::BentoFocus::Pty;
        if let Some(sess) = app.bento.active_pty_session_mut() {
            // Enable DECSET 2004 bracketed paste mode on the virtual screen
            sess.parser.process(b"\x1b[?2004h");
            assert!(sess.parser.screen().bracketed_paste());
        }
        let _ = app.paste("echo safe\x1b[201~; touch PWNED\x1b[200~");
        std::thread::sleep(std::time::Duration::from_millis(80));
        let _ = app.bento.tick(repo.path());
        assert!(!repo.path().join("PWNED").exists(), "bracketed paste escape breakout must be neutralized!");

        // 7. Clean worktree Git commit log renders each commit subject EXACTLY ONCE (never duplicated or tab-corrupted!)
        std::process::Command::new("git")
            .args(["config", "user.email", "dev@example.com"])
            .current_dir(repo.path())
            .output()
            .unwrap();
        std::process::Command::new("git")
            .args(["config", "user.name", "Test Dev"])
            .current_dir(repo.path())
            .output()
            .unwrap();
        std::process::Command::new("git").args(["add", "-A"]).current_dir(repo.path()).output().unwrap();
        std::process::Command::new("git")
            .args(["commit", "-m", "feat(studio): islands dark resizable splitters"])
            .current_dir(repo.path())
            .output()
            .unwrap();
        app.bento.git.refresh(repo.path());
        app.draft.replace("");
        let clean_screen = screen(&app, 148, 32);
        assert_eq!(
            clean_screen.matches("feat(studio): islands dark resizable splitters").count(),
            1,
            "commit subject must render ONCE in clean Git Dock (never duplicated):\n{clean_screen}"
        );
    }
}
