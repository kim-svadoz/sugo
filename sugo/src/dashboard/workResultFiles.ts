import { execFile } from "node:child_process";
import { readFile, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { runGit } from "../prRefs.js";
import type { RoadmapWorkResult } from "../work/types.js";

const execFileAsync = promisify(execFile);
const MAX_CONTENT_BYTES = 200_000;
const MAX_DIFF_BYTES = 400_000;
type SnapshotFile = NonNullable<RoadmapWorkResult["files"]>[number];

const SENSITIVE_PATH = /(^|\/)(\.env(?:\.|$)|\.git\/|\.aws\/|\.ssh\/|credentials?(?:\.|$)|secrets?(?:\.|$)|[^/]+\.(?:pem|key|p12|pfx))|(^|\/)node_modules\//i;

export function sanitizeReviewArtifacts(files: SnapshotFile[]): SnapshotFile[] {
  return files.map((file) => {
    const { path, change, content, diff, unavailableReason } = file;
    if (SENSITIVE_PATH.test(path)) return { path, change, unavailableReason: "민감 파일은 Dashboard로 전송하지 않습니다." };
    return { path, change, ...(content ? { content } : {}), ...(diff ? { diff } : {}), ...(unavailableReason ? { unavailableReason } : {}) };
  });
}

function safeProjectFile(projectPath: string, path: string): { absolute: string; relative: string } | null {
  const root = resolve(projectPath);
  const absolute = isAbsolute(path) ? resolve(path) : resolve(root, path);
  const rel = relative(root, absolute);
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  return { absolute, relative: rel.split(sep).join("/") };
}

async function gitOutput(projectPath: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await execFileAsync("git", ["--literal-pathspecs", ...args], { cwd: projectPath, maxBuffer: MAX_DIFF_BYTES });
    return stdout.slice(0, MAX_DIFF_BYTES);
  } catch {
    return "";
  }
}

export interface WorkResultBaseline {
  commit: string;
  preexistingPaths: string[];
}

async function changedPaths(projectPath: string, commit: string): Promise<string[] | null> {
  const [tracked, untracked] = await Promise.all([
    runGit(["diff", "--name-only", "--no-renames", "--relative", "-z", commit, "--", "."], projectPath),
    runGit(["ls-files", "--others", "--exclude-standard", "-z", "--", "."], projectPath),
  ]);
  if (tracked === null || untracked === null) return null;
  return [...tracked.split("\0"), ...untracked.split("\0")].filter(Boolean);
}

export async function captureWorkResultBaseline(projectPath: string): Promise<WorkResultBaseline | undefined> {
  const commit = await runGit(["rev-parse", "--verify", "HEAD"], projectPath);
  if (!commit) return;
  const preexistingPaths = await changedPaths(projectPath, commit);
  if (preexistingPaths) return { commit, preexistingPaths };
}

export async function discoverWorkResultPaths(projectPath: string, reported: string[], baseline?: WorkResultBaseline): Promise<string[]> {
  if (!baseline) return reported;
  const changes = await changedPaths(projectPath, baseline.commit);
  if (!changes) return reported;
  const existing = new Set(baseline.preexistingPaths);
  const paths = reported.map(path => safeProjectFile(projectPath, path)?.relative ?? path);
  return [...new Set([...paths, ...changes.filter(path => !existing.has(path))])].sort();
}

/** 완료 시점의 변경파일을 self-contained WorkResult로 만든다. 대시보드가 원본 repo 없이도 열 수 있다. */
export async function snapshotWorkResultFiles(projectPath: string, paths: string[], startedAt?: string, baseline?: WorkResultBaseline): Promise<SnapshotFile[]> {
  return Promise.all(paths.map(async (path): Promise<SnapshotFile> => {
    const safe = safeProjectFile(projectPath, path);
    if (!safe) return { path, change: "modified" };

    const status = await gitOutput(projectPath, ["status", "--porcelain", "--", safe.relative]);
    const code = status.slice(0, 2);
    let change: SnapshotFile["change"] = code.includes("D") ? "deleted" : code.includes("?") || code.includes("A") ? "added" : "modified";
    let diff = await gitOutput(projectPath, ["diff", "--no-ext-diff", "--no-textconv", "--unified=40", "HEAD", "--", safe.relative]);
    if (baseline && !baseline.preexistingPaths.includes(safe.relative)) {
      const fromBaseline = await gitOutput(projectPath, ["diff", "--no-ext-diff", "--no-textconv", "--no-renames", "--unified=40", baseline.commit, "--", safe.relative]);
      if (fromBaseline) {
        diff = fromBaseline;
        if (diff.includes("\ndeleted file mode ")) change = "deleted";
        if (diff.includes("\nnew file mode ")) change = "added";
      }
    }
    if (!diff && startedAt) {
      const commits = await gitOutput(projectPath, ["rev-list", "--reverse", `--since=${startedAt}`, "HEAD", "--", safe.relative]);
      const first = commits.trim().split("\n").filter(Boolean)[0];
      if (first) diff = await gitOutput(projectPath, ["diff", "--no-ext-diff", "--no-textconv", "--unified=40", `${first}^`, "HEAD", "--", safe.relative]);
    }
    let content: string | undefined;
    if (change !== "deleted") {
      try {
        const resolvedRoot = await realpath(projectPath);
        const resolvedFile = await realpath(safe.absolute);
        if (!safeProjectFile(resolvedRoot, resolvedFile) || resolvedFile !== resolve(resolvedRoot, safe.relative)) {
          return { path: safe.relative, change, unavailableReason: "심볼릭 링크의 내용은 보관하지 않습니다." };
        }
        const raw = await readFile(resolvedFile);
        if (raw.byteLength <= MAX_CONTENT_BYTES && !raw.includes(0)) content = raw.toString("utf8");
      } catch {
        // 파일이 사라졌거나 바이너리면 경로/상태만 보존한다.
      }
    }
    return { path: safe.relative, change, ...(content ? { content } : {}), ...(diff ? { diff } : {}) };
  }));
}

/** review 전 코드 열람용 아티팩트. 민감 경로는 목록만 남기고 본문은 절대 전송하지 않는다. */
export async function snapshotReviewArtifacts(projectPath: string, paths: string[], startedAt?: string, baseline?: WorkResultBaseline): Promise<SnapshotFile[]> {
  const files = await snapshotWorkResultFiles(projectPath, paths, startedAt, baseline);
  return sanitizeReviewArtifacts(files);
}
