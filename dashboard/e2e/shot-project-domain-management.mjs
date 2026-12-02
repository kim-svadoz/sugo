import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { E2E_UI_URL } from "../port-contract.mjs";

const browser = await chromium.launch({ executablePath: process.env.SUGO_E2E_CHROMIUM_PATH });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.on("pageerror", error => console.error(error.message));
  const project = { workspace_name: "orders", project_path: "/workspace/orders-api", configured: false, selections: [], integration_gate_enforced: false };
  const emptyDomain = { name: "old-orders", projects: [], projectCount: 0, taskCounts: { pending: 0, in_progress: 0, done: 0, archived: 0 } };
  let domains = [emptyDomain, { ...emptyDomain, name: "orders", projects: [{ project_path: project.project_path, aws_deployments: [], local_git: { branch: "main", headCommit: null, baseCommit: null, dirty: false } }], projectCount: 1 }];
  await page.addInitScript(() => {
    localStorage.setItem("sugo_auth", JSON.stringify({ user: { id: "shotuser" }, accessToken: "fake.jwt.token", expiresAt: Date.now() + 3600000 }));
  });
  await page.route(url => url.pathname.startsWith("/api/"), async route => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/git-connections") return route.fulfill({ json: { providers: [], connections: [] } });
    if (pathname === "/api/integration-features") return route.fulfill({ json: { aws: true, pr: true, apm: true, planningDocs: true } });
    if (pathname === "/api/harness-feature") return route.fulfill({ json: { enabled: true, projectCount: 1 } });
    if (pathname === "/api/weekly/reports/settings/current") return route.fulfill({ json: { enabled: true, weekday: 5, hour: 17, minute: 0, model: "default", extraRepositories: [], tokenConfigured: false } });
    if (pathname === "/api/tokens") return route.fulfill({ json: { tokens: [] } });
    if (pathname === "/api/project-integrations/update") {
      assert.deepEqual(route.request().postDataJSON(), { projectPath: project.project_path, workspace: "orders" });
      project.integration_gate_enforced = true;
      return route.fulfill({ json: { projectName: "orders-api", warnings: [] } });
    }
    if (pathname === "/api/project-integrations") return route.fulfill({ json: { projects: [project], candidates: [] } });
    if (pathname === "/api/workspaces/old-orders" && route.request().method() === "DELETE") {
      domains = domains.filter(domain => domain !== emptyDomain);
      return route.fulfill({ json: { ok: true } });
    }
    if (pathname === "/api/workspaces") return route.fulfill({ json: { workspaces: domains } });
    if (pathname === "/api/workspaces/schedule") return route.fulfill({ json: { specs: [] } });
    return route.fulfill({ json: {} });
  });
  await page.goto(`${E2E_UI_URL}/settings`);
  await page.getByRole("button", { name: "프로젝트 관리", exact: true }).click();
  await page.getByText(project.project_path, { exact: true }).waitFor();
  const updateButton = page.getByRole("button", { name: "Sugo 설정 갱신" });
  assert.equal(await updateButton.count(), 0);
  await page.getByRole("button", { name: "orders-api 경로 수정" }).click();
  await page.getByRole("textbox", { name: "새 프로젝트 경로" }).waitFor();
  await page.getByRole("button", { name: "취소", exact: true }).click();
  await page.getByRole("button", { name: "등록 제거", exact: true }).click();
  await page.getByText("orders-api를 Sugo에서 뺍니다.", { exact: true }).waitFor();
  await page.getByRole("button", { name: "취소", exact: true }).click();
  await page.getByRole("button", { name: "orders-api 관리" }).click();
  await updateButton.click();
  await page.getByRole("status").filter({ hasText: "orders-api의 Sugo 설정과 규칙을 업데이트했습니다." }).waitFor();
  const coverage = page.getByRole("switch", { name: "REQ 커버리지", checked: true });
  const switchHeight = control => control.evaluate(element => Math.round(Number.parseFloat(getComputedStyle(element).height)));
  assert.equal(await switchHeight(coverage), 16);
  await page.locator("#integration-project-manage").screenshot({ path: join(tmpdir(), "sugo-project-update.png") });

  await page.goto(`${E2E_UI_URL}/preferences?tab=harness`);
  const harness = page.getByRole("switch", { name: "프로젝트 하네스 사용", checked: true });
  assert.equal(await switchHeight(harness), 16);
  await page.screenshot({ path: join(tmpdir(), "sugo-harness-switch.png") });

  await page.goto(`${E2E_UI_URL}/preferences?tab=weekly`);
  const weekly = page.getByRole("switch", { name: "자동 주간 정리 사용", checked: true });
  assert.equal(await switchHeight(weekly), 16);
  await page.screenshot({ path: join(tmpdir(), "sugo-weekly-switch.png") });

  await page.goto(`${E2E_UI_URL}/sessions?workspace=old-orders`);
  const deleteButton = page.getByRole("button", { name: "도메인 삭제" });
  await deleteButton.waitFor();
  await page.screenshot({ path: join(tmpdir(), "sugo-empty-domain-delete.png") });
  page.once("dialog", dialog => dialog.accept());
  await deleteButton.click();
  await page.getByText("old-orders", { exact: true }).waitFor({ state: "hidden" });
  await page.goto(`${E2E_UI_URL}/sessions?workspace=orders`);
  await page.getByRole("region", { name: "orders 상태" }).waitFor();
  assert.equal(await deleteButton.count(), 0);
} finally {
  await browser.close();
}
