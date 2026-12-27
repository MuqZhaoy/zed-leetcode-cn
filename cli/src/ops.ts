// Workspace operations: resolve/open problems, run/submit solutions, formatting.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  baseUrl,
  getQuestion,
  listPage,
  listProblems,
  runCode,
  submitCode,
  submissionList,
  type JudgeResult,
  type ListItem,
  type Question,
} from "./lc";
import { htmlToMarkdown } from "./md";
import { recordSubmission } from "./progress";

export type LangInfo = { slug: string; ext: string; name: string };

const LANGS: Record<string, LangInfo> = {
  cpp: { slug: "cpp", ext: "cpp", name: "C++" },
  python3: { slug: "python3", ext: "py", name: "Python3" },
  rust: { slug: "rust", ext: "rs", name: "Rust" },
  java: { slug: "java", ext: "java", name: "Java" },
  golang: { slug: "golang", ext: "go", name: "Go" },
  c: { slug: "c", ext: "c", name: "C" },
  javascript: { slug: "javascript", ext: "js", name: "JavaScript" },
  typescript: { slug: "typescript", ext: "ts", name: "TypeScript" },
  csharp: { slug: "csharp", ext: "cs", name: "C#" },
  kotlin: { slug: "kotlin", ext: "kt", name: "Kotlin" },
  swift: { slug: "swift", ext: "swift", name: "Swift" },
  ruby: { slug: "ruby", ext: "rb", name: "Ruby" },
  php: { slug: "php", ext: "php", name: "PHP" },
};

const ALIASES: Record<string, string> = {
  "c++": "cpp",
  python: "python3",
  py: "python3",
  rs: "rust",
  go: "golang",
  js: "javascript",
  ts: "typescript",
  cs: "csharp",
};

const EXT_LANG: Record<string, string> = {
  cpp: "cpp",
  cc: "cpp",
  cxx: "cpp",
  py: "python3",
  rs: "rust",
  java: "java",
  go: "golang",
  js: "javascript",
  ts: "typescript",
  cs: "csharp",
  kt: "kotlin",
  swift: "swift",
  rb: "ruby",
  php: "php",
};

export function resolveLang(name: string): LangInfo {
  const k = ALIASES[name.toLowerCase()] ?? name.toLowerCase();
  const l = LANGS[k];
  if (!l) throw new Error(`不支持的语言: ${name}（支持: ${Object.keys(LANGS).join(", ")}）`);
  return l;
}

export function defaultLang(): string {
  return process.env.ZL_LANG ?? "cpp";
}

export type Meta = {
  slug: string;
  questionId: string;
  frontendQuestionId: string;
  title: string;
  difficulty: string;
  langSlug: string;
  dir?: string;
};

export function field(obj: unknown, ...keys: string[]): unknown {
  if (!obj || typeof obj !== "object") return undefined;
  const rec = obj as Record<string, unknown>;
  for (const k of keys) {
    const v = rec[k];
    if (v !== undefined && v !== null) return v;
  }
  return undefined;
}

function str(obj: unknown, ...keys: string[]): string | undefined {
  const v = field(obj, ...keys);
  if (v === undefined) return undefined;
  return typeof v === "string" ? v : String(v);
}

function num(obj: unknown, ...keys: string[]): number | undefined {
  const v = field(obj, ...keys);
  if (v === undefined) return undefined;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : undefined;
}

function arr(obj: unknown, ...keys: string[]): string[] {
  const v = field(obj, ...keys);
  if (Array.isArray(v)) return v.map((x) => (typeof x === "string" ? x : JSON.stringify(x)));
  if (v === undefined || v === "") return [];
  return [String(v)];
}

function fmtRuntime(v: string | undefined): string | undefined {
  if (!v) return v;
  return /^\d+(\.\d+)?$/.test(v.trim()) ? `${v.trim()} ms` : v;
}

export function isAccepted(res: unknown): boolean {
  const msg = (str(res, "status_msg", "statusMsg") ?? "").trim().toLowerCase();
  if (msg === "accepted" || msg === "通过") return true;
  return field(res, "correct_answer", "correctAnswer") === true;
}

