import { Router } from 'express';
import { z } from 'zod';
import type { DbClient } from '../db/client.js';
import { requireUser } from '../auth/requireUser.js';
import { validateBody } from '../schemas/validate.js';
import { forgetRegisteredProject, listProjectIntegrations, moveRegisteredProject, ownsProject, recordRegisteredProject, saveProjectIntegration } from '../services/projectIntegrationService.js';
import { engineProjectManager, type ProjectManager } from '../services/projectManager.js';
import { runProjectRegistrar, type ProjectRegistrar } from '../services/projectRegistrar.js';
import { inspectLocalDirectory, inspectProjectDirectory } from '../services/localDirectoryBrowser.js';
import { selectNativeDirectory, supportsNativeDirectoryPicker } from '../services/nativeDirectoryPicker.js';
import { writeProjectVerificationPolicy } from '../services/projectVerificationPolicy.js';

const schema = z.object({ projectPath: z.string().min(1).max(1024), selections: z.array(z.object({ accountName: z.string().min(1).max(191), service: z.string().min(1).max(512), environment: z.string().min(1).max(64), cluster: z.string().max(512).nullable().optional() })).max(100) });
const registrationSchema = z.object({
  projectPath: z.string().trim().min(1).max(2048),
  workspace: z.string().trim().regex(/^[A-Za-z0-9._-]+$/).refine((value) => value !== '.' && value !== '..'),
}).strict();
const removalSchema = z.object({ projectPath: z.string().trim().min(1).max(2048) }).strict();
const moveSchema = z.object({ from: z.string().trim().min(1).max(2048), to: z.string().trim().min(1).max(2048) }).strict();
const verificationPolicySchema = z.object({ projectPath: z.string().trim().min(1).max(2048), integrationGateEnforced: z.boolean() }).strict();
const manageStatus = (code: string | undefined) => code === 'PROJECT_NOT_REGISTERED' ? 404 : code === 'PROJECT_MANAGE_ENGINE_UNAVAILABLE' ? 503 : 409;
export function createProjectIntegrationsRouter(db: DbClient, secret: string, registrar: ProjectRegistrar = runProjectRegistrar, manager: ProjectManager = engineProjectManager): Router {
  const router = Router(); router.use(requireUser(db, secret));
  router.get('/', async (req, res) => res.json(await listProjectIntegrations(db, req.userId!)));
  router.get('/browse', async (req, res) => {
    try { res.json(await inspectLocalDirectory(typeof req.query.path === 'string' ? req.query.path : undefined)); }
    catch (error) { res.status(400).json({ error: (error as any)?.code ?? 'DIRECTORY_BROWSE_FAILED', message: error instanceof Error ? error.message : String(error) }); }
  });
  router.post('/select-directory', async (_req, res) => {
    try {
      if (!supportsNativeDirectoryPicker()) { res.json({ supported: false, cancelled: true }); return; }
      const path = await selectNativeDirectory();
      if (!path) { res.json({ supported: true, cancelled: true }); return; }
      res.json({ supported: true, cancelled: false, ...(await inspectProjectDirectory(path)) });
    } catch (error) {
      res.status(500).json({ error: 'DIRECTORY_PICKER_FAILED', message: error instanceof Error ? error.message : String(error) });
    }
  });
  router.post('/register', validateBody(registrationSchema), async (req, res) => {
    try {
      const result = await registrar(req.body);
      await recordRegisteredProject(db, req.userId!, result.workspace, result.projectPath);
      res.status(201).json(result);
    }
    catch (error) { res.status(409).json({ error: (error as any)?.code ?? 'PROJECT_REGISTRATION_FAILED', message: error instanceof Error ? error.message : String(error) }); }
  });
  router.post('/update', validateBody(registrationSchema), async (req, res) => {
    const { projectPath, workspace } = req.body;
    const registered = await db.query(
      'SELECT 1 FROM sugo_workspace_projects p JOIN sugo_workspaces w ON w.id = p.workspace_id WHERE w.user_id = ? AND w.name = ? AND w.deleted_at IS NULL AND p.project_path = ?',
      [req.userId!, workspace, projectPath],
    );
    if (!registered.length) { res.status(404).json({ error: 'PROJECT_NOT_FOUND', message: '현재 도메인에 등록된 프로젝트를 찾지 못했습니다.' }); return; }
    try { res.json(await registrar({ projectPath, workspace })); }
    catch (error) { res.status(409).json({ error: 'PROJECT_UPDATE_FAILED', message: error instanceof Error ? error.message : String(error) }); }
  });
  router.post('/remove', validateBody(removalSchema), async (req, res) => {
    if (!(await ownsProject(db, req.userId!, req.body.projectPath))) { res.status(404).json({ error: 'PROJECT_NOT_FOUND' }); return; }
    try {
      const result = await manager.remove(req.body.projectPath);
      await forgetRegisteredProject(db, req.userId!, req.body.projectPath);
      res.json(result);
    } catch (error) { const code = (error as any)?.code; res.status(manageStatus(code)).json({ error: code ?? 'PROJECT_MANAGE_FAILED', message: error instanceof Error ? error.message : String(error) }); }
  });
  router.post('/move', validateBody(moveSchema), async (req, res) => {
    if (!(await ownsProject(db, req.userId!, req.body.from))) { res.status(404).json({ error: 'PROJECT_NOT_FOUND' }); return; }
    try {
      const result = await manager.move(req.body.from, req.body.to);
      await moveRegisteredProject(db, req.userId!, req.body.from, result.to);
      res.json(result);
    } catch (error) { const code = (error as any)?.code; res.status(manageStatus(code)).json({ error: code ?? 'PROJECT_MANAGE_FAILED', message: error instanceof Error ? error.message : String(error) }); }
  });
  router.put('/verification-policy', validateBody(verificationPolicySchema), async (req, res) => {
    if (!(await ownsProject(db, req.userId!, req.body.projectPath))) { res.status(404).json({ error: 'PROJECT_NOT_FOUND' }); return; }
    try {
      const policy = await writeProjectVerificationPolicy(req.body.projectPath, req.body.integrationGateEnforced);
      res.json(policy);
    } catch (error) {
      res.status(409).json({ error: 'VERIFICATION_POLICY_UPDATE_FAILED', message: error instanceof Error ? error.message : String(error) });
    }
  });
  router.put('/', validateBody(schema), async (req, res) => { try { await saveProjectIntegration(db, req.userId!, req.body.projectPath, req.body.selections); res.json({ ok: true }); } catch (error) { const code = (error as any)?.code; res.status(code === 'PROJECT_NOT_FOUND' ? 404 : code === 'SERVICE_NOT_AVAILABLE' ? 409 : 500).json({ error: code ?? 'PROJECT_INTEGRATION_FAILED' }); } });
  return router;
}
