use super::ax::Range;
use super::*;
pub(super) enum Edit<'a> {
    Insert(&'a str),
    Backspace,
    Delete,
    Left,
    Right,
}
pub(super) struct Plan {
    pub value: Option<String>,
    pub selection: Range,
}
pub(super) fn plan(value: &str, selection: Range, edit: Edit<'_>) -> IdeResult<Plan> {
    let mut units: Vec<u16> = value.encode_utf16().collect();
    let start = usize::try_from(selection.location).map_err(|_| unsupported())?;
    let length = usize::try_from(selection.length).map_err(|_| unsupported())?;
    let end = start.checked_add(length).ok_or_else(unsupported)?;
    let boundary = |index: usize| {
        index <= units.len() && (index == 0 || index == units.len() || !(0xdc00..=0xdfff).contains(&units[index]))
    };
    if units.len() > 65536 || !boundary(start) || !boundary(end) {
        return Err(unsupported());
    }
    let previous = |index: usize| {
        if index == 0 {
            0
        } else if (0xdc00..=0xdfff).contains(&units[index - 1]) {
            index - 2
        } else {
            index - 1
        }
    };
    let next = |index: usize| {
        if index == units.len() {
            index
        } else if (0xd800..=0xdbff).contains(&units[index]) {
            index + 2
        } else {
            index + 1
        }
    };
    let (a, b, insert) = match edit {
        Edit::Left => {
            return Ok(Plan {
                value: None,
                selection: Range { location: if length > 0 { start } else { previous(start) } as isize, length: 0 },
            });
        }
        Edit::Right => {
            return Ok(Plan {
                value: None,
                selection: Range { location: if length > 0 { end } else { next(end) } as isize, length: 0 },
            });
        }
        Edit::Insert(text) => (start, end, text.encode_utf16().collect::<Vec<_>>()),
        Edit::Backspace => (if length > 0 { start } else { previous(start) }, end, Vec::new()),
        Edit::Delete => (start, if length > 0 { end } else { next(end) }, Vec::new()),
    };
    if insert.len() > 512 || units.len() - (b - a) + insert.len() > 65536 {
        return Err(unsupported());
    }
    let caret = a + insert.len();
    units.splice(a..b, insert);
    let updated = String::from_utf16(&units).map_err(|_| unsupported())?;
    Ok(Plan { value: (updated != value).then_some(updated), selection: Range { location: caret as isize, length: 0 } })
}
fn unsupported() -> IdeError {
    IdeError::unavailable("This text selection cannot be edited safely through Accessibility.")
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn inserts_at_utf16_selection_and_preserves_other_text() {
        let p = plan("before😀after", Range { location: 6, length: 2 }, Edit::Insert("Z")).unwrap();
        assert_eq!(p.value.as_deref(), Some("beforeZafter"));
        assert_eq!(p.selection.location, 7);
    }
    #[test]
    fn delete_and_navigation_do_not_split_surrogate_pairs() {
        let s = Range { location: 3, length: 0 };
        assert_eq!(plan("a😀b", s, Edit::Left).unwrap().selection.location, 1);
        assert_eq!(plan("a😀b", s, Edit::Backspace).unwrap().value.as_deref(), Some("ab"));
        assert_eq!(plan("a😀b", Range { location: 1, length: 0 }, Edit::Delete).unwrap().value.as_deref(), Some("ab"));
        assert_eq!(plan("a😀b", Range { location: 1, length: 0 }, Edit::Right).unwrap().selection.location, 3);
    }
    #[test]
    fn rejects_out_of_bounds_or_half_surrogate_selection() {
        for r in [
            Range { location: -1, length: 0 },
            Range { location: 9, length: 0 },
            Range { location: 2, length: 0 },
            Range { location: 1, length: 1 },
        ] {
            assert!(plan("a😀b", r, Edit::Insert("x")).is_err());
        }
    }
    #[test]
    fn selection_replacement_and_boundaries_are_explicit() {
        let p = plan("abc", Range { location: 0, length: 0 }, Edit::Backspace).unwrap();
        assert!(p.value.is_none());
        assert_eq!(p.selection.location, 0);
        assert_eq!(
            plan("abc", Range { location: 1, length: 2 }, Edit::Insert("X")).unwrap().value.as_deref(),
            Some("aX")
        );
        assert!(plan(&"a".repeat(65536), Range { location: 0, length: 0 }, Edit::Insert("x")).is_err());
    }
}
