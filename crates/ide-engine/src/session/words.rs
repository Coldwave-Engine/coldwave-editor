//! What a session keeps of what its server wrote about itself, read by the tests.

use super::Session;

impl Session {
    /// What is kept of what the server wrote about itself, for tests: never the line that
    /// says where the game can be joined, which carries its token.
    #[doc(hidden)]
    pub fn kept_words(&self) -> String {
        self.stderr.lock().clone()
    }
}
