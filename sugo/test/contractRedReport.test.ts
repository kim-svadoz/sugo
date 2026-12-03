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
