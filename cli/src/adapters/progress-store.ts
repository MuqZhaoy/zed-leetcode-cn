// Progress persistence: parse legacy/new files at the boundary; callers own policy.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { progressFile } from "./config-paths";
import type { Difficulty, ProgressEntry, ProgressFile } from "../domain/model";

export type ProgressRead = { progress: ProgressFile; corruptRaw?: string };

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function parseDifficulty(raw: unknown): Difficulty | undefined {
  if (typeof raw !== "string") return undefined;
  const s = raw.trim().toUpperCase();
  if (s.startsWith("E") || s === "简单") return "EASY";
  if (s.startsWith("M") || s === "中等" || s === "中") return "MEDIUM";
  if (s.startsWith("H") || s === "困难") return "HARD";
  return undefined;
}

function optionalString(raw: Record<string, unknown>, key: string): string | undefined {
  const v = raw[key];
  return typeof v === "string" && v.length > 0 ? v : undefined;
}

/** Boundary parser: accepts legacy `status: AC|TRIED` records and new discriminated entries. */
function parseEntry(key: string, raw: unknown): ProgressEntry | undefined {
  if (!isRecord(raw)) return undefined;
  const slug = optionalString(raw, "slug") ?? key;
  const frontendQuestionId = optionalString(raw, "frontendQuestionId") ?? "";
  const title = optionalString(raw, "title") ?? slug;
  const difficulty = parseDifficulty(raw.difficulty);
  const langSlug = optionalString(raw, "langSlug") ?? "";
  const lastSubmitAt = optionalString(raw, "lastSubmitAt") ?? "";
  const attempts = typeof raw.attempts === "number" && Number.isFinite(raw.attempts) ? raw.attempts : 0;
  const lastSubmissionId = optionalString(raw, "lastSubmissionId");
  if (!difficulty) return undefined;

  const base = { slug, frontendQuestionId, title, difficulty, langSlug, attempts, lastSubmitAt, lastSubmissionId };
  const legacyAccepted = raw.status === "AC";
  if (raw.kind === "accepted" || legacyAccepted) {
    const acceptedAt =
      optionalString(raw, "acceptedAt") ??
      (legacyAccepted ? optionalString(raw, "lastSubmitAt") : undefined);
    if (acceptedAt) {
      return {
        ...base,
        kind: "accepted",
        acceptedAt,
        runtime: optionalString(raw, "runtime"),
        memory: optionalString(raw, "memory"),
      };
    }
  }
  if (raw.kind === "attempted" || legacyAccepted || raw.status === "TRIED") {
    return { ...base, kind: "attempted" };
  }
  return undefined;
}

function parseProgress(raw: string): ProgressFile | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!isRecord(parsed) || !("records" in parsed) || !isRecord(parsed.records)) return undefined;
  const records: Record<string, ProgressEntry> = {};
  for (const [key, value] of Object.entries(parsed.records)) {
    const entry = parseEntry(key, value);
    if (entry) records[key] = entry;
  }
  return { records };
}

/** Reads progress.json without modifying it. Corrupt content is reported via `corruptRaw`. */
export function readProgress(): ProgressRead {
  const f = progressFile();
  if (!existsSync(f)) return { progress: { records: {} } };
  let raw: string;
  try {
    raw = readFileSync(f, "utf8");
  } catch {
    return { progress: { records: {} }, corruptRaw: "" };
  }
  const progress = parseProgress(raw);
  if (progress) return { progress };
  return { progress: { records: {} }, corruptRaw: raw };
}

export function saveProgress(progress: ProgressFile): void {
  const dir = progressFile().replace(/\/[^/]+$/, "");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(progressFile(), JSON.stringify(progress, null, 2));
  try {
    chmodSync(progressFile(), 0o600);
  } catch {
    /* best effort */
  }
}

export function backupCorruptProgress(raw: string): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backup = `${progressFile()}.corrupt-${stamp}.bak`;
  writeFileSync(backup, raw);
  return backup;
}
