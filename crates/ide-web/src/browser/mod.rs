//! Host-owned local preview targets. Engine adapters never expose the IDE bridge to page content.
mod artifacts;
mod profiles;
mod service;
mod types;

pub use service::{BrowserService, local_url};
pub use types::*;

#[cfg(test)]
mod tests;
