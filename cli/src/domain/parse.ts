import type { Difficulty, ProblemStatus } from "./model";

export function parseDifficulty(raw: string | undefined): Difficulty | undefined {
  if (!raw) return undefined;
  const s = raw.trim().toUpperCase();
  if (s.startsWith("E") || s === "简单") return "EASY";
  if (s.startsWith("M") || s === "中等" || s === "中") return "MEDIUM";
  if (s.startsWith("H") || s === "困难") return "HARD";
  return undefined;
}

export function parseProblemStatus(raw: string | undefined): ProblemStatus | undefined {
  if (!raw) return undefined;
  const s = raw.trim().toUpperCase();
  if (s === "AC" || s === "TRIED" || s === "NOT_STARTED") return s;
  if (s === "NOTSTARTED" || s === "未做") return "NOT_STARTED";
  if (s === "已过") return "AC";
  if (s === "尝试") return "TRIED";
  return undefined;
}
