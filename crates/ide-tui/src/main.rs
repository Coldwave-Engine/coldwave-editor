fn main() -> anyhow::Result<()> {
    ide_tui::run_from_argv(std::env::args_os())
}
