import { randomUUID, createHash } from 'node:crypto';
import { Database, type Tx } from './database.js';
import { normalizeSnapshot } from './project-validation.js';
import { fileChanges } from './file-changes.js';
import type { Snapshot } from '../shared/project-snapshot.js';
export const uuid = randomUUID;
export const hash = (s: string) => createHash('sha256').update(s).digest('hex');
export class Problem extends Error {
    constructor(public status: number, public code: string) { super(code); }
}
export type Task = {
    id: string;
    project_id: string;
    status: string;
    phase: string | null;
    state_json: string;
    created_at: number;
    run_token: string | null;
    lease_expires_at: number;
};
const active = ['Pending', 'Running', 'Validating'];
function row(r: any): any { if (!r)
    return r; for (const key of ['created_at', 'updated_at', 'lease_expires_at', 'next_event_seq', 'seq', 'ordinal'])
    if (r[key] != null) {
        r[key] = Number(r[key]);
        if (!Number.isSafeInteger(r[key]))
            throw Error('Invalid numeric database value');
    } return r; }
export class Store {
    readonly db: Database;
    constructor(url: string) { this.db = new Database(url); }
    transaction<T>(fn: (tx: Tx) => Promise<T>) { return this.db.transaction(fn); }
    async rows(tx: Tx, sql: string, args: unknown[] = []) { return (await tx.query(sql, args)).rows.map(row); }
    async one(tx: Tx, sql: string, args: unknown[] = []) { return (await this.rows(tx, sql, args))[0]; }
    async now(tx: Tx) { return Number((await tx.query('SELECT floor(extract(epoch from clock_timestamp())*1000)::text AS n')).rows[0].n); }
    async own(id: string, visitor: string, tx?: Tx): Promise<any> { if (!tx)
        return this.transaction(t => this.own(id, visitor, t)); const p = await this.one(tx, 'SELECT * FROM atoms.projects WHERE id=$1 AND visitor_id=$2', [id, visitor]); if (!p)
        throw new Problem(404, 'NOT_FOUND'); return p; }
    async task(id: string, tx?: Tx): Promise<Task> { if (!tx)
        return this.transaction(t => this.task(id, t)); const r = await this.one(tx, 'SELECT * FROM atoms.tasks WHERE id=$1', [id]); if (!r)
        throw new Problem(404, 'NOT_FOUND'); return r; }
    async lock(tx: Tx, id: string) { const initial = await this.task(id, tx); const p = await this.one(tx, 'SELECT * FROM atoms.projects WHERE id=$1 FOR UPDATE', [initial.project_id]); const t = await this.one(tx, 'SELECT * FROM atoms.tasks WHERE id=$1 FOR UPDATE', [id]) as Task; return { p, t }; }
    async assertExecuting(tx: Tx, t: Task, token: string) { if (!token || t.run_token !== token || !['Running', 'Validating'].includes(t.status) || t.phase === 'waiting' || t.lease_expires_at <= await this.now(tx))
        throw new Problem(409, 'TASK_NOT_EXECUTING'); }
    async executing(id: string, token: string) { return this.transaction(async (tx) => { const { t } = await this.lock(tx, id); await this.assertExecuting(tx, t, token); return t; }); }
    async event(tx: Tx, id: string, type: string, payload: unknown) { const r = await this.one(tx, 'UPDATE atoms.tasks SET next_event_seq=next_event_seq+1 WHERE id=$1 RETURNING next_event_seq', [id]); await tx.query('INSERT INTO atoms.events VALUES($1,$2,$3,$4)', [id, r.next_event_seq, type, JSON.stringify(payload)]); }
    async message(tx: Tx, project: string, role: string, content: string, taskId?: string) { await tx.query('INSERT INTO atoms.messages(id,project_id,role,content,created_at,task_id) VALUES($1,$2,$3,$4,$5,$6)', [uuid(), project, role, content, await this.now(tx), taskId ?? null]); }
    async update(tx: Tx, t: Task, status: string, phase: string | null, state: any) { if (!active.includes(status) && state.dialogueArchiveVersion === 1) {
        const { files, bundle, prompt, report, criteria, ...kept } = state;
        state = kept;
        if (state.progress) {
            const { code, text, ...progress } = state.progress;
            state.progress = progress;
        }
    } await tx.query('UPDATE atoms.tasks SET status=$2,phase=$3,state_json=$4 WHERE id=$1', [t.id, status, phase, JSON.stringify(state)]); }
    async visitor(tokenHash: string) { return this.transaction(async (tx) => (await this.one(tx, 'SELECT id FROM atoms.visitors WHERE token_hash=$1', [tokenHash]))?.id as string | undefined); }
    async addVisitor(id: string, tokenHash: string) { await this.transaction(async (tx) => { await tx.query('INSERT INTO atoms.visitors VALUES($1,$2)', [id, tokenHash]); }); }
    async list(visitor: string, q: string) { return this.transaction(tx => this.rows(tx, 'SELECT * FROM atoms.projects WHERE visitor_id=$1 AND name LIKE $2 ORDER BY updated_at DESC,id LIMIT 100', [visitor, '%' + q + '%'])); }
    async version(id: string, tx?: Tx): Promise<any> { if (!tx)
        return this.transaction(t => this.version(id, t)); const v = await this.one(tx, 'SELECT * FROM atoms.versions WHERE id=$1', [id]); if (!v)
        throw new Problem(404, 'NOT_FOUND'); let snapshot: Snapshot; try {
        snapshot = normalizeSnapshot(JSON.parse(v.body_json));
    }
    catch {
        throw new Problem(422, 'VERSION_FORMAT_UNSUPPORTED');
    } return { ...snapshot, id: v.id, projectId: v.project_id, createdAt: v.created_at, isPinned: !!v.is_pinned, changes: v.changes_json ? JSON.parse(v.changes_json) : null }; }
    async detail(id: string, visitor: string) { await this.own(id, visitor); await this.recover(id); return this.transaction(async (tx) => { const p = await this.own(id, visitor, tx); const tasks = await this.rows(tx, 'SELECT * FROM atoms.tasks WHERE project_id=$1 ORDER BY created_at,id', [id]); const task = tasks.at(-1); const state = task ? JSON.parse(task.state_json) : null; const runs = []; for (const t of tasks) {
        const plan = JSON.parse(t.state_json).planMode;
        if (plan)
            runs.push({ id: t.id, status: t.status, plan, events: (await this.rows(tx, 'SELECT seq,payload FROM atoms.events WHERE task_id=$1 ORDER BY seq', [t.id])).map(e => ({ seq: e.seq, ...JSON.parse(e.payload) })).filter(e => e.message) });
    } return { ...p, runs, versions: (await this.rows(tx, 'SELECT id,created_at,is_pinned FROM atoms.versions WHERE project_id=$1 ORDER BY created_at,id', [id])).map(v => ({ id: v.id, created_at: v.created_at, isPinned: !!v.is_pinned })), messages: await this.rows(tx, 'SELECT id,role,content,created_at,task_id,assistant_seq FROM atoms.messages WHERE project_id=$1 ORDER BY ordinal', [id]), events: task ? (await this.rows(tx, 'SELECT seq,type,payload FROM atoms.events WHERE task_id=$1 ORDER BY seq DESC LIMIT 60', [task.id])).reverse().map(e => ({ ...e, payload: JSON.parse(e.payload) })) : [], task: task ? { id: task.id, status: task.status, created_at: task.created_at } : null, state: state ? { progress: state.progress, plan: state.plan, calls: state.calls, startedAt: state.startedAt } : null, active: !!task && active.includes(task.status) }; }); }
    async create(visitor: string, projectId: string, prompt: string, key: string, newProject = false, sourceVersionId?: string) {
        if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 4000 || typeof key !== 'string' || !key || key.length > 200 || typeof projectId !== 'string' || !projectId || projectId.length > 200)
            throw new Problem(400, 'INVALID_REQUEST');
        await this.recover(projectId);
        await this.recover();
        return this.transaction(async (tx) => { await tx.query('SELECT pg_advisory_xact_lock(995)'); let p = await this.one(tx, 'SELECT * FROM atoms.projects WHERE id=$1 FOR UPDATE', [projectId]); if (!p && newProject) {
            await tx.query('INSERT INTO atoms.projects(id,visitor_id,name,updated_at,history_policy) VALUES($1,$2,$3,$4,1)', [projectId, visitor, prompt.slice(0, 24), await this.now(tx)]);
            p = await this.own(projectId, visitor, tx);
        } if (!p || p.visitor_id !== visitor)
            throw new Problem(404, 'NOT_FOUND'); const h = hash(JSON.stringify({ prompt, sourceVersionId: sourceVersionId ?? null })); const old = await this.one(tx, 'SELECT * FROM atoms.tasks WHERE project_id=$1 AND request_key=$2', [projectId, key]); if (old) {
            if (old.request_hash !== h)
                throw new Problem(409, 'KEY_REUSED');
            return old as Task;
        } if (sourceVersionId && sourceVersionId !== p.current_version_id)
            throw new Problem(409, 'PREVIEW_VERSION_CHANGED'); if (await this.one(tx, "SELECT id FROM atoms.tasks WHERE project_id=$1 AND status IN ('Pending','Running','Validating')", [projectId]))
            throw new Problem(409, 'PROJECT_BUSY'); const count = await this.one(tx, "SELECT count(*)::integer AS n FROM atoms.tasks WHERE status='Pending'"); if (count.n >= 20)
            throw new Problem(429, 'QUEUE_FULL'); const base = p.current_version_id ? await this.version(p.current_version_id, tx) : null; const id = uuid(), now = await this.now(tx); const state = { dialogueArchiveVersion: 1, prompt, projectKind: base?.kind ?? 'react-vite', baseVersionId: p.current_version_id, snapshotSchema: 2, baseRevision: p.revision, files: base?.files ?? {}, criteria: [], plan: [], calls: 0, tools: 0, executionMs: 0, repairs: 0 }; await tx.query("INSERT INTO atoms.tasks(id,project_id,status,state_json,created_at,request_key,request_hash,lease_expires_at) VALUES($1,$2,'Pending',$3,$4,$5,$6,$7)", [id, projectId, JSON.stringify(state), now, key, h, now + 30000]); await this.message(tx, projectId, 'user', prompt, id); await this.event(tx, id, 'task.created', {}); return this.task(id, tx); });
    }
    async fail(tx: Tx, t: Task, code: string) { const state = JSON.parse(t.state_json); state.finishedAt = await this.now(tx); state.progress = { message: code, updatedAt: state.finishedAt }; if (state.planMode)
        state.planMode.phase = 'failed'; await this.update(tx, t, 'Failed', null, state); await this.event(tx, t.id, 'task.failed', { message: code }); await this.message(tx, t.project_id, 'assistant', code + '。原代码保持不变。', t.id); }
    async claim(id: string, remaining = Infinity) { return this.transaction(async (tx) => { const { t } = await this.lock(tx, id); if (t.status !== 'Pending')
        return null; const now = await this.now(tx); if (t.lease_expires_at <= now || remaining < 210000) {
        await this.fail(tx, t, 'DISPATCH_EXPIRED');
        return null;
    } const token = uuid(); const s = JSON.parse(t.state_json); s.startedAt = now; await tx.query("UPDATE atoms.tasks SET status='Running',phase='planning',run_token=$2,lease_expires_at=$3,state_json=$4 WHERE id=$1", [id, token, now + 210000, JSON.stringify(s)]); return token; }); }
    async recover(project?: string) { const candidates = await this.transaction(tx => this.rows(tx, "SELECT id FROM atoms.tasks WHERE status IN ('Pending','Running','Validating') AND lease_expires_at<=floor(extract(epoch FROM clock_timestamp())*1000)" + (project ? ' AND project_id=$1' : '') + ' ORDER BY lease_expires_at LIMIT 20', project ? [project] : [])); for (const c of candidates)
        await this.transaction(async (tx) => { const { t } = await this.lock(tx, c.id); if (active.includes(t.status) && t.lease_expires_at <= await this.now(tx))
            await this.fail(tx, t, 'EXECUTION_EXPIRED'); }); }
    async mutate(id: string, token: string, fn: (s: any, t: Task, tx: Tx) => Promise<void>) { return this.transaction(async (tx) => { const { t } = await this.lock(tx, id); await this.assertExecuting(tx, t, token); const s = JSON.parse(t.state_json); await fn(s, t, tx); await this.update(tx, t, t.status, t.phase, s); }); }
    async progress(id: string, token: string, patch: any, phase?: string, event?: {
        type: string;
        payload: any;
    }) { await this.mutate(id, token, async (s, t, tx) => { Object.assign(s, patch); if (phase)
        t.phase = phase; if (event)
        await this.event(tx, id, event.type, event.payload); }); }
    async reserveCall(id: string, token: string) { await this.mutate(id, token, async (s) => { if (s.calls >= 10)
        throw new Problem(409, 'MODEL_CALL_LIMIT'); s.calls++; }); }
    async archiveAssistant(id: string, token: string, seq: number, text: string) { if (!text)
        return; await this.mutate(id, token, async (s, t, tx) => { await tx.query('INSERT INTO atoms.messages(id,project_id,role,content,created_at,task_id,assistant_seq) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(task_id,assistant_seq) WHERE task_id IS NOT NULL AND assistant_seq IS NOT NULL DO UPDATE SET content=EXCLUDED.content', [uuid(), t.project_id, 'assistant', text, await this.now(tx), id, seq]); }); }
    async failExecution(id: string, token: string, code: string) { await this.transaction(async (tx) => { const { t } = await this.lock(tx, id); if (t.run_token !== token || !active.includes(t.status) || t.lease_expires_at <= await this.now(tx))
        return; await this.fail(tx, t, code); }); }
    async cancel(id: string) { return this.transaction(async (tx) => { const { t } = await this.lock(tx, id); if (t.status === 'Cancelled')
        return t; if (!active.includes(t.status))
        throw new Problem(409, 'TERMINAL'); const s = JSON.parse(t.state_json); s.finishedAt = await this.now(tx); s.progress = { message: '任务已取消，原有效应用保持不变', updatedAt: s.finishedAt }; if (s.planMode)
        s.planMode.phase = 'cancelled'; await this.update(tx, t, 'Cancelled', null, s); await this.event(tx, id, 'task.cancelled', {}); return this.task(id, tx); }); }
    async prune(tx: Tx, p: any) { if (p.history_policy !== 1)
        return; if (!await this.one(tx, 'SELECT id FROM atoms.versions WHERE project_id=$1 AND id=$2', [p.id, p.current_version_id]))
        throw new Problem(409, 'CURRENT_VERSION_MISSING'); await tx.query('DELETE FROM atoms.versions WHERE project_id=$1 AND id<>$2 AND is_pinned=0', [p.id, p.current_version_id]); }
    async finishSuccess(id: string, token: string, snapshot: Snapshot, changed: boolean, plan: any) { return this.transaction(async (tx) => { const { p, t } = await this.lock(tx, id); await this.assertExecuting(tx, t, token); const s = JSON.parse(t.state_json); if (p.revision !== s.baseRevision)
        throw new Problem(409, 'STALE_BASE'); if (s.projectKind !== snapshot.kind)
        throw new Problem(409, 'FORMAT_CHANGED'); if (!plan.todos.length || !plan.todos.every((x: any) => x.completed))
        throw new Problem(409, 'PLAN_INCOMPLETE'); const normalized = normalizeSnapshot(snapshot); let vid = p.current_version_id; if (changed || !vid) {
        vid = uuid();
        await tx.query('INSERT INTO atoms.versions(id,project_id,body_json,created_at,changes_json) VALUES($1,$2,$3,$4,$5)', [vid, p.id, JSON.stringify(normalized), await this.now(tx), JSON.stringify(fileChanges(s.files || {}, normalized.files))]);
        await tx.query('UPDATE atoms.projects SET current_version_id=$2,revision=revision+1,updated_at=$3 WHERE id=$1', [p.id, vid, await this.now(tx)]);
        p.current_version_id = vid;
        await this.prune(tx, p);
    } s.finishedAt = await this.now(tx); s.planMode = { ...plan, phase: 'saved' }; s.progress = { phase: 'completed', message: '代码已保存，可启动项目预览', updatedAt: s.finishedAt }; await this.update(tx, t, 'Succeeded', null, s); await this.event(tx, id, 'task.succeeded', { versionId: vid, kind: snapshot.kind }); await this.event(tx, id, 'execution.saved', { message: '修改已保存' }); await this.message(tx, p.id, 'assistant', changed ? '需求已完成。代码已保存。' : '无需修改代码，当前版本保持不变。', id); return vid; }); }
    async pinVersion(project: string, version: string, visitor: string) { return this.transaction(async (tx) => { await tx.query('SELECT id FROM atoms.projects WHERE id=$1 FOR UPDATE', [project]); await this.own(project, visitor, tx); const v = await this.one(tx, 'UPDATE atoms.versions SET is_pinned=1 WHERE project_id=$1 AND id=$2 RETURNING id', [project, version]); if (!v)
        throw new Problem(404, 'NOT_FOUND'); return { id: version, isPinned: true }; }); }
    async restoreVersion(project: string, version: string, visitor: string, revision: number) { if (!Number.isSafeInteger(revision) || revision < 0)
        throw new Problem(400, 'INVALID_REQUEST'); await this.recover(project); return this.transaction(async (tx) => { await tx.query('SELECT id FROM atoms.projects WHERE id=$1 FOR UPDATE', [project]); const p = await this.own(project, visitor, tx); const v = await this.one(tx, 'SELECT * FROM atoms.versions WHERE project_id=$1 AND id=$2', [project, version]); if (!v)
        throw new Problem(404, 'NOT_FOUND'); if (!v.is_pinned)
        throw new Problem(409, 'SNAPSHOT_NOT_PINNED'); if (await this.one(tx, "SELECT id FROM atoms.tasks WHERE project_id=$1 AND status IN ('Pending','Running','Validating')", [project]))
        throw new Problem(409, 'PROJECT_BUSY'); await this.version(version, tx); if (p.current_version_id === version)
        return { currentVersionId: version, revision: p.revision }; if (p.revision !== revision)
        throw new Problem(409, 'STALE_BASE'); await tx.query('UPDATE atoms.projects SET current_version_id=$2,revision=revision+1,updated_at=$3 WHERE id=$1', [project, version, await this.now(tx)]); p.current_version_id = version; await this.prune(tx, p); return { currentVersionId: version, revision: p.revision + 1 }; }); }
}
