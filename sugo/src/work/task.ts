import { randomBytes } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { atomicWriteFile, withFileLock } from "../fsUtil.js";
import { syncTask } from "../dashboard/sync.js";
import { tasksFilePath, tasksLockPath, workspaceDir } from "./storage.js";
import type { Task, TasksFile, TaskPatchInfo, TaskStatus } from "./types.js";

function generateTaskId(): string {
  return `task-${Date.now()}-${randomBytes(4).toString("hex")}`;
}

async function readTasksFile(workspace: string): Promise<TasksFile> {
  try {
    const raw = await readFile(tasksFilePath(workspace), "utf-8");
    return JSON.parse(raw) as TasksFile;
  } catch {
    return { tasks: [], last_updated: new Date().toISOString(), schemaVersion: 1 };
  }
}

async function writeTasksFile(workspace: string, file: TasksFile): Promise<void> {
  await mkdir(workspaceDir(workspace), { recursive: true });
  await atomicWriteFile(tasksFilePath(workspace), JSON.stringify(file, null, 2));
}

export interface AddTaskParams {
  title: string;
  project: string;
  status?: TaskStatus;
  priority?: string;
  description?: string;
  prd_ref?: string;
  tags?: string[];
}

/** tasks.json은 여러 도구/파이프라인 이벤트가 동시에 건드릴 수 있는 공유 파일이라 락으로 감싼다. */
export async function addTask(workspace: string, params: AddTaskParams): Promise<Task> {
  return withFileLock(tasksLockPath(workspace), async () => {
    const file = await readTasksFile(workspace);
    const now = new Date().toISOString();
    const task: Task = {
      id: generateTaskId(),
      title: params.title,
      project: params.project,
      status: params.status ?? "pending",
      priority: params.priority,
      description: params.description,
      prd_ref: params.prd_ref,
      tags: params.tags,
      created_at: now,
      started_at: params.status === "in_progress" ? now : undefined,
    };
    file.tasks.push(task);
    file.last_updated = now;
    await writeTasksFile(workspace, file);
    void syncTask(workspace, task);
    return task;
  });
}

export interface UpdateTaskParams {
  status?: TaskStatus;
  summary?: string;
  log_id?: string;
  completed_at?: string;
  patchInfo?: TaskPatchInfo | null;
}

export async function updateTask(workspace: string, taskId: string, params: UpdateTaskParams): Promise<Task | null> {
  return withFileLock(tasksLockPath(workspace), async () => {
    const file = await readTasksFile(workspace);
    const task = file.tasks.find((t) => t.id === taskId);
    if (!task) return null;
    if (params.status) task.status = params.status;
    if (params.summary !== undefined) task.summary = params.summary;
    if (params.log_id !== undefined) task.log_id = params.log_id;
    if (params.completed_at !== undefined) task.completed_at = params.completed_at;
    else if (params.status === "done" && !task.completed_at) task.completed_at = new Date().toISOString();
    if (params.patchInfo === null) delete task.patchInfo;
    else if (params.patchInfo !== undefined) task.patchInfo = params.patchInfo;
    file.last_updated = new Date().toISOString();
    await writeTasksFile(workspace, file);
    void syncTask(workspace, task);
    return task;
  });
}

export async function listTasks(
  workspace: string,
  filter?: { project?: string; status?: TaskStatus },
): Promise<Task[]> {
  const file = await readTasksFile(workspace);
  return file.tasks.filter(
    (t) => (!filter?.project || t.project === filter.project) && (!filter?.status || t.status === filter.status),
  );
}

export async function getTask(workspace: string, taskId: string): Promise<Task | null> {
  const file = await readTasksFile(workspace);
  return file.tasks.find((t) => t.id === taskId) ?? null;
}

function normalizedRef(path: string): string {
  return path.replace(/\\/g, "/").replace(/^[A-Za-z]:/, "").replace(/\/{2,}/g, "/");
}

/** patch는 기존 Run만 재사용해야 한다. 전체 경로와 프로젝트 소유권을 함께 대조하며,
 * 흔한 `prd.md` 파일명만으로는 절대 계보를 추측하지 않는다. */
export async function findTaskByPrdRef(workspace: string, prdRefPath: string, projectPath?: string): Promise<Task | null> {
  const file = await readTasksFile(workspace);
  const target = normalizedRef(prdRefPath);
  const project = projectPath ? normalizedRef(projectPath) : undefined;
  return file.tasks.find((task) =>
    !!task.prd_ref
    && normalizedRef(task.prd_ref) === target
    && (!project || normalizedRef(task.project) === project)) ?? null;
}
