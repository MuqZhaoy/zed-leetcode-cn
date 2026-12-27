// Pure progress transitions and summaries.
import type { Difficulty, ProblemRef, ProgressEntry, ProgressFile, Verdict } from "./model";

export type SubmissionEvent = {
  problem: {
    ref: ProblemRef;
    title: string;
    difficulty: Difficulty;
  };
  langSlug: string;
  verdict: Verdict;
  submissionId?: string;
  at: string;
};

/** Pure state transition: a submission event updates (or creates) one progress entry. */
export function nextProgress(prev: ProgressEntry | undefined, event: SubmissionEvent): ProgressEntry {
  const base = {
    slug: event.problem.ref.slug,
    frontendQuestionId: event.problem.ref.frontendQuestionId,
    title: event.problem.title,
    difficulty: event.problem.difficulty,
    langSlug: event.langSlug,
    attempts: (prev?.attempts ?? 0) + 1,
    lastSubmitAt: event.at,
    lastSubmissionId: event.submissionId ?? prev?.lastSubmissionId,
  };

  if (event.verdict.kind === "accepted") {
    const acceptedAt = prev?.kind === "accepted" ? prev.acceptedAt : event.at;
    return {
      ...base,
      kind: "accepted",
      acceptedAt,
      runtime: event.verdict.runtime ?? (prev?.kind === "accepted" ? prev.runtime : undefined),
      memory: event.verdict.memory ?? (prev?.kind === "accepted" ? prev.memory : undefined),
    };
  }

  if (prev?.kind === "accepted") {
    return {
      ...base,
      kind: "accepted",
      acceptedAt: prev.acceptedAt,
      runtime: prev.runtime,
      memory: prev.memory,
    };
  }

  return { ...base, kind: "attempted" };
}

export type ProgressSummary = {
  total: number;
  accepted: number;
  attempted: number;
  acceptedByDifficulty: Record<Difficulty, number>;
  entries: ProgressEntry[];
};

export function summarizeProgress(progress: ProgressFile): ProgressSummary {
  const entries = Object.values(progress.records).sort((a, b) =>
    b.lastSubmitAt.localeCompare(a.lastSubmitAt),
  );
  const acceptedByDifficulty: Record<Difficulty, number> = { EASY: 0, MEDIUM: 0, HARD: 0 };
  let accepted = 0;
  let attempted = 0;
  for (const entry of entries) {
    if (entry.kind === "accepted") {
      accepted++;
      acceptedByDifficulty[entry.difficulty]++;
    } else {
      attempted++;
    }
  }
  return { total: entries.length, accepted, attempted, acceptedByDifficulty, entries };
}
