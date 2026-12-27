// Pure presentation formatting (no I/O).
import type {
  DailyRecord,
  Difficulty,
  DifficultyCount,
  ProgressFile,
  ProblemSummary,
  SubmissionSummary,
  UserQuestionProgress,
  Verdict,
} from "./domain/model";
import { summarizeProgress } from "./domain/progress";

const DIFF_ZH: Record<Difficulty, string> = { EASY: "简单", MEDIUM: "中等", HARD: "困难" };
const DIFF_RAW: Record<Difficulty, string> = { EASY: "Easy", MEDIUM: "Medium", HARD: "Hard" };
const DIFF_ORDER: Difficulty[] = ["EASY", "MEDIUM", "HARD"];

export function runtimeText(v: string | undefined): string | undefined {
  if (!v) return v;
  return /^\d+(\.\d+)?$/.test(v.trim()) ? `${v.trim()} ms` : v;
}

function localDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function formatList(items: ProblemSummary[], total?: number): string {
  const statusZh: Record<string, string> = { NOT_STARTED: "未做", AC: "已过", TRIED: "尝试" };
  const lines: string[] = [];
  if (items.length === 0) return "没有匹配的题目。";
  for (const it of items) {
    const id = it.frontendQuestionId.padEnd(8);
    const d = DIFF_ZH[it.difficulty].padEnd(3);
    const st = (statusZh[it.status ?? ""] ?? "").padEnd(2);
    const title = it.titleCn || it.title;
    lines.push(`${id} ${d} ${st} ${title}  ${it.slug}`);
  }
  if (total !== undefined) lines.unshift(`共 ${total} 题（显示 ${items.length} 题）`, "");
  return lines.join("\n");
}

export function formatRunResult(v: Verdict, dataInput?: string): string {
  const accepted = v.kind === "accepted";
  const lines = [`运行结果: ${v.rawStatus}${accepted ? " ✅" : " ❌"}`];
  if (v.passed !== undefined || v.total !== undefined) {
    lines.push(`通过: ${v.passed ?? "?"}/${v.total ?? "?"}`);
  }
  if (v.compare) lines.push(`逐用例: ${v.compare}`);
  if (v.kind === "failed" && v.compileError) lines.push("", "编译错误:", v.compileError.trim());
  if (v.kind === "failed" && v.runtimeError) lines.push("", "运行时错误:", v.runtimeError.trim());
  if (v.outputs?.length) lines.push("", "输出:", `  ${v.outputs.join("\n  ")}`);
  if (v.expectedOutputs?.length) lines.push("", "期望:", `  ${v.expectedOutputs.join("\n  ")}`);
  if (v.stdoutList?.some((s) => s.trim())) lines.push("", "标准输出:", `  ${v.stdoutList.join("\n  ")}`);
  const rt = runtimeText(v.runtime);
  if (rt) lines.push("", `耗时: ${rt}`);
  if (!accepted && dataInput) {
    lines.push("", "本次输入:", `  ${dataInput.trim().split("\n").join("\n  ")}`);
  }
  return lines.join("\n");
}

export function formatSubmitResult(v: Verdict): string {
  const accepted = v.kind === "accepted";
  const lines = [`提交结果: ${v.rawStatus}${accepted ? " ✅" : " ❌"}`];
  if (v.passed !== undefined || v.total !== undefined) {
    lines.push(`通过: ${v.passed ?? "?"}/${v.total ?? "?"}`);
  }
  if (v.kind === "failed" && v.compileError) lines.push("", "编译错误:", v.compileError.trim());
  if (v.kind === "failed" && v.runtimeError) lines.push("", "运行时错误:", v.runtimeError.trim());
  if (accepted) {
    const rt = runtimeText(v.runtime);
    if (rt) {
      lines.push(
        `耗时: ${rt}${v.runtimePercentile !== undefined ? `（击败 ${v.runtimePercentile.toFixed(1)}%）` : ""}`,
      );
    }
    if (v.memory) {
      lines.push(
        `内存: ${v.memory}${v.memoryPercentile !== undefined ? `（击败 ${v.memoryPercentile.toFixed(1)}%）` : ""}`,
      );
    }
  } else if (v.kind === "failed") {
    if (v.lastTestcase) lines.push("", "最后一个用例:", v.lastTestcase.trim());
    if (v.expectedOutput) lines.push("期望:", v.expectedOutput);
    if (v.codeOutput) lines.push("输出:", v.codeOutput);
    if (v.stdOutput) lines.push("标准输出:", v.stdOutput);
  }
  return lines.join("\n");
}

