use super::ax::Value;
use super::editing::{self, Edit};
use super::*;
use std::time::{Duration, Instant};
struct Context<'a> {
    target: &'a Target,
    authority: &'a Authority,
    app: Value,
    window: Value,
    deadline: Instant,
}
fn same_bounds(a: [f64; 4], b: [f64; 4]) -> bool {
    a.into_iter().zip(b).all(|(a, b)| a.is_finite() && b.is_finite() && (a - b).abs() <= 1.0)
}
fn unsupported() -> IdeError {
    IdeError::unavailable("This area is not a supported Accessibility control. Canvas input is unavailable.")
}
fn role(value: &Value) -> IdeResult<String> {
    value.get("AXRole")?.string(128)
}
fn text_control(value: &Value) -> IdeResult<bool> {
    let name = role(value)?;
    if !matches!(name.as_str(), "AXTextField" | "AXTextArea" | "AXComboBox") {
        return Ok(false);
    }
    if value.optional("AXSubrole")?.is_some_and(|s| s.string(128).map(|s| s == "AXSecureTextField").unwrap_or(true)) {
        return Err(IdeError::unavailable("Secure text controls are not available through Device Preview."));
    }
    Ok(true)
}
impl<'a> Context<'a> {
    fn new(target: &'a Target, authority: &'a Authority) -> IdeResult<Self> {
        authority()?;
        let deadline = Instant::now() + Duration::from_secs(2);
        let candidates = windows::list()?;
        let matching: Vec<_> = candidates
            .iter()
            .filter(|w| {
                w.pid == target.pid && w.window.title == target.window.title && same_bounds(w.bounds, target.bounds)
            })
            .collect();
        if matching.len() != 1
            || matching[0].window.id != target.window.id
            || matching[0].process_started != target.process_started
        {
            return Err(IdeError::unavailable(
                "The selected app window cannot be identified uniquely through Accessibility.",
            ));
        }
        let app = Value::app(target.pid)?;
        let mut matches = Vec::new();
        for window in app.get("AXWindows")?.array(64)? {
            authority()?;
            if Instant::now() > deadline {
                return Err(IdeError::unavailable("Accessibility window discovery timed out."));
            }
            if window.get("AXTitle")?.string(4096)? != target.window.title {
                continue;
            }
            let p = window.get("AXPosition")?.point()?;
            let s = window.get("AXSize")?.size()?;
            if same_bounds([p.x, p.y, s.width, s.height], target.bounds) {
                matches.push(window)
            }
        }
        if matches.len() != 1 {
            return Err(IdeError::unavailable(
                "The selected app window cannot be identified uniquely through Accessibility.",
            ));
        }
        let context = Self { target, authority, app, window: matches.remove(0), deadline };
        context.check(&context.window)?;
        Ok(context)
    }
    fn check(&self, element: &Value) -> IdeResult<()> {
        (self.authority)()?;
        if Instant::now() > self.deadline {
            return Err(IdeError::unavailable("Accessibility interaction timed out before completion."));
        }
        if element.pid()? != self.target.pid {
            return Err(IdeError::cancelled());
        }
        let current = if role(element)? == "AXWindow" { element.clone() } else { element.get("AXWindow")? };
        if !current.same(&self.window) {
            return Err(IdeError::unavailable("The control belongs to a different app window."));
        }
        Ok(())
    }
    fn before_effect(&self, element: &Value) -> IdeResult<()> {
        self.check(element)?;
        let live = windows::current(self.target)?;
        if live.bounds != self.target.bounds {
            return Err(IdeError::unavailable("The app window moved or resized. Wait for its next frame."));
        }
        let position = self.window.get("AXPosition")?.point()?;
        let size = self.window.get("AXSize")?.size()?;
        if self.window.get("AXTitle")?.string(4096)? != self.target.window.title
            || !same_bounds([position.x, position.y, size.width, size.height], self.target.bounds)
        {
            return Err(IdeError::unavailable("The selected Accessibility window changed. Wait for its next frame."));
        }
        self.check(element)
    }
    fn at(&self, x: f64, y: f64) -> IdeResult<Value> {
        let element = self.app.hit(
            self.target.bounds[0] + x * self.target.bounds[2],
            self.target.bounds[1] + y * self.target.bounds[3],
        )?;
        self.check(&element)?;
        Ok(element)
    }
    fn focused(&self) -> IdeResult<Value> {
        let element = self.app.get("AXFocusedUIElement")?;
        self.check(&element)?;
        Ok(element)
    }
    fn focus(&self, element: &Value) -> IdeResult<()> {
        if !element.settable("AXFocused")? {
            return Err(unsupported());
        }
        self.before_effect(element)?;
        element.focus()?;
        if !self.focused()?.same(element) {
            return Err(IdeError::unavailable("The app did not focus the selected control."));
        }
        Ok(())
    }
    fn press(&self, element: &Value, action: &str) -> IdeResult<()> {
        if !element.actions()?.iter().any(|a| a == action) {
            return Err(unsupported());
        }
        if let Some(enabled) = element.optional("AXEnabled")?
            && !enabled.boolean()?
        {
            return Err(IdeError::unavailable("The selected control is disabled."));
        }
        self.before_effect(element)?;
        element.perform(action)
    }
    fn click(&self, x: f64, y: f64) -> IdeResult<()> {
        let mut element = self.at(x, y)?;
        for _ in 0..8 {
            self.check(&element)?;
            if text_control(&element)? {
                return self.focus(&element);
            }
            if matches!(
                role(&element)?.as_str(),
                "AXButton"
                    | "AXCheckBox"
                    | "AXRadioButton"
                    | "AXPopUpButton"
                    | "AXMenuButton"
                    | "AXDisclosureTriangle"
                    | "AXLink"
            ) {
                return self.press(&element, "AXPress");
            }
            if element.same(&self.window) {
                break;
            }
            element = element.get("AXParent")?;
        }
        Err(unsupported())
    }
    fn before_text_effect(&self, element: &Value) -> IdeResult<()> {
        self.before_effect(element)?;
        if !self.focused()?.same(element) {
            return Err(IdeError::unavailable("The focused control changed. Select the intended control again."));
        }
        (self.authority)()
    }
    fn edit(&self, edit: Edit<'_>) -> IdeResult<()> {
        let element = self.focused()?;
        if !text_control(&element)? || !element.settable("AXSelectedTextRange")? {
            return Err(unsupported());
        }
        let value = element.get("AXValue")?.string(65536)?;
        let selected = element.get("AXSelectedTextRange")?.range()?;
        let plan = editing::plan(&value, selected, edit)?;
        self.before_text_effect(&element)?;
        if element.get("AXValue")?.string(65536)? != value || element.get("AXSelectedTextRange")?.range()? != selected {
            return Err(IdeError::unavailable("The text or selection changed. Try the control again."));
        }
        if let Some(updated) = &plan.value {
            if !element.settable("AXValue")? {
                return Err(IdeError::unavailable("The selected text control is read only."));
            }
            (self.authority)()?;
            element.set_string("AXValue", updated)?;
            if element.get("AXValue")?.string(65536)? != *updated {
                return Err(IdeError::unavailable(
                    "The app did not confirm the requested text change. Check the control before retrying.",
                ));
            }
        }
        self.before_text_effect(&element)?;
        if element.get("AXValue")?.string(65536)? != plan.value.as_deref().unwrap_or(&value) {
            return Err(IdeError::unavailable(
                "The text changed before selection could be restored. Check the control before retrying.",
            ));
        }
        element.set_range(plan.selection)?;
        let actual = element.get("AXSelectedTextRange")?.range()?;
        if actual.location != plan.selection.location || actual.length != plan.selection.length {
            return Err(IdeError::unavailable("The app did not confirm the text selection."));
        }
        Ok(())
    }
    fn scroll(&self, x: f64, y: f64, dx: f64, dy: f64) -> IdeResult<()> {
        let mut element = self.at(x, y)?;
        for _ in 0..8 {
            self.check(&element)?;
            if role(&element)? == "AXScrollArea" {
                let mut changes = Vec::new();
                for (delta, key) in [(dy, "AXVerticalScrollBar"), (dx, "AXHorizontalScrollBar")] {
                    if delta == 0.0 {
                        continue;
                    }
                    let bar = element.get(key)?;
                    self.check(&bar)?;
                    if !bar.settable("AXValue")? {
                        return Err(unsupported());
                    }
                    let current = bar.get("AXValue")?.number()?;
                    if !(0.0..=1.0).contains(&current) {
                        return Err(unsupported());
                    }
                    changes.push((bar, (current + (delta / 1200.0).clamp(-0.25, 0.25)).clamp(0.0, 1.0)));
                }
                for (bar, value) in changes {
                    self.before_effect(&bar)?;
                    bar.set_number("AXValue", value)?;
                    if (bar.get("AXValue")?.number()? - value).abs() > 0.01 {
                        return Err(IdeError::unavailable("The app did not confirm the scrollbar change."));
                    }
                }
                return Ok(());
            }
            if element.same(&self.window) {
                break;
            }
            element = element.get("AXParent")?;
        }
        Err(unsupported())
    }
}
pub(super) fn send(target: &Target, input: &DisplayInput, authority: &Authority) -> IdeResult<()> {
    let context = Context::new(target, authority)?;
    match input {
        DisplayInput::Click { x, y } => context.click(*x, *y),
        DisplayInput::Scroll { x, y, delta_x, delta_y } => context.scroll(*x, *y, *delta_x, *delta_y),
        DisplayInput::Text { text } => context.edit(Edit::Insert(text)),
        DisplayInput::Key { key } => match key.as_str() {
            "ArrowLeft" => context.edit(Edit::Left),
            "ArrowRight" => context.edit(Edit::Right),
            "Backspace" => context.edit(Edit::Backspace),
            "Delete" => context.edit(Edit::Delete),
            "Enter" => context.press(&context.focused()?, "AXConfirm"),
            _ => {
                Err(IdeError::unavailable("This navigation key is not supported by Accessibility control interaction."))
            }
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn window_matching_rejects_nonfinite_and_displaced_frames() {
        assert!(same_bounds([1.0, 2.0, 600.0, 500.0], [1.0, 2.0, 600.0, 500.0]));
        assert!(!same_bounds([1.0, 2.0, 600.0, 500.0], [3.0, 2.0, 600.0, 500.0]));
        assert!(!same_bounds([f64::NAN, 2.0, 600.0, 500.0], [1.0, 2.0, 600.0, 500.0]));
    }
}
