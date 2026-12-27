// LeetCode CN HTTP adapter: raw JSON stays here; workflows receive domain types.
import { loadSession } from "./session-store";
import type {
  CodeSnippet,
  DailyRecord,
  Difficulty,
  DifficultyCount,
  ProblemListFilter,
  ProblemRef,
  ProblemStatement,
  ProblemStatus,
  ProblemSummary,
  SubmissionSummary,
  TopicTag,
  UserQuestionProgress,
  UserStatus,
  Verdict,
} from "../domain/model";
import { parseVerdict } from "../domain/verdict";

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export function baseUrl(): string {
  return (process.env.ZL_BASE ?? "https://leetcode.cn").replace(/\/+$/, "");
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function text(raw: unknown, key: string): string | undefined {
  if (!isRecord(raw)) return undefined;
  const v = raw[key];
  return typeof v === "string" ? v : undefined;
}

function numberField(raw: unknown, key: string): number | undefined {
  if (!isRecord(raw)) return undefined;
  const v = raw[key];
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return undefined;
}

function boolField(raw: unknown, key: string): boolean | undefined {
  if (!isRecord(raw)) return undefined;
  const v = raw[key];
  return typeof v === "boolean" ? v : undefined;
}

function toDifficulty(raw: unknown): Difficulty {
  const s = typeof raw === "string" ? raw.trim().toUpperCase() : "";
  if (s.startsWith("E")) return "EASY";
  if (s.startsWith("M")) return "MEDIUM";
  if (s.startsWith("H")) return "HARD";
  return "EASY";
}

function toStatus(raw: unknown): ProblemStatus | undefined {
  return raw === "AC" || raw === "TRIED" || raw === "NOT_STARTED" ? raw : undefined;
}

function parseTags(raw: unknown): TopicTag[] {
  if (!Array.isArray(raw)) return [];
  const tags: TopicTag[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const slug = text(item, "slug");
    const name = text(item, "name");
    if (!slug || !name) continue;
    const translatedName = text(item, "translatedName") ?? text(item, "nameTranslated");
    tags.push({ slug, name, translatedName });
  }
  return tags;
}

function parseSnippets(raw: unknown): CodeSnippet[] {
  if (!Array.isArray(raw)) return [];
  const out: CodeSnippet[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const lang = text(item, "lang");
    const langSlug = text(item, "langSlug");
    const code = text(item, "code");
    if (lang !== undefined && langSlug && code !== undefined) out.push({ lang, langSlug, code });
  }
  return out;
}

function parseProblemStatement(raw: unknown): ProblemStatement {
  if (!isRecord(raw)) throw new Error("题目数据格式异常");
  const slug = text(raw, "titleSlug");
  const questionId = text(raw, "questionId");
  const frontendQuestionId = text(raw, "questionFrontendId");
  const title = text(raw, "title");
  if (!slug || !questionId || !frontendQuestionId || !title) throw new Error("题目数据缺少必要字段");
  return {
    ref: { slug, questionId, frontendQuestionId },
    title,
    translatedTitle: text(raw, "translatedTitle"),
    difficulty: toDifficulty(raw.difficulty),
    contentHtml: text(raw, "content") ?? "",
    translatedContentHtml: text(raw, "translatedContent"),
    exampleTestcases: text(raw, "exampleTestcases") ?? "",
    codeSnippets: parseSnippets(raw.codeSnippets),
    topicTags: parseTags(raw.topicTags),
  };
}

function parseProblemSummary(raw: unknown): ProblemSummary | undefined {
  if (!isRecord(raw)) return undefined;
  const slug = text(raw, "titleSlug");
  const frontendQuestionId = text(raw, "frontendQuestionId");
  const title = text(raw, "title");
  if (!slug || !frontendQuestionId || !title) return undefined;
  return {
    frontendQuestionId,
    slug,
    title,
    titleCn: text(raw, "titleCn"),
    difficulty: toDifficulty(raw.difficulty),
    status: toStatus(raw.status),
    paidOnly: boolField(raw, "paidOnly") ?? false,
    acRate: numberField(raw, "acRate"),
    topicTags: parseTags(raw.topicTags),
  };
}

function parseDailyRecord(raw: unknown): DailyRecord {
  if (!isRecord(raw) || !isRecord(raw.question)) throw new Error("每日一题数据异常");
  const q = raw.question;
  const slug = text(q, "titleSlug");
  const frontendQuestionId = text(q, "frontendQuestionId");
  const title = text(q, "title");
  if (!slug || !frontendQuestionId || !title) throw new Error("每日一题缺少必要字段");
  return {
    date: text(raw, "date"),
    question: {
      frontendQuestionId,
      slug,
      title,
      titleCn: text(q, "titleCn"),
      difficulty: toDifficulty(q.difficulty),
    },
  };
}

function parseDifficultyCounts(raw: unknown): DifficultyCount[] {
  if (!Array.isArray(raw)) return [];
  const out: DifficultyCount[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    out.push({ count: numberField(item, "count") ?? 0, difficulty: toDifficulty(item.difficulty) });
  }
  return out;
}

function parseUserProgress(raw: unknown): UserQuestionProgress {
  const r = isRecord(raw) ? raw : {};
  const beatsRaw = Array.isArray(r.userSessionBeatsPercentage) ? r.userSessionBeatsPercentage : [];
  const beats: UserQuestionProgress["userSessionBeatsPercentage"] = [];
  for (const item of beatsRaw) {
    if (!isRecord(item)) continue;
    beats.push({ difficulty: toDifficulty(item.difficulty), percentage: numberField(item, "percentage") ?? 0 });
  }
  return {
    numAcceptedQuestions: parseDifficultyCounts(r.numAcceptedQuestions),
    numFailedQuestions: parseDifficultyCounts(r.numFailedQuestions),
    numUntouchedQuestions: parseDifficultyCounts(r.numUntouchedQuestions),
    userSessionBeatsPercentage: beats,
    totalQuestionBeatsPercentage: numberField(r, "totalQuestionBeatsPercentage") ?? 0,
  };
}

function parseSubmission(raw: unknown): SubmissionSummary | undefined {
  if (!isRecord(raw)) return undefined;
  const id = text(raw, "id") ?? (typeof raw.id === "number" ? String(raw.id) : undefined);
  if (!id) return undefined;
  return {
    id,
    status: text(raw, "statusDisplay") ?? text(raw, "status") ?? "?",
    lang: text(raw, "langName") ?? text(raw, "lang") ?? "?",
    runtime: text(raw, "runtime"),
    memory: text(raw, "memory"),
    timestamp: text(raw, "timestamp") ?? (typeof raw.timestamp === "number" ? String(raw.timestamp) : undefined),
  };
}

function headers(extra: Record<string, string> = {}): Record<string, string> {
  const session = loadSession();
  const h: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json",
    "user-agent": UA,
    origin: baseUrl(),
    referer: baseUrl() + "/",
    ...extra,
  };
  if (session) {
    h.cookie = session.cookie;
    h["x-csrftoken"] = session.csrf;
  }
  return h;
}

