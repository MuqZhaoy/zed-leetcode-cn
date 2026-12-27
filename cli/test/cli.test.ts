import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseCookieInput, loadSession, saveSession, gql, baseUrl, runCode, submitCode } from "../src/lc";
import { doSubmit, formatRunResult, formatSubmitResult, sanitizeId, isAccepted, openProblem } from "../src/ops";
import { htmlToMarkdown } from "../src/md";
import { formatBoard, loadProgress, recordSubmission } from "../src/progress";

describe("cookie parsing", () => {
  test("Cookie-Editor JSON export", () => {
    const s = parseCookieInput(
      JSON.stringify([
        { name: "csrftoken", value: "CSRF1", domain: ".leetcode.cn" },
        { name: "LEETCODE_SESSION", value: "SESS1", domain: ".leetcode.cn" },
      ]),
    );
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

describe("result formatting", () => {
  test("run result accepted", () => {
    const text = formatRunResult({
      status_msg: "Accepted",
      correct_answer: true,
      total_correct: "3",
      total_testcases: "3",
      code_answer: ["[0,1]", "[1,2]"],
      expected_code_answer: ["[0,1]", "[1,2]"],
    });
    expect(text).toContain("Accepted ✅");
    expect(text).toContain("通过: 3/3");
  });

  test("run result wrong answer shows both outputs", () => {
    const text = formatRunResult(
      { status_msg: "Wrong Answer", correct_answer: false, code_answer: ["[0,0]"], expected_code_answer: ["[0,1]"] },
      "[2,7,11,15]\n9\n",
    );
    expect(text).toContain("❌");
    expect(text).toContain("[0,0]");
    expect(text).toContain("[0,1]");
    expect(text).toContain("本次输入");
  });

  test("submit result accepted stats", () => {
    const text = formatSubmitResult({
      status_msg: "Accepted",
      total_correct: 45,
      total_testcases: 45,
      display_runtime: "48 ms",
      status_memory: "15.2 MB",
      runtime_percentile: 91.2,
      memory_percentile: 60.1,
    });
    expect(text).toContain("Accepted ✅");
    expect(text).toContain("45/45");
    expect(text).toContain("击败 91.2%");
  });

  test("submit compile error", () => {
    const text = formatSubmitResult({ status_msg: "Compile Error", full_compile_error: "error: x" });
    expect(text).toContain("编译错误");
    expect(text).toContain("error: x");
  });

  test("accepted detection for Chinese status", () => {
    expect(isAccepted({ status_msg: "通过" })).toBe(true);
    expect(isAccepted({ status_msg: "解答错误" })).toBe(false);
  });
});

describe("workspace helpers", () => {
  test("sanitize folder ids", () => {
    expect(sanitizeId("LCR 001")).toBe("LCR001");
    expect(sanitizeId("1")).toBe("1");
  });
});

describe("local progress and board", () => {
  let dir: string;
  let prevConfig: string | undefined;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "zl-progress-"));
    prevConfig = process.env.ZL_CONFIG_DIR;
    process.env.ZL_CONFIG_DIR = dir;
  });

  afterEach(() => {
    process.env.ZL_CONFIG_DIR = prevConfig;
    rmSync(dir, { recursive: true, force: true });
  });

  const meta = {
    slug: "two-sum",
    questionId: "1",
    frontendQuestionId: "1",
    title: "两数之和",
    difficulty: "EASY",
    langSlug: "cpp",
  };

  test("records accepted, keeps AC across later failed submit, counts attempts", () => {
    const first = recordSubmission(meta, "cpp", true, {
      display_runtime: "1",
      status_memory: "14.6 MB",
    });
    expect(first.status).toBe("AC");
    expect(first.attempts).toBe(1);
    expect(first.runtime).toBe("1 ms");
    expect(first.acceptedAt).toBeTruthy();

    const second = recordSubmission(meta, "cpp", false, { status_msg: "Wrong Answer" });
    expect(second.status).toBe("AC");
    expect(second.attempts).toBe(2);
    expect(second.acceptedAt).toBe(first.acceptedAt);

    const third = recordSubmission({ ...meta, slug: "lru-cache", frontendQuestionId: "146" }, "cpp", false, {});
    expect(third.status).toBe("TRIED");
    expect(Object.keys(loadProgress().records).sort()).toEqual(["lru-cache", "two-sum"]);
  });

  test("corrupt progress is backed up, submit still returns result and writes comment links", async () => {
    const corrupt = "{ this is not json";
    writeFileSync(join(dir, "progress.json"), corrupt);
    const problemDir = mkdtempSync(join(tmpdir(), "zl-problem-"));
    let server: ReturnType<typeof Bun.serve> | undefined;
    try {
      writeFileSync(join(problemDir, ".meta.json"), JSON.stringify(meta));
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
      const p = loadProgress();
      expect(p.records["two-sum"].status).toBe("AC");
      expect(p.records["two-sum"].lastSubmissionId).toBe("999");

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

  test("board shows online counts and local records", () => {
    recordSubmission(meta, "cpp", true, { display_runtime: "1", status_memory: "14.6 MB" });
    const text = formatBoard(
      {
        username: "zelongy",
        userSlug: "zelongy",
        progress: {
          numAcceptedQuestions: [
            { count: 102, difficulty: "EASY" },
            { count: 203, difficulty: "MEDIUM" },
            { count: 36, difficulty: "HARD" },
          ],
          numFailedQuestions: [{ count: 4, difficulty: "MEDIUM" }],
          numUntouchedQuestions: [{ count: 100, difficulty: "EASY" }],
          userSessionBeatsPercentage: [{ difficulty: "EASY", percentage: 82.16 }],
          totalQuestionBeatsPercentage: 97.8,
        },
      },
      loadProgress(),
    );
    expect(text).toContain("官方通过: 341");
    expect(text).toContain("本地记录: 已过 1");
    expect(text).toContain("两数之和 (two-sum)");
    expect(text).toContain("1 ms / 14.6 MB");
  });
});

describe("session roundtrip + mock GraphQL/poll server", () => {
  let dir: string;
  let prevConfig: string | undefined;
  let prevBase: string | undefined;
  let server: ReturnType<typeof Bun.serve>;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "zl-test-"));
    prevConfig = process.env.ZL_CONFIG_DIR;
    prevBase = process.env.ZL_BASE;
    process.env.ZL_CONFIG_DIR = dir;
  });

  afterEach(() => {
    server?.stop(true);
    process.env.ZL_CONFIG_DIR = prevConfig;
    process.env.ZL_BASE = prevBase;
    rmSync(dir, { recursive: true, force: true });
  });

  test("saves and loads session", () => {
    saveSession({ cookie: "LEETCODE_SESSION=a; csrftoken=b", csrf: "b" });
    const s = loadSession();
    expect(s?.csrf).toBe("b");
  });

  test("openProblem keeps user edits on reopen unless force", async () => {
    saveSession({ cookie: "LEETCODE_SESSION=sess; csrftoken=csrf", csrf: "csrf" });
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
    server = Bun.serve({
      port: 0,
      async fetch(req) {
        const body = (await req.json()) as { operationName?: string };
        if (body.operationName === "questionData") {
          return Response.json({ data: { question } });
        }
        return Response.json({ errors: [{ message: "unexpected operation" }] });
      },
    });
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
  });

  test("mock run/submit flow: requests carry cookie + csrf and poll until SUCCESS", async () => {
    process.env.ZL_BASE = "http://127.0.0.1:0";
    saveSession({ cookie: "LEETCODE_SESSION=sess; csrftoken=csrf", csrf: "csrf" });

    const seen: { path: string; headers: Record<string, string>; body: string }[] = [];
    let polls = 0;
    server = Bun.serve({
      port: 0,
      async fetch(req) {
        const url = new URL(req.url);
        const body = req.method === "POST" ? await req.text() : "";
        seen.push({ path: url.pathname, headers: Object.fromEntries(req.headers), body });
        if (url.pathname === "/graphql/") {
          return Response.json({ data: { userStatus: { isSignedIn: true, username: "tester" } } });
        }
        if (url.pathname.endsWith("/interpret_solution/")) {
          return Response.json({ interpret_id: "run1" });
        }
        if (url.pathname.endsWith("/submit/")) {
          return Response.json({ submission_id: "sub1" });
        }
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
    // Bun.serve with port 0 picks a random port; read it back.
    process.env.ZL_BASE = `http://127.0.0.1:${server.port}`;

    const us = await gql<{ userStatus: { isSignedIn: boolean } }>("query { userStatus { isSignedIn } }");
    expect(us.userStatus.isSignedIn).toBe(true);

    const q = {
      questionId: "1",
      questionFrontendId: "1",
      title: "Two Sum",
      titleSlug: "two-sum",
      difficulty: "Easy",
      content: "",
      exampleTestcases: "[2,7,11,15]\n9",
      codeSnippets: [],
      topicTags: [],
    };
    const run = await runCode(q, "cpp", "code", "in");
    expect(run.status_msg).toBe("Accepted");
    const sub = await submitCode(q, "cpp", "code", "in");
    expect(sub.result.total_correct).toBe(45);

    const runPost = seen.find((x) => x.path.endsWith("/interpret_solution/"));
    expect(runPost?.headers["cookie"]).toContain("LEETCODE_SESSION=sess");
    expect(runPost?.headers["x-csrftoken"]).toBe("csrf");
    expect(JSON.parse(runPost?.body ?? "{}")).toMatchObject({
      lang: "cpp",
      question_id: "1",
      typed_code: "code",
      data_input: "in",
    });
    expect(baseUrl()).toContain("127.0.0.1");
  });
});
