import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { executeContractRed } from "../src/contractRedRun.js";
import { describe, expect, it } from "vitest";
import { hasContractAssertionFailure } from "../src/contractRedReport.js";

describe("contract assertion failure", () => {
  const result = (type: string, name = "checksResult") =>
    `<testsuite><testcase classname="demo.Contract" name="${name}"><failure type="${type}">failed</failure></testcase></testsuite>`;
  it("recognizes an assertion failure for the exact executed test", () => {
    expect(hasContractAssertionFailure(result("org.opentest4j.AssertionFailedError"), "demo.Contract#checksResult")).toBe(true);
  });
  it("rejects compilation, environment failures, and other test failures", () => {
    expect(hasContractAssertionFailure("Could not find Java 17", "demo.Contract#checksResult")).toBe(false);
    expect(hasContractAssertionFailure(result("java.lang.IllegalStateException"), "demo.Contract#checksResult")).toBe(false);
    expect(hasContractAssertionFailure(result("java.lang.AssertionError", "anotherTest"), "demo.Contract#checksResult")).toBe(false);
    expect(hasContractAssertionFailure(`<system-out><![CDATA[${result("java.lang.AssertionError")}]]></system-out>`, "demo.Contract#checksResult")).toBe(false);
  });
});

it.skipIf(process.platform === "win32")("지정한 명령이 새 assertion 리포트를 쓴 경우만 인정한다", async () => {
  const root = mkdtempSync(join(tmpdir(), "sugo-contract-red-run-"));
  const originalPath = process.env.PATH;
  const xml = '<testsuite><testcase classname="demo.Contract" name="checksResult"><failure type="java.lang.AssertionError">failed</failure></testcase></testsuite>';
  const report = join(root, "TEST-demo.Contract.xml");
  const runner = join(root, "gradle");
  process.env.PATH = root + delimiter + originalPath;
  try {
    writeFileSync(report, xml);
    writeFileSync(runner, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    expect(await executeContractRed(root, "gradle", report, "demo.Contract#checksResult")).toBeNull();
    writeFileSync(runner, `#!/bin/sh
[ "$*" = "test --tests demo.Contract.checksResult --rerun-tasks" ] || exit 2
printf '%s' '${xml}' > TEST-demo.Contract.xml
exit 1
`, { mode: 0o755 });
    expect(await executeContractRed(root, "gradle", report, "demo.Contract#checksResult")).toEqual({ exitCode: 1 });
  } finally {
    process.env.PATH = originalPath;
    rmSync(root, { recursive: true, force: true });
  }
});
