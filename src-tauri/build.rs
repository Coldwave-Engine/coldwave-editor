fn main() {
    println!("cargo:rerun-if-changed=Info.plist");
    // Read when the script runs: a path compiled into the script would outlive a move of the checkout.
    let manifest_dir =
        std::path::PathBuf::from(std::env::var_os("CARGO_MANIFEST_DIR").expect("cargo sets CARGO_MANIFEST_DIR"));
    let root = dunce::canonicalize(manifest_dir.parent().unwrap()).expect("worktree root");
    println!("cargo:rustc-env=OPENIDEA_WORKTREE_ROOT={}", root.display());
    // Windows (MSVC): link the Common-Controls v6 manifest into every binary of
    // this package, not only the app's resources, so test executables such as
    // `export_bindings` can load comctl32 and don't exit with
    // STATUS_ENTRYPOINT_NOT_FOUND.
    let mut windows = tauri_build::WindowsAttributes::new();
    if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
        windows = tauri_build::WindowsAttributes::new_without_app_manifest();
        let manifest = manifest_dir.join("windows-app-manifest.xml");
        println!("cargo:rerun-if-changed={}", manifest.display());
        println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
        println!("cargo:rustc-link-arg=/MANIFESTINPUT:{}", manifest.display());
        // Windows gives the main thread a 1 MB stack by default (macOS and Linux: 8 MB), which
        // unoptimized debug frames overflow (STATUS_STACK_OVERFLOW). Match the 8 MB elsewhere.
        println!("cargo:rustc-link-arg=/STACK:8388608");
    }
    // Packaged builds ship the bundled plugin packages as <resources>/plugins
    // (bundle.resources in tauri.conf.json), without sources or build byproducts.
    stage_bundled_plugins(&root);
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows)).expect("tauri build");
}

const UNBUNDLED: &[&str] =
    &["src", "web-src", "spike", "tests", "target", "node_modules", "Cargo.toml", "Cargo.lock", "build-package.mjs"];

fn stage_bundled_plugins(root: &std::path::Path) {
    let source = root.join("plugins/company");
    let staged = root.join("target/bundled-plugins");
    println!("cargo:rerun-if-changed={}", source.display());
    let _ = std::fs::remove_dir_all(&staged);
    std::fs::create_dir_all(&staged).expect("staging directory for bundled plugins");
    for package in std::fs::read_dir(&source).into_iter().flatten().flatten() {
        if package.path().join("plugin.toml").is_file() {
            copy_package(&package.path(), &staged.join(package.file_name()));
        }
    }
}

fn copy_package(from: &std::path::Path, to: &std::path::Path) {
    std::fs::create_dir_all(to).expect("staged plugin directory");
    for entry in std::fs::read_dir(from).expect("plugin package directory").flatten() {
        let name = entry.file_name();
        let text = name.to_string_lossy();
        if text.starts_with('.') || UNBUNDLED.contains(&text.as_ref()) {
            continue;
        }
        let kind = entry.file_type().expect("plugin package entry");
        if kind.is_dir() {
            copy_package(&entry.path(), &to.join(&name));
        } else if kind.is_file() {
            std::fs::copy(entry.path(), to.join(&name)).expect("staged plugin file");
        }
    }
}
