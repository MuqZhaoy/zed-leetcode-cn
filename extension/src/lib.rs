use zed_extension_api::{self as zed, Command, ContextServerId, Project, Result};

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
        // Local dev extension: zl lives in ~/.local/bin. ZL_BIN overrides at build time.
        let zl = option_env!("ZL_BIN")
            .map(str::to_string)
            .unwrap_or_else(|| format!("{}/.local/bin/zl", env!("HOME")));
        Ok(Command {
            command: zl,
            args: vec!["mcp".to_string()],
            env: Vec::new(),
        })
    }
}

zed::register_extension!(LeetCodeCnExtension);
