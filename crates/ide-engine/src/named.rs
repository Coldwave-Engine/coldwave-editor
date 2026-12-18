//! The names of the game's things, kept from the last whole list of them, and that list.
//!
//! A write by hand names its thing as the scene does ("hero", not "e26.0"), so the engine's
//! history and the Why? card say the name. Which name an id has is in the whole list alone,
//! and that list is as long as the world: 9.8 MB and a third of a second of the engine's time
//! in a city of 87,000 things, read again for every field a person set. So the names are kept
//! from the last list, and asked again only when the engine counts another number of things
//! than the list had; with an engine that says the world's revision (`world.revision`), only
//! when that moved, and then for the one thing by its id (`world.entities` with `ids`).
//!
//! The whole list is read in pages where the engine pages it (`limit`, `after`), so a playing
//! game's pictures and a person's picks go between them, and each page is handed on as it comes
//! (`entities_paged`): the editor lists the first things while the engine reads the rest, and
//! keeps no page here but the names. A page cost engine r538 about a fifth of a second whatever
//! its length, and more the further into the world it started: at 100,000 things pages that grew
//! eightfold without end held it 9.7 s on the last, and pages up to [`MOST`] were 14 answers in 12
//! to 14 s, none holding it more than 1.7 s. The pinned engine (r542) reads a page from where the
//! last ended, at a cost by its length alone: at 100,000 things (load about 12) the whole list is
//! 0.21 s in pages of 500, of 8,000 or of 32,000 alike, a page of 8,000 holds it 8 to 17 ms and
//! one of 32,000 up to 72 ms, and the list in one answer 272 ms. Longer pages save nothing, and
//! hold a picture or a pick longer: so the first is still [`PAGE`] things, each after it
//! [`GROWTH`] times the one before, up to [`MOST`].
//! With the pages come each thing's parts (`parts`), which the Things tree tells the nameless
//! ones apart by.
use crate::EngineEntity;
use crate::blame::has_param;
use crate::session::{Session, parse};
use ide_core::IdeResult;
use serde_json::json;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

/// The named things of one list: each id's name, and the names more than one thing has.
#[derive(Debug, Default)]
pub(crate) struct Names {
    /// How many things the list had, named or not.
    count: usize,
    /// The world's revision the list was read at, from an engine that says it.
    revision: Option<String>,
    by_id: HashMap<String, String>,
    /// Every name seen, and those more than one thing has.
    seen: HashSet<String>,
    shared: HashSet<String>,
}

impl Names {
    #[cfg(test)]
    pub(crate) fn of(things: &[EngineEntity], revision: Option<String>) -> Self {
        let mut names = Names { revision, ..Names::default() };
        names.add(things);
        names
    }

    /// The things of one more page.
    fn add(&mut self, things: &[EngineEntity]) {
        self.count += things.len();
        for thing in things {
            let Some(name) = &thing.name else { continue };
            if self.seen.contains(name.as_str()) {
                self.shared.insert(name.clone());
            } else {
                self.seen.insert(name.clone());
            }
            self.by_id.insert(thing.id.clone(), name.clone());
        }
    }

    /// The name of `id` when no other thing has it.
    pub(crate) fn only(&self, id: &str) -> Option<&str> {
        self.by_id.get(id).map(String::as_str).filter(|name| !self.shared.contains(*name))
    }
}

/// How many things the first page of the whole list has.
pub(crate) const PAGE: u32 = 500;
/// How many times longer each page is than the one before it.
pub(crate) const GROWTH: u32 = 8;
/// The longest page: one the pinned engine answers in about a frame (8 to 17 ms), wherever in a
/// world of 100,000 things it starts, so a pick or a picture never waits longer behind the list.
pub(crate) const MOST: u32 = 8_000;

/// How many things the page after one of `limit` asks for.
pub(crate) fn next_limit(limit: u32) -> u32 {
    limit.saturating_mul(GROWTH).min(MOST)
}

