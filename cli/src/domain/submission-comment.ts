// Pure transformation: upsert the managed submission-comment header in a solution file.

export type SubmissionCommentInfo = {
  commentPrefix: string;
  status: string;
  submissionLink: string;
  historyLink: string;
  performance?: string;
  when: string;
};

export function commentPrefixForFile(file: string): string {
  const ext = file.split(".").pop()?.toLowerCase() ?? "";
  return ext === "py" || ext === "rb" ? "#" : "//";
}

export function upsertSubmissionComment(source: string, info: SubmissionCommentInfo): string {
  const c = info.commentPrefix;
  const latest = `${c} 最近提交: [${info.status}](${info.submissionLink})${info.performance ? ` ${info.performance}` : ""} - ${info.when}`;
  const history = `${c} 提交记录: ${info.historyLink}`;
  const kept = source.split("\n").filter((line) => {
    const t = line.trimStart();
    return !t.startsWith(`${c} 最近提交:`) && !t.startsWith(`${c} 提交记录:`);
  });
  // Managed block goes at the very top of the file, above existing header comments.
  kept.splice(0, 0, latest, history);
  return kept.join("\n");
}
