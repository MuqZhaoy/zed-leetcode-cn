import { homedir } from "node:os";
import { join } from "node:path";

export function configDir(): string {
  return process.env.ZL_CONFIG_DIR ?? join(homedir(), ".config", "zl");
}

export function sessionFile(): string {
  return join(configDir(), "session.json");
}

export function progressFile(): string {
  return join(configDir(), "progress.json");
}
