import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

export function openInZed(files: string[]): void {
  const bin =
    process.env.ZED_BIN ??
    (existsSync("/Applications/Zed.app/Contents/MacOS/cli") ? "/Applications/Zed.app/Contents/MacOS/cli" : "zed");
  try {
    const child = spawn(bin, ["-a", ...files], { stdio: "ignore", detached: true });
    child.unref();
  } catch {
    /* user can open the path manually */
  }
}
