// LeetCode CN API client: auth, GraphQL problem data, run/submit with polling.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export type Session = { cookie: string; csrf?: string; username?: string };
export type CodeSnippet = { lang: string; langSlug: string; code: string };
export type TopicTag = { slug: string; name: string; translatedName?: string };
export type Question = {
  questionId: string;
  questionFrontendId: string;
  title: string;
  translatedTitle?: string | null;
  titleSlug: string;
  difficulty: string;
  content: string;
  translatedContent?: string | null;
  exampleTestcases: string;
  codeSnippets: CodeSnippet[];
  topicTags: TopicTag[];
};
export type ListItem = {
  frontendQuestionId: string;
  title: string;
  titleCn?: string;
  titleSlug: string;
  difficulty: string;
  status?: string;
  paidOnly?: boolean;
  acRate?: number;
  topicTags?: TopicTag[];
};
export type ListFilter = {
  query?: string;
  difficulty?: string;
  tag?: string;
  status?: string;
  limit?: number;
  all?: boolean;
};
export type JudgeResult = Record<string, unknown>;
export type UserStatus = { isSignedIn: boolean; username?: string; userSlug?: string };
export type DailyRecord = { date?: string; userStatus?: string | null; question?: Record<string, unknown> };
export type SubmissionRow = Record<string, unknown>;

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export function baseUrl(): string {
  return (process.env.ZL_BASE ?? "https://leetcode.cn").replace(/\/+$/, "");
}

export function configDir(): string {
  return process.env.ZL_CONFIG_DIR ?? join(homedir(), ".config", "zl");
}

export function sessionFile(): string {
  return join(configDir(), "session.json");
}

export function loadSession(): Session | null {
  const f = sessionFile();
  if (!existsSync(f)) return null;
  try {
    const parsed: unknown = JSON.parse(readFileSync(f, "utf8"));
    if (parsed && typeof parsed === "object" && "cookie" in parsed) {
      const rec = parsed as Record<string, unknown>;
      if (typeof rec.cookie === "string") {
        return {
          cookie: rec.cookie,
          csrf: typeof rec.csrf === "string" ? rec.csrf : undefined,
          username: typeof rec.username === "string" ? rec.username : undefined,
        };
      }
    }
    return null;
  } catch {
    return null;
  }
}

export function saveSession(s: Session): void {
  mkdirSync(configDir(), { recursive: true, mode: 0o700 });
  writeFileSync(sessionFile(), JSON.stringify(s, null, 2));
  try {
    chmodSync(sessionFile(), 0o600);
  } catch {
    /* best effort */
  }
}

function normalizeCookie(raw: string): string {
  return raw
    .split(";")
    .map((p) => p.trim())
    .filter(Boolean)
    .join("; ");
}

function csrfFromCookie(cookie: string): string | undefined {
  const m = cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
  return m?.[1];
}

function cookieFromJson(raw: string): string {
  let j: unknown;
  try {
    j = JSON.parse(raw);
  } catch {
    return "";
  }
  if (Array.isArray(j)) {
    return j
      .map((item) => (item && typeof item === "object" ? (item as Record<string, unknown>) : null))
      .filter((item): item is Record<string, unknown> => !!item)
      .filter((item) => typeof item.name === "string" && item.value !== undefined)
      .map((item) => `${String(item.name)}=${String(item.value)}`)
      .join("; ");
  }
  if (j && typeof j === "object") {
    const rec = j as Record<string, unknown>;
    if (typeof rec.cookie === "string") return rec.cookie;
    return Object.entries(rec)
      .filter(([, v]) => typeof v !== "object")
      .map(([k, v]) => `${k}=${String(v)}`)
      .join("; ");
  }
  return "";
}

