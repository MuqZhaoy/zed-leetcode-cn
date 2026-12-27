// Minimal MCP stdio server exposing LeetCode tools/prompts to Zed.
import { parseDifficulty, parseProblemStatus } from "./domain/parse";
import { formatDaily, formatList, formatSubmissions } from "./format";
import { renderBoard } from "./workflows/board";
import { doSubmit, doTest } from "./workflows/judge";
import {
  getDaily,
  listSubmissionsWorkflow,
  openProblem,
  randomProblem,
  readProblem,
  searchCatalog,
} from "./workflows/problems";

const PROTOCOL_VERSION = "2024-11-05";

function write(msg: unknown): void {
  process.stdout.write(JSON.stringify(msg) + "\n");
}

function reply(id: unknown, result: unknown): void {
  write({ jsonrpc: "2.0", id, result });
}

function replyError(id: unknown, code: number, message: string): void {
  write({ jsonrpc: "2.0", id, error: { code, message } });
}

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function optString(a: Record<string, unknown>, key: string): string | undefined {
  const v = a[key];
  return typeof v === "string" && v.length > 0 ? v : undefined;
}

function optBool(a: Record<string, unknown>, key: string, fallback: boolean): boolean {
  const v = a[key];
  return typeof v === "boolean" ? v : fallback;
}

function optNumber(a: Record<string, unknown>, key: string): number | undefined {
  const v = a[key];
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return undefined;
}

function toolDefs() {
  return [
    {
      name: "leet_list",
      description: "Search/list LeetCode CN problems (filter by keyword, difficulty, tag, status).",
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string" },
          difficulty: { type: "string", enum: ["easy", "medium", "hard"] },
          tag: { type: "string" },
          status: { type: "string", enum: ["NOT_STARTED", "TRIED", "AC"] },
          limit: { type: "integer" },
          all: { type: "boolean" },
        },
      },
    },
    {
      name: "leet_daily",
      description: "Today's LeetCode CN daily challenge.",
      inputSchema: { type: "object", properties: {} },
    },
    {
      name: "leet_read",
      description: "Read a problem's full statement (Markdown).",
      inputSchema: { type: "object", required: ["slug"], properties: { slug: { type: "string" } } },
    },
    {
      name: "leet_open",
      description: "Fetch a problem and create its folder (README.md, solution stub, tests.txt). Opens it in Zed unless open=false.",
      inputSchema: {
        type: "object",
        required: ["slug"],
        properties: {
          slug: { type: "string" },
          lang: { type: "string" },
          dir: { type: "string" },
          open: { type: "boolean" },
        },
      },
    },
    {
      name: "leet_random_unsolved",
      description: "Pick a random unsolved LeetCode CN problem.",
      inputSchema: { type: "object", properties: { difficulty: { type: "string" } } },
    },
    {
      name: "leet_test",
      description: "Run a solution file against LeetCode CN sample tests.",
      inputSchema: {
        type: "object",
        required: ["file"],
        properties: { file: { type: "string" }, case: { type: "string" } },
      },
    },
    {
      name: "leet_submit",
      description: "Submit a solution file to LeetCode CN.",
      inputSchema: { type: "object", required: ["file"], properties: { file: { type: "string" } } },
    },
    {
      name: "leet_submissions",
      description: "List recent submissions for a problem slug or solution file.",
      inputSchema: {
        type: "object",
        required: ["target"],
        properties: { target: { type: "string" }, limit: { type: "integer" } },
      },
    },
    {
      name: "leet_board",
      description: "Show LeetCode CN progress board: official AC counts + local submission records.",
      inputSchema: { type: "object", properties: {} },
    },
  ];
}

function promptDefs() {
  return [
    {
      name: "leet-open",
      description: "Open a LeetCode problem in Zed",
      arguments: [{ name: "slug", description: "problem slug or id", required: true }],
    },
    { name: "leet-daily", description: "Show today's LeetCode daily challenge", arguments: [] },
    {
      name: "leet-read",
      description: "Read a LeetCode problem statement",
      arguments: [{ name: "slug", description: "problem slug or id", required: true }],
    },
    {
      name: "leet-list",
      description: "Search LeetCode problems",
      arguments: [{ name: "query", description: "search text", required: false }],
    },
  ];
}

function promptGet(name: string, args: Record<string, unknown>) {
  let text: string;
  switch (name) {
    case "leet-open":
      text = `Open the LeetCode problem \`${optString(args, "slug") ?? ""}\` by calling the \`leet_open\` tool, then summarize it and give me the file path.`;
      break;
    case "leet-daily":
      text = "Show today's LeetCode daily challenge using `leet_daily`, then offer to open it.";
      break;
    case "leet-read":
      text = `Read the LeetCode problem \`${optString(args, "slug") ?? ""}\` by calling \`leet_read\` and show me the statement.`;
      break;
    case "leet-list":
      text = `List LeetCode problems matching \`${optString(args, "query") ?? ""}\` using \`leet_list\`.`;
      break;
    default:
      throw new Error(`Unknown prompt: ${name}`);
  }
  return { messages: [{ role: "user", content: { type: "text", text } }] };
}

