use std::collections::HashMap;

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct Ticket {
    pub parent: String,
    serial: u64,
}

struct Entry<T> {
    serial: u64,
    child: Option<T>,
}

/// A reservation prevents reentrant creation; tickets make late delegate callbacks harmless.
pub(super) struct PopupRegistry<T> {
    next: u64,
    entries: HashMap<String, Entry<T>>,
}

impl<T> Default for PopupRegistry<T> {
    fn default() -> Self {
        Self { next: 0, entries: HashMap::new() }
    }
}

impl<T> PopupRegistry<T> {
    pub fn contains(&self, parent: &str) -> bool {
        self.entries.contains_key(parent)
    }

    pub fn reserve(&mut self, parent: &str) -> Option<Ticket> {
        if self.contains(parent) {
            return None;
        }
        self.next = self.next.checked_add(1)?;
        let ticket = Ticket { parent: parent.into(), serial: self.next };
        self.entries.insert(parent.into(), Entry { serial: ticket.serial, child: None });
        Some(ticket)
    }

    pub fn attach(&mut self, ticket: &Ticket, child: T) -> Result<(), T> {
        match self.entries.get_mut(&ticket.parent) {
            Some(entry) if entry.serial == ticket.serial && entry.child.is_none() => {
                entry.child = Some(child);
                Ok(())
            }
            _ => Err(child),
        }
    }

    pub fn get_parent(&self, parent: &str) -> Option<&T> {
        self.entries.get(parent)?.child.as_ref()
    }

    pub fn get(&self, ticket: &Ticket) -> Option<&T> {
        self.entries.get(&ticket.parent).filter(|entry| entry.serial == ticket.serial)?.child.as_ref()
    }

    pub fn remove(&mut self, ticket: &Ticket) -> Option<T> {
        if self.entries.get(&ticket.parent).is_some_and(|entry| entry.serial == ticket.serial) {
            return self.remove_parent(&ticket.parent);
        }
        None
    }

    pub fn remove_parent(&mut self, parent: &str) -> Option<T> {
        self.entries.remove(parent)?.child
    }

    #[cfg(any(debug_assertions, test))]
    pub fn children(&self) -> impl Iterator<Item = &T> {
        self.entries.values().filter_map(|entry| entry.child.as_ref())
    }
}

#[derive(Clone, Copy)]
pub(super) struct PopupNavigation {
    bootstrap: bool,
}

impl PopupNavigation {
    pub fn new(initial_blank: bool) -> Self {
        Self { bootstrap: initial_blank }
    }

    pub fn allows(&self, local: bool, blank: bool, has_frame: bool, download: bool) -> bool {
        has_frame && !download && (local || (self.bootstrap && blank))
    }

    pub fn committed(&mut self, local: bool) {
        if local {
            self.bootstrap = false;
        }
    }
}

/// Even epochs admit parent work; opening and closing both invalidate older work.
#[derive(Default)]
pub(super) struct PopupFence(std::sync::atomic::AtomicU64);

impl PopupFence {
    pub fn set_open(&self, open: bool) {
        use std::sync::atomic::Ordering;
        let mut epoch = self.0.load(Ordering::Acquire);
        while (epoch & 1 == 1) != open {
            match self.0.compare_exchange(epoch, epoch.saturating_add(1), Ordering::AcqRel, Ordering::Acquire) {
                Ok(_) => return,
                Err(current) => epoch = current,
            }
        }
    }

    pub fn snapshot(&self) -> Option<u64> {
        let epoch = self.0.load(std::sync::atomic::Ordering::Acquire);
        (epoch & 1 == 0).then_some(epoch)
    }

    pub fn accepts(&self, epoch: u64) -> bool {
        self.snapshot() == Some(epoch)
    }

