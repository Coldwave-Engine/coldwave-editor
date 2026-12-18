//! The terminal client's version is the package's, which is the workspace's, which is the
//! app's: one number, moved only by an import of upstream (`pnpm release:prepare`).

pub const TERMINAL_VERSION: &str = env!("CARGO_PKG_VERSION");
