import assert from "node:assert/strict";
import { chromium } from "playwright";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { E2E_UI_URL } from "../port-contract.mjs";

const browser = await chromium.launch({ executablePath: process.env.SUGO_E2E_CHROMIUM_PATH });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1, permissions: ["clipboard-read", "clipboard-write"] });
const page = await context.newPage();
page.on("console", message => { if (message.type() === "error") console.error(message.text()); });
page.on("pageerror", error => console.error("PAGEERROR", error.message));
const blocker = {
  schemaVersion: 1,
  kind: "review_confirmation",
  sessionId: "plan-review-demo",
  stage: "REVIEW_RUNNING",
  resumeAction: "review_done",
  summary: "할 일 목록 정렬과 빈 목록 처리를 수정했습니다.",
  question: "이 작업 결과로 review_done을 진행할까요?",
  context: [],
  options: [
    { id: "approve", label: "확인, 진행", impact: "review_done을 완료하고 docs 단계로 진행합니다." },
    { id: "revise", label: "수정 필요", impact: "수정할 내용을 기록하고 code 단계로 돌아갑니다." },
  ],
  blockedNextStep: "review_done 확인 후 docs 단계 진행",
  createdAt: new Date().toISOString(),
  autoResumeUntil: new Date(Date.now() + 600_000).toISOString(),
  reviewPacket: {
    report: { schemaVersion: 1, kind: "patch", patchVersion: 1, completionGrade: "verified", summary: "빈 목록 처리와 정렬 조건을 개선했습니다.", changedFiles: ["src/todo.ts"], requirements: [{ id: "빈 목록을 처리한다", covered: true }], designDecisions: [], knownLimitations: [], verification: { test: { command: "npm test", total: 37, passed: 37, failed: 0, state: "pass" }, runtimeVerified: true, wiringVerified: true, validationVerdict: "pass" } },
    files: [{ path: "src/todo.ts", change: "modified" }],
    summary: "할 일 목록 정렬과 빈 목록 처리를 수정했습니다.",
    changes: ["사용자 ID와 완료 여부 조건을 함께 적용했습니다.", "조회 결과는 최대 30개로 제한했습니다."],
    tests: ["TodoServiceTest 37/37 통과", "기존 check 실패 1건은 별도 표시"],
    designDecisions: ["빈 목록은 캐시하지 않습니다.", "공통 코드는 함수 3줄만 추가했습니다."],
    knownLimitations: ["메일 발송은 실제로 실행하지 않았습니다."],
  },
};
const spec = {
  id: "spec-review-demo",
  workspace_name: "orders",
  title: "할 일 목록 작업 결과",
  status: "in_progress",
  due_date: "2026-10-16",
  project_path: "/workspace/orders-api",
  spec_path: "/workspace/spec.md",
  has_run: true,
  task_count: 1,
  done_task_count: 0,
  active_task_count: 0,
  blocked_task_count: 1,
  stale_task_count: 0,
  unverified_task_count: 0,
  focus_task_id: "task-review-demo",
  focus_task_title: "할 일 목록 구현",
  focus_task_status: "blocked",
  focus_task_note: blocker.question,
  focus_task_updated_at: new Date().toISOString(),
  focus_task_blocker_decision: null,
  focus_task_human_blocker: blocker,
};

await page.addInitScript(() => {
  localStorage.setItem("sugo_auth", JSON.stringify({ user: { id: "shotuser" }, accessToken: "fake.jwt.token", refreshToken: null, expiresAt: Date.now() + 3600000 }));
});
await page.route("**/health", (route) => route.fulfill({ json: { status: "ok", version: "0.15.0" } }));
await page.route(url => url.pathname.startsWith("/api/"), (route) => {
  const url = route.request().url();
  if (url.includes("/api/sync/plugin-version")) return route.fulfill({ json: { version: "0.26.0" } });
  if (url.includes("/roadmap/blocker-decision") && route.request().method() === "POST") {
    const decision = { response: route.request().postDataJSON().response, answered_by: "shotuser", answered_at: new Date().toISOString() };
    spec.focus_task_blocker_decision = decision;
    return route.fulfill({ json: { ok: true, decision } });
  }
  if (url.includes("/api/workspaces/schedule")) return route.fulfill({ json: { specs: [spec] } });
  if (url.includes("/api/schedule/commitments")) return route.fulfill({ json: { commitments: [] } });
  if (url.includes("/api/schedule/specs/archive")) return route.fulfill({ json: { specs: [] } });
  if (url.includes("/spec-attachments")) return route.fulfill({ json: { ok: true, locked: true, attachments: [] } });
  if (url.includes("/spec-references")) return route.fulfill({ json: { ok: true, locked: true, links: [] } });
  if (url.includes("/api/schedule/memos")) return route.fulfill({ json: { memos: [] } });
  if (url.includes("/api/workspaces")) return route.fulfill({ json: { workspaces: [{ name: "orders", projects: [] }] } });
  return route.fulfill({ json: {} });
});