async function callTool(name: string, rawArgs: unknown): Promise<string> {
  const a = asRecord(rawArgs);
  switch (name) {
    case "leet_list": {
      const { items, total } = await searchCatalog({
        query: optString(a, "query"),
        difficulty: parseDifficulty(optString(a, "difficulty")),
        tag: optString(a, "tag"),
        status: parseProblemStatus(optString(a, "status")),
        limit: optNumber(a, "limit") ?? 30,
        all: optBool(a, "all", false),
      });
      return formatList(items, total);
    }
    case "leet_daily":
      return formatDaily(await getDaily());
    case "leet_read": {
      const slug = optString(a, "slug");
      if (!slug) throw new Error("Missing argument: slug");
      return (await readProblem(slug)).markdown;
    }
    case "leet_open": {
      const slug = optString(a, "slug");
      if (!slug) throw new Error("Missing argument: slug");
      const r = await openProblem(slug, {
        lang: optString(a, "lang"),
        dir: optString(a, "dir"),
        open: optBool(a, "open", true),
      });
      return `题目: ${r.problem.ref.frontendQuestionId}. ${r.problem.translatedTitle || r.problem.title}\n目录: ${r.problemDir}\n代码: ${r.solutionPath}\n题面: ${r.readmePath}\n用例: ${r.testsPath}`;
    }
    case "leet_random_unsolved": {
      const it = await randomProblem(parseDifficulty(optString(a, "difficulty")));
      return `${it.frontendQuestionId}. ${it.titleCn || it.title} [${it.difficulty}]  ${it.slug}`;
    }
    case "leet_test": {
      const file = optString(a, "file");
      if (!file) throw new Error("Missing argument: file");
      return (await doTest(file, { case: optString(a, "case") })).text;
    }
    case "leet_submit": {
      const file = optString(a, "file");
      if (!file) throw new Error("Missing argument: file");
      return (await doSubmit(file)).text;
    }
    case "leet_submissions": {
      const target = optString(a, "target");
      if (!target) throw new Error("Missing argument: target");
      const { slug, rows } = await listSubmissionsWorkflow(target, optNumber(a, "limit") ?? 10);
      return formatSubmissions(slug, rows);
    }
    case "leet_board":
      return (await renderBoard()).text;
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

async function handleMessage(msg: unknown): Promise<void> {
  if (!msg || typeof msg !== "object") return;
  const req = msg as Record<string, unknown>;
  const id = req.id;
  const method = typeof req.method === "string" ? req.method : "";
  const params = asRecord(req.params);
  const isNotification = id === undefined || id === null;

  switch (method) {
    case "initialize": {
      const pv = typeof params.protocolVersion === "string" ? params.protocolVersion : PROTOCOL_VERSION;
      reply(id, {
        protocolVersion: pv,
        capabilities: { tools: {}, prompts: {} },
        serverInfo: { name: "zl", version: "0.1.0" },
      });
      return;
    }
    case "notifications/initialized":
    case "notifications/cancelled":
      return;
    case "ping":
      if (!isNotification) reply(id, {});
      return;
    case "tools/list":
      reply(id, { tools: toolDefs() });
      return;
    case "prompts/list":
      reply(id, { prompts: promptDefs() });
      return;
    case "prompts/get": {
      const name = typeof params.name === "string" ? params.name : "";
      reply(id, promptGet(name, asRecord(params.arguments)));
      return;
    }
    case "tools/call": {
      const name = typeof params.name === "string" ? params.name : "";
      try {
        const text = await callTool(name, params.arguments);
        reply(id, { content: [{ type: "text", text }] });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        reply(id, { content: [{ type: "text", text: `错误: ${message}` }], isError: true });
      }
      return;
    }
    case "resources/list":
      reply(id, { resources: [] });
      return;
    default:
      if (!isNotification) replyError(id, -32601, `Method not found: ${method}`);
  }
}

export async function runMcp(): Promise<void> {
  process.stdin.setEncoding("utf8");
  let buf = "";
  let chain = Promise.resolve();
  const handleLine = async (line: string): Promise<void> => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg: unknown;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      replyError(null, -32700, "Parse error");
      return;
    }
    await handleMessage(msg);
  };
  process.stdin.on("data", (chunk: string) => {
    buf += chunk;
    let idx = buf.indexOf("\n");
    while (idx >= 0) {
      const line = buf.slice(0, idx);
      buf = buf.slice(idx + 1);
      chain = chain.then(() => handleLine(line));
      idx = buf.indexOf("\n");
    }
  });
  process.stdin.on("end", () => {
    if (buf.trim()) chain = chain.then(() => handleLine(buf));
    chain.finally(() => process.exit(0));
  });
  process.stdin.resume();
}
