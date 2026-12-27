import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { baseUrl, fetchUserStatus, runSolution, submitSolution } from "../src/adapters/leetcode-cn";
import { readProgress } from "../src/adapters/progress-store";
import { loadSession, parseCookieInput, saveSession } from "../src/adapters/session-store";
import type { ProblemRef, ProblemWorkspaceMeta, ProgressFile, UserQuestionProgress } from "../src/domain/model";
import { nextProgress, summarizeProgress } from "../src/domain/progress";
import { commentPrefixForFile, upsertSubmissionComment } from "../src/domain/submission-comment";
import { parseVerdict } from "../src/domain/verdict";
import {
  formatBoard,
  formatList,
  formatRunResult,
  formatSubmitResult,
  formatSubmissions,
} from "../src/format";
import { htmlToMarkdown } from "../src/md";
import { doSubmit } from "../src/workflows/judge";
import { openProblem, sanitizeId } from "../src/workflows/problems";

const meta: ProblemWorkspaceMeta = {
  slug: "two-sum",
  questionId: "1",
  frontendQuestionId: "1",
  title: "两数之和",
  difficulty: "EASY",
  langSlug: "cpp",
};

const ref: ProblemRef = { slug: "two-sum", questionId: "1", frontendQuestionId: "1" };

describe("cookie and session parsing", () => {
  test("Cookie-Editor JSON export", () => {
    const s = parseCookieInput(
      JSON.stringify([
        { name: "csrftoken", value: "CSRF1", domain: ".leetcode.cn" },
        { name: "LEETCODE_SESSION", value: "SESS1", domain: ".leetcode.cn" },
      ]),
    );
    expect(s.kind).toBe("authenticated");
    expect(s.cookie).toBe("csrftoken=CSRF1; LEETCODE_SESSION=SESS1");
    expect(s.csrf).toBe("CSRF1");
  });

  test("raw cookie string", () => {
    const s = parseCookieInput("LEETCODE_SESSION=abc; csrftoken=xyz; foo=bar");
    expect(s.csrf).toBe("xyz");
  });

  test("curl command with -H cookie", () => {
    const curl = `curl 'https://leetcode.cn/graphql/' \\\n  -H 'cookie: LEETCODE_SESSION=s; csrftoken=c' \\\n  -H 'content-type: application/json'`;
    const s = parseCookieInput(curl);
    expect(s.cookie).toContain("LEETCODE_SESSION=s");
    expect(s.csrf).toBe("c");
  });

  test("rejects missing session", () => {
    expect(() => parseCookieInput("foo=bar")).toThrow("LEETCODE_SESSION");
  });

  test("rejects missing csrf token", () => {
    expect(() => parseCookieInput("LEETCODE_SESSION=abc; foo=bar")).toThrow("csrftoken");
  });
});

describe("html to markdown", () => {
  test("keeps pre blocks and converts inline markup", () => {
    const md = htmlToMarkdown(
      "<p>Given <code>nums</code>, return <strong>indices</strong>.</p><pre><strong>Input:</strong> nums = [2,7]\n<strong>Output:</strong> [0,1]</pre>",
    );
    expect(md).toContain("`nums`");
    expect(md).toContain("**indices**");
    expect(md).toContain("```\nInput: nums = [2,7]\nOutput: [0,1]\n```");
  });

  test("decodes entities", () => {
    expect(htmlToMarkdown("<p>a&nbsp;&lt;b&gt; &amp; &#39;c&#39;</p>")).toContain("a <b> & 'c'");
  });
});

