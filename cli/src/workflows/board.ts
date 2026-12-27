// Board workflow: fetch official progress + local progress and format.
import { fetchUserQuestionProgress, fetchUserStatus } from "../adapters/leetcode-cn";
import { progressFile } from "../adapters/config-paths";
import { readProgress } from "../adapters/progress-store";
import type { ProgressFile, UserQuestionProgress } from "../domain/model";
import { formatBoard } from "../format";

export type OnlineBoard = { username: string; userSlug: string; progress: UserQuestionProgress };

export async function renderBoard(): Promise<{
  text: string;
  online: OnlineBoard | null;
  progress: ProgressFile;
}> {
  const read = readProgress();
  let online: OnlineBoard | null = null;
  let onlineError: string | undefined;
  try {
    const status = await fetchUserStatus();
    if (status.isSignedIn && status.userSlug) {
      const progress = await fetchUserQuestionProgress(status.userSlug);
      online = { username: status.username ?? status.userSlug, userSlug: status.userSlug, progress };
    } else {
      onlineError = "未登录";
    }
  } catch (err: unknown) {
    onlineError = err instanceof Error ? err.message : String(err);
  }
  let text = formatBoard(online, read.progress, onlineError);
  if (read.corruptRaw !== undefined) {
    text += `\n\n警告: ${progressFile()} 无法解析；下次 zl submit 会先备份原文件再重建，请勿直接删除原文件。`;
  }
  return { text, online, progress: read.progress };
}
