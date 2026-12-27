// Judge workflows: run/submit, progress persistence, submission comment update.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { baseUrl, fetchProblem, runSolution, submitSolution } from "../adapters/leetcode-cn";
import { progressFile } from "../adapters/config-paths";
import { backupCorruptProgress, readProgress, saveProgress } from "../adapters/progress-store";
import type { ProblemRef, ProblemWorkspaceMeta, Verdict } from "../domain/model";
import { nextProgress } from "../domain/progress";
import { commentPrefixForFile, upsertSubmissionComment } from "../domain/submission-comment";
import { formatRunResult, formatSubmitResult, runtimeText } from "../format";
import { defaultLang, findMeta, langSlugForFile } from "./problems";

export type CaseOptions = { case?: string; caseFile?: string };

function refFromMeta(meta: ProblemWorkspaceMeta): ProblemRef {
  return { slug: meta.slug, questionId: meta.questionId, frontendQuestionId: meta.frontendQuestionId };
}

export async function resolveCase(
  meta: ProblemWorkspaceMeta,
  problemDir: string,
  opts: CaseOptions,
): Promise<string> {
  if (opts.case && opts.case.trim()) return opts.case.trim() + "\n";
  if (opts.caseFile) return readFileSync(opts.caseFile, "utf8");
  const tests = join(problemDir, "tests.txt");
  if (existsSync(tests)) return readFileSync(tests, "utf8");
  const problem = await fetchProblem(meta.slug);
  return problem.exampleTestcases;
}

function languageFor(file: string, meta: ProblemWorkspaceMeta): string {
  return langSlugForFile(file) ?? meta.langSlug ?? defaultLang();
}

export function recordProgress(
  meta: ProblemWorkspaceMeta,
  langSlug: string,
  verdict: Verdict,
  submissionId: string,
  at: string,
): void {
  const read = readProgress();
  if (read.corruptRaw !== undefined) {
    const backup = backupCorruptProgress(read.corruptRaw);
    console.error(
      `警告: ${progressFile()} 无法解析，原文件已备份到 ${backup}；本次从空记录继续，如需恢复请手动合并该备份。`,
    );
  }
  const prev = read.progress.records[meta.slug];
  const entry = nextProgress(prev, {
    problem: { ref: refFromMeta(meta), title: meta.title, difficulty: meta.difficulty },
    langSlug,
    verdict,
    submissionId,
    at,
  });
  saveProgress({ records: { ...read.progress.records, [meta.slug]: entry } });
}

export function writeSubmissionComment(
  file: string,
  meta: ProblemWorkspaceMeta,
  verdict: Verdict,
  submissionId: string,
  now: Date,
): void {
  const source = readFileSync(file, "utf8");
  const perf = [runtimeText(verdict.runtime), verdict.memory].filter(Boolean).join(" / ") || undefined;
  const next = upsertSubmissionComment(source, {
    commentPrefix: commentPrefixForFile(file),
    status: verdict.rawStatus,
    submissionLink: `${baseUrl()}/submissions/detail/${submissionId}/`,
    historyLink: `${baseUrl()}/problems/${meta.slug}/submissions/`,
    performance: perf,
    when: now.toLocaleString("zh-CN", { hour12: false }),
  });
  writeFileSync(file, next);
}

export type TestOutcome = { ok: boolean; text: string; verdict: Verdict };
export type SubmitOutcome = { ok: boolean; text: string; verdict: Verdict };

export async function doTest(file: string, opts: CaseOptions = {}): Promise<TestOutcome> {
  const { meta, problemDir } = findMeta(file);
  const code = readFileSync(file, "utf8");
  const dataInput = await resolveCase(meta, problemDir, opts);
  const lang = languageFor(file, meta);
  const verdict = await runSolution(refFromMeta(meta), lang, code, dataInput);
  return { ok: verdict.kind === "accepted", text: formatRunResult(verdict, dataInput), verdict };
}

export async function doSubmit(file: string): Promise<SubmitOutcome> {
  const { meta, problemDir } = findMeta(file);
  const code = readFileSync(file, "utf8");
  const lang = languageFor(file, meta);
  const dataInput = existsSync(join(problemDir, "tests.txt"))
    ? readFileSync(join(problemDir, "tests.txt"), "utf8")
    : "";
  const { submissionId, verdict } = await submitSolution(refFromMeta(meta), lang, code, dataInput);
  const ok = verdict.kind === "accepted";
  const now = new Date();
  try {
    recordProgress(meta, lang, verdict, submissionId, now.toISOString());
    writeSubmissionComment(file, meta, verdict, submissionId, now);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`警告: 本地记录/注释更新失败（线上提交结果不受影响）: ${msg}`);
  }
  return { ok, text: formatSubmitResult(verdict), verdict };
}
