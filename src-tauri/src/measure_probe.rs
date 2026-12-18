//! The editor's one count of its own speed: a script put in the page before any of the page's
//! own (`measure_probe.js`), counting React's commits, the backend's calls with their bytes and
//! a playing game's pictures; while watched, the components each commit rendered, where on the
//! page, each picture's age and the page's busy gaps. "The editor's own speed" in the dock and
//! `pnpm measure:speed` both read it. Counts, names, sizes and times only, never a call's contents.

/// The plugin that puts the counting script in the app's pages.
pub fn init<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("coldwave-measure").js_init_script(include_str!("measure_probe.js")).build()
}