describe("verdict parsing and formatting", () => {
  test("parse run result accepted", () => {
    const v = parseVerdict({
      status_msg: "Accepted",
      correct_answer: true,
      total_correct: "3",
      total_testcases: "3",
      compare_result: "111",
      code_answer: ["[0,1]", "[1,2]"],
      expected_code_answer: ["[0,1]", "[1,2]"],
      display_runtime: "0",
    });
    expect(v.kind).toBe("accepted");
    if (v.kind !== "accepted") throw new Error("expected accepted");
    expect(v.outputs).toEqual(["[0,1]", "[1,2]"]);
    const text = formatRunResult(v);
    expect(text).toContain("Accepted ✅");
    expect(text).toContain("通过: 3/3");
    expect(text).toContain("耗时: 0 ms");
  });

  test("parse and format wrong answer with input", () => {
    const v = parseVerdict({
      status_msg: "Wrong Answer",
      correct_answer: false,
      code_answer: ["[0,0]"],
      expected_code_answer: ["[0,1]"],
    });
    expect(v.kind).toBe("failed");
    if (v.kind !== "failed") throw new Error("expected failed");
    expect(v.failure).toBe("wrong-answer");
    const text = formatRunResult(v, "[2,7,11,15]\n9\n");
    expect(text).toContain("❌");
    expect(text).toContain("[0,0]");
    expect(text).toContain("[0,1]");
    expect(text).toContain("本次输入");
  });

  test("parse compile error", () => {
    const v = parseVerdict({ status_msg: "Compile Error", full_compile_error: "error: x" });
    expect(v.kind).toBe("failed");
    if (v.kind !== "failed") throw new Error("expected failed");
    expect(v.failure).toBe("compile-error");
    expect(v.compileError).toBe("error: x");
    expect(formatSubmitResult(v)).toContain("编译错误");
  });

  test("submit result accepted stats and percentiles", () => {
    const v = parseVerdict(
      {
        status_msg: "Accepted",
        total_correct: 45,
        total_testcases: 45,
        display_runtime: "48",
        status_memory: "15.2 MB",
        runtime_percentile: 91.2,
        memory_percentile: 60.1,
      },
      "999",
    );
    expect(v.submissionId).toBe("999");
    const text = formatSubmitResult(v);
    expect(text).toContain("Accepted ✅");
    expect(text).toContain("45/45");
    expect(text).toContain("48 ms");
    expect(text).toContain("击败 91.2%");
  });

  test("accepted detection handles Chinese status", () => {
    expect(parseVerdict({ status_msg: "通过" }).kind).toBe("accepted");
    expect(parseVerdict({ status_msg: "解答错误" }).kind).toBe("failed");
  });
});