impl Session {
    /// The whole list of things.
    pub fn entities(&self) -> IdeResult<Vec<EngineEntity>> {
        let mut things = Vec::new();
        self.entities_paged(&mut |page| {
            things.extend(page);
            Ok(())
        })?;
        Ok(things)
    }

    /// The whole list of things, each page handed to `on_page` as the engine answers it and
    /// none kept here (`named.rs`): how many there were.
    pub fn entities_paged(&self, on_page: &mut dyn FnMut(Vec<EngineEntity>) -> IdeResult<()>) -> IdeResult<usize> {
        let names = self.listed(on_page)?;
        let count = names.count;
        *self.names.lock() = Some(Arc::new(names));
        Ok(count)
    }

    /// The whole list of things, each page handed to `on_page` as the engine answers it, and the
    /// names of all of them, with the world's revision they were read at when the engine says it.
    /// In pages where the engine pages it, each with its things' parts where it gives them.
    pub(crate) fn listed(&self, on_page: &mut dyn FnMut(Vec<EngineEntity>) -> IdeResult<()>) -> IdeResult<Names> {
        let protocol = self.protocol();
        let mut names = Names::default();
        if !has_param(protocol, "world.entities", "after") {
            let things: Vec<EngineEntity> = parse(self.call("world.entities", json!({}))?["entities"].take())?;
            names.add(&things);
            on_page(things)?;
            return Ok(names);
        }
        let mut asked = json!({ "limit": PAGE });
        if has_param(protocol, "world.entities", "parts") {
            asked["parts"] = json!(true);
        }
        // Where a list's time goes, said once a list: the engine's answers (with the wait for the
        // engine behind the picture), and handing each page on (to the window: its channel).
        let (began, mut hops) = (std::time::Instant::now(), Hops::default());
        loop {
            let at = std::time::Instant::now();
            let mut page = self.call("world.entities", asked.clone())?;
            // The first page's: a thing made while the later pages were read moves it, and the
            // list is read again the next time it is asked for.
            if names.revision.is_none() {
                names.revision = page["revision"].as_str().map(str::to_owned);
            }
            let things: Vec<EngineEntity> = parse(page["entities"].take())?;
            let answered = at.elapsed();
            names.add(&things);
            on_page(things)?;
            hops.add(answered, at.elapsed() - answered);
            match page["next"].as_str() {
                Some(next) => {
                    asked["after"] = json!(next);
                    asked["limit"] = json!(next_limit(asked["limit"].as_u64().map_or(PAGE, |n| n as u32)));
                }
                None => {
                    hops.said(names.count, began.elapsed());
                    return Ok(names);
                }
            }
        }
    }

    /// The world's revision now, from an engine that says it: another whenever a thing is made
    /// or let go, gains or loses a part, or is named.
    pub(crate) fn revision(&self) -> Option<String> {
        if !self.has_command("world.revision") {
            return None;
        }
        self.call("world.revision", json!({})).ok().and_then(|said| said["revision"].as_str().map(str::to_owned))
    }

    /// The name `entity` is written by: its scene name when it has one of its own, else none
    /// (the id is used). From the names kept while the world is as the list they are from had
    /// it (the same revision, or as many things from an engine that says no revision); else the
    /// engine is asked for the one thing by its id where it can be, and the list read again
    /// where it cannot. A name the engine finds another thing by is not used.
    pub(crate) fn only_name(&self, entity: &str) -> Option<String> {
        let kept = self.names.lock().clone();
        let name = match self.revision() {
            Some(now) => match kept {
                Some(names) if names.revision.as_deref() == Some(now.as_str()) => names.only(entity)?.to_owned(),
                _ if has_param(self.protocol(), "world.entities", "ids") => self.name_by_id(entity)?,
                _ => self.listed_name(entity)?,
            },
            None => {
                let count =
                    self.call("world.query", json!({ "limit": 0 })).ok().and_then(|said| said["total"].as_u64());
                match (kept, count) {
                    (Some(names), Some(count)) if names.count as u64 == count => names.only(entity)?.to_owned(),
                    _ => self.listed_name(entity)?,
                }
            }
        };
        let found = self.call("world.get", json!({ "entity": name })).ok();
        let other = found.as_ref().and_then(|said| said["entity"].as_str()).is_some_and(|id| id != entity);
        (!other).then_some(name)
    }

