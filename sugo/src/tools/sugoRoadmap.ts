import { z } from "zod";
import {
  addRoadmapNode,
  backfillRoadmapTask,
  getReadySet,
  getRoadmapNode,
  groupRoadmapNodes,
  linkRoadmapNodes,
  listRoadmapNodes,
  markRequirementDone,
  pullRoadmapOrdering,
  removeRoadmapNode,
  unlinkRoadmapNodes,
  updateRoadmapNodeStatus,
  blockRoadmapNodeForHuman,
  resumeRoadmapNodeWithDecision,
  updateRoadmapNodeRuntimeAssessment,
} from "../work/roadmap.js";
import { ROADMAP_LEVELS, ROADMAP_NODE_STATUSES } from "../work/types.js";
import { fetchBlockerDecision, updateScheduleSpecField } from "../dashboard/fetch.js";
import { controlConsole } from "../lifecycle/consoleOnDemand.js";
import { loadSession, saveSession, sessionExists } from "../session.js";
import { assessSession } from "../ontology/sessionAssessment.js";
import { buildReviewConfirmationBlocker, isReviewApproval, reviewDecisionResumeAction } from "../reviewConfirmation.js";
import { discoverWorkResultPaths, snapshotReviewArtifacts } from "../dashboard/workResultFiles.js";
import { activityTaskDetails, emitActivity, reviewConfirmationActivity } from "../dashboard/activity.js";
import { syncReviewArtifacts } from "../dashboard/sync.js";
import { buildWorkResultReport } from "../workResultReport.js";
import { computeCompletionGrade } from "../labelGuard.js";

export const sugoRoadmapInputSchema = {
  action: z.enum([
    "add",
    "remove",
    "status",
    "link",
    "unlink",
    "group",
    "backfill",
    "list",
    "ready",
    "get",
    "mark_req",
    "pull_ordering",
    "block_for_human",
    "request_review_confirmation",
    "wait_for_decision",
    "resume_with_decision",
    "set_project",
    "set_work_branch",
    "set_due_date",
  ]),
  workspace: z.string().describe("워크스페이스 이름"),
  id: z.string().optional().describe("add/remove/status/get/mark_req action에 필요. add의 새 노드 id 또는 대상 노드 id"),
  title: z.string().optional().describe("add/group/backfill action에 필요"),
  level: z.enum(ROADMAP_LEVELS).optional().describe("add action에 필요"),
  dependsOn: z.array(z.string()).optional().describe("add action에서 초기 의존관계(빈 배열 기본)"),
  parent: z.string().optional(),
  ref: z.string().optional(),
  specPath: z.string().optional(),
  note: z.string().optional(),
  status: z.enum(ROADMAP_NODE_STATUSES).optional().describe("status/mark_req action에 필요(mark_req는 항상 done)"),
  resultSummary: z.string().optional().describe("status/mark_req action에서 result.summary로 기록"),
  logId: z.string().optional().describe("status/mark_req action에서 result.logId로 기록"),
  fromId: z.string().optional().describe("link/unlink action에 필요"),
  toId: z.string().optional().describe("link/unlink action에 필요 — fromId가 toId에 의존하게 된다"),
  taskIds: z.array(z.string()).optional().describe("group action에 필요 — 이 workstream 아래로 묶을 task id들"),
  filterLevel: z.enum(ROADMAP_LEVELS).optional().describe("list action의 선택적 필터"),
  filterParent: z.string().optional().describe("list action의 선택적 필터"),
  summary: z.boolean().optional().describe("list action: 큰 파일 내용과 계보를 생략한 경량 응답"),
  projectPath: z.string().nullable().optional().describe("set_project: Schedule SPEC에 연결할 프로젝트 절대경로(null이면 해제)"),
  workBranch: z.string().nullable().optional().describe("set_work_branch: Schedule SPEC 작업 브랜치(null이면 해제)"),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional().describe("set_due_date: Schedule SPEC 목표일(null이면 해제)"),
  sessionId: z.string().optional().describe("block_for_human/wait_for_decision/resume_with_decision: 원래 sugo_plan 세션 ID"),
  waitTimeoutMs: z.number().int().min(10).max(120_000).optional().describe("wait_for_decision: 한 번의 대기 시간(기본 25초)"),
  pollIntervalMs: z.number().int().min(10).max(5_000).optional().describe("wait_for_decision: Dashboard 결정 확인 간격(기본 2초)"),
  stage: z.string().optional().describe("block_for_human: 멈춘 파이프라인 상태"),
  resumeAction: z.string().optional().describe("block_for_human: 결정 반영 뒤 다시 시도할 sugo_plan action"),
  blockerSummary: z.string().optional().describe("block_for_human: 무엇을 하다가 멈췄는지 한 문장"),
  question: z.string().optional().describe("block_for_human: 사람이 답해야 할 정확한 질문"),
  context: z.array(z.string()).optional().describe("block_for_human: 판단에 필요한 사실 목록"),
  options: z.array(z.object({ id: z.string(), label: z.string(), impact: z.string() })).optional().describe("block_for_human: 선택지와 각 영향"),
  blockedNextStep: z.string().optional().describe("block_for_human: 결정 전에는 진행할 수 없는 다음 단계"),
  reviewPacket: z.object({
    summary: z.string().min(1),
    changes: z.array(z.string()),
    tests: z.array(z.string()),
    designDecisions: z.array(z.string()),
    knownLimitations: z.array(z.string()),
  }).optional().describe("request_review_confirmation: Dashboard에 표시할 검토 요약"),
};

