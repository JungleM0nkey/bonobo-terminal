//! Headless CLI dispatch. A bare invocation of the binary (or one whose first
//! argument isn't recognized here) launches the GUI; a recognized first
//! argument runs headless in the terminal and exits without ever
//! constructing a window.
//!
//! Ported (shape, not content) from ~/apehost-connect's `src-tauri/src/cli.rs`
//! `is_cli_command`/`run` pattern. bonobo-terminal's verb list starts
//! intentionally near-empty — the point of this module existing now is that
//! the dispatch *shape* is proven, so a future `watchdog` subcommand
//! (packaged-app orphan/crash-recovery watchdog, see
//! docs/roadmaps/desktop-app-tauri-v2.md Phase 4) can slot into the `match`
//! in `run()` below without restructuring `main.rs`.

const USAGE: &str = "bonobo-terminal [COMMAND]\n\n\
Commands:\n  \
  version, --version, -V   Print the app version\n  \
  help, --help, -h         Print this message\n\n\
With no COMMAND, launches the GUI.";

/// Returns true if `arg` names a recognized headless subcommand, as opposed
/// to e.g. a stray argument the GUI path should just ignore.
pub fn is_cli_command(arg: &str) -> bool {
    matches!(arg, "version" | "--version" | "-V" | "help" | "--help" | "-h")
}

/// Runs the headless CLI path for `args` (already stripped of argv[0]).
/// Returns the process exit code.
pub fn run(args: &[String]) -> i32 {
    let cmd = args[0].as_str();
    match cmd {
        "version" | "--version" | "-V" => {
            println!("bonobo-terminal {}", env!("CARGO_PKG_VERSION"));
            0
        }
        "help" | "--help" | "-h" => {
            println!("{USAGE}");
            0
        }
        other => {
            eprintln!("error: unknown command {other:?}\n\n{USAGE}");
            1
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognizes_known_verbs() {
        assert!(is_cli_command("version"));
        assert!(is_cli_command("help"));
        assert!(is_cli_command("-V"));
    }

    #[test]
    fn does_not_recognize_unknown_or_empty() {
        assert!(!is_cli_command("watchdog"));
        assert!(!is_cli_command(""));
        assert!(!is_cli_command("--some-unrelated-flag"));
    }

    #[test]
    fn version_exits_zero() {
        assert_eq!(run(&["version".to_string()]), 0);
    }

    #[test]
    fn unknown_command_exits_one() {
        assert_eq!(run(&["bogus".to_string()]), 1);
    }
}
