import { execFile } from "node:child_process";
import { access, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { readContractAssertionFailure } from "./contractRedReport.js";

const execute = promisify(execFile);

export type ContractRunner = "gradle" | "maven";

export async function executeContractRed(projectPath: string, runner: ContractRunner, reportPath: string, testId: string) {
  const [testClass, testName, extra] = testId.split("#");
  if (extra !== undefined || !/^[\w.$]+$/.test(testClass) || !testName || !/^[\w$]+$/.test(testName)) return null;
  const gradle = runner === "gradle";
  const wrapper = gradle ? "gradle/wrapper/gradle-wrapper.jar" : ".mvn/wrapper/maven-wrapper.jar";
  const wrapperExists = await access(join(projectPath, wrapper)).then(() => true, () => false);
  const executable = wrapperExists ? "java" : gradle ? "gradle" : "mvn";
  const launcher = wrapperExists
    ? gradle
      ? ["-classpath", wrapper, "org.gradle.wrapper.GradleWrapperMain"]
      : ["-Dmaven.multiModuleProjectDirectory=" + projectPath, "-classpath", wrapper, "org.apache.maven.wrapper.MavenWrapperMain"]
    : [];
  const selection = gradle
    ? ["test", "--tests", `${testClass}.${testName}`, "--rerun-tasks"]
    : ["test", `-Dtest=${testClass}#${testName}`];
  const report = resolve(projectPath, reportPath);
  const oldReport = await stat(report).catch(() => null);
  const startedAt = new Date().toISOString();
  let exitCode: number;
  try {
    await execute(executable, [...launcher, ...selection], { cwd: projectPath, timeout: 120_000, maxBuffer: 4 * 1024 * 1024 });
    return null;
  } catch (error) {
    const failure = error as { code?: unknown; killed?: boolean };
    if (failure.killed || typeof failure.code !== "number" || failure.code === 0) return null;
    exitCode = failure.code;
  }

  const newReport = await stat(report).catch(() => null);
  if (!newReport || newReport.mtimeMs === oldReport?.mtimeMs) return null;
  return await readContractAssertionFailure(projectPath, reportPath, testId, startedAt) ? { exitCode } : null;
}
