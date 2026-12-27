// Cookie parsing and session persistence (boundary adapter).
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { configDir, sessionFile } from "./config-paths";
import type { AuthSession } from "../domain/model";

export { configDir };

function normalizeCookie(raw: string): string {
  return raw
    .split(";")
    .map((p) => p.trim())
    .filter(Boolean)
    .join("; ");
}

function csrfFromCookie(cookie: string): string | undefined {
  const m = cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
  return m?.[1];
}

function cookieFromJson(raw: string): string {
  let j: unknown;
  try {
    j = JSON.parse(raw);
  } catch {
    return "";
  }
  if (Array.isArray(j)) {
    const parts: string[] = [];
    for (const item of j) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      if (typeof rec.name === "string" && rec.value !== undefined) {
        parts.push(`${rec.name}=${String(rec.value)}`);
      }
    }
    return parts.join("; ");
  }
  if (j && typeof j === "object") {
    const rec = j as Record<string, unknown>;
    if (typeof rec.cookie === "string") return rec.cookie;
    const parts: string[] = [];
    for (const [k, v] of Object.entries(rec)) {
      if (typeof v !== "object") parts.push(`${k}=${String(v)}`);
    }
    return parts.join("; ");
  }
  return "";
}

/** Accepts Cookie-Editor JSON export, raw cookie header, or a curl command with -H 'cookie: ...'. */
export function parseCookieInput(text: string): AuthSession {
  const raw = text.trim();
  let cookie = cookieFromJson(raw);
  if (!cookie) {
    const m = raw.match(/cookie:\s*([^\r\n'"]+)/i);
    if (m) cookie = m[1];
  }
  if (!cookie) {
    const b = raw.match(/-b\s+'([^']+)'|-b\s+"([^"]+)"/);
    if (b) cookie = b[1] ?? b[2] ?? "";
  }
  if (!cookie) cookie = raw;

  cookie = normalizeCookie(cookie);
  if (!/LEETCODE_SESSION=/.test(cookie)) {
    throw new Error("cookie 里缺少 LEETCODE_SESSION（需在 leetcode.cn 登录后导出完整 cookie）");
  }
  const csrf = csrfFromCookie(cookie);
  if (!csrf) {
    throw new Error("cookie 里缺少 csrftoken（提交/判题接口需要它，请导出完整 cookie）");
  }
  return { kind: "authenticated", cookie, csrf };
}

export function loadSession(): AuthSession | null {
  const f = sessionFile();
  if (!existsSync(f)) return null;
  try {
    const parsed: unknown = JSON.parse(readFileSync(f, "utf8"));
    if (!parsed || typeof parsed !== "object" || !("cookie" in parsed)) return null;
    const rec = parsed as Record<string, unknown>;
    if (typeof rec.cookie !== "string" || typeof rec.csrf !== "string" || !rec.csrf) return null;
    return {
      kind: "authenticated",
      cookie: rec.cookie,
      csrf: rec.csrf,
      username: typeof rec.username === "string" ? rec.username : undefined,
    };
  } catch {
    return null;
  }
}

export function saveSession(session: AuthSession): void {
  mkdirSync(configDir(), { recursive: true, mode: 0o700 });
  writeFileSync(sessionFile(), JSON.stringify(session, null, 2));
  try {
    chmodSync(sessionFile(), 0o600);
  } catch {
    /* best effort */
  }
}