/** Accepts Cookie-Editor JSON export, raw cookie header, or a curl command with -H 'cookie: ...'. */
export function parseCookieInput(text: string): Session {
  const raw = text.trim();
  let cookie = cookieFromJson(raw);
  if (!cookie) {
    const m = raw.match(/cookie:\s*([^\r\n'"]+)/i);
    if (m) cookie = m[1];
  }
  if (!cookie) {
    const b = raw.match(/-b\s+'([^']+)'|-b\s+"([^"]+)"/);
    if (b) cookie = b[1] ?? b[2] ?? "";
  }
  if (!cookie) cookie = raw;

  cookie = normalizeCookie(cookie);
  if (!/LEETCODE_SESSION=/.test(cookie)) {
    throw new Error("cookie 里缺少 LEETCODE_SESSION（需在 leetcode.cn 登录后导出完整 cookie）");
  }
  return { cookie, csrf: csrfFromCookie(cookie) };
}

function headers(extra: Record<string, string> = {}): Record<string, string> {
  const s = loadSession();
  const h: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json",
    "user-agent": UA,
    origin: baseUrl(),
    referer: baseUrl() + "/",
    ...extra,
  };
  if (s?.cookie) h.cookie = s.cookie;
  if (s?.csrf) h["x-csrftoken"] = s.csrf;
  return h;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

export async function gql<T>(
  query: string,
  variables: Record<string, unknown> = {},
  operationName?: string,
  referer?: string,
): Promise<T> {
  const res = await fetch(`${baseUrl()}/graphql/`, {
    method: "POST",
    headers: headers(referer ? { referer } : {}),
    body: JSON.stringify({ operationName, query, variables }),
  });
  const text = await res.text();
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`LeetCode 返回非 JSON（HTTP ${res.status}）：${text.slice(0, 200)}`);
  }
  if (!isRecord(json)) throw new Error("LeetCode 返回了意外的 JSON 结构");
  const errors = json.errors;
  if (Array.isArray(errors) && errors.length > 0) {
    const msgs = errors.map((e) => (isRecord(e) && typeof e.message === "string" ? e.message : JSON.stringify(e)));
    throw new Error("GraphQL 错误：" + msgs.join("; "));
  }
  if (!("data" in json)) throw new Error("GraphQL 响应缺少 data");
  // Boundary: caller-supplied T describes the queried fields.
  return json.data as T;
}

export function normDifficulty(v: string): string {
  const s = v.trim().toUpperCase();
  if (s.startsWith("E") || s === "简单") return "EASY";
  if (s.startsWith("M") || s === "中等" || s === "中") return "MEDIUM";
  if (s.startsWith("H") || s === "困难") return "HARD";
  return s;
}

const QUESTION_QUERY = `query questionData($titleSlug: String!) {
  question(titleSlug: $titleSlug) {
    questionId
    questionFrontendId
    title
    translatedTitle
    titleSlug
    difficulty
    content
    translatedContent
    exampleTestcases
    codeSnippets { lang langSlug code }
    topicTags { name slug translatedName }
  }
}`;

export async function getQuestion(slug: string): Promise<Question> {
  const d = await gql<{ question: Question | null }>(
    QUESTION_QUERY,
    { titleSlug: slug },
    "questionData",
    `${baseUrl()}/problems/${slug}/`,
  );
  if (!d.question) throw new Error(`题目不存在: ${slug}`);
  return d.question;
}

const LIST_QUERY = `query problemsetQuestionList($categorySlug: String, $limit: Int, $skip: Int, $filters: QuestionListFilterInput) {
  problemsetQuestionList(categorySlug: $categorySlug, limit: $limit, skip: $skip, filters: $filters) {
    hasMore
    total
    questions {
      acRate
      difficulty
      frontendQuestionId
      paidOnly
      status
      title
      titleCn
      titleSlug
      topicTags { name slug translatedName: nameTranslated }
    }
  }
}`;

type ListPageData = {
  problemsetQuestionList: { hasMore: boolean; total: number; questions: ListItem[] };
};

function filterVars(filter: ListFilter): Record<string, unknown> {
  const filters: Record<string, unknown> = {};
  if (filter.difficulty) filters.difficulty = normDifficulty(filter.difficulty);
  if (filter.query) filters.searchKeywords = filter.query;
  if (filter.tag) filters.tags = [filter.tag];
  if (filter.status) filters.status = filter.status.toUpperCase();
  return filters;
}

