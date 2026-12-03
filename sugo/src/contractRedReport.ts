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

export function hasContractAssertionFailure(xml: string, testId: string): boolean {
  const report = xml.replace(/<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->|<system-(out|err)\b[^>]*>[\s\S]*?<\/system-\1>/g, "");
  if (!/^\s*(?:<\?xml[^?]*\?>\s*)?<testsuites?\b/.test(report) || /<!DOCTYPE/i.test(report)) return false;
  for (const test of report.matchAll(/<testcase\b([^>]*?)(?<!\/)>([\s\S]*?)<\/testcase>/g)) {
    const className = attribute(test[1], "classname");
    const name = attribute(test[1], "name");
    if (!className || !name || `${className}#${name}` !== testId || /<(?:error|skipped)\b/.test(test[2])) continue;
    const failure = test[2].match(/<failure\b([^>]*)>/);
    if (failure && ASSERTION_FAILURES.has(attribute(failure[1], "type") ?? "")) return true;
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
