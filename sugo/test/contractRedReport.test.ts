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

  const frame = (method: string, prefix = "") =>
    `java.lang.AssertionError: expected:&lt;LIVE&gt; but was:&lt;&gt;\n\tat org.junit.Assert.fail(Assert.java:89)\n\tat ${prefix}${method}(Contract.java:87)\n`;
  const jupiter = (name: string, body: string, type = "java.lang.AssertionError", className = "demo.Contract") =>
    `<?xml version="1.0" encoding="UTF-8"?>\n<testsuite><testcase name="${name}" classname="${className}" time="0.8"><failure message="x" type="${type}">${body}</failure></testcase></testsuite>`;

  it.each(["checksResult()", "checksResult(String, int)", "checksResult(String)[1]"])("Gradle JUnit 5의 메서드 표기 %s를 인정한다", name => {
    expect(hasContractAssertionFailure(jupiter(name, "failed"), "demo.Contract#checksResult")).toBe(true);
  });
  it.each(["", "app//"])("@DisplayName 테스트는 실패 스택의 메서드로 확인한다 (프레임 접두사 '%s')", prefix => {
    expect(hasContractAssertionFailure(jupiter("AC-1: LIVE를 내린다", frame("demo.Contract.checksResult", prefix)), "demo.Contract#checksResult")).toBe(true);
  });
  it("CDATA로 감싼 실패 스택도 확인한다", () => {
    expect(hasContractAssertionFailure(jupiter("AC-1", `<![CDATA[${frame("demo.Contract.checksResult")}]]>`), "demo.Contract#checksResult")).toBe(true);
  });
  it("중첩 클래스의 메서드를 확인한다", () => {
    expect(hasContractAssertionFailure(jupiter("AC-1", frame("demo.Contract$Inner.checksResult"), undefined, "demo.Contract$Inner"), "demo.Contract$Inner#checksResult")).toBe(true);
  });
  it("표시 이름이 달라도 다른 메서드, 다른 클래스, assertion이 아닌 실패는 거부한다", () => {
    const own = frame("demo.Contract.checksResult");
    for (const xml of [
      jupiter("AC-1", "failed"),
      jupiter("AC-1", frame("demo.Contract.checksResultTwice")),
      jupiter("AC-1", frame("other.demo.Contract.checksResult")),
      jupiter("AC-1", frame("demoXContract.checksResult")),
      jupiter("checksResultTwice()", "failed"),
      jupiter("AC-1", own, "java.lang.IllegalStateException"),
      jupiter("AC-1", own, undefined, "demo.Another"),
    ]) expect(hasContractAssertionFailure(xml, "demo.Contract#checksResult")).toBe(false);
  });
  it("로그와 CDATA 안에 적힌 가짜 testcase는 거부한다", () => {
    const fake = jupiter("checksResult()", "failed").replace(/^.*\n<testsuite>|<\/testsuite>$/g, "");
    expect(hasContractAssertionFailure(`<testsuite><system-out><![CDATA[</system-out>${fake}]]></system-out></testsuite>`, "demo.Contract#checksResult")).toBe(false);
    expect(hasContractAssertionFailure(jupiter("AC-1", `<![CDATA[${fake}]]>`, "java.lang.IllegalStateException"), "demo.Contract#checksResult")).toBe(false);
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
