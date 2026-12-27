// Local submission progress (auto-updated by `zl submit`) and `zl board` rendering.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  configDir,
  userQuestionProgress,
  userStatus,
  type JudgeResult,
  type UserQuestionProgress,
  type UserStatus,
} from "./lc";
import type { Meta } from "./ops";

export type ProgressRecord = {
  slug: string;
  frontendQuestionId: string;
  title: string;
  difficulty: string;
  langSlug: string;
  status: "AC" | "TRIED";
  attempts: number;
  acceptedAt?: string;
  lastSubmitAt: string;
  runtime?: string;
  memory?: string;
  lastSubmissionId?: string;
};

export type ProgressFile = { records: Record<string, ProgressRecord> };

export type ProgressRead = { file: ProgressFile; corruptRaw?: string };

export function progressFile(): string {
  return join(configDir(), "progress.json");
}

/** Reads progress.json without modifying it. Corrupt content is reported via `corruptRaw`. */
export function readProgress(): ProgressRead {
  const f = progressFile();
  if (!existsSync(f)) return { file: { records: {} } };
  let raw: string;
  try {
    raw = readFileSync(f, "utf8");
  } catch {
    return { file: { records: {} }, corruptRaw: "" };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && "records" in parsed) {
      const rec = parsed.records;
      if (rec && typeof rec === "object" && !Array.isArray(rec)) {
        // Boundary: records was written by saveProgress in this module.
        const records = rec as Record<string, ProgressRecord>;
        return { file: { records } };
      }
    }
  } catch {
    /* fall through to corruptRaw */
  }
  return { file: { records: {} }, corruptRaw: raw };
}

export function loadProgress(): ProgressFile {
  const read = readProgress();
  if (read.corruptRaw !== undefined) {
    console.error(`警告: ${progressFile()} 损坏，已忽略其内容（下次 zl submit 会先备份原文件再重建）。`);
  }
  return read.file;
}

export function saveProgress(p: ProgressFile): void {
  mkdirSync(configDir(), { recursive: true, mode: 0o700 });
  writeFileSync(progressFile(), JSON.stringify(p, null, 2));
  try {
    chmodSync(progressFile(), 0o600);
  } catch {
    /* best effort */
  }
}

function pick(o: unknown, ...keys: string[]): string | undefined {
  if (!o || typeof o !== "object") return undefined;
  const rec = o as Record<string, unknown>;
  for (const k of keys) {
    const v = rec[k];
    if (v !== undefined && v !== null && v !== "") return String(v);
  }
  return undefined;
}

export function recordSubmission(
  meta: Meta,
  langSlug: string,
  accepted: boolean,
  res: JudgeResult,
  submissionId?: string,
): ProgressRecord {
  const read = readProgress();
  if (read.corruptRaw !== undefined) {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const backup = `${progressFile()}.corrupt-${stamp}.bak`;
    writeFileSync(backup, read.corruptRaw);
    console.error(
      `警告: ${progressFile()} 无法解析，原文件已备份到 ${backup}；本次从空记录继续，如需恢复请手动合并该备份。`,
    );
  }
  const p = read.file;
  const now = new Date().toISOString();
  const prev = p.records[meta.slug];
  const rawRuntime = pick(res, "display_runtime", "status_runtime", "statusRuntime");
  const runtime = rawRuntime && /^\d+(\.\d+)?$/.test(rawRuntime) ? `${rawRuntime} ms` : rawRuntime;
  const memory = pick(res, "status_memory", "statusMemory");
  const rec: ProgressRecord = {
    slug: meta.slug,
    frontendQuestionId: meta.frontendQuestionId,
    title: meta.title,
    difficulty: meta.difficulty.toUpperCase(),
    langSlug,
    status: accepted ? "AC" : prev?.status === "AC" ? "AC" : "TRIED",
    attempts: (prev?.attempts ?? 0) + 1,
    acceptedAt: accepted ? (prev?.acceptedAt ?? now) : prev?.acceptedAt,
    lastSubmitAt: now,
    runtime: accepted ? runtime : prev?.runtime,
    memory: accepted ? memory : prev?.memory,
    lastSubmissionId: submissionId ?? prev?.lastSubmissionId,
  };
  p.records[meta.slug] = rec;
  saveProgress(p);
  return rec;
}

const DIFF_ZH: Record<string, string> = { EASY: "简单", MEDIUM: "中等", HARD: "困难" };
const DIFF_ORDER = ["EASY", "MEDIUM", "HARD"];

