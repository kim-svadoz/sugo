import { SettingsSwitch } from "./SettingsSwitch.js";
import { ChevronDown, FolderGit2, FolderOpen, FolderPen, RefreshCw, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { getProjectIntegrations, moveProject, removeProject, saveProjectVerificationPolicy, selectNativeProjectDirectory, updateProject, type ProjectIntegration } from "../api/projectIntegrationsApi.js";

const SUGO_FILES_NOTICE = "프로젝트의 .claude/rules/ 안 Sugo 규칙, CLAUDE.md·AGENTS.md의 Sugo 블록, sugo/harness와 설정 파일을 지웁니다. PRD·스펙·작업 결과와 직접 만든 파일은 남습니다.";

function projectName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

export function ProjectManagementPanel() {
  const [projects, setProjects] = useState<ProjectIntegration[] | null>(null);
  const [expandedProject, setExpandedProject] = useState<string | null>(null);
  const [domain, setDomain] = useState("");
  const [mode, setMode] = useState<{ path: string; kind: "move" | "remove" } | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  const byDomain = useMemo(() => {
    const groups = new Map<string, ProjectIntegration[]>();
    for (const project of projects ?? []) groups.set(project.workspace_name, [...(groups.get(project.workspace_name) ?? []), project]);
    return groups;
  }, [projects]);
  const domains = [...byDomain.keys()];
  const activeDomain = byDomain.has(domain) ? domain : domains[0] ?? "";
  const domainProjects = byDomain.get(activeDomain) ?? [];

  const load = () => getProjectIntegrations().then((value) => setProjects(value.projects)).catch(() => { setProjects([]); setError("등록된 프로젝트를 불러오지 못했습니다."); });
  useEffect(() => { void load(); }, []);

  const open = (path: string, kind: "move" | "remove") => { setMode({ path, kind }); setDraft(path); setError(""); setDone(""); };
  const pickFolder = async () => {
    try {
      const result = await selectNativeProjectDirectory();
      if (!result.supported) setError("이 환경에서는 폴더 선택 창을 열 수 없습니다. 경로를 직접 입력하세요.");
      else if (!result.cancelled) setDraft(result.path);
    } catch { setError("폴더 선택 창을 열지 못했습니다. 경로를 직접 입력하세요."); }
  };
  const apply = async () => {
    if (!mode) return;
    setBusy(true); setError("");
    try {
      if (mode.kind === "remove") {
        const result = await removeProject(mode.path);
        setDone(result.folderMissing ? `${projectName(mode.path)}의 폴더가 없어 등록만 해제했습니다.` : `${projectName(mode.path)}를 Sugo에서 뺐습니다. Sugo 파일 ${result.removedFiles.length}개를 지웠습니다.`);
      } else {
        const result = await moveProject(mode.path, draft.trim());
        setDone(`${projectName(result.to)}의 경로를 바꾸고 새 경로에 규칙을 적용했습니다.`);
      }
      setMode(null);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally { setBusy(false); }
  };
  const refreshProject = async (project: ProjectIntegration) => {
    setBusy(true); setError(""); setDone("");
    try {
      const result = await updateProject(project.project_path, project.workspace_name);
      setDone([ `${result.projectName}의 Sugo 설정과 규칙을 업데이트했습니다.`, ...result.warnings ].join(" "));
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };
  const toggleCoverageGate = async (project: ProjectIntegration) => {
    setBusy(true); setError(""); setDone("");
    try {
      const enabled = !project.integration_gate_enforced;
      await saveProjectVerificationPolicy(project.project_path, enabled);
      setDone(enabled ? `${projectName(project.project_path)}의 REQ 커버리지 게이트를 켰습니다.` : `${projectName(project.project_path)}의 REQ 커버리지 게이트를 껐습니다. 보고서에는 매핑 없음으로 표시됩니다.`);
      await load();
    } catch (cause) { setError(cause instanceof Error && cause.message.endsWith("409") ? "REQ 커버리지 설정을 저장하지 못했습니다. Sugo 설정 갱신으로 복구한 뒤 다시 시도하세요." : String(cause)); }
    finally { setBusy(false); }
  };

  return <section id="integration-project-manage" aria-label="프로젝트 관리" className="space-y-3">
    <div className="overflow-hidden rounded-xl border border-[var(--color-border)] bg-slate-950/40">
          {projects === null ? <p className="p-4 text-xs text-[var(--color-text-dim)]">불러오는 중입니다.</p>
            : domains.length === 0 ? <div className="grid min-h-28 place-items-center text-xs text-[var(--color-text-dim)]">등록된 프로젝트가 없습니다.</div>
            : <div aria-label="도메인 브라우저" className="grid sm:grid-cols-[12rem_minmax(0,1fr)]">
              <nav aria-label="도메인" className="border-b border-white/[0.08] p-2 sm:border-b-0 sm:border-r">
                {domains.map((name) => { const active = activeDomain === name; return <button key={name} type="button" aria-pressed={active} onClick={() => { setDomain(name); setExpandedProject(null); setMode(null); setError(""); setDone(""); }} className={`flex w-full items-center justify-between gap-3 rounded-md px-3 py-2.5 text-left transition ${active ? "bg-cyan-300/[0.08] text-cyan-50" : "text-[var(--color-text-muted)] hover:bg-white/[0.025] hover:text-[var(--color-text)]"}`}><strong className="truncate text-sm">{name}</strong><span className="shrink-0 font-mono text-[10px] text-[var(--color-text-dim)]">{byDomain.get(name)?.length ?? 0}</span></button>; })}
              </nav>
              <section aria-label="선택한 도메인의 프로젝트" className="min-w-0 px-4">
                <div className="divide-y divide-white/[0.06]">
                  {domainProjects.map((project) => {
                    const active = mode?.path === project.project_path ? mode.kind : null;
                    const expanded = expandedProject === project.project_path;
                    return <div key={project.project_path} className="py-2">
                      <div className="flex items-center gap-3 px-2 py-2">
                        <FolderGit2 size={16} className="shrink-0 text-cyan-200/80" />
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-semibold text-[var(--color-text)]">{projectName(project.project_path)}</div>
                          <div className="flex flex-wrap items-center gap-x-2">
                            <span className="break-all font-mono text-[11px] text-[var(--color-text-muted)]">{project.project_path}</span>
                            <button type="button" disabled={busy} aria-label={`${projectName(project.project_path)} 경로 수정`} title="경로 수정"
                              onClick={() => open(project.project_path, "move")} className="rounded p-1 text-slate-400 hover:bg-white/5 hover:text-cyan-200">
                              <FolderPen size={14} />
                            </button>
                          </div>
                        </div>
                        <button type="button" aria-label={`${projectName(project.project_path)} 관리`} aria-expanded={expanded} disabled={busy}
                          onClick={() => { setExpandedProject(expanded ? null : project.project_path); setMode(null); setError(""); setDone(""); }}
                          className="flex shrink-0 items-center gap-1.5 rounded px-2 py-2 text-xs text-[var(--color-text-muted)] hover:bg-white/5">
                          관리 <ChevronDown size={14} className={expanded ? "rotate-180" : ""} />
                        </button>
                        <button type="button" disabled={busy} onClick={() => { setExpandedProject(null); open(project.project_path, "remove"); }} className="settings-action settings-action-danger settings-action-compact gap-1"><Trash2 size={12} />등록 제거</button>
                      </div>
                      {active === "move" && <div className="mt-3 space-y-3 border-l-2 border-cyan-300/30 pl-4">
                        <p className="text-[11px] text-[var(--color-text-muted)]">새 경로에 같은 도메인으로 규칙을 적용하고, 이전 경로에 폴더가 남아 있으면 그곳의 Sugo 파일을 지웁니다.</p>
                        <div className="flex h-12 items-center gap-3 border border-cyan-300/25 bg-black/30 px-4 transition focus-within:border-cyan-300/45"><input value={draft} onChange={(event) => setDraft(event.target.value)} aria-label="새 프로젝트 경로" className="min-w-0 flex-1 bg-transparent font-mono text-sm text-[var(--color-text)] outline-none" /><button type="button" onClick={() => void pickFolder()} className="inline-flex shrink-0 items-center gap-1.5 text-xs font-semibold text-cyan-200"><FolderOpen size={15} />폴더 찾아보기</button></div>
                        <div className="flex items-center gap-2"><button type="button" disabled={busy || !draft.trim() || draft.trim() === project.project_path} onClick={() => void apply()} className="settings-action settings-action-primary settings-action-compact">{busy ? "적용 중…" : "경로 변경"}</button><button type="button" disabled={busy} onClick={() => setMode(null)} className="settings-action settings-action-secondary settings-action-compact">취소</button></div>
                      </div>}
                      {expanded && <div className="mb-2 mt-1 divide-y divide-white/[0.08] rounded-lg border border-white/[0.08] bg-white/[0.025] px-3">
                        <div className="flex flex-wrap items-center justify-between gap-3 py-3">
                          <p className="min-w-0 flex-1 basis-64 text-xs leading-5 text-[var(--color-text-muted)]">
                            켜면 작업을 진행하기 전에, 명세서에 적힌 각 요구사항을 테스트로 확인한 결과를 제출해야 합니다.
                          </p>
                          <div className="flex shrink-0 items-center gap-3">
                            <span className="text-xs text-[var(--color-text)]">REQ 커버리지</span>
                            <SettingsSwitch checked={Boolean(project.integration_gate_enforced)} label="REQ 커버리지" disabled={busy}
                              onToggle={() => void toggleCoverageGate(project)} />
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 py-3">
                          <p className="text-xs text-[var(--color-text-muted)]">등록된 폴더에 Sugo 규칙을 다시 적용하고 누락된 설정을 복구해요.</p>
                          <button type="button" disabled={busy} onClick={() => void refreshProject(project)} className="settings-action settings-action-secondary settings-action-compact gap-1"><RefreshCw size={12} />Sugo 설정 갱신</button>
                        </div>
                      </div>}
                      {active === "remove" && <div className="mt-3 space-y-2 border-l-2 border-rose-300/40 pl-4">
                        <p className="text-xs font-semibold text-rose-200">{projectName(project.project_path)}를 Sugo에서 뺍니다.</p>
                        <p className="text-[11px] leading-5 text-[var(--color-text-muted)]">{SUGO_FILES_NOTICE}</p>
                        <div className="flex items-center gap-2"><button type="button" disabled={busy} onClick={() => void apply()} className="settings-action settings-action-danger settings-action-compact gap-1"><Trash2 size={12} />{busy ? "제거 중…" : "제거"}</button><button type="button" disabled={busy} onClick={() => setMode(null)} className="settings-action settings-action-secondary settings-action-compact">취소</button></div>
                      </div>}
                    </div>;
                  })}
                </div>
              </section>
            </div>}
    </div>
    {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
    {done && <p role="status" className="text-xs text-emerald-200">{done}</p>}
  </section>;
}