export function sanitizeId(id: string): string {
  return id.replace(/[^\p{L}\p{N}._-]+/gu, "");
}

export async function resolveSlug(input: string): Promise<string> {
  const url = input.match(/\/problems\/([^/?#]+)/);
  if (url) return url[1];
  try {
    const q = await getQuestion(input);
    return q.titleSlug;
  } catch {
    /* maybe an id or title */
  }
  const { items } = await listProblems({ query: input, limit: 20 });
  const exact = items.find((x) => x.titleSlug === input || x.frontendQuestionId === input);
  if (exact) return exact.titleSlug;
  if (/^\d+$/.test(input)) {
    const n = Number(input);
    const numeric = items.find((x) => /^\d+$/.test(x.frontendQuestionId) && Number(x.frontendQuestionId) === n);
    if (numeric) return numeric.titleSlug;
  }
  if (items.length === 1) return items[0].titleSlug;
  throw new Error(`找不到题目: ${input}`);
}

function langFromFile(file: string): LangInfo | undefined {
  const ext = file.split(".").pop()?.toLowerCase() ?? "";
  const slug = EXT_LANG[ext];
  return slug ? LANGS[slug] : undefined;
}

export function problemMarkdown(q: Question): string {
  const title = q.translatedTitle || q.title;
  const tags = (q.topicTags ?? []).map((t) => t.translatedName || t.name).join("、");
  const body = htmlToMarkdown(q.translatedContent || q.content || "");
  const diff = { EASY: "简单", MEDIUM: "中等", HARD: "困难" }[q.difficulty] ?? q.difficulty;
  return [
    `# ${q.questionFrontendId}. ${title}`,
    "",
    `- 难度：${diff}`,
    `- 标签：${tags || "—"}`,
    `- 链接：${baseUrl()}/problems/${q.titleSlug}/`,
    "",
    "---",
    "",
    body.trim(),
    "",
  ].join("\n");
}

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

export type OpenOptions = { lang?: string; dir?: string; open?: boolean; force?: boolean };
export type OpenResult = {
  problemDir: string;
  solutionPath: string;
  readmePath: string;
  testsPath: string;
  question: Question;
};

export async function openProblem(input: string, opts: OpenOptions = {}): Promise<OpenResult> {
  const slug = await resolveSlug(input);
  const q = await getQuestion(slug);
  const lang = resolveLang(opts.lang ?? defaultLang());
  const snippet = (q.codeSnippets ?? []).find((s) => s.langSlug === lang.slug);
  if (!snippet) {
    const avail = (q.codeSnippets ?? []).map((s) => s.langSlug).join(", ");
    throw new Error(`该题没有 ${lang.slug} 代码模板，可选: ${avail}`);
  }

  const dirName = `${sanitizeId(q.questionFrontendId) || q.questionId}-${q.titleSlug}`;
  const problemDir = resolve(opts.dir ?? ".", dirName);
  mkdirSync(problemDir, { recursive: true });

  const readmePath = join(problemDir, "README.md");
  const testsPath = join(problemDir, "tests.txt");
  const solutionPath = join(problemDir, `solution.${lang.ext}`);
  const metaPath = join(problemDir, ".meta.json");

  if (opts.force || !existsSync(readmePath)) {
    writeFileSync(readmePath, problemMarkdown(q));
  }
  if (opts.force || !existsSync(testsPath)) {
    writeFileSync(testsPath, q.exampleTestcases ? q.exampleTestcases.trimEnd() + "\n" : "");
  }
  if (opts.force || !existsSync(solutionPath)) {
    const c = lang.ext === "py" || lang.ext === "rb" ? "#" : "//";
    const header = `${c} ${q.questionFrontendId}. ${q.translatedTitle || q.title} (${q.difficulty})\n${c} ${baseUrl()}/problems/${q.titleSlug}/\n\n`;
    writeFileSync(solutionPath, header + snippet.code.trimEnd() + "\n");
  }
  const meta: Meta = {
    slug: q.titleSlug,
    questionId: String(q.questionId),
    frontendQuestionId: q.questionFrontendId,
    title: q.translatedTitle || q.title,
    difficulty: q.difficulty,
    langSlug: lang.slug,
    dir: problemDir,
  };
  writeFileSync(metaPath, JSON.stringify(meta, null, 2));

  if (opts.open) openInZed([solutionPath, readmePath]);
  return { problemDir, solutionPath, readmePath, testsPath, question: q };
}

export function findMeta(file: string): { meta: Meta; problemDir: string } {
  let dir = dirname(resolve(file));
  for (let i = 0; i < 12; i++) {
    const p = join(dir, ".meta.json");
    if (existsSync(p)) {
      const meta = JSON.parse(readFileSync(p, "utf8")) as Meta;
      return { meta, problemDir: dir };
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error(`找不到 .meta.json：请先用 zl open <题目> 打开题目（文件: ${file}）`);
}

function questionStub(meta: Meta): Question {
  return {
    questionId: meta.questionId,
    questionFrontendId: meta.frontendQuestionId,
    title: meta.title,
    titleSlug: meta.slug,
    difficulty: meta.difficulty,
    content: "",
    exampleTestcases: "",
    codeSnippets: [],
    topicTags: [],
  };
}

export type CaseOptions = { case?: string; caseFile?: string };

export function resolveCase(meta: Meta, problemDir: string, opts: CaseOptions): Promise<string> | string {
  if (opts.case && opts.case.trim()) return opts.case.trim() + "\n";
  if (opts.caseFile) return readFileSync(opts.caseFile, "utf8");
  const tests = join(problemDir, "tests.txt");
  if (existsSync(tests)) return readFileSync(tests, "utf8");
  return getQuestion(meta.slug).then((q) => q.exampleTestcases ?? "");
}

export type TestOutcome = { ok: boolean; text: string; result: JudgeResult };
export type SubmitOutcome = { ok: boolean; text: string; result: JudgeResult };

export async function doTest(file: string, opts: CaseOptions = {}): Promise<TestOutcome> {
  const { meta, problemDir } = findMeta(file);
  const code = readFileSync(file, "utf8");
  const dataInput = await resolveCase(meta, problemDir, opts);
  const lang = langFromFile(file)?.slug || meta.langSlug || defaultLang();
  const res = await runCode(questionStub(meta), lang, code, dataInput);
  return { ok: isAccepted(res), text: formatRunResult(res, dataInput), result: res };
}

function commentPrefix(file: string): string {
  const ext = file.split(".").pop()?.toLowerCase() ?? "";
  return ext === "py" || ext === "rb" ? "#" : "//";
}

/** Adds/updates a "最近提交" markdown link comment at the top of the solution file. */
export function updateSubmissionComment(
  file: string,
  meta: Meta,
  res: JudgeResult,
  submissionId: string,
  accepted: boolean,
): void {
  const c = commentPrefix(file);
  const status = str(res, "status_msg", "statusMsg") ?? (accepted ? "Accepted" : "未通过");
  const perf = [
    fmtRuntime(str(res, "display_runtime", "status_runtime", "statusRuntime")),
    str(res, "status_memory", "statusMemory"),
  ]
    .filter(Boolean)
    .join(" / ");
  const when = new Date().toLocaleString("zh-CN", { hour12: false });
  const link = `${baseUrl()}/submissions/detail/${submissionId}/`;
  const latest = `${c} 最近提交: [${status}](${link})${perf ? ` ${perf}` : ""} - ${when}`;
  const history = `${c} 提交记录: ${baseUrl()}/problems/${meta.slug}/submissions/`;
  const content = readFileSync(file, "utf8");
  const kept = content.split("\n").filter((l) => {
    const t = l.trimStart();
    return !t.startsWith(`${c} 最近提交:`) && !t.startsWith(`${c} 提交记录:`);
  });
  // 放在文件最顶部（题目/链接注释之上），每次提交替换这两行。
  kept.splice(0, 0, latest, history);
  writeFileSync(file, kept.join("\n"));
}

export async function doSubmit(file: string): Promise<SubmitOutcome> {
  const { meta, problemDir } = findMeta(file);
  const code = readFileSync(file, "utf8");
  const lang = langFromFile(file)?.slug || meta.langSlug || defaultLang();
  const dataInput = existsSync(join(problemDir, "tests.txt"))
    ? readFileSync(join(problemDir, "tests.txt"), "utf8")
    : "";
  const { submissionId, result: res } = await submitCode(questionStub(meta), lang, code, dataInput);
  const ok = isAccepted(res);
  try {
    recordSubmission(meta, lang, ok, res, submissionId);
    updateSubmissionComment(file, meta, res, submissionId, ok);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`警告: 本地记录/注释更新失败（线上提交结果不受影响）: ${msg}`);
  }
  return { ok, text: formatSubmitResult(res), result: res };
}

export async function submissionsFor(target: string, limit = 10): Promise<string> {
  const slug = existsSync(target) ? findMeta(target).meta.slug : await resolveSlug(target);
  const rows = await submissionList(slug, limit);
  if (rows.length === 0) return "没有提交记录（需登录 leetcode.cn）。";
  const lines = [`提交记录: ${slug}`, ""];
  for (const r of rows) {
    const time = num(r, "timestamp");
    const when = time ? new Date(time * 1000).toLocaleString() : "—";
    const status = str(r, "statusDisplay", "status") ?? "?";
    const lang = str(r, "langName", "lang") ?? "?";
    const rt = str(r, "runtime") ?? "—";
    const mem = str(r, "memory") ?? "—";
    const id = str(r, "id") ?? "?";
    lines.push(`#${id}  ${status}  ${lang}  ${rt}  ${mem}  ${when}`);
  }
  return lines.join("\n");
}

export function formatList(items: ListItem[], total?: number): string {
  const diffZh: Record<string, string> = { EASY: "简单", MEDIUM: "中等", HARD: "困难" };
  const stZh: Record<string, string> = { NOT_STARTED: "未做", AC: "已过", TRIED: "尝试" };
  const lines: string[] = [];
  if (items.length === 0) return "没有匹配的题目。";
  for (const it of items) {
    const id = String(it.frontendQuestionId ?? "").padEnd(8);
    const d = (diffZh[it.difficulty] ?? it.difficulty ?? "").padEnd(3);
    const st = (stZh[it.status ?? ""] ?? "").padEnd(2);
    const title = it.titleCn || it.title;
    lines.push(`${id} ${d} ${st} ${title}  ${it.titleSlug}`);
  }
  if (total !== undefined) lines.unshift(`共 ${total} 题（显示 ${items.length} 题）`, "");
  return lines.join("\n");
}

export function formatRunResult(res: JudgeResult, dataInput?: string): string {
  const status = str(res, "status_msg", "statusMsg") ?? "未知状态";
  const ok = isAccepted(res);
  const tc = str(res, "total_correct", "totalCorrect");
  const tt = str(res, "total_testcases", "totalTestcases");
  const lines = [`运行结果: ${status}${ok ? " ✅" : " ❌"}`];
  if (tc !== undefined || tt !== undefined) lines.push(`通过: ${tc ?? "?"}/${tt ?? "?"}`);
  const cmp = str(res, "compare_result", "compareResult");
  if (cmp) lines.push(`逐用例: ${cmp}`);
  const ce = str(res, "full_compile_error", "fullCompileError");
  if (ce) lines.push("", "编译错误:", ce.trim());
  const re = str(res, "full_runtime_error", "fullRuntimeError");
  if (re) lines.push("", "运行时错误:", re.trim());
  const got = arr(res, "code_answer", "codeAnswer");
  const exp = arr(res, "expected_code_answer", "expectedCodeAnswer");
  if (got.length) lines.push("", "输出:", `  ${got.join("\n  ")}`);
  if (exp.length) lines.push("", "期望:", `  ${exp.join("\n  ")}`);
  const stdout = arr(res, "std_output_list", "stdOutputList");
  if (stdout.some((s) => s.trim())) lines.push("", "标准输出:", `  ${stdout.join("\n  ")}`);
  const rt = fmtRuntime(str(res, "display_runtime", "status_runtime", "statusRuntime"));
  if (rt) lines.push("", `耗时: ${rt}`);
  if (!ok && dataInput) lines.push("", "本次输入:", `  ${dataInput.trim().split("\n").join("\n  ")}`);
  return lines.join("\n");
}

export function formatSubmitResult(res: JudgeResult): string {
  const status = str(res, "status_msg", "statusMsg") ?? "未知状态";
  const ok = isAccepted(res);
  const tc = str(res, "total_correct", "totalCorrect");
  const tt = str(res, "total_testcases", "totalTestcases");
  const lines = [`提交结果: ${status}${ok ? " ✅" : " ❌"}`];
  if (tc !== undefined || tt !== undefined) lines.push(`通过: ${tc ?? "?"}/${tt ?? "?"}`);
  const ce = str(res, "full_compile_error", "fullCompileError");
  if (ce) lines.push("", "编译错误:", ce.trim());
  const re = str(res, "full_runtime_error", "fullRuntimeError");
  if (re) lines.push("", "运行时错误:", re.trim());
  if (ok) {
    const rt = fmtRuntime(str(res, "display_runtime", "status_runtime", "statusRuntime"));
    const mem = str(res, "status_memory", "statusMemory");
    const rtP = num(res, "runtime_percentile", "runtimePercentile");
    const memP = num(res, "memory_percentile", "memoryPercentile");
    if (rt) lines.push(`耗时: ${rt}${rtP !== undefined ? `（击败 ${rtP.toFixed(1)}%）` : ""}`);
    if (mem) lines.push(`内存: ${mem}${memP !== undefined ? `（击败 ${memP.toFixed(1)}%）` : ""}`);
  } else {
    const last = str(res, "last_testcase", "lastTestcase");
    const exp = str(res, "expected_output", "expectedOutput");
    const got = str(res, "code_output", "codeOutput");
    const stdout = str(res, "std_output", "stdOutput");
    if (last) lines.push("", "最后一个用例:", last.trim());
    if (exp) lines.push("期望:", exp);
    if (got) lines.push("输出:", got);
    if (stdout) lines.push("标准输出:", stdout);
  }
  return lines.join("\n");
}

export async function randomProblem(difficulty?: string): Promise<ListItem> {
  const filter = difficulty ? { difficulty } : {};
  const head = await listPage(filter, 0, 1);
  if (head.total === 0) throw new Error("没有符合条件的题目");
  const skip = Math.floor(Math.random() * Math.max(1, head.total - 20));
  const page = await listPage(filter, skip, 20);
  const pool = page.items.filter((x) => !x.paidOnly && x.status !== "AC");
  const usable = pool.length ? pool : page.items.filter((x) => !x.paidOnly);
  if (!usable.length) throw new Error("没有可用的免费题目");
  return usable[Math.floor(Math.random() * usable.length)];
}

export function formatDaily(rec: unknown): string {
  const q = field(rec, "question");
  if (!q || typeof q !== "object") throw new Error("每日一题数据异常");
  const recObj = q as Record<string, unknown>;
  const title = str(recObj, "titleCn", "title") ?? "?";
  const diff = str(recObj, "difficulty") ?? "?";
  const slug = str(recObj, "titleSlug") ?? "?";
  const id = str(recObj, "frontendQuestionId", "questionId") ?? "?";
  const date = str(rec, "date") ?? "";
  return `${date} 每日一题: ${id}. ${title} [${diff}]\n链接: ${baseUrl()}/problems/${slug}/\n打开: zl open ${slug}`;
}

export type ReadResult = { markdown: string; question: Question };

export async function readProblem(input: string): Promise<ReadResult> {
  const slug = await resolveSlug(input);
  const q = await getQuestion(slug);
  return { markdown: problemMarkdown(q), question: q };
}