    /// Callers serialize this admission and popup lifecycle on the native main thread.
    pub fn dispatch<T>(&self, epoch: u64, operation: impl FnOnce() -> T) -> Option<T> {
        self.accepts(epoch).then(operation)
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reservation_blocks_reentrant_and_second_popup() {
        let mut slots = PopupRegistry::default();
        let ticket = slots.reserve("a").unwrap();
        assert!(slots.reserve("a").is_none());
        slots.attach(&ticket, 1).unwrap();
        assert!(slots.reserve("a").is_none());
        assert_eq!(slots.remove(&ticket), Some(1));
        assert!(slots.reserve("a").is_some());
    }

    #[test]
    fn closing_parent_during_creation_rejects_late_attachment() {
        let mut slots = PopupRegistry::default();
        let ticket = slots.reserve("a").unwrap();
        assert_eq!(slots.remove_parent("a"), None::<u32>);
        assert_eq!(slots.attach(&ticket, 4), Err(4));
        assert!(!slots.contains("a"));
    }

    #[test]
    fn old_close_callback_cannot_close_replacement() {
        let mut slots = PopupRegistry::default();
        let old = slots.reserve("a").unwrap();
        slots.attach(&old, 1).unwrap();
        slots.remove(&old);
        let current = slots.reserve("a").unwrap();
        slots.attach(&current, 2).unwrap();
        assert_eq!(slots.remove(&old), None);
        assert_eq!(slots.get(&current), Some(&2));
        assert_eq!(slots.attach(&old, 3), Err(3));
    }

    #[test]
    fn cleanup_is_idempotent_and_parent_scoped() {
        let mut slots = PopupRegistry::default();
        let a = slots.reserve("a").unwrap();
        let b = slots.reserve("b").unwrap();
        slots.attach(&a, 1).unwrap();
        slots.attach(&b, 2).unwrap();
        assert_eq!(slots.remove_parent("a"), Some(1));
        assert_eq!(slots.remove(&a), None);
        assert_eq!(slots.get(&b), Some(&2));
        assert_eq!(slots.get_parent("b"), Some(&2));
        assert_eq!(slots.children().count(), 1);
    }

    #[test]
    fn failed_creation_releases_reservation_without_leaking_child() {
        let mut slots = PopupRegistry::<u32>::default();
        let a = slots.reserve("a").unwrap();
        assert_eq!(slots.remove(&a), None);
        assert!(!slots.contains("a"));
        let b = slots.reserve("a").unwrap();
        assert_ne!(a, b);
    }

    #[test]
    fn duplicate_attachment_returns_ownership_to_caller() {
        let mut slots = PopupRegistry::default();
        let ticket = slots.reserve("a").unwrap();
        slots.attach(&ticket, 1).unwrap();
        assert_eq!(slots.attach(&ticket, 2), Err(2));
        assert_eq!(slots.get(&ticket), Some(&1));
    }

    #[test]
    fn blank_bootstrap_is_scoped_and_expires_after_local_commit() {
        let mut policy = PopupNavigation::new(true);
        assert!(policy.allows(false, true, true, false));
        assert!(!policy.allows(false, false, true, false));
        policy.committed(true);
        assert!(!policy.allows(false, true, true, false));
        assert!(policy.allows(true, false, true, false));
        let regular = PopupNavigation::new(false);
        assert!(!regular.allows(false, true, true, false));
    }

    #[test]
    fn nested_windows_and_downloads_are_denied_even_for_local_urls() {
        for bootstrap in [false, true] {
            let policy = PopupNavigation::new(bootstrap);
            assert!(!policy.allows(true, false, false, false));
            assert!(!policy.allows(true, false, true, true));
            assert!(!policy.allows(false, true, false, false));
        }
    }
    #[test]
    fn parent_work_cannot_dispatch_after_popup_opens_while_queued() {
        let fence = PopupFence::default();
        let queued = fence.snapshot().unwrap();
        fence.set_open(true);
        assert!(fence.snapshot().is_none());
        assert!(!fence.accepts(queued));
    }

    #[test]
    fn completion_is_stale_even_when_popup_opened_and_closed_during_await() {
        let fence = PopupFence::default();
        let in_flight = fence.snapshot().unwrap();
        fence.set_open(true);
        fence.set_open(false);
        assert!(!fence.accepts(in_flight));
        let fresh = fence.snapshot().unwrap();
        assert!(fence.accepts(fresh));
        fence.set_open(false);
        assert!(fence.accepts(fresh));
    }

    #[test]
    fn another_parent_popup_does_not_cancel_this_parent_operation() {
        let a = PopupFence::default();
        let b = PopupFence::default();
        let work = a.snapshot().unwrap();
        b.set_open(true);
        b.set_open(false);
        assert!(a.accepts(work));
    }

    #[test]
    fn repeated_open_does_not_release_the_guard_and_overflow_fails_closed() {
        let fence = PopupFence::default();
        fence.set_open(true);
        fence.set_open(true);
        assert!(fence.snapshot().is_none());
        let exhausted = PopupFence(std::sync::atomic::AtomicU64::new(u64::MAX - 1));
        exhausted.set_open(true);
        exhausted.set_open(false);
        assert!(exhausted.snapshot().is_none());
    }
    #[test]
    fn popup_between_schedule_and_dispatch_does_not_publish_navigation_state() {
        let fence = PopupFence::default();
        let queued = fence.snapshot().unwrap();
        let mut awaiting_commit = false;
        let mut generation = 7;
        let mut snapshot = Some("current");
        fence.set_open(true);
        assert!(
            fence
                .dispatch(queued, || {
                    awaiting_commit = true;
                    generation += 1;
                    snapshot = None;
                })
                .is_none()
        );
        assert!(!awaiting_commit);
        assert_eq!(generation, 7);
        assert_eq!(snapshot, Some("current"));
        fence.set_open(false);
        assert!(
            fence
                .dispatch(queued, || {
                    awaiting_commit = true;
                    generation += 1;
                    snapshot = None;
                })
                .is_none()
        );
        assert!(!awaiting_commit);
        assert_eq!(generation, 7);
        assert_eq!(snapshot, Some("current"));
        let current = fence.snapshot().unwrap();
        assert!(
            fence
                .dispatch(current, || {
                    awaiting_commit = true;
                    generation += 1;
                    snapshot = None;
                })
                .is_some()
        );
        assert!(awaiting_commit);
        assert_eq!(generation, 8);
        assert_eq!(snapshot, None);
    }
}