export async function listPage(
  filter: ListFilter,
  skip: number,
  limit: number,
): Promise<{ items: ListItem[]; hasMore: boolean; total: number }> {
  const d = await gql<ListPageData>(
    LIST_QUERY,
    { categorySlug: "all-code-essentials", limit, skip, filters: filterVars(filter) },
    "problemsetQuestionList",
    `${baseUrl()}/problemset/`,
  );
  const pl = d.problemsetQuestionList;
  return { items: pl.questions ?? [], hasMore: pl.hasMore, total: pl.total };
}

export async function listProblems(filter: ListFilter): Promise<{ items: ListItem[]; total: number }> {
  const want = filter.all ? Infinity : Math.max(1, filter.limit ?? 30);
  const pageSize = 100;
  const out: ListItem[] = [];
  let skip = 0;
  let total = 0;
  while (out.length < want) {
    const page = await listPage(filter, skip, pageSize);
    total = page.total ?? total;
    out.push(...page.items);
    if (!page.hasMore || page.items.length === 0) break;
    skip += page.items.length;
  }
  return { items: filter.all ? out : out.slice(0, want), total };
}

const DAILY_QUERY = `query questionOfToday {
  todayRecord {
    date
    userStatus
    question {
      questionId
      frontendQuestionId: questionFrontendId
      difficulty
      title
      titleCn: translatedTitle
      titleSlug
      status
    }
  }
}`;

export async function dailyQuestion(): Promise<DailyRecord> {
  const d = await gql<{ todayRecord: DailyRecord[] }>(DAILY_QUERY, {}, "questionOfToday", `${baseUrl()}/`);
  const rec = d.todayRecord?.[0];
  if (!rec) throw new Error("没有拿到每日一题");
  return rec;
}

const USER_STATUS_QUERY = `query globalData {
  userStatus { isSignedIn username userSlug }
}`;

export async function userStatus(): Promise<UserStatus> {
  const d = await gql<{ userStatus: UserStatus }>(USER_STATUS_QUERY, {}, "globalData", `${baseUrl()}/`);
  return d.userStatus;
}

export type UserQuestionProgress = {
  numAcceptedQuestions: { count: number; difficulty: string }[];
  numFailedQuestions: { count: number; difficulty: string }[];
  numUntouchedQuestions: { count: number; difficulty: string }[];
  userSessionBeatsPercentage: { difficulty: string; percentage: number }[];
  totalQuestionBeatsPercentage: number;
};

const USER_PROGRESS_QUERY = `query userProfileUserQuestionProgressV2($userSlug: String!) {
  userProfileUserQuestionProgressV2(userSlug: $userSlug) {
    numAcceptedQuestions { count difficulty }
    numFailedQuestions { count difficulty }
    numUntouchedQuestions { count difficulty }
    userSessionBeatsPercentage { difficulty percentage }
    totalQuestionBeatsPercentage
  }
}`;

export async function userQuestionProgress(userSlug: string): Promise<UserQuestionProgress> {
  const d = await gql<{ userProfileUserQuestionProgressV2: UserQuestionProgress }>(
    USER_PROGRESS_QUERY,
    { userSlug },
    "userProfileUserQuestionProgressV2",
    `${baseUrl()}/u/${userSlug}/`,
  );
  return d.userProfileUserQuestionProgressV2;
}

const SUBMISSION_LIST_QUERY = `query submissionList($offset: Int!, $limit: Int!, $lastKey: String, $questionSlug: String!, $lang: String, $status: SubmissionStatusEnum) {
  submissionList(offset: $offset, limit: $limit, lastKey: $lastKey, questionSlug: $questionSlug, lang: $lang, status: $status) {
    lastKey
    hasNext
    submissions {
      id
      title
      status
      statusDisplay
      lang
      langName: langVerboseName
      runtime
      timestamp
      url
      isPending
      memory
    }
  }
}`;

