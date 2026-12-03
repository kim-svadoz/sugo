import { createHash } from "node:crypto";
import { lstat, readFile, readlink, realpath } from "node:fs/promises";
import { relative, resolve, isAbsolute } from "node:path";
import { runGit } from "./prRefs.js";
export interface SourceRevision { projectPath: string; commit?: string; recordedAt: string; state: "committed" | "pending"; files: { path: string; hash: string }[]; }
export async function collectSourceRevision(projectPath: string, changedFiles: string[], startedAt: string, baselineCommit?: string): Promise<SourceRevision | undefined> {
  const paths = [...new Set(changedFiles.map(f => relative(projectPath, resolve(projectPath, f)).replace(/\\/g, "/")))].sort();
  if (!paths.length || paths.some(p => !p || p.startsWith("../") || isAbsolute(p))) return undefined;
  const head = await runGit(["rev-parse", "HEAD"], projectPath);
  if (!head || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(head)) return undefined;
  const root = await realpath(projectPath);
  const files = [];
  for (const path of paths) {
    try {
      const absolute = resolve(root, path);
      const stat = await lstat(absolute);
      if (await realpath(resolve(absolute, "..")) !== resolve(absolute, "..")) return undefined;
      if (!stat.isSymbolicLink() && !stat.isFile()) return undefined;
      const bytes = stat.isSymbolicLink() ? await readlink(absolute, { encoding: "buffer" }) : await readFile(absolute);
      files.push({ path, hash: createHash("sha256").update(bytes).digest("hex") });
    }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") return undefined; files.push({ path, hash: "deleted" }); }
  }
  const status = await runGit(["--literal-pathspecs", "status", "--porcelain", "--", ...paths], projectPath);
  const time = await runGit(["--literal-pathspecs", "log", "-1", "--format=%ct", "--", ...paths], projectPath);
  let committed = status === "" && Number(time) >= Math.floor(Date.parse(startedAt) / 1000);
  if (baselineCommit && committed) {
    const [ancestor, changed] = await Promise.all([
      runGit(["merge-base", "--is-ancestor", baselineCommit, head], projectPath),
      runGit(["--literal-pathspecs", "diff", "--name-only", "--no-renames", "--relative", "-z", baselineCommit, head, "--", ...paths], projectPath),
    ]);
    const committedPaths = new Set(changed?.split("\0") ?? []);
    committed = ancestor === "" && paths.every(path => committedPaths.has(path));
  }
  return { projectPath, commit: committed ? head : undefined, recordedAt: new Date().toISOString(), state: committed ? "committed" : "pending", files };
}