const SugoRoadmapArgs = z.object(sugoRoadmapInputSchema);

type ToolResult = { isError?: boolean; content: Array<{ type: "text"; text: string }> };

export async function handleSugoRoadmap(rawArgs: unknown): Promise<ToolResult> {
  const args = SugoRoadmapArgs.parse(rawArgs);

  switch (args.action) {
    case "add": {
      if (!args.id || !args.title || !args.level) {
        return errorResult("ADD_FIELDS_REQUIRED", "add action에는 id/title/level이 필요합니다.");
      }
      const result = await addRoadmapNode(args.workspace, {
        id: args.id,
        title: args.title,
        level: args.level,
        status: "pending",
        dependsOn: args.dependsOn ?? [],
        parent: args.parent,
        ref: args.ref,
        specPath: args.specPath,
        note: args.note,
      });
      if (!result.ok) return errorResult(result.error!, result.message!);
      return ok({ node: await getRoadmapNode(args.workspace, args.id) });
    }
    case "remove": {
      if (!args.id) return errorResult("ID_REQUIRED", "remove action에는 id가 필요합니다.");
      const result = await removeRoadmapNode(args.workspace, args.id);
      if (!result.ok) return errorResult(result.error!, result.message!);
      return ok({});
    }
    case "status": {
      if (!args.id || !args.status) return errorResult("ID_AND_STATUS_REQUIRED", "status action에는 id와 status가 필요합니다.");
      const result = await updateRoadmapNodeStatus(args.workspace, args.id, args.status, resultFrom(args));
      if (!result.ok) return errorResult(result.error!, result.message!);
      return ok({ node: await getRoadmapNode(args.workspace, args.id) });
    }
    case "link": {
      if (!args.fromId || !args.toId) return errorResult("FROM_TO_REQUIRED", "link action에는 fromId와 toId가 필요합니다.");
      const result = await linkRoadmapNodes(args.workspace, args.fromId, args.toId);
      if (!result.ok) return errorResult(result.error!, result.message!);
      return ok({});
    }
    case "unlink": {
      if (!args.fromId || !args.toId) return errorResult("FROM_TO_REQUIRED", "unlink action에는 fromId와 toId가 필요합니다.");
      const result = await unlinkRoadmapNodes(args.workspace, args.fromId, args.toId);
      if (!result.ok) return errorResult(result.error!, result.message!);
      return ok({});
    }
    case "group": {
      if (!args.id || !args.title || !args.taskIds) {
        return errorResult("GROUP_FIELDS_REQUIRED", "group action에는 id(workstream id)/title/taskIds가 필요합니다.");
      }
      await groupRoadmapNodes(args.workspace, args.id, args.title, args.taskIds);
      return ok({});
    }
    case "backfill": {
      if (!args.id || !args.title) return errorResult("BACKFILL_FIELDS_REQUIRED", "backfill action에는 id(taskId)/title이 필요합니다.");
      await backfillRoadmapTask(args.workspace, args.id, args.title);
      return ok({ node: await getRoadmapNode(args.workspace, args.id) });
    }
    case "list": {
      const nodes = await listRoadmapNodes(args.workspace, { level: args.filterLevel, parent: args.filterParent });
      return ok({ nodes: args.summary ? nodes.map(toRoadmapSummary) : nodes });
    }
    case "ready": {
      const ready = await getReadySet(args.workspace);
      return ok({ ready });
    }
    case "pull_ordering": {
      const pulled = await pullRoadmapOrdering(args.workspace);
      return ok({ pulled });
    }
    case "set_project":
    case "set_work_branch":
    case "set_due_date": {
      if (!args.id) return errorResult("ID_REQUIRED", `${args.action} action에는 id가 필요합니다.`);
      const node = await getRoadmapNode(args.workspace, args.id);
      if (!node || node.level !== "spec") return errorResult("SPEC_NODE_REQUIRED", "Schedule 메타데이터는 spec 노드에만 설정할 수 있습니다.");
      const config = {
        set_project: { field: "project" as const, key: "projectPath", value: args.projectPath },
        set_work_branch: { field: "work-branch" as const, key: "workBranch", value: args.workBranch },
        set_due_date: { field: "due-date" as const, key: "dueDate", value: args.dueDate },
      }[args.action];
      if (config.value === undefined) return errorResult("VALUE_REQUIRED", `${args.action} action에는 ${config.key}가 필요합니다.`);
      const updated = await updateScheduleSpecField(args.workspace, config.field, { nodeId: args.id, [config.key]: config.value });
      if (!updated) return errorResult("DASHBOARD_UPDATE_FAILED", "Schedule 연결 정보를 저장하지 못했습니다. Console 연결과 API 토큰을 확인하세요.");
      return ok({ nodeId: args.id, [config.key]: config.value });
    }
    case "block_for_human": {
      if (!args.id || !args.sessionId || !args.stage || !args.resumeAction || !args.blockerSummary || !args.question || !args.blockedNextStep) {
        return errorResult("HUMAN_BLOCKER_FIELDS_REQUIRED", "사람 차단에는 id/sessionId/stage/resumeAction/blockerSummary/question/blockedNextStep이 필요합니다.");
      }
      if (!(await sessionExists(args.sessionId))) return errorResult("SESSION_NOT_FOUND", `세션을 찾을 수 없습니다: ${args.sessionId}`);
      const session = await loadSession(args.sessionId);
      if (session.data.linkedWorkspace !== args.workspace || session.data.linkedTaskId !== args.id) {
        return errorResult("BLOCKER_TARGET_MISMATCH", "현재 세션에 연결된 워크스페이스/Task와 차단 대상이 다릅니다.");
      }
      const blocker = {
        schemaVersion: 1,
        sessionId: args.sessionId,
        stage: args.stage,
        resumeAction: args.resumeAction,
        summary: args.blockerSummary,
        question: args.question,
        context: args.context ?? [],
        options: args.options ?? [],
        blockedNextStep: args.blockedNextStep,
        createdAt: new Date().toISOString(),
      } as const;
      // 사람이 답할 화면이 필요하므로 이때 Console을 띄운다.
      const consoleState = await controlConsole("start");
      const result = await blockRoadmapNodeForHuman(args.workspace, args.id, blocker);
      if (!result.ok) return errorResult(result.error!, result.message!);
      session.data.humanDecisionGate = { workspace: args.workspace, taskId: args.id, blocker };
      session.data.reviewConfirmation = {
        workspace: args.workspace,
        taskId: args.id,
        requestedAt: new Date().toISOString(),
      };
      await saveSession(session);
      await updateRoadmapNodeRuntimeAssessment(args.workspace, args.id, assessSession(session));
      return ok({ awaitingHumanDecision: true, consoleUrl: consoleState.running ? consoleState.url : undefined, node: await getRoadmapNode(args.workspace, args.id) });
    }
    case "request_review_confirmation": {
      if (!args.id || !args.sessionId || !args.reviewPacket) {
        return errorResult("REVIEW_CONFIRMATION_FIELDS_REQUIRED", "review 확인 요청에는 id/sessionId/reviewPacket이 필요합니다.");
      }
      if (!(await sessionExists(args.sessionId))) return errorResult("SESSION_NOT_FOUND", `세션을 찾을 수 없습니다: ${args.sessionId}`);
      const session = await loadSession(args.sessionId);
      if (session.state !== "REVIEW_RUNNING") {
        return errorResult("REVIEW_CONFIRMATION_STATE_INVALID", "review 확인 요청은 REVIEW_RUNNING 상태에서만 만들 수 있습니다.");
      }
      if (session.data.linkedWorkspace !== args.workspace || session.data.linkedTaskId !== args.id) {
        return errorResult("BLOCKER_TARGET_MISMATCH", "현재 세션에 연결된 워크스페이스/Task와 확인 요청 대상이 다릅니다.");
      }
      // 사람이 승인할 화면이 필요하므로 이때 Console을 띄운다.
      const consoleState = await controlConsole("start");
      const baseline = session.data.chainInfo.workResultBaseline;
      const paths = await discoverWorkResultPaths(session.projectPath, session.data.chainInfo.changedFiles ?? [], baseline);
      const files = await snapshotReviewArtifacts(
        session.projectPath,
        paths,
        session.data.chainInfo.implementationStartedAt ?? session.startedAt,
        baseline,
      );
      const patchVersion = session.data.mode === "patch" ? session.data.patch?.version ?? 0 : 0;
      const round = ((await getRoadmapNode(args.workspace, args.id))?.reviewRounds ?? []).filter((item) => item.sessionId === args.sessionId).length + 1;
      await syncReviewArtifacts(args.workspace, args.id, args.sessionId, patchVersion, files, round);
      const chain = session.data.chainInfo;
      const evidence = chain.testEvidence;
      // coverageMap이 없으면 판정을 꾸며내지 않는다. UI는 해당 REQ를 "매핑 없음"으로 표시한다.
      const requirements = chain.coverageMap?.acceptanceCriteria;
      const report = buildWorkResultReport({
        featureName: session.featureName, kind: session.data.mode === "patch" ? "patch" : "feat", patchVersion,
        completedAt: new Date().toISOString(),
        completionGrade: computeCompletionGrade(chain.bypassLabels ?? [], patchVersion).grade,
        bypassLabels: chain.bypassLabels ?? [], summary: args.reviewPacket.summary,
        changedFiles: files.map(file => file.path), requirements,
        designDecisions: args.reviewPacket.designDecisions, knownLimitations: args.reviewPacket.knownLimitations,
        seed: session.data.seed,
        testEvidence: { command: evidence?.command, exitCode: evidence?.exitCode, total: evidence?.total,
          passed: evidence?.passed, failed: evidence?.failed, state: evidence?.derivedState ?? chain.testPassedState ?? "unverified" },
        runtimeVerified: chain.runtimeVerified === true, wiringVerified: chain.wiringVerified, validation: chain.lastValidation,
      });
      const blocker = buildReviewConfirmationBlocker({ sessionId: args.sessionId, ...args.reviewPacket, files, report, round });
      const result = await blockRoadmapNodeForHuman(args.workspace, args.id, blocker);
      if (!result.ok) return errorResult(result.error!, result.message!);
      session.data.chainInfo.reviewedWorkResultPaths = paths;
      session.data.humanDecisionGate = { workspace: args.workspace, taskId: args.id, blocker };
      await saveSession(session);
      await updateRoadmapNodeRuntimeAssessment(args.workspace, args.id, assessSession(session));
      const { stage, ...confirmation } = reviewConfirmationActivity(session.featureName);
      void emitActivity({ workspaceName: args.workspace, ...confirmation, details: { ...activityTaskDetails(session), stage } });
      return ok({
        awaitingHumanDecision: true,
        presentation: "dashboard",
        consoleUrl: consoleState.running ? consoleState.url : undefined,
        message: consoleState.running
          ? `Console(${consoleState.url})의 Schedule 또는 Agent Canvas에서 작업 결과를 확인하세요. 이제 차례를 끝내면 Stop 훅이 Console 결정을 기다립니다.`
          : "Console을 띄우지 못했습니다. /sugo:console open으로 연 뒤 차례를 끝내 Console 결정을 기다리세요.",
        node: await getRoadmapNode(args.workspace, args.id),
      });
    }
    case "resume_with_decision": {
      if (!args.id || !args.sessionId) return errorResult("ID_AND_SESSION_REQUIRED", "재개에는 id와 sessionId가 필요합니다.");
      if (!(await sessionExists(args.sessionId))) return errorResult("SESSION_NOT_FOUND", `세션을 찾을 수 없습니다: ${args.sessionId}`);
      const session = await loadSession(args.sessionId);
      const gate = session.data.humanDecisionGate;
      if (!gate || gate.workspace !== args.workspace || gate.taskId !== args.id) {
        return errorResult("HUMAN_DECISION_GATE_NOT_FOUND", "현재 세션에는 이 워크스페이스/Task에 대한 사람 결정 차단이 없습니다.");
      }
      const remote = await fetchBlockerDecision(args.workspace, args.id);
      if (!remote?.decision?.response) return errorResult("HUMAN_DECISION_PENDING", "대시보드에 아직 사용자 결정이 저장되지 않았습니다.");
      if (remote.blocker?.sessionId && remote.blocker.sessionId !== args.sessionId) {
        return errorResult("BLOCKER_SESSION_MISMATCH", "대시보드 차단을 만든 세션과 현재 세션이 다릅니다.");
      }
      const result = await resumeRoadmapNodeWithDecision(args.workspace, args.id, args.sessionId, remote.decision.response, remote.decision.answered_at);
      if (!result.ok) return errorResult(result.error!, result.message!);
      session.data.humanDecisionGate = undefined;
      if (gate.blocker.kind === "review_confirmation") {
        session.data.reviewConfirmation = {
          workspace: args.workspace,
          taskId: args.id,
          requestedAt: session.data.reviewConfirmation?.requestedAt ?? gate.blocker.createdAt,
          decision: isReviewApproval(gate.blocker, remote.decision.response) ? "approve" : "revise",
          answeredAt: remote.decision.answered_at,
        };
      }
      session.data.commitContext = {
        ...(typeof session.data.commitContext === "object" && session.data.commitContext !== null ? session.data.commitContext : {}),
        lastHumanDecision: remote.decision,
      };
      await saveSession(session);
      await updateRoadmapNodeRuntimeAssessment(args.workspace, args.id, assessSession(session));
      return ok({
        decision: remote.decision,
        resumeAction: reviewDecisionResumeAction(gate.blocker, remote.decision.response),
        node: await getRoadmapNode(args.workspace, args.id),
      });
    }
    case "wait_for_decision": {
      if (!args.id || !args.sessionId) return errorResult("ID_AND_SESSION_REQUIRED", "결정 대기에는 id와 sessionId가 필요합니다.");
      const session = await loadSession(args.sessionId);
      const gate = session.data.humanDecisionGate;
      if (!gate || gate.workspace !== args.workspace || gate.taskId !== args.id) {
        return errorResult("HUMAN_DECISION_GATE_NOT_FOUND", "이 작업의 대기 상태를 찾을 수 없습니다.");
      }
      const autoResumeUntil = Date.parse(gate.blocker.autoResumeUntil ?? "");
      const deadline = Math.min(Date.now() + (args.waitTimeoutMs ?? 25_000), autoResumeUntil || Infinity);
      const pollIntervalMs = args.pollIntervalMs ?? 2_000;
      while (Date.now() < deadline) {
        const remote = await fetchBlockerDecision(args.workspace, args.id);
        if (remote?.decision?.response && !(Date.now() >= autoResumeUntil)) {
          const resumed: ToolResult = await handleSugoRoadmap({ action: "resume_with_decision", workspace: args.workspace, id: args.id, sessionId: args.sessionId });
          if (resumed.isError) return resumed;
          const payload = JSON.parse(resumed.content[0].text) as Record<string, unknown>;
          return ok({ ...payload, automaticResume: true });
        }
        await new Promise((resolve) => setTimeout(resolve, Math.max(0, Math.min(pollIntervalMs, deadline - Date.now()))));
      }
      if (Date.now() >= autoResumeUntil) {
        return ok({ automaticResumeExpired: true, message: "자동 재개 대기가 끝났습니다. Console에서 재개 프롬프트를 복사해 입력하세요." });
      }
      return ok({ awaitingHumanDecision: true, retryAction: "wait_for_decision" });
    }
    case "get": {
      if (!args.id) return errorResult("ID_REQUIRED", "get action에는 id가 필요합니다.");
      const node = await getRoadmapNode(args.workspace, args.id);
      if (!node) return errorResult("NODE_NOT_FOUND", `노드를 찾을 수 없습니다: ${args.id}`);
      return ok({ node });
    }
    case "mark_req": {
      if (!args.id) return errorResult("ID_REQUIRED", "mark_req action에는 id가 필요합니다.");
      const result = await markRequirementDone(args.workspace, args.id, resultFrom(args));
      if (!result.ok) return errorResult(result.error!, result.message!);
      return ok({ node: await getRoadmapNode(args.workspace, args.id) });
    }
  }
}

function toRoadmapSummary(node: Awaited<ReturnType<typeof listRoadmapNodes>>[number]) {
  const workResult = node.workResult
    ? { path: node.workResult.path, summary: node.workResult.summary, patchVersion: node.workResult.patchVersion, endedAt: node.workResult.endedAt }
    : undefined;
  const { lineage: _lineage, workResult: _workResult, ...rest } = node;
  return { ...rest, ...(workResult ? { workResult } : {}) };
}

function resultFrom(args: z.infer<typeof SugoRoadmapArgs>) {
  if (!args.resultSummary && !args.logId) return undefined;
  return { summary: args.resultSummary, logId: args.logId };
}

function ok(payload: object) {
  return { content: [{ type: "text" as const, text: JSON.stringify({ ok: true, ...payload }, null, 2) }] };
}

function errorResult(errorCode: string, message: string) {
  return {
    isError: true,
    content: [{ type: "text" as const, text: JSON.stringify({ ok: false, errorCode, message }, null, 2) }],
  };
}
