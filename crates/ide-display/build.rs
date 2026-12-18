use std::{env, fs, path::PathBuf, process::Command};
fn main() {
    println!("cargo:rerun-if-changed=helpers/ios-sentinel.c");
    println!("cargo:rerun-if-env-changed=DEVELOPER_DIR");
    let output = PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("ios-sentinel");
    fs::write(&output, []).unwrap();
    if env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("macos") {
        return;
    }
    let arch = match env::var("CARGO_CFG_TARGET_ARCH").as_deref() {
        Ok("aarch64") => "arm64",
        Ok("x86_64") => "x86_64",
        _ => return,
    };
    let sdk = Command::new("/usr/bin/xcrun").args(["--sdk", "iphonesimulator", "--show-sdk-path"]).output();
    let Ok(sdk) = sdk else {
        return;
    };
    if !sdk.status.success() {
        println!("cargo:warning=iOS capture helper unavailable: simulator SDK is not installed");
        return;
    }
    let status = Command::new("/usr/bin/xcrun")
        .args([
            "clang",
            "-target",
            &format!("{arch}-apple-ios15.0-simulator"),
            "-isysroot",
            String::from_utf8_lossy(&sdk.stdout).trim(),
            "helpers/ios-sentinel.c",
            "-o",
        ])
        .arg(&output)
        .status();
    if !status.is_ok_and(|s| s.success()) {
        fs::write(output, []).unwrap();
        println!("cargo:warning=iOS capture helper unavailable: simulator helper compilation failed");
    }
}
