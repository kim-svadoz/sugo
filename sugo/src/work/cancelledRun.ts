import type { PlanSession } from "../types.js";
import { cancelRoadmapTask, getRoadmapNode, reconcileRoadmapWithTasks, replaceTaskRequirements } from "./roadmap.js";
import { getTask, listTasks, updateTask } from "./task.js";

export async function reconcileCancelledRun(session: PlanSession): Promise<boolean> {
  const { linkedWorkspace: workspace, linkedTaskId: taskId, patch } = session.data;
  if (!session.cancelledAt || session.state === "DONE" || !workspace || !taskId) return false;
  const task = await getTask(workspace, taskId);
  const node = await getRoadmapNode(workspace, taskId);
  if (task?.status !== "in_progress") return false;
  if (task.patchInfo?.patchVersion !== patch?.version && !(patch && !task.patchInfo && !node?.workResult)) return false;
  if (patch && node?.lineage?.some(entry => entry.version === patch.version && entry.workResult)) return false;

  const previous = patch ? node?.lineage?.filter(entry => entry.version < patch.version && entry.workResult).at(-1) : undefined;
  const legacyResult = patch && node?.workResult?.path === patch.baseWorkResultPath;
  await cancelRoadmapTask(workspace, taskId, patch?.version);
  await updateTask(workspace, taskId, { status: previous || legacyResult ? "done" : "dropped", patchInfo: null });
  await reconcileRoadmapWithTasks(workspace, await listTasks(workspace));
  if (previous?.requirements?.length) {
    await replaceTaskRequirements(workspace, taskId, previous.requirements.map(requirement => ({
      ...requirement, level: "subtask", parent: taskId, dependsOn: [],
    })));
  }
  return true;
}

export async function reconcileLatestCancelledRuns(sessions: PlanSession[]): Promise<void> {
  const latest = new Map<string, PlanSession>();
  for (const session of sessions) {
    if (!session.data.linkedWorkspace || !session.data.linkedTaskId) continue;
    const key = JSON.stringify([session.data.linkedWorkspace, session.data.linkedTaskId]);
    const previous = latest.get(key);
    if (!previous || session.startedAt > previous.startedAt) latest.set(key, session);
  }
  for (const session of latest.values()) await reconcileCancelledRun(session);
}