export function formatDaily(rec: DailyRecord): string {
  const q = rec.question;
  const title = q.titleCn || q.title;
  return `${rec.date ?? ""} 每日一题: ${q.frontendQuestionId}. ${title} [${DIFF_RAW[q.difficulty]}]\n链接: https://leetcode.cn/problems/${q.slug}/\n打开: zl open ${q.slug}`;
}

export function formatSubmissions(slug: string, rows: SubmissionSummary[]): string {
  if (rows.length === 0) return "没有提交记录（需登录 leetcode.cn）。";
  const lines = [`提交记录: ${slug}`, ""];
  for (const r of rows) {
    const ts = r.timestamp ? Number(r.timestamp) : Number.NaN;
    const when = Number.isFinite(ts) ? new Date(ts * 1000).toLocaleString() : "—";
    lines.push(`#${r.id}  ${r.status}  ${r.lang}  ${r.runtime ?? "—"}  ${r.memory ?? "—"}  ${when}`);
  }
  return lines.join("\n");
}

function byDifficulty(list: DifficultyCount[], d: Difficulty): number {
  return list.find((x) => x.difficulty === d)?.count ?? 0;
}

function formatOnline(username: string, userSlug: string, p: UserQuestionProgress): string[] {
  const acc = p.numAcceptedQuestions;
  const failed = p.numFailedQuestions;
  const untouched = p.numUntouchedQuestions;
  const beats = p.userSessionBeatsPercentage;
  const totalAcc = acc.reduce((s, x) => s + x.count, 0);
  const totalFailed = failed.reduce((s, x) => s + x.count, 0);
  const totalUntouched = untouched.reduce((s, x) => s + x.count, 0);
  return [
    `力扣账号: ${username}  https://leetcode.cn/u/${userSlug}/`,
    `官方通过: ${totalAcc}  (${DIFF_ORDER.map((d) => `${DIFF_ZH[d]} ${byDifficulty(acc, d)}`).join(" · ")})`,
    `官方尝试未过: ${totalFailed} · 未做: ${totalUntouched} · 总击败: ${p.totalQuestionBeatsPercentage}%`,
    `分难度击败: ${beats.map((b) => `${DIFF_ZH[b.difficulty]} ${b.percentage}%`).join(" · ")}`,
  ];
}

export function formatBoard(
  online: { username: string; userSlug: string; progress: UserQuestionProgress } | null,
  progress: ProgressFile,
  onlineError?: string,
): string {
  const lines: string[] = [];
  if (online) {
    lines.push(...formatOnline(online.username, online.userSlug, online.progress));
  } else {
    lines.push(`力扣官方数据不可用${onlineError ? `：${onlineError}` : ""}`);
  }
  const summary = summarizeProgress(progress);
  lines.push(
    "",
    `本地记录: 已过 ${summary.accepted} (${DIFF_ORDER.map((d) => `${DIFF_ZH[d]} ${summary.acceptedByDifficulty[d]}`).join(" · ")}) · 尝试未过 ${summary.attempted}`,
  );
  if (summary.entries.length === 0) {
    lines.push("（还没有记录：zl submit <file> 后自动写入）");
  } else {
    lines.push("", "日期        题号    难度  状态  题目            耗时/内存       提交次数");
    for (const r of summary.entries) {
      const id = r.frontendQuestionId.padEnd(6);
      const diff = DIFF_ZH[r.difficulty].padEnd(4);
      const isAccepted = r.kind === "accepted";
      const status = (isAccepted ? "已过" : "尝试").padEnd(4);
      const perf =
        isAccepted && (r.runtime || r.memory) ? [r.runtime, r.memory].filter(Boolean).join(" / ") : "—";
      lines.push(
        `${localDate(r.lastSubmitAt)}  ${id}  ${diff}  ${status}  ${r.title} (${r.slug})  ${perf}  ×${r.attempts}`,
      );
    }
  }
  return lines.join("\n");
}
