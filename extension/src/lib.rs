use zed_extension_api::{self as zed, Command, ContextServerId, Project, Result};

/// Pure launch specification for the `zl` CLI (no I/O; testable on the host).
#[derive(Debug, PartialEq, Eq)]
struct LaunchSpec {
    command: String,
    args: Vec<String>,
}

/// Resolution order:
/// 1. `ZL_BIN` (compile-time override, ignores blank values);
/// 2. `<home>/.local/bin/zl`, preferring runtime HOME then the build-time HOME;
/// 3. bare `zl` (resolved from PATH).
fn resolve_launch(zl_bin: Option<&str>, runtime_home: Option<&str>, build_home: &str) -> LaunchSpec {
    let args = vec!["mcp".to_string()];
    if let Some(bin) = zl_bin.map(str::trim).filter(|s| !s.is_empty()) {
        return LaunchSpec { command: bin.to_string(), args };
    }
    let home = runtime_home
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(build_home);
    let command = if home.is_empty() {
        "zl".to_string()
    } else {
        format!("{home}/.local/bin/zl")
    };
    LaunchSpec { command, args }
}

struct LeetCodeCnExtension;

impl zed::Extension for LeetCodeCnExtension {
    fn new() -> Self {
        Self
    }

    fn context_server_command(
        &mut self,
        _context_server_id: &ContextServerId,
        _project: &Project,
    ) -> Result<Command> {
        let runtime_home = std::env::var("HOME").ok();
        let spec = resolve_launch(option_env!("ZL_BIN"), runtime_home.as_deref(), env!("HOME"));
        Ok(Command {
            command: spec.command,
            args: spec.args,
            env: Vec::new(),
        })
    }
}

zed::register_extension!(LeetCodeCnExtension);

#[cfg(test)]
mod tests {
    use super::resolve_launch;

    #[test]
    fn explicit_zl_bin_wins_and_blank_is_ignored() {
        let spec = resolve_launch(Some(" /opt/zl/bin/zl "), Some("/Users/me"), "/build/home");
        assert_eq!(spec.command, "/opt/zl/bin/zl");
        assert_eq!(spec.args, vec!["mcp"]);

        let ignored = resolve_launch(Some("   "), Some("/Users/me"), "/build/home");
        assert_eq!(ignored.command, "/Users/me/.local/bin/zl");
    }

    #[test]
    fn runtime_home_precedes_build_home() {
        let spec = resolve_launch(None, Some("/Users/runtime"), "/build/home");
        assert_eq!(spec.command, "/Users/runtime/.local/bin/zl");
        assert_eq!(spec.args, vec!["mcp"]);
    }

    #[test]
    fn falls_back_to_build_home_then_path() {
        assert_eq!(
            resolve_launch(None, None, "/build/home").command,
            "/build/home/.local/bin/zl"
        );
        assert_eq!(resolve_launch(None, Some(""), "").command, "zl");
    }
}