describe("progress domain model", () => {
  test("nextProgress: accepted then failed keeps accepted facts, increments attempts", () => {
    const first = nextProgress(undefined, {
      problem: { ref, title: "两数之和", difficulty: "EASY" },
      langSlug: "cpp",
      verdict: parseVerdict({ status_msg: "Accepted", display_runtime: "1", status_memory: "14.6 MB" }),
      submissionId: "100",
      at: "2026-12-28T01:00:00.000Z",
    });
    expect(first.kind).toBe("accepted");
    if (first.kind !== "accepted") throw new Error("expected accepted");
    expect(first.attempts).toBe(1);
    expect(first.acceptedAt).toBe("2026-12-28T01:00:00.000Z");

    const second = nextProgress(first, {
      problem: { ref, title: "两数之和", difficulty: "EASY" },
      langSlug: "cpp",
      verdict: parseVerdict({ status_msg: "Wrong Answer" }),
      submissionId: "101",
      at: "2026-12-28T02:00:00.000Z",
    });
    expect(second.kind).toBe("accepted");
    if (second.kind !== "accepted") throw new Error("expected accepted");
    expect(second.attempts).toBe(2);
    expect(second.acceptedAt).toBe("2026-12-28T01:00:00.000Z");
    expect(second.lastSubmitAt).toBe("2026-12-28T02:00:00.000Z");
  });

  test("nextProgress: attempted becomes accepted on success", () => {
    const tried = nextProgress(undefined, {
      problem: { ref, title: "两数之和", difficulty: "EASY" },
      langSlug: "cpp",
      verdict: parseVerdict({ status_msg: "Wrong Answer" }),
      at: "2026-12-28T01:00:00.000Z",
    });
    expect(tried.kind).toBe("attempted");
    const solved = nextProgress(tried, {
      problem: { ref, title: "两数之和", difficulty: "EASY" },
      langSlug: "cpp",
      verdict: parseVerdict({ status_msg: "Accepted" }),
      submissionId: "200",
      at: "2026-12-28T02:00:00.000Z",
    });
    expect(solved.kind).toBe("accepted");
    if (solved.kind !== "accepted") throw new Error("expected accepted");
    expect(solved.attempts).toBe(2);
    expect(solved.acceptedAt).toBe("2026-12-28T02:00:00.000Z");
    expect(solved.lastSubmissionId).toBe("200");
  });

  test("summarizeProgress counts by difficulty and status", () => {
    const progress: ProgressFile = {
      records: {
        "two-sum": {
          kind: "accepted",
          slug: "two-sum",
          frontendQuestionId: "1",
          title: "两数之和",
          difficulty: "EASY",
          langSlug: "cpp",
          attempts: 1,
          lastSubmitAt: "2026-12-28T01:00:00.000Z",
          acceptedAt: "2026-12-28T01:00:00.000Z",
          runtime: "1 ms",
          memory: "14.6 MB",
        },
        other: {
          kind: "attempted",
          slug: "other",
          frontendQuestionId: "2",
          title: "尝试中",
          difficulty: "HARD",
          langSlug: "cpp",
          attempts: 2,
          lastSubmitAt: "2026-12-27T01:00:00.000Z",
        },
      },
    };
    const sum = summarizeProgress(progress);
    expect(sum.accepted).toBe(1);
    expect(sum.attempted).toBe(1);
    expect(sum.acceptedByDifficulty.EASY).toBe(1);
    expect(sum.entries[0].slug).toBe("two-sum");
  });

  test("board shows online counts and local records", () => {
    const online: UserQuestionProgress = {
      numAcceptedQuestions: [
        { count: 102, difficulty: "EASY" },
        { count: 203, difficulty: "MEDIUM" },
        { count: 36, difficulty: "HARD" },
      ],
      numFailedQuestions: [{ count: 4, difficulty: "MEDIUM" }],
      numUntouchedQuestions: [{ count: 100, difficulty: "EASY" }],
      userSessionBeatsPercentage: [{ difficulty: "EASY", percentage: 82.16 }],
      totalQuestionBeatsPercentage: 97.8,
    };
    const progress: ProgressFile = {
      records: {
        "two-sum": {
          kind: "accepted",
          slug: "two-sum",
          frontendQuestionId: "1",
          title: "两数之和",
          difficulty: "EASY",
          langSlug: "cpp",
          attempts: 1,
          lastSubmitAt: "2026-12-28T01:00:00.000Z",
          acceptedAt: "2026-12-28T01:00:00.000Z",
          runtime: "1 ms",
          memory: "14.6 MB",
        },
      },
    };
    const text = formatBoard({ username: "zelongy", userSlug: "zelongy", progress: online }, progress);
    expect(text).toContain("官方通过: 341");
    expect(text).toContain("本地记录: 已过 1");
    expect(text).toContain("两数之和 (two-sum)");
    expect(text).toContain("1 ms / 14.6 MB");
  });

  test("list formatting and sanitizeId", () => {
    expect(sanitizeId("LCR 001")).toBe("LCR001");
    const text = formatList(
      [
        {
          frontendQuestionId: "1",
          slug: "two-sum",
          title: "Two Sum",
          titleCn: "两数之和",
          difficulty: "EASY",
          status: "AC",
          paidOnly: false,
        },
      ],
      1,
    );
    expect(text).toContain("两数之和  two-sum");
    expect(text).toContain("已过");
  });

  test("submissions formatting", () => {
    const text = formatSubmissions("two-sum", [
      { id: "1", status: "Accepted", lang: "C++", runtime: "1 ms", memory: "14.6 MB", timestamp: "1798393600" },
    ]);
    expect(text).toContain("#1  Accepted  C++  1 ms  14.6 MB");
  });
});