async function gql<T>(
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
  const responseText = await res.text();
  let json: unknown;
  try {
    json = JSON.parse(responseText);
  } catch {
    throw new Error(`LeetCode 返回非 JSON（HTTP ${res.status}）：${responseText.slice(0, 200)}`);
  }
  if (!isRecord(json)) throw new Error("LeetCode 返回了意外的 JSON 结构");
  const errors = json.errors;
  if (Array.isArray(errors) && errors.length > 0) {
    const msgs = errors.map((e) => (isRecord(e) && typeof e.message === "string" ? e.message : JSON.stringify(e)));
    throw new Error("GraphQL 错误：" + msgs.join("; "));
  }
  if (!("data" in json)) throw new Error("GraphQL 响应缺少 data");
  // Boundary: T describes the queried GraphQL fields; each public function parses its payload.
  return json.data as T;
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

export async function fetchProblem(slug: string): Promise<ProblemStatement> {
  const d = await gql<{ question: unknown }>(
    QUESTION_QUERY,
    { titleSlug: slug },
    "questionData",
    `${baseUrl()}/problems/${slug}/`,
  );
  if (!d.question) throw new Error(`题目不存在: ${slug}`);
  return parseProblemStatement(d.question);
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

function filterVars(filter: ProblemListFilter): Record<string, unknown> {
  const filters: Record<string, unknown> = {};
  if (filter.difficulty) filters.difficulty = filter.difficulty;
  if (filter.query) filters.searchKeywords = filter.query;
  if (filter.tag) filters.tags = [filter.tag];
  if (filter.status) filters.status = filter.status;
  return filters;
}

export async function fetchProblemListPage(
  filter: ProblemListFilter,
  skip: number,
  limit: number,
): Promise<{ items: ProblemSummary[]; hasMore: boolean; total: number }> {
  const d = await gql<{ problemsetQuestionList: unknown }>(
    LIST_QUERY,
    { categorySlug: "all-code-essentials", limit, skip, filters: filterVars(filter) },
    "problemsetQuestionList",
    `${baseUrl()}/problemset/`,
  );
  const pl = isRecord(d.problemsetQuestionList) ? d.problemsetQuestionList : {};
  const rawQuestions = Array.isArray(pl.questions) ? pl.questions : [];
  const items: ProblemSummary[] = [];
  for (const q of rawQuestions) {
    const parsed = parseProblemSummary(q);
    if (parsed) items.push(parsed);
  }
  return {
    items,
    hasMore: pl.hasMore === true,
    total: typeof pl.total === "number" ? pl.total : items.length,
  };
}

export async function searchProblems(filter: ProblemListFilter): Promise<{ items: ProblemSummary[]; total: number }> {
  const want = filter.all ? Infinity : Math.max(1, filter.limit ?? 30);
  const pageSize = 100;
  const out: ProblemSummary[] = [];
  let skip = 0;
  let total = 0;
  while (out.length < want) {
    const page = await fetchProblemListPage(filter, skip, pageSize);
    total = page.total;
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

export async function fetchDaily(): Promise<DailyRecord> {
  const d = await gql<{ todayRecord: unknown }>(DAILY_QUERY, {}, "questionOfToday", `${baseUrl()}/`);
  const first = Array.isArray(d.todayRecord) ? d.todayRecord[0] : undefined;
  if (!first) throw new Error("没有拿到每日一题");
  return parseDailyRecord(first);
}

const USER_STATUS_QUERY = `query globalData {
  userStatus { isSignedIn username userSlug }
}`;

export async function fetchUserStatus(): Promise<UserStatus> {
  const d = await gql<{ userStatus: unknown }>(USER_STATUS_QUERY, {}, "globalData", `${baseUrl()}/`);
  const us = isRecord(d.userStatus) ? d.userStatus : {};
  return {
    isSignedIn: us.isSignedIn === true,
    username: text(us, "username") || undefined,
    userSlug: text(us, "userSlug") || undefined,
  };
}

const USER_PROGRESS_QUERY = `query userProfileUserQuestionProgressV2($userSlug: String!) {
  userProfileUserQuestionProgressV2(userSlug: $userSlug) {
    numAcceptedQuestions { count difficulty }
    numFailedQuestions { count difficulty }
    numUntouchedQuestions { count difficulty }
    userSessionBeatsPercentage { difficulty percentage }
    totalQuestionBeatsPercentage
  }
}`;

export async function fetchUserQuestionProgress(userSlug: string): Promise<UserQuestionProgress> {
  const d = await gql<{ userProfileUserQuestionProgressV2: unknown }>(
    USER_PROGRESS_QUERY,
    { userSlug },
    "userProfileUserQuestionProgressV2",
    `${baseUrl()}/u/${userSlug}/`,
  );
  return parseUserProgress(d.userProfileUserQuestionProgressV2);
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

export async function listSubmissions(slug: string, limit = 10): Promise<SubmissionSummary[]> {
  const d = await gql<{ submissionList: unknown }>(
    SUBMISSION_LIST_QUERY,
    { offset: 0, limit, lastKey: null, questionSlug: slug, lang: null, status: null },
    "submissionList",
    `${baseUrl()}/problems/${slug}/submissions/`,
  );
  const sl = isRecord(d.submissionList) ? d.submissionList : {};
  const raw = Array.isArray(sl.submissions) ? sl.submissions : [];
  const out: SubmissionSummary[] = [];
  for (const item of raw) {
    const parsed = parseSubmission(item);
    if (parsed) out.push(parsed);
  }
  return out;
}

async function postJson(
  url: string,
  body: Record<string, unknown>,
  referer: string,
): Promise<Record<string, unknown>> {
  const res = await fetch(url, { method: "POST", headers: headers({ referer }), body: JSON.stringify(body) });
  const responseText = await res.text();
  if (res.status === 401 || res.status === 403) {
    throw new Error(
      `未登录或会话已过期（HTTP ${res.status}）。先登录 leetcode.cn，再运行 zl auth import <cookie 文件>：${responseText.slice(0, 120)}`,
    );
  }
  if (!res.ok) throw new Error(`请求失败 HTTP ${res.status}: ${responseText.slice(0, 200)}`);
  let json: unknown;
  try {
    json = JSON.parse(responseText);
  } catch {
    throw new Error(`LeetCode 返回非 JSON：${responseText.slice(0, 200)}`);
  }
  if (!isRecord(json)) throw new Error("LeetCode 返回了意外的 JSON 结构");
  return json;
}

async function pollCheck(id: string, referer: string): Promise<unknown> {
  const deadline = Date.now() + 60_000;
  let last: unknown = null;
  while (Date.now() < deadline) {
    const res = await fetch(`${baseUrl()}/submissions/detail/${id}/check/`, {
      headers: headers({ referer }),
    });
    const responseText = await res.text();
    if (/^\s*</.test(responseText)) throw new Error(`判题接口返回 HTML（可能未登录/被拦截）: ${responseText.slice(0, 160)}`);
    let parsed: unknown;
    try {
      parsed = JSON.parse(responseText);
    } catch {
      throw new Error(`判题接口返回非 JSON: ${responseText.slice(0, 160)}`);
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

function judgePayload(
  problem: ProblemRef,
  langSlug: string,
  code: string,
  dataInput: string,
): Record<string, unknown> {
  return {
    lang: langSlug,
    question_id: String(problem.questionId),
    typed_code: code,
    data_input: dataInput,
    title_slug: problem.slug,
    frontendQuestionId: problem.frontendQuestionId,
  };
}

export async function runSolution(
  problem: ProblemRef,
  langSlug: string,
  code: string,
  dataInput: string,
): Promise<Verdict> {
  const referer = `${baseUrl()}/problems/${problem.slug}/`;
  const json = await postJson(`${referer}interpret_solution/`, judgePayload(problem, langSlug, code, dataInput), referer);
  const interpretId = json.interpret_id;
  if (interpretId === undefined || interpretId === null) {
    throw new Error("运行失败：" + JSON.stringify(json).slice(0, 300));
  }
  const raw = await pollCheck(String(interpretId), referer);
  return parseVerdict(raw);
}

export async function submitSolution(
  problem: ProblemRef,
  langSlug: string,
  code: string,
  dataInput: string,
): Promise<{ submissionId: string; verdict: Verdict }> {
  const referer = `${baseUrl()}/problems/${problem.slug}/`;
  const json = await postJson(`${referer}submit/`, judgePayload(problem, langSlug, code, dataInput), referer);
  const rawId = json.submission_id;
  if (rawId === undefined || rawId === null) {
    throw new Error("提交失败：" + JSON.stringify(json).slice(0, 300));
  }
  const submissionId = String(rawId);
  const raw = await pollCheck(submissionId, referer);
  return { submissionId, verdict: parseVerdict(raw, submissionId) };
}
