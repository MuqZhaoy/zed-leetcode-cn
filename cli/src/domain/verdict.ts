// Boundary parser for LeetCode CN judge JSON -> domain Verdict (pure, no I/O).
import type { Verdict, VerdictFailure } from "./model";

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function pick(raw: unknown, ...keys: string[]): unknown {
  if (!isRecord(raw)) return undefined;
  for (const k of keys) {
    const v = raw[k];
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return undefined;
}

function asString(raw: unknown, ...keys: string[]): string | undefined {
  const v = pick(raw, ...keys);
  if (v === undefined) return undefined;
  return typeof v === "string" ? v : String(v);
}

function asNumber(raw: unknown, ...keys: string[]): number | undefined {
  const v = pick(raw, ...keys);
  if (v === undefined) return undefined;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : undefined;
}

function asStringList(raw: unknown, ...keys: string[]): string[] | undefined {
  const v = pick(raw, ...keys);
  if (v === undefined) return undefined;
  if (Array.isArray(v)) return v.map((x) => (typeof x === "string" ? x : JSON.stringify(x)));
  return [String(v)];
}

function failureOf(rawStatus: string, accepted: boolean): VerdictFailure {
  const s = rawStatus.toLowerCase();
  if (s.includes("compile")) return "compile-error";
  if (s.includes("runtime")) return "runtime-error";
  if (s.includes("time limit") || s.includes("超时")) return "time-limit-exceeded";
  if (s.includes("memory limit") || s.includes("内存")) return "memory-limit-exceeded";
  if (s.includes("output limit") || s.includes("输出")) return "output-limit-exceeded";
  if (s.includes("wrong") || s.includes("解答错误") || !accepted) return "wrong-answer";
  return "other";
}

export function parseVerdict(raw: unknown, submissionId?: string): Verdict {
  const rawStatus = asString(raw, "status_msg", "statusMsg") ?? "未知状态";
  const accepted =
    rawStatus.trim().toLowerCase() === "accepted" ||
    rawStatus.trim() === "通过" ||
    pick(raw, "correct_answer", "correctAnswer") === true;

  const base = {
    rawStatus,
    passed: asNumber(raw, "total_correct", "totalCorrect"),
    total: asNumber(raw, "total_testcases", "totalTestcases"),
    runtime: asString(raw, "display_runtime", "status_runtime", "statusRuntime"),
    memory: asString(raw, "status_memory", "statusMemory"),
    runtimePercentile: asNumber(raw, "runtime_percentile", "runtimePercentile"),
    memoryPercentile: asNumber(raw, "memory_percentile", "memoryPercentile"),
    submissionId,
    compare: asString(raw, "compare_result", "compareResult"),
    outputs: asStringList(raw, "code_answer", "codeAnswer"),
    expectedOutputs: asStringList(raw, "expected_code_answer", "expectedCodeAnswer"),
    stdoutList: asStringList(raw, "std_output_list", "stdOutputList"),
  };

  if (accepted) {
    return {
      kind: "accepted",
      rawStatus,
      passed: base.passed,
      total: base.total,
      runtime: base.runtime,
      memory: base.memory,
      runtimePercentile: base.runtimePercentile,
      memoryPercentile: base.memoryPercentile,
      submissionId,
      compare: base.compare,
      outputs: base.outputs,
      expectedOutputs: base.expectedOutputs,
      stdoutList: base.stdoutList,
    };
  }

  return {
    kind: "failed",
    failure: failureOf(rawStatus, false),
    rawStatus,
    passed: base.passed,
    total: base.total,
    runtime: base.runtime,
    memory: base.memory,
    runtimePercentile: base.runtimePercentile,
    memoryPercentile: base.memoryPercentile,
    submissionId,
    compare: base.compare,
    outputs: base.outputs,
    expectedOutputs: base.expectedOutputs,
    stdoutList: base.stdoutList,
    compileError: asString(raw, "full_compile_error", "fullCompileError"),
    runtimeError: asString(raw, "full_runtime_error", "fullRuntimeError"),
    lastTestcase: asString(raw, "last_testcase", "lastTestcase"),
    expectedOutput: asString(raw, "expected_output", "expectedOutput"),
    codeOutput: asString(raw, "code_output", "codeOutput"),
    stdOutput: asString(raw, "std_output", "stdOutput"),
  };
}