await page.clock.install();
await page.goto(`${E2E_UI_URL}/schedule?reviewWorkspace=orders&reviewSpec=spec-review-demo`, { waitUntil: "domcontentloaded" });
const panel = page.locator("#review-confirmation-panel");
try {
  await panel.getByRole("timer").waitFor({ timeout: 5000 });
} catch (error) {
  console.error(page.url(), (await page.locator("body").innerText()).slice(0, 1800));
  await browser.close();
  throw error;
}
await panel.getByText("보고서를 확인했습니다").click();
await panel.getByText("변경 파일을 확인했습니다").click();
await panel.getByRole("checkbox", { name: "요청 사항 없음" }).click();
assert.equal(await panel.getByRole("button", { name: "승인하고 계속하기" }).isEnabled(), true);
const activeShot = join(tmpdir(), "sugo-review-confirmation-active.png");
await page.screenshot({ path: activeShot });
console.log(activeShot);

await panel.getByRole("button", { name: "승인하고 계속하기" }).click();
await panel.getByRole("button", { name: "재개 프롬프트 복사" }).waitFor();
assert.equal(await panel.getByRole("timer").count(), 0);
assert.equal(await panel.getByText("사용자 승인 필요").count(), 0);
assert.equal(await panel.getByRole("button", { name: "승인 저장됨" }).isDisabled(), true);
const approvedShot = join(tmpdir(), "sugo-review-confirmation-approved.png");
await page.screenshot({ path: approvedShot });
console.log(approvedShot);
spec.focus_task_blocker_decision = null;
await page.reload({ waitUntil: "domcontentloaded" });
await panel.getByRole("timer").waitFor();
await panel.getByText("보고서를 확인했습니다").click();
await panel.getByText("변경 파일을 확인했습니다").click();
await panel.getByRole("checkbox", { name: "요청 사항 없음" }).click();

await page.clock.fastForward(600_000);
await panel.getByRole("button", { name: "승인 저장" }).waitFor();
assert.equal(await panel.getByRole("timer").count(), 0);
await panel.getByRole("checkbox", { name: "요청 사항 없음" }).click();
await panel.getByRole("textbox", { name: "수정 요청 내용" }).fill("빈 목록 문구를 다시 확인해 주세요.");
await panel.getByRole("button", { name: "수정 요청 저장" }).click();
await panel.getByRole("button", { name: "재개 프롬프트 복사" }).click();
await panel.getByText("복사했습니다.", { exact: false }).waitFor();
const prompt = await page.evaluate(() => navigator.clipboard.readText());
assert.match(prompt, /빈 목록 문구를 다시 확인해 주세요/);
assert.match(prompt, /resume_with_decision/);
assert.match(prompt, /응답의 resumeAction/);
const expiredShot = join(tmpdir(), "sugo-review-confirmation-expired.png");
await page.screenshot({ path: expiredShot });
console.log(expiredShot);
spec.status = "done";
spec.focus_task_status = "done";
spec.focus_task_human_blocker = null;
await page.reload({ waitUntil: "domcontentloaded" });
const newRun = page.getByRole("button", { name: "새 Run 명령 복사" });
await newRun.click();
assert.match(await page.evaluate(() => navigator.clipboard.readText()), /--spec-draft "spec-review-demo"/);
await page.getByRole("region", { name: "후속 개발" }).screenshot({ path: join(tmpdir(), "sugo-existing-spec-run.png") });
await browser.close();