function diffKey(d: string): string {
  return d.toUpperCase();
}

function localDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function byDifficulty(list: { count: number; difficulty: string }[], d: string): number {
  return list.find((x) => x.difficulty === d)?.count ?? 0;
}

function formatOnline(username: string, userSlug: string, p: UserQuestionProgress): string[] {
  const acc = p.numAcceptedQuestions ?? [];
  const failed = p.numFailedQuestions ?? [];
  const untouched = p.numUntouchedQuestions ?? [];
  const beats = p.userSessionBeatsPercentage ?? [];
  const totalAcc = acc.reduce((s, x) => s + x.count, 0);
  const totalFailed = failed.reduce((s, x) => s + x.count, 0);
  const totalUntouched = untouched.reduce((s, x) => s + x.count, 0);
  const lines = [
    `力扣账号: ${username}  https://leetcode.cn/u/${userSlug}/`,
    `官方通过: ${totalAcc}  (${DIFF_ORDER.map((d) => `${DIFF_ZH[d]} ${byDifficulty(acc, d)}`).join(" · ")})`,
    `官方尝试未过: ${totalFailed} · 未做: ${totalUntouched} · 总击败: ${p.totalQuestionBeatsPercentage ?? "—"}%`,
    `分难度击败: ${beats
      .map((b) => `${DIFF_ZH[b.difficulty] ?? b.difficulty} ${b.percentage}%`)
      .join(" · ")}`,
  ];
  return lines;
}

export function formatBoard(
  online: { username: string; userSlug: string; progress: UserQuestionProgress } | null,
  local: ProgressFile,
  onlineError?: string,
): string {
  const lines: string[] = [];
  if (online) {
    lines.push(...formatOnline(online.username, online.userSlug, online.progress));
  } else {
    lines.push(`力扣官方数据不可用${onlineError ? `：${onlineError}` : ""}`);
  }
  const recs = Object.values(local.records).sort((a, b) => b.lastSubmitAt.localeCompare(a.lastSubmitAt));
  const acCounts: Record<string, number> = {};
  let tried = 0;
  for (const r of recs) {
    const d = diffKey(r.difficulty);
    if (r.status === "AC") acCounts[d] = (acCounts[d] ?? 0) + 1;
    else tried++;
  }
  const acTotal = Object.values(acCounts).reduce((s, n) => s + n, 0);
  lines.push(
    "",
    `本地记录: 已过 ${acTotal} (${DIFF_ORDER.map((d) => `${DIFF_ZH[d]} ${acCounts[d] ?? 0}`).join(" · ")}) · 尝试未过 ${tried}`,
  );
  if (recs.length === 0) {
    lines.push("（还没有记录：zl submit <file> 后自动写入）");
  } else {
    lines.push("", "日期        题号    难度  状态  题目            耗时/内存       提交次数");
    for (const r of recs) {
      const date = localDate(r.lastSubmitAt);
      const id = r.frontendQuestionId.padEnd(6);
      const diff = (DIFF_ZH[diffKey(r.difficulty)] ?? r.difficulty).padEnd(4);
      const status = (r.status === "AC" ? "已过" : "尝试").padEnd(4);
      const perf = [r.runtime, r.memory].filter(Boolean).join(" / ") || "—";
      lines.push(`${date}  ${id}  ${diff}  ${status}  ${r.title} (${r.slug})  ${perf}  ×${r.attempts}`);
    }
  }
  return lines.join("\n");
}

export async function renderBoard(): Promise<{
  text: string;
  online: { username: string; userSlug: string; progress: UserQuestionProgress } | null;
  local: ProgressFile;
}> {
  const read = readProgress();
  const local = read.file;
  let status: UserStatus | null = null;
  let online: { username: string; userSlug: string; progress: UserQuestionProgress } | null = null;
  let onlineError: string | undefined;
  try {
    status = await userStatus();
    if (status.isSignedIn && status.userSlug) {
      const progress = await userQuestionProgress(status.userSlug);
      online = { username: status.username ?? status.userSlug, userSlug: status.userSlug, progress };
    } else {
      onlineError = "未登录";
    }
  } catch (err: unknown) {
    onlineError = err instanceof Error ? err.message : String(err);
  }
  let text = formatBoard(online, local, onlineError);
  if (read.corruptRaw !== undefined) {
    text += `\n\n警告: ${progressFile()} 无法解析；下次 zl submit 会先备份原文件再重建，请勿直接删除原文件。`;
  }
  return { text, online, local };
}
