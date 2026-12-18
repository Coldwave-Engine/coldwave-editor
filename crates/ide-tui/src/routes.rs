use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Route {
    #[default]
    ThisComputer,
    LocalCrew,
}

/// Platform-aware local machine label matching Desktop IDE `localMachineLabel` (`src/platform/platformInfo.ts`).
pub const fn local_machine_label() -> &'static str {
    if cfg!(target_os = "macos") {
        "This Mac"
    } else if cfg!(target_os = "windows") {
        "This PC"
    } else {
        "This computer"
    }
}

#[cfg(test)]
pub fn local_machine_label_for_os(os: &str) -> &'static str {
    match os {
        "macos" => "This Mac",
        "windows" => "This PC",
        _ => "This computer",
    }
}

impl Route {
    pub const ALL: [Self; 2] = [Self::ThisComputer, Self::LocalCrew];
    pub const fn label(self) -> &'static str {
        match self {
            Self::ThisComputer => local_machine_label(),
            Self::LocalCrew => "Local Crew",
        }
    }
    pub const fn description(self) -> &'static str {
        match self {
            Self::ThisComputer => "A local agent in this project · works with the IDE closed",
            Self::LocalCrew => "A selected member's inbox · runs on that Crew device",
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_machine_labels_match_desktop_ide() {
        assert_eq!(local_machine_label_for_os("macos"), "This Mac");
        assert_eq!(local_machine_label_for_os("windows"), "This PC");
        assert_eq!(local_machine_label_for_os("linux"), "This computer");
        assert_eq!(Route::ThisComputer.label(), local_machine_label());
    }
}
