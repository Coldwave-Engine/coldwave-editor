//! Ledger entrypoints into the host-owned data workspace. Database traffic stays in the host.
use openidea_plugin::{Error, Invocation, Plugin, host, register_plugin};

#[derive(Default)]
pub struct DataIde;

fn action(command: &str) -> Option<&'static str> {
    match command {
        "open" => Some("db.openWorkspace"),
        "new-source" => Some("db.newDataSource"),
        _ => None,
    }
}

impl Plugin for DataIde {
    fn run_command(&mut self, id: &str, ctx: &Invocation<'_>, arg: Option<&str>) -> Result<Option<String>, Error> {
        ctx.project().ok_or("Open a project first")?;
        if arg.is_some_and(|value| !value.trim().is_empty() && value.trim() != "null") {
            return Err("Ledger commands do not accept connection settings".into());
        }
        let command = action(id).ok_or("Unknown Ledger command")?;
        host::reveal_view("data")?;
        host::execute_command(command, None)
    }
}

register_plugin!(DataIde);

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn commands_only_open_host_ui() {
        assert_eq!(action("open"), Some("db.openWorkspace"));
        assert_eq!(action("new-source"), Some("db.newDataSource"));
        for command in ["newSource", "execute", "connect", "commit", "delete", "db.execute", ""] {
            assert_eq!(action(command), None);
        }
    }
}
