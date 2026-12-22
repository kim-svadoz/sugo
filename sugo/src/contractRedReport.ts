import { open, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";

const MAX_REPORT_BYTES = 1024 * 1024;
const ASSERTION_FAILURES = new Set([
  "java.lang.AssertionError",
  "junit.framework.AssertionFailedError",
  "org.junit.ComparisonFailure",
  "org.opentest4j.AssertionFailedError",
  "org.opentest4j.MultipleFailuresError",
]);

function attribute(tag: string, key: string): string | undefined {
  return tag.match(new RegExp(`(?:^|\\s)${key}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`))?.slice(1).find(value => value !== undefined);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function escapeXmlText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * Gradle은 JUnit 5 테스트를 `method()`로, @DisplayName이 있으면 표시 이름으로 적는다.
 * 표시 이름만으로는 메서드를 알 수 없으므로 실패 스택에 해당 메서드의 프레임이 있어야 인정한다.
 */
function isReportedTest(name: string, failureText: string, testClass: string, testMethod: string): boolean {
  const method = escapeRegExp(testMethod);
  if (new RegExp(`^${method}(?:\\([^)]*\\)(?:\\[\\d+\\])?)?$`).test(name)) return true;
  return new RegExp(`^\\s*at (?:[^\\s(]*/)?${escapeRegExp(testClass)}\\.${method}\\(`, "m").test(failureText);
}

export function hasContractAssertionFailure(xml: string, testId: string): boolean {
  const [testClass, testMethod, extra] = testId.split("#");
  if (!testClass || !testMethod || extra !== undefined) return false;
  const report = xml
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->/g, (_, cdata?: string) => escapeXmlText(cdata ?? ""))
    .replace(/<system-(out|err)\b[^>]*>[\s\S]*?<\/system-\1>/g, "");
  if (!/^\s*(?:<\?xml[^?]*\?>\s*)?<testsuites?\b/.test(report) || /<!DOCTYPE/i.test(report)) return false;
  for (const test of report.matchAll(/<testcase\b([^>]*?)(?<!\/)>([\s\S]*?)<\/testcase>/g)) {
    const className = attribute(test[1], "classname");
    const name = attribute(test[1], "name");
    if (className !== testClass || !name || /<(?:error|skipped)\b/.test(test[2])) continue;
    const failure = test[2].match(/<failure\b([^>]*)>([^<]*)/);
    if (failure && ASSERTION_FAILURES.has(attribute(failure[1], "type") ?? "")
      && isReportedTest(name, failure[2], testClass, testMethod)) return true;
  }
  return false;
}

export async function readContractAssertionFailure(projectPath: string, reportPath: string, testId: string, since: string): Promise<boolean> {
  try {
    const root = await realpath(projectPath);
    const file = await realpath(resolve(root, reportPath));
    const path = relative(root, file);
    if (isAbsolute(path) || path === ".." || path.startsWith(`..${sep}`) || !path.endsWith(".xml")) return false;
    const handle = await open(file, "r");
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > MAX_REPORT_BYTES || stat.mtimeMs < Date.parse(since)) return false;
      const buffer = Buffer.alloc(MAX_REPORT_BYTES + 1);
      const { bytesRead } = await handle.read(buffer);
      return bytesRead <= MAX_REPORT_BYTES && hasContractAssertionFailure(buffer.toString("utf8", 0, bytesRead), testId);
    } finally { await handle.close(); }
  } catch {
    return false;
  }
}