export async function submissionList(slug: string, limit = 10): Promise<SubmissionRow[]> {
  const d = await gql<{ submissionList: { submissions: SubmissionRow[] } }>(
    SUBMISSION_LIST_QUERY,
    { offset: 0, limit, lastKey: null, questionSlug: slug, lang: null, status: null },
    "submissionList",
    `${baseUrl()}/problems/${slug}/submissions/`,
  );
  return d.submissionList?.submissions ?? [];
}

async function postJson(url: string, body: Record<string, unknown>, referer: string): Promise<Record<string, unknown>> {
  const res = await fetch(url, {
    method: "POST",
    headers: headers({ referer }),
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (res.status === 401 || res.status === 403) {
    throw new Error(`未登录或会话已过期（HTTP ${res.status}）。先登录 leetcode.cn，再运行 zl auth import <cookie 文件>：${text.slice(0, 120)}`);
  }
  if (!res.ok) throw new Error(`请求失败 HTTP ${res.status}: ${text.slice(0, 200)}`);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`LeetCode 返回非 JSON：${text.slice(0, 200)}`);
  }
  if (!isRecord(json)) throw new Error("LeetCode 返回了意外的 JSON 结构");
  return json;
}

async function pollCheck(id: string, referer: string): Promise<JudgeResult> {
  const deadline = Date.now() + 60_000;
  let last: JudgeResult | null = null;
  while (Date.now() < deadline) {
    const res = await fetch(`${baseUrl()}/submissions/detail/${id}/check/`, {
      headers: headers({ referer }),
    });
    const text = await res.text();
    if (/^\s*</.test(text)) throw new Error(`判题接口返回 HTML（可能未登录/被拦截）: ${text.slice(0, 160)}`);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error(`判题接口返回非 JSON: ${text.slice(0, 160)}`);
    }
    if (!isRecord(parsed)) throw new Error("判题结果结构异常");
    last = parsed;
    const state = typeof parsed.state === "string" ? parsed.state.toUpperCase() : undefined;
    const pending = state === "PENDING" || state === "STARTED";
    if (!pending) {
      if (
        state === "SUCCESS" ||
        parsed.status_msg !== undefined ||
        parsed.statusMsg !== undefined ||
        parsed.run_success !== undefined ||
        parsed.runSuccess !== undefined ||
        parsed.total_correct !== undefined ||
        parsed.totalCorrect !== undefined
      ) {
        return parsed;
      }
    }
    const { promise, resolve } = Promise.withResolvers<void>();
    setTimeout(resolve, 700);
    await promise;
  }
  throw new Error(`等待判题超时（最后状态: ${JSON.stringify(last)?.slice(0, 120)}）`);
}

export async function runCode(q: Question, langSlug: string, code: string, dataInput: string): Promise<JudgeResult> {
  const referer = `${baseUrl()}/problems/${q.titleSlug}/`;
  const j = await postJson(
    `${referer}interpret_solution/`,
    {
      lang: langSlug,
      question_id: String(q.questionId),
      typed_code: code,
      data_input: dataInput,
      title_slug: q.titleSlug,
      frontendQuestionId: q.questionFrontendId,
    },
    referer,
  );
  if (!j.interpret_id) throw new Error("运行失败：" + JSON.stringify(j).slice(0, 300));
  return pollCheck(String(j.interpret_id), referer);
}

export type SubmitCodeOutcome = { submissionId: string; result: JudgeResult };

export async function submitCode(q: Question, langSlug: string, code: string, dataInput: string): Promise<SubmitCodeOutcome> {
  const referer = `${baseUrl()}/problems/${q.titleSlug}/`;
  const j = await postJson(
    `${referer}submit/`,
    {
      lang: langSlug,
      question_id: String(q.questionId),
      typed_code: code,
      data_input: dataInput,
      title_slug: q.titleSlug,
      frontendQuestionId: q.questionFrontendId,
    },
    referer,
  );
  if (!j.submission_id) throw new Error("提交失败：" + JSON.stringify(j).slice(0, 300));
  const submissionId = String(j.submission_id);
  const result = await pollCheck(submissionId, referer);
  return { submissionId, result };
}
