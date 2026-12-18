//! Fork command catalogue trust & placement invariants.
//!
//! Kept in a dedicated module (`#[cfg(test)] mod company_tests;`) so upstream
//! edits to `commands/mod.rs` tests never collide during `fork.py` syncs.

use super::{Placement, TrustClass};

#[test]
fn desktop_surfaces_require_trust_and_stay_local() {
    for name in [
        "browser_open",
        "browser_capture",
        "browser_clear_site_data",
        "display_open",
        "crew_open",
        "crew_server",
        "crew_theme",
        "crew_layout",
        "crew_status",
        "crew_sign_in",
        "crew_reload",
        "crew_focus",
    ] {
        let command = super::declarations().iter().find(|command| command.name == name).unwrap();
        assert_eq!(command.trust, TrustClass::Trusted, "{name}");
        assert_eq!(command.placement, Placement::Desktop, "{name}");
        assert!(!super::routed().contains(&name), "{name}");
    }
    for always_local in ["crew_close", "onboarding_probe_environment", "onboarding_consume_reset"] {
        let cmd = super::declarations().iter().find(|command| command.name == always_local).unwrap();
        assert_eq!(cmd.trust, TrustClass::Always, "{always_local}");
        assert_eq!(cmd.placement, Placement::Desktop, "{always_local}");
        assert!(!super::routed().contains(&always_local), "{always_local}");
    }
}

#[test]
fn source_and_document_commands_are_project_host_routes() {
    for (name, trust) in [("db_save_source", TrustClass::Trusted), ("plugin_document_reply", TrustClass::Trusted)] {
        let command = super::declarations().iter().find(|command| command.name == name).unwrap();
        assert_eq!(command.trust, trust, "{name}");
        assert_eq!(command.placement, Placement::ProjectHost, "{name}");
        assert!(super::routed().contains(&name), "{name}");
    }
}