    /// `entity`'s name from the whole list, read again.
    fn listed_name(&self, entity: &str) -> Option<String> {
        self.entities().ok()?;
        self.names.lock().clone()?.only(entity).map(str::to_owned)
    }

    /// `entity`'s name as the engine says it of that one thing (`world.entities` with `ids`).
    fn name_by_id(&self, entity: &str) -> Option<String> {
        let said = self.call("world.entities", json!({ "ids": [entity] })).ok()?;
        said["entities"].as_array()?.first()?["name"].as_str().map(str::to_owned)
    }
}

/// A paged list's time: the engine's answers and the hand-on of each page, in all and at worst.
#[derive(Default)]
struct Hops {
    pages: usize,
    engine: std::time::Duration,
    engine_worst: std::time::Duration,
    sent: std::time::Duration,
    sent_worst: std::time::Duration,
}

impl Hops {
    fn add(&mut self, engine: std::time::Duration, sent: std::time::Duration) {
        self.pages += 1;
        (self.engine, self.sent) = (self.engine + engine, self.sent + sent);
        (self.engine_worst, self.sent_worst) = (self.engine_worst.max(engine), self.sent_worst.max(sent));
    }

    fn said(&self, things: usize, whole: std::time::Duration) {
        let ms = |d: std::time::Duration| d.as_secs_f64() * 1000.0;
        tracing::info!(
            things,
            pages = self.pages,
            whole_ms = ms(whole),
            engine_ms = ms(self.engine),
            engine_worst_ms = ms(self.engine_worst),
            sent_ms = ms(self.sent),
            sent_worst_ms = ms(self.sent_worst),
            "the list of things, read in pages"
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn thing(id: &str, name: Option<&str>) -> EngineEntity {
        serde_json::from_value(json!({ "id": id, "name": name })).unwrap()
    }

    #[test]
    fn the_pages_grow_to_a_page_that_holds_the_engine_a_moment() {
        let answers = |things: u64| {
            let (mut read, mut limit, mut count) = (0u64, PAGE, 0);
            while read < things {
                read += u64::from(limit);
                limit = next_limit(limit);
                count += 1;
            }
            count
        };
        assert_eq!(answers(500), 1);
        assert_eq!(answers(10_000), 3);
        assert_eq!(answers(90_001), 13);
        assert_eq!(answers(100_000), 14);
        assert_eq!([500, 4_000, 8_000, 8_000].map(next_limit), [4_000, 8_000, 8_000, 8_000]);
        assert_eq!(next_limit(u32::MAX), MOST);
    }

    #[test]
    fn names_read_page_by_page_are_the_names_of_the_whole_list() {
        let mut names = Names::default();
        names.add(&[thing("e1.0", Some("hero")), thing("e2.0", Some("coin"))]);
        names.add(&[thing("e3.0", Some("coin")), thing("e4.0", None)]);
        assert_eq!(names.count, 4);
        assert_eq!(names.only("e1.0"), Some("hero"));
        // A name another page shares is no one's.
        assert_eq!(names.only("e2.0"), None);
        assert_eq!(names.only("e3.0"), None);
    }

    #[test]
    fn a_thing_is_named_by_a_name_of_its_own_and_by_its_id_otherwise() {
        let names = Names::of(
            &[
                thing("e1.0", Some("hero")),
                thing("e2.0", None),
                thing("e3.0", Some("coin")),
                thing("e4.0", Some("coin")),
            ],
            None,
        );
        assert_eq!(names.count, 4);
        assert_eq!(names.only("e1.0"), Some("hero"));
        // No name, a name two things share, a thing the list did not have.
        assert_eq!(names.only("e2.0"), None);
        assert_eq!(names.only("e3.0"), None);
        assert_eq!(names.only("e4.0"), None);
        assert_eq!(names.only("e9.0"), None);
    }
}
