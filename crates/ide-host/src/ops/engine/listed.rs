//! The game's things, as the engine lists them: the whole list in one answer, or page by page
//! as the engine answers each page (`ide_engine::Session::entities_paged`), so the editor lists
//! the first things while the engine reads the rest. Each page is sent on as it comes and none
//! is kept here: the host holds one page at a time, whatever the world's size.

use ide_command::command;
use ide_core::IdeResult;
use ide_engine::EngineEntity;

use super::with;
use crate::Host;
use crate::ops::Channel;

#[command(trust = always)]
pub async fn engine_entities(host: &Host, window: &str) -> IdeResult<Vec<EngineEntity>> {
    with(host, window, |session| session.entities()).await
}

/// The game's things page by page: each page through `on_page` as the engine answers it, in
/// the engine's order; the answer is how many things there were in all.
#[command(trust = always)]
pub async fn engine_entities_paged(host: &Host, window: &str, on_page: Channel<Vec<EngineEntity>>) -> IdeResult<u32> {
    with(host, window, move |session| {
        let count = session.entities_paged(&mut |page| on_page.send(page))?;
        Ok(u32::try_from(count).unwrap_or(u32::MAX))
    })
    .await
}

ide_command::domain!(engine_listed: engine_entities, engine_entities_paged);
