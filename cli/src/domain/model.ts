// Domain model for the LeetCode CN workflow. No I/O imports here.

export type Difficulty = "EASY" | "MEDIUM" | "HARD";
export type ProblemStatus = "NOT_STARTED" | "TRIED" | "AC";

/** Identifies a problem in the LeetCode API (judge payload needs all three fields). */
export type ProblemRef = {
  slug: string;
  questionId: string;
  frontendQuestionId: string;
};

export type TopicTag = { slug: string; name: string; translatedName?: string };
export type CodeSnippet = { lang: string; langSlug: string; code: string };

export type ProblemStatement = {
  ref: ProblemRef;
  title: string;
  translatedTitle?: string;
  difficulty: Difficulty;
  contentHtml: string;
  translatedContentHtml?: string;
  exampleTestcases: string;
  codeSnippets: CodeSnippet[];
  topicTags: TopicTag[];
};

export type ProblemSummary = {
  frontendQuestionId: string;
  slug: string;
  title: string;
  titleCn?: string;
  difficulty: Difficulty;
  status?: ProblemStatus;
  paidOnly: boolean;
  acRate?: number;
  topicTags?: TopicTag[];
};

export type ProblemListFilter = {
  query?: string;
  difficulty?: Difficulty;
  tag?: string;
  status?: ProblemStatus;
  limit?: number;
  all?: boolean;
};

export type DailyRecord = {
  date?: string;
  question: {
    frontendQuestionId: string;
    slug: string;
    title: string;
    titleCn?: string;
    difficulty: Difficulty;
  };
};

export type UserStatus = { isSignedIn: boolean; username?: string; userSlug?: string };

export type DifficultyCount = { count: number; difficulty: Difficulty };
export type UserQuestionProgress = {
  numAcceptedQuestions: DifficultyCount[];
  numFailedQuestions: DifficultyCount[];
  numUntouchedQuestions: DifficultyCount[];
  userSessionBeatsPercentage: { difficulty: Difficulty; percentage: number }[];
  totalQuestionBeatsPercentage: number;
};

export type SubmissionSummary = {
  id: string;
  status: string;
  lang: string;
  runtime?: string;
  memory?: string;
  timestamp?: string;
};

/** Persisted session: authenticated sessions always carry both cookie and csrf token. */
export type AuthSession = {
  kind: "authenticated";
  cookie: string;
  csrf: string;
  username?: string;
};

export type VerdictFailure =
  | "wrong-answer"
  | "compile-error"
  | "runtime-error"
  | "time-limit-exceeded"
  | "memory-limit-exceeded"
  | "output-limit-exceeded"
  | "other";

type VerdictBase = {
  rawStatus: string;
  passed?: number;
  total?: number;
  runtime?: string;
  memory?: string;
  runtimePercentile?: number;
  memoryPercentile?: number;
  submissionId?: string;
  compare?: string;
  outputs?: string[];
  expectedOutputs?: string[];
  stdoutList?: string[];
};

/** A judged result: accepted has no failure reason; failed must carry one. */
export type Verdict =
  | (VerdictBase & { kind: "accepted" })
  | (VerdictBase & {
      kind: "failed";
      failure: VerdictFailure;
      compileError?: string;
      runtimeError?: string;
      lastTestcase?: string;
      expectedOutput?: string;
      codeOutput?: string;
      stdOutput?: string;
    });

type ProgressBase = {
  slug: string;
  frontendQuestionId: string;
  title: string;
  difficulty: Difficulty;
  langSlug: string;
  attempts: number;
  lastSubmitAt: string;
  lastSubmissionId?: string;
};

/** Progress entries cannot be accepted without acceptedAt / performance source. */
export type ProgressEntry =
  | (ProgressBase & {
      kind: "accepted";
      acceptedAt: string;
      runtime?: string;
      memory?: string;
    })
  | (ProgressBase & { kind: "attempted" });

export type ProgressFile = { records: Record<string, ProgressEntry> };

export type ProblemWorkspaceMeta = {
  slug: string;
  questionId: string;
  frontendQuestionId: string;
  title: string;
  difficulty: Difficulty;
  langSlug: string;
  dir?: string;
};
