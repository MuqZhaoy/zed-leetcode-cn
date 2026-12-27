// Problem workflows: catalog lookup, workspace files, daily/random, submissions.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { baseUrl, fetchDaily, fetchProblem, fetchProblemListPage, listSubmissions, searchProblems } from "../adapters/leetcode-cn";
import { openInZed } from "../adapters/zed";
import { htmlToMarkdown } from "../md";
import type {
  DailyRecord,
  Difficulty,
  ProblemListFilter,
  ProblemStatement,
  ProblemSummary,
  ProblemWorkspaceMeta,
  SubmissionSummary,
} from "../domain/model";
import { parseDifficulty } from "../domain/parse";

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

export function langSlugForFile(file: string): string | undefined {
  const ext = file.split(".").pop()?.toLowerCase() ?? "";
  return EXT_LANG[ext];
}

export function sanitizeId(id: string): string {
  return id.replace(/[^\p{L}\p{N}._-]+/gu, "");
}

export function findMeta(file: string): { meta: ProblemWorkspaceMeta; problemDir: string } {
  let dir = dirname(resolve(file));
  for (let i = 0; i < 12; i++) {
    const p = join(dir, ".meta.json");
    if (existsSync(p)) {
      const raw: unknown = JSON.parse(readFileSync(p, "utf8"));
      if (!raw || typeof raw !== "object") throw new Error(`.meta.json 格式异常: ${p}`);
      const rec = raw as Record<string, unknown>;
      const str = (k: string): string | undefined => (typeof rec[k] === "string" ? rec[k] : undefined);
      const difficulty = parseDifficulty(typeof rec.difficulty === "string" ? rec.difficulty : undefined);
      const slug = str("slug");
      const questionId = str("questionId");
      const frontendQuestionId = str("frontendQuestionId");
      const title = str("title");
      const langSlug = str("langSlug");
      if (!difficulty || !slug || !questionId || !frontendQuestionId || !title || !langSlug) {
        throw new Error(`.meta.json 缺少必要字段: ${p}`);
      }
      return {
        meta: { slug, questionId, frontendQuestionId, title, difficulty, langSlug, dir: str("dir") },
        problemDir: dir,
      };
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error(`找不到 .meta.json：请先用 zl open <题目> 打开题目（文件: ${file}）`);
}

export async function resolveSlug(input: string): Promise<string> {
  const url = input.match(/\/problems\/([^/?#]+)/);
  if (url) return url[1];
  try {
    const problem = await fetchProblem(input);
    return problem.ref.slug;
  } catch {
    /* maybe an id or title */
  }
  const { items } = await searchProblems({ query: input, limit: 20 });
  const exact = items.find((x) => x.slug === input || x.frontendQuestionId === input);
  if (exact) return exact.slug;
  if (/^\d+$/.test(input)) {
    const n = Number(input);
    const numeric = items.find((x) => /^\d+$/.test(x.frontendQuestionId) && Number(x.frontendQuestionId) === n);
    if (numeric) return numeric.slug;
  }
  if (items.length === 1) return items[0].slug;
  throw new Error(`找不到题目: ${input}`);
}

export function problemMarkdown(problem: ProblemStatement): string {
  const title = problem.translatedTitle || problem.title;
  const tags = problem.topicTags.map((t) => t.translatedName || t.name).join("、");
  const body = htmlToMarkdown(problem.translatedContentHtml || problem.contentHtml || "");
  const diff = { EASY: "简单", MEDIUM: "中等", HARD: "困难" }[problem.difficulty];
  return [
    `# ${problem.ref.frontendQuestionId}. ${title}`,
    "",
    `- 难度：${diff}`,
    `- 标签：${tags || "—"}`,
    `- 链接：${baseUrl()}/problems/${problem.ref.slug}/`,
    "",
    "---",
    "",
    body.trim(),
    "",
  ].join("\n");
}

export type OpenOptions = { lang?: string; dir?: string; open?: boolean; force?: boolean };
export type OpenResult = {
  problemDir: string;
  solutionPath: string;
  readmePath: string;
  testsPath: string;
  problem: ProblemStatement;
};

export async function openProblem(input: string, opts: OpenOptions = {}): Promise<OpenResult> {
  const slug = await resolveSlug(input);
  const problem = await fetchProblem(slug);
  const lang = resolveLang(opts.lang ?? defaultLang());
  const snippet = problem.codeSnippets.find((s) => s.langSlug === lang.slug);
  if (!snippet) {
    const avail = problem.codeSnippets.map((s) => s.langSlug).join(", ");
    throw new Error(`该题没有 ${lang.slug} 代码模板，可选: ${avail}`);
  }

  const ref = problem.ref;
  const dirName = `${sanitizeId(ref.frontendQuestionId) || ref.questionId}-${ref.slug}`;
  const problemDir = resolve(opts.dir ?? ".", dirName);
  mkdirSync(problemDir, { recursive: true });

  const readmePath = join(problemDir, "README.md");
  const testsPath = join(problemDir, "tests.txt");
  const solutionPath = join(problemDir, `solution.${lang.ext}`);
  const metaPath = join(problemDir, ".meta.json");

  if (opts.force || !existsSync(readmePath)) writeFileSync(readmePath, problemMarkdown(problem));
  if (opts.force || !existsSync(testsPath)) {
    writeFileSync(testsPath, problem.exampleTestcases ? problem.exampleTestcases.trimEnd() + "\n" : "");
  }
  if (opts.force || !existsSync(solutionPath)) {
    const c = lang.ext === "py" || lang.ext === "rb" ? "#" : "//";
    const title = problem.translatedTitle || problem.title;
    const header = `${c} ${ref.frontendQuestionId}. ${title} (${problem.difficulty})\n${c} ${baseUrl()}/problems/${ref.slug}/\n\n`;
    writeFileSync(solutionPath, header + snippet.code.trimEnd() + "\n");
  }
  const meta: ProblemWorkspaceMeta = {
    slug: ref.slug,
    questionId: ref.questionId,
    frontendQuestionId: ref.frontendQuestionId,
    title: problem.translatedTitle || problem.title,
    difficulty: problem.difficulty,
    langSlug: lang.slug,
    dir: problemDir,
  };
  writeFileSync(metaPath, JSON.stringify(meta, null, 2));
  if (opts.open) openInZed([solutionPath, readmePath]);
  return { problemDir, solutionPath, readmePath, testsPath, problem };
}

export async function readProblem(input: string): Promise<{ markdown: string; problem: ProblemStatement }> {
  const slug = await resolveSlug(input);
  const problem = await fetchProblem(slug);
  return { markdown: problemMarkdown(problem), problem };
}

export async function searchCatalog(filter: ProblemListFilter): Promise<{ items: ProblemSummary[]; total: number }> {
  return searchProblems(filter);
}

export async function getDaily(): Promise<DailyRecord> {
  return fetchDaily();
}

export async function randomProblem(difficulty?: Difficulty): Promise<ProblemSummary> {
  const filter: ProblemListFilter = difficulty ? { difficulty } : {};
  const head = await fetchProblemListPage(filter, 0, 1);
  if (head.total === 0) throw new Error("没有符合条件的题目");
  const skip = Math.floor(Math.random() * Math.max(1, head.total - 20));
  const page = await fetchProblemListPage(filter, skip, 20);
  const pool = page.items.filter((x) => !x.paidOnly && x.status !== "AC");
  const usable = pool.length ? pool : page.items.filter((x) => !x.paidOnly);
  if (!usable.length) throw new Error("没有可用的免费题目");
  return usable[Math.floor(Math.random() * usable.length)];
}

export async function listSubmissionsWorkflow(
  target: string,
  limit = 10,
): Promise<{ slug: string; rows: SubmissionSummary[] }> {
  const slug = existsSync(target) ? findMeta(target).meta.slug : await resolveSlug(target);
  const rows = await listSubmissions(slug, limit);
  return { slug, rows };
}
