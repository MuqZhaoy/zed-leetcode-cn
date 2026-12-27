// zl — LeetCode CN CLI for Zed.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fetchUserStatus } from "./adapters/leetcode-cn";
import { configDir, loadSession, parseCookieInput, saveSession } from "./adapters/session-store";
import type { AuthSession } from "./domain/model";
import { parseDifficulty, parseProblemStatus } from "./domain/parse";
import { formatDaily, formatList, formatSubmissions } from "./format";
import { runMcp } from "./mcp";
import { renderBoard } from "./workflows/board";
import { doSubmit, doTest } from "./workflows/judge";
import {
  defaultLang,
  getDaily,
  listSubmissionsWorkflow,
  openProblem,
  randomProblem,
  readProblem,
  searchCatalog,
} from "./workflows/problems";

const USAGE = `zl — LeetCode CN CLI for Zed

用法:
  zl auth status                         查看登录状态
  zl auth import <cookies.json|curl.txt>  导入 cookie（Cookie-Editor JSON / cookie 串 / curl）
  zl auth cookie "<cookie string>"         直接写入 cookie 串
  zl auth set --session <v> --csrf <v>     手动写 LEETCODE_SESSION / csrftoken
  zl list [关键词] [--difficulty easy|medium|hard] [--tag slug] [--status AC|TRIED|NOT_STARTED]
          [--limit 30] [--all] [--json]     搜索/列出题目
  zl daily [--open]                      今日每日一题
  zl random [--difficulty ...] [--open]  随机一题（优先未做）
  zl open <slug|题号|URL> [--lang cpp|python3|rust|java|...] [--dir .] [--open] [--force]
                                         建题目目录（README.md + solution + tests.txt）
  zl read <slug|题号>                    打印题面 Markdown
  zl test <file> [--case <输入>] [--case-file <f>]   运行样例测试（LeetCode CN 判题机）
  zl submit <file>                       提交到 LeetCode CN
  zl submissions <slug|file> [--limit 10] 提交记录
  zl board [--json]                      刷题榜单：官方通过数 + 本地提交记录
  zl mcp                                 MCP stdio server（供 Zed 扩展调用）

会话文件: ${configDir()}/session.json
`;

type Parsed = { pos: string[]; flags: Record<string, string | boolean> };

const BOOL_FLAGS: Record<string, true> = { open: true, json: true, all: true, force: true, help: true, version: true };

function parseFlags(argv: string[]): Parsed {
  const pos: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") {
      pos.push(...argv.slice(i + 1));
      break;
    }
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq > 0) {
        flags[a.slice(2, eq)] = a.slice(eq + 1);
      } else {
        const k = a.slice(2);
        if (BOOL_FLAGS[k]) flags[k] = true;
        else {
          const next = argv[i + 1];
          if (next !== undefined && !next.startsWith("--")) {
            flags[k] = next;
            i++;
          } else flags[k] = true;
        }
      }
    } else {
      pos.push(a);
    }
  }
  return { pos, flags };
}

function flagStr(flags: Record<string, string | boolean>, key: string): string | undefined {
  const v = flags[key];
  return typeof v === "string" ? v : undefined;
}

function flagBool(flags: Record<string, string | boolean>, key: string): boolean {
  return flags[key] === true || flags[key] === "true";
}

async function saveAndVerify(session: AuthSession): Promise<void> {
  saveSession(session);
  const us = await fetchUserStatus();
  if (us.isSignedIn) {
    saveSession({ ...session, username: us.username });
    console.log(`已登录: ${us.username ?? "(未知用户名)"}`);
  } else {
    console.log("cookie 已保存，但校验未通过（可能已过期）。");
  }
}