describe("submission comment domain", () => {
  test("inserts managed lines at the very top and preserves header", () => {
    const source = "// 1. 两数之和 (Easy)\n// https://leetcode.cn/problems/two-sum/\n\nclass Solution {};\n";
    const next = upsertSubmissionComment(source, {
      commentPrefix: commentPrefixForFile("solution.cpp"),
      status: "Accepted",
      submissionLink: "https://leetcode.cn/submissions/detail/999/",
      historyLink: "https://leetcode.cn/problems/two-sum/submissions/",
      performance: "1 ms / 14.6 MB",
      when: "2026/12/28 01:54:17",
    });
    expect(next.startsWith("// 最近提交: [Accepted](https://leetcode.cn/submissions/detail/999/) 1 ms / 14.6 MB - 2026/12/28 01:54:17")).toBe(true);
    expect(next).toContain("// 提交记录: https://leetcode.cn/problems/two-sum/submissions/");
    expect(next).toContain("// 1. 两数之和 (Easy)");
    expect(next).toContain("class Solution {};");
  });

  test("repeated upsert replaces instead of duplicating; python prefix uses #", () => {
    const source = "# 1. Two Sum\nclass Solution:\n    pass\n";
    const info = {
      commentPrefix: commentPrefixForFile("solution.py"),
      status: "Wrong Answer",
      submissionLink: "https://leetcode.cn/submissions/detail/1/",
      historyLink: "https://leetcode.cn/problems/two-sum/submissions/",
      when: "t1",
    };
    const once = upsertSubmissionComment(source, info);
    const twice = upsertSubmissionComment(once, { ...info, status: "Accepted", when: "t2" });
    expect((twice.match(/# 最近提交:/g) ?? []).length).toBe(1);
    expect((twice.match(/# 提交记录:/g) ?? []).length).toBe(1);
    expect(twice).toContain("# 最近提交: [Accepted]");
    expect(twice).not.toContain("[Wrong Answer]");
    expect(twice.startsWith("# 最近提交:")).toBe(true);
  });
});

describe("session roundtrip + mock server flows", () => {
  let dir: string;
  let prevConfig: string | undefined;
  let prevBase: string | undefined;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "zl-test-"));
    prevConfig = process.env.ZL_CONFIG_DIR;
    prevBase = process.env.ZL_BASE;
    process.env.ZL_CONFIG_DIR = dir;
  });

  afterEach(() => {
    process.env.ZL_CONFIG_DIR = prevConfig;
    process.env.ZL_BASE = prevBase;
    rmSync(dir, { recursive: true, force: true });
  });

  test("saves and loads session", () => {
    saveSession({ kind: "authenticated", cookie: "LEETCODE_SESSION=a; csrftoken=b", csrf: "b" });
    const s = loadSession();
    expect(s?.kind).toBe("authenticated");
    expect(s?.csrf).toBe("b");
  });

  test("progress store migrates legacy status records", () => {
    writeFileSync(
      join(dir, "progress.json"),
      JSON.stringify({
        records: {
          "two-sum": {
            slug: "two-sum",
            frontendQuestionId: "1",
            title: "两数之和",
            difficulty: "Easy",
            langSlug: "cpp",
            status: "AC",
            attempts: 1,
            acceptedAt: "2026-12-28T01:00:00.000Z",
            lastSubmitAt: "2026-12-28T01:00:00.000Z",
            runtime: "1 ms",
            memory: "14.6 MB",
          },
          other: {
            slug: "other",
            frontendQuestionId: "2",
            title: "其他",
            difficulty: "HARD",
            langSlug: "cpp",
            status: "TRIED",
            attempts: 3,
            lastSubmitAt: "2026-12-27T01:00:00.000Z",
          },
        },
      }),
    );
    const read = readProgress();
    expect(read.corruptRaw).toBeUndefined();
    expect(read.progress.records["two-sum"].kind).toBe("accepted");
    expect(read.progress.records["other"].kind).toBe("attempted");
  });

  test("openProblem keeps user edits on reopen unless force", async () => {
    saveSession({ kind: "authenticated", cookie: "LEETCODE_SESSION=sess; csrftoken=csrf", csrf: "csrf" });
    const question = {
      questionId: "1",
      questionFrontendId: "1",
      title: "Two Sum",
      translatedTitle: "两数之和",
      titleSlug: "two-sum",
      difficulty: "Easy",
      content: "<p>en</p>",
      translatedContent: "<p>zh</p>",
      exampleTestcases: "[2,7,11,15]\n9",
      codeSnippets: [{ lang: "C++", langSlug: "cpp", code: "class Solution {};" }],
      topicTags: [{ slug: "array", name: "Array", translatedName: "数组" }],
    };
    const server = Bun.serve({
      port: 0,
      async fetch(req) {
        const body = (await req.json()) as { operationName?: string };
        if (body.operationName === "questionData") return Response.json({ data: { question } });
        return Response.json({ errors: [{ message: "unexpected operation" }] });
      },
    });
    try {
      process.env.ZL_BASE = `http://127.0.0.1:${server.port}`;
      const out = await openProblem("two-sum", { lang: "cpp", dir });
      writeFileSync(out.readmePath, "# my notes\n");
      writeFileSync(out.testsPath, "custom\n");
      writeFileSync(out.solutionPath, "// my solution\n");

      const again = await openProblem("two-sum", { lang: "cpp", dir });
      expect(readFileSync(again.readmePath, "utf8")).toBe("# my notes\n");
      expect(readFileSync(again.testsPath, "utf8")).toBe("custom\n");
      expect(readFileSync(again.solutionPath, "utf8")).toBe("// my solution\n");

      const forced = await openProblem("two-sum", { lang: "cpp", dir, force: true });
      expect(readFileSync(forced.readmePath, "utf8")).toContain("# 1. 两数之和");
      expect(readFileSync(forced.testsPath, "utf8")).toBe("[2,7,11,15]\n9\n");
      expect(readFileSync(forced.solutionPath, "utf8")).toContain("class Solution {};");
    } finally {
      server.stop(true);
    }
  });

  test("corrupt progress is backed up, submit still returns result and writes comment links", async () => {
    const corrupt = "{ this is not json";
    writeFileSync(join(dir, "progress.json"), corrupt);
    const problemDir = mkdtempSync(join(tmpdir(), "zl-problem-"));
    let server: ReturnType<typeof Bun.serve> | undefined;
    try {
      writeFileSync(join(problemDir, ".meta.json"), JSON.stringify({ ...meta, dir: problemDir }));
      writeFileSync(
        join(problemDir, "solution.cpp"),
        "// 1. 两数之和 (Easy)\n// https://leetcode.cn/problems/two-sum/\n\nclass Solution {};\n",
      );
      writeFileSync(join(problemDir, "tests.txt"), "[2,7,11,15]\n9\n");
      server = Bun.serve({
        port: 0,
        async fetch(req) {
          const url = new URL(req.url);
          if (url.pathname.endsWith("/submit/")) return Response.json({ submission_id: "999" });
          if (url.pathname === "/submissions/detail/999/check/") {
            return Response.json({
              status_msg: "Accepted",
              total_correct: 66,
              total_testcases: 66,
              display_runtime: "1",
              status_memory: "14.6 MB",
            });
          }
          return new Response("not found", { status: 404 });
        },
      });
      process.env.ZL_BASE = `http://127.0.0.1:${server.port}`;

      const errors: string[] = [];
      const origError = console.error;
      console.error = (...a: unknown[]) => {
        errors.push(a.map(String).join(" "));
      };
      let out: Awaited<ReturnType<typeof doSubmit>>;
      try {
        out = await doSubmit(join(problemDir, "solution.cpp"));
      } finally {
        console.error = origError;
      }

      expect(out.ok).toBe(true);
      expect(out.text).toContain("Accepted");
      expect(errors.some((e) => e.includes("已备份到"))).toBe(true);

      const backups = readdirSync(dir).filter((f) => f.startsWith("progress.json.corrupt-"));
      expect(backups.length).toBe(1);
      expect(readFileSync(join(dir, backups[0]), "utf8")).toBe(corrupt);
      const stored = readProgress().progress.records["two-sum"];
      expect(stored.kind).toBe("accepted");
      expect(stored.lastSubmissionId).toBe("999");

      const sol = readFileSync(join(problemDir, "solution.cpp"), "utf8");
      const link = `http://127.0.0.1:${server.port}/submissions/detail/999/`;
      expect(sol.startsWith(`// 最近提交: [Accepted](${link}) 1 ms / 14.6 MB`)).toBe(true);
      expect(sol).toContain(`// 提交记录: http://127.0.0.1:${server.port}/problems/two-sum/submissions/`);
      expect(sol).toContain("// 1. 两数之和 (Easy)");
    } finally {
      server?.stop(true);
      rmSync(problemDir, { recursive: true, force: true });
    }
  });

  test("mock run/submit flow: requests carry cookie + csrf and poll until SUCCESS", async () => {
    saveSession({ kind: "authenticated", cookie: "LEETCODE_SESSION=sess; csrftoken=csrf", csrf: "csrf" });
    const seen: { path: string; headers: Record<string, string>; body: string }[] = [];
    let polls = 0;
    const server = Bun.serve({
      port: 0,
      async fetch(req) {
        const url = new URL(req.url);
        const body = req.method === "POST" ? await req.text() : "";
        seen.push({ path: url.pathname, headers: Object.fromEntries(req.headers), body });
        if (url.pathname === "/graphql/") {
          return Response.json({ data: { userStatus: { isSignedIn: true, username: "tester" } } });
        }
        if (url.pathname.endsWith("/interpret_solution/")) return Response.json({ interpret_id: "run1" });
        if (url.pathname.endsWith("/submit/")) return Response.json({ submission_id: "sub1" });
        if (url.pathname === "/submissions/detail/run1/check/") {
          polls++;
          if (polls === 1) return Response.json({ state: "PENDING" });
          return Response.json({
            status_msg: "Accepted",
            correct_answer: true,
            total_correct: "3",
            total_testcases: "3",
          });
        }
        if (url.pathname === "/submissions/detail/sub1/check/") {
          return Response.json({ status_msg: "Accepted", total_correct: 45, total_testcases: 45 });
        }
        return new Response("not found", { status: 404 });
      },
    });
    try {
      process.env.ZL_BASE = `http://127.0.0.1:${server.port}`;
      const us = await fetchUserStatus();
      expect(us.isSignedIn).toBe(true);

      const run = await runSolution(ref, "cpp", "code", "in");
      expect(run.kind).toBe("accepted");
      const sub = await submitSolution(ref, "cpp", "code", "in");
      expect(sub.submissionId).toBe("sub1");
      expect(sub.verdict.kind).toBe("accepted");
      if (sub.verdict.kind !== "accepted") throw new Error("expected accepted");
      expect(sub.verdict.passed).toBe(45);

      const runPost = seen.find((x) => x.path.endsWith("/interpret_solution/"));
      expect(runPost?.headers["cookie"]).toContain("LEETCODE_SESSION=sess");
      expect(runPost?.headers["x-csrftoken"]).toBe("csrf");
      expect(JSON.parse(runPost?.body ?? "{}")).toMatchObject({
        lang: "cpp",
        question_id: "1",
        typed_code: "code",
        data_input: "in",
        title_slug: "two-sum",
        frontendQuestionId: "1",
      });
      expect(baseUrl()).toContain("127.0.0.1");
    } finally {
      server.stop(true);
    }
  });
});
