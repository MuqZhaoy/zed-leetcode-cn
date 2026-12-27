// Merge LeetCode task labels into an existing Zed tasks.json without removing user tasks.
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";

const [srcPath, dstPath] = process.argv.slice(2);
if (!srcPath || !dstPath) {
  console.error("usage: merge-tasks.ts <ours.json> <zed-tasks.json>");
  process.exit(2);
}

const oursRaw: unknown = JSON.parse(readFileSync(srcPath, "utf8"));
if (!Array.isArray(oursRaw)) {
  console.error(`Invalid task list: ${srcPath}`);
  process.exit(1);
}
const ours: unknown[] = oursRaw;

if (!existsSync(dstPath)) {
  writeFileSync(dstPath, JSON.stringify(ours, null, 2) + "\n");
  console.log(`Installed ${ours.length} LeetCode tasks -> ${dstPath}`);
  process.exit(0);
}

const raw = readFileSync(dstPath, "utf8");
let existingRaw: unknown;
try {
  existingRaw = JSON.parse(raw);
} catch {
  existingRaw = undefined;
}

if (!Array.isArray(existingRaw)) {
  // Existing file is not a JSON array: keep it untouched, write ours beside it.
  const sidecar = `${dstPath}.leetcode-cn`;
  writeFileSync(sidecar, JSON.stringify(ours, null, 2) + "\n");
  console.error(`Warning: ${dstPath} is not a valid Zed tasks array; left unchanged.`);
  console.error(`LeetCode tasks written to ${sidecar}; merge them manually.`);
  process.exit(0);
}

const existing: unknown[] = existingRaw;
const labelOf = (t: unknown): string | undefined => {
  if (!t || typeof t !== "object" || !("label" in t)) return undefined;
  return typeof t.label === "string" ? t.label : undefined;
};

const existingLabels = new Set<string>();
for (const task of existing) {
  const label = labelOf(task);
  if (label !== undefined) existingLabels.add(label);
}
const added: string[] = [];
for (const task of ours) {
  const label = labelOf(task);
  if (!label || existingLabels.has(label)) continue;
  existing.push(task);
  existingLabels.add(label);
  added.push(label);
}

if (added.length === 0) {
  console.log(`LeetCode tasks already present in ${dstPath}; nothing changed.`);
  process.exit(0);
}

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const backup = `${dstPath}.bak.${stamp}`;
copyFileSync(dstPath, backup);
writeFileSync(dstPath, JSON.stringify(existing, null, 2) + "\n");
console.log(`Added ${added.length} LeetCode tasks -> ${dstPath} (backup: ${backup})`);
console.log(`Existing tasks preserved (${existing.length - added.length}).`);