async function authCommand(argv: string[]): Promise<void> {
  const [sub, ...rest] = argv;
  if (!sub || sub === "status") {
    const s = loadSession();
    if (!s) {
      console.log("未登录。请先登录 leetcode.cn 后导出 cookie，并运行 zl auth import <file>");
      return;
    }
    const us = await fetchUserStatus();
    if (us.isSignedIn) {
      saveSession({ ...s, username: us.username });
      console.log(`已登录: ${us.username ?? "(未知用户名)"}`);
    } else {
      console.log("会话已过期或无效，请重新导入 cookie。");
    }
    return;
  }
  if (sub === "import") {
    const file = rest[0];
    if (!file) throw new Error("用法: zl auth import <file>");
    await saveAndVerify(parseCookieInput(readFileSync(file, "utf8")));
    return;
  }
  if (sub === "cookie") {
    const raw = rest.join(" ");
    if (!raw) throw new Error('用法: zl auth cookie "LEETCODE_SESSION=...; csrftoken=..."');
    await saveAndVerify(parseCookieInput(raw));
    return;
  }
  if (sub === "set") {
    const { flags } = parseFlags(rest);
    const session = flagStr(flags, "session");
    const csrf = flagStr(flags, "csrf");
    if (!session || !csrf) throw new Error("用法: zl auth set --session <LEETCODE_SESSION> --csrf <csrftoken>");
    await saveAndVerify({
      kind: "authenticated",
      cookie: `LEETCODE_SESSION=${session}; csrftoken=${csrf}`,
      csrf,
    });
    return;
  }
  throw new Error(`未知 auth 子命令: ${sub}`);
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  if (!cmd || cmd === "help" || cmd === "-h" || cmd === "--help") {
    console.log(USAGE);
    return;
  }
  if (cmd === "version" || cmd === "--version") {
    console.log("zl 0.1.0");
    return;
  }
  if (cmd === "mcp") {
    await runMcp();
    return;
  }

  const rest = argv.slice(1);
  if (cmd === "auth") {
    await authCommand(rest);
    return;
  }

  const { pos, flags } = parseFlags(rest);
  switch (cmd) {
    case "list": {
      const { items, total } = await searchCatalog({
        query: pos[0],
        difficulty: parseDifficulty(flagStr(flags, "difficulty")),
        tag: flagStr(flags, "tag"),
        status: parseProblemStatus(flagStr(flags, "status")),
        limit: flagStr(flags, "limit") ? Number(flagStr(flags, "limit")) : 30,
        all: flagBool(flags, "all"),
      });
      console.log(flagBool(flags, "json") ? JSON.stringify({ total, items }, null, 2) : formatList(items, total));
      return;
    }
    case "daily": {
      const rec = await getDaily();
      console.log(formatDaily(rec));
      if (flagBool(flags, "open")) {
        const r = await openProblem(rec.question.slug, {
          lang: flagStr(flags, "lang"),
          dir: flagStr(flags, "dir") ?? ".",
          open: true,
        });
        console.log(`已建目录: ${r.problemDir}`);
      }
      return;
    }
    case "random": {
      const it = await randomProblem(parseDifficulty(flagStr(flags, "difficulty")));
      console.log(`${it.frontendQuestionId}. ${it.titleCn || it.title} [${it.difficulty}]  ${it.slug}`);
      if (flagBool(flags, "open")) {
        const r = await openProblem(it.slug, {
          lang: flagStr(flags, "lang"),
          dir: flagStr(flags, "dir") ?? ".",
          open: true,
        });
        console.log(`已建目录: ${r.problemDir}`);
      }
      return;
    }
    case "open": {
      const target = pos[0];
      if (!target) throw new Error("用法: zl open <slug|题号|URL> [--lang cpp] [--open]");
      const r = await openProblem(target, {
        lang: flagStr(flags, "lang") ?? defaultLang(),
        dir: flagStr(flags, "dir") ?? ".",
        open: flagBool(flags, "open"),
        force: flagBool(flags, "force"),
      });
      const q = r.problem;
      console.log(`题目: ${q.ref.frontendQuestionId}. ${q.translatedTitle || q.title} [${q.difficulty}]`);
      console.log(`目录: ${r.problemDir}`);
      console.log(`代码: ${r.solutionPath}`);
      console.log(`题面: ${r.readmePath}`);
      console.log(`用例: ${r.testsPath}`);
      return;
    }
    case "read": {
      const target = pos[0];
      if (!target) throw new Error("用法: zl read <slug|题号>");
      const r = await readProblem(target);
      console.log(r.markdown);
      return;
    }
    case "test": {
      const file = pos[0];
      if (!file) throw new Error("用法: zl test <file> [--case <输入>] [--case-file <f>]");
      const abs = resolve(file);
      if (!existsSync(abs)) throw new Error(`文件不存在: ${abs}`);
      const caseFile = flagStr(flags, "case-file");
      const out = await doTest(abs, {
        case: flagStr(flags, "case"),
        caseFile: caseFile ? resolve(caseFile) : undefined,
      });
      console.log(flagBool(flags, "json") ? JSON.stringify(out.verdict, null, 2) : out.text);
      return;
    }
    case "submit": {
      const file = pos[0];
      if (!file) throw new Error("用法: zl submit <file>");
      const abs = resolve(file);
      if (!existsSync(abs)) throw new Error(`文件不存在: ${abs}`);
      const out = await doSubmit(abs);
      console.log(flagBool(flags, "json") ? JSON.stringify(out.verdict, null, 2) : out.text);
      return;
    }
    case "submissions": {
      const target = pos[0];
      if (!target) throw new Error("用法: zl submissions <slug|file> [--limit 10]");
      const limit = flagStr(flags, "limit") ? Number(flagStr(flags, "limit")) : 10;
      const { slug, rows } = await listSubmissionsWorkflow(target, limit);
      console.log(formatSubmissions(slug, rows));
      return;
    }
    case "board":
    case "stats": {
      const b = await renderBoard();
      console.log(
        flagBool(flags, "json") ? JSON.stringify({ online: b.online, local: b.progress }, null, 2) : b.text,
      );
      return;
    }
    default:
      throw new Error(`未知命令: ${cmd}\n\n${USAGE}`);
  }
}

main().catch((err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err);
  console.error(`错误: ${msg}`);
  process.exit(1);
});
