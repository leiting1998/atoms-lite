import {fileChanges} from './file-changes.js';
import { normalizeSnapshot } from './project-validation.js';
import type { Snapshot } from '../shared/project-snapshot.js';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID, createHash } from 'node:crypto';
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
};
export class Store {
    db: DatabaseSync;
    constructor(path: string) {
        this.db = new DatabaseSync(path);
        this.db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
        this.db.exec(`
 CREATE TABLE IF NOT EXISTS visitors(id TEXT PRIMARY KEY,token_hash TEXT NOT NULL UNIQUE);
 CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY,visitor_id TEXT NOT NULL REFERENCES visitors(id),name TEXT NOT NULL,current_version_id TEXT,revision INTEGER NOT NULL DEFAULT 0,updated_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY,project_id TEXT NOT NULL REFERENCES projects(id),status TEXT NOT NULL,phase TEXT,state_json TEXT NOT NULL,created_at INTEGER NOT NULL,request_key TEXT NOT NULL,request_hash TEXT NOT NULL,UNIQUE(project_id,request_key));
 CREATE UNIQUE INDEX IF NOT EXISTS active_task ON tasks(project_id) WHERE status IN ('Pending','Running','Validating');
 CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY,project_id TEXT NOT NULL REFERENCES projects(id),role TEXT NOT NULL,content TEXT NOT NULL,created_at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS versions(id TEXT PRIMARY KEY,project_id TEXT NOT NULL REFERENCES projects(id),body_json TEXT NOT NULL,created_at INTEGER NOT NULL,restore_key TEXT,request_hash TEXT,UNIQUE(project_id,restore_key));
 CREATE TABLE IF NOT EXISTS events(task_id TEXT NOT NULL REFERENCES tasks(id),seq INTEGER NOT NULL,type TEXT NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(task_id,seq));`);
        this.migrateHistory();
    }
    migrateHistory() {
        for (const [table, column, ddl] of [
            ['versions','changes_json','TEXT'],
            ['versions','is_pinned','INTEGER NOT NULL DEFAULT 0 CHECK(is_pinned IN (0,1))'],
            ['projects','history_policy','INTEGER NOT NULL DEFAULT 0 CHECK(history_policy IN (0,1))'],
            ['messages','task_id','TEXT REFERENCES tasks(id)'], ['messages','assistant_seq','INTEGER']
        ]) {
            if (!(this.db.prepare(`PRAGMA table_info(${table})`).all() as any[]).some(c => c.name === column))
                this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
        }
        this.db.exec('CREATE UNIQUE INDEX IF NOT EXISTS assistant_message ON messages(task_id,assistant_seq) WHERE task_id IS NOT NULL AND assistant_seq IS NOT NULL');
    }
    pruneVersions(projectId: string) {
        const p = this.db.prepare('SELECT * FROM projects WHERE id=?').get(projectId) as any;
        if (!p) throw new Problem(404, 'NOT_FOUND');
        if (p.history_policy !== 1) return;
        if (!p.current_version_id || !this.db.prepare('SELECT id FROM versions WHERE id=? AND project_id=?').get(p.current_version_id,projectId)) throw new Problem(409,'CURRENT_VERSION_MISSING');
        this.db.prepare('DELETE FROM versions WHERE project_id=? AND id<>? AND is_pinned=0').run(projectId,p.current_version_id);
    }
    pinVersion(project: string, version: string, visitor: string) {
        return this.transaction(() => {
            this.own(project,visitor);
            if (!this.db.prepare('SELECT id FROM versions WHERE project_id=? AND id=?').get(project,version)) throw new Problem(404,'NOT_FOUND');
            this.db.prepare('UPDATE versions SET is_pinned=1 WHERE project_id=? AND id=?').run(project,version);
            return {id:version,isPinned:true};
        });
    }
    restoreVersion(project: string, version: string, visitor: string, revision: number) {
        if (!Number.isSafeInteger(revision) || revision<0) throw new Problem(400,'INVALID_REQUEST');
        return this.transaction(() => {
            const p=this.own(project,visitor);
            const v=this.db.prepare('SELECT * FROM versions WHERE project_id=? AND id=?').get(project,version) as any;
            if (!v) throw new Problem(404,'NOT_FOUND');
            if (!v.is_pinned) throw new Problem(409,'SNAPSHOT_NOT_PINNED');
            if (this.db.prepare("SELECT id FROM tasks WHERE project_id=? AND status IN ('Pending','Running','Validating')").get(project)) throw new Problem(409,'PROJECT_BUSY');
            this.version(version);
            if (p.current_version_id===version) return {currentVersionId:version,revision:p.revision};
            if (p.revision!==revision) throw new Problem(409,'STALE_BASE');
            this.db.prepare('UPDATE projects SET current_version_id=?,revision=revision+1,updated_at=? WHERE id=?').run(version,Date.now(),project);
            this.pruneVersions(project);
            return {currentVersionId:version,revision:p.revision+1};
        });
    }
    archiveAssistant(id: string, seq: number, text: string) {
        this.transaction(() => {
            const t=this.task(id);
            if (!['Running','Validating','Succeeded'].includes(t.status) || !text) return;
            const old=this.db.prepare('SELECT id FROM messages WHERE task_id=? AND assistant_seq=?').get(id,seq) as any;
            if (old) this.db.prepare('UPDATE messages SET content=? WHERE id=?').run(text,old.id);
            else this.db.prepare('INSERT INTO messages(id,project_id,role,content,created_at,task_id,assistant_seq) VALUES(?,?,?,?,?,?,?)').run(uuid(),t.project_id,'assistant',text,Date.now(),id,seq);
        });
    }
    transaction<T>(fn: () => T): T { this.db.exec('BEGIN IMMEDIATE'); try {
        const result = fn();
        this.db.exec('COMMIT');
        return result;
    }
    catch (e) {
        this.db.exec('ROLLBACK');
        throw e;
    } }
    own(id: string, visitor: string) { const p = this.db.prepare('SELECT * FROM projects WHERE id=? AND visitor_id=?').get(id, visitor) as any; if (!p)
        throw new Problem(404, 'NOT_FOUND'); return p; }
    task(id: string): Task { const t = this.db.prepare('SELECT * FROM tasks WHERE id=?').get(id) as Task; if (!t)
        throw new Problem(404, 'NOT_FOUND'); return t; }
    event(id: string, type: string, payload: unknown) { const n = (this.db.prepare('SELECT coalesce(max(seq),0)+1 n FROM events WHERE task_id=?').get(id) as any).n; this.db.prepare('INSERT INTO events VALUES(?,?,?,?)').run(id, n, type, JSON.stringify(payload)); }
    update(id: string, status: string, phase: string | null, state: any) { if (['Succeeded','Failed','Cancelled'].includes(status) && state.dialogueArchiveVersion===1) { const {files,bundle,prompt,report,criteria,...kept}=state; state=kept; if(state.progress) { const {code,text,...progress}=state.progress; state.progress=progress; } } this.db.prepare('UPDATE tasks SET status=?,phase=?,state_json=? WHERE id=?').run(status, phase, JSON.stringify(state), id); }
    executing(id: string) { const t = this.task(id); if (!['Running', 'Validating'].includes(t.status) || t.phase === 'waiting')
        throw new Problem(409, 'TASK_NOT_EXECUTING'); return t; }
    message(project: string, role: string, content: string, taskId?:string) { this.db.prepare('INSERT INTO messages(id,project_id,role,content,created_at,task_id) VALUES(?,?,?,?,?,?)').run(uuid(), project, role, content, Date.now(),taskId??null); }
    create(visitor: string, projectId: string, prompt: string, key: string, newProject = false, sourceVersionId?: string) {
        return this.transaction(() => {
            if (!prompt.trim() || prompt.length > 4000 || !key || !projectId)
                throw new Problem(400, 'INVALID_REQUEST');
            let p = this.db.prepare('SELECT * FROM projects WHERE id=?').get(projectId) as any;
            if (p)
                this.own(projectId, visitor);
            else if (newProject) {
                this.db.prepare('INSERT INTO projects(id,visitor_id,name,current_version_id,revision,updated_at,history_policy) VALUES(?,?,?,NULL,0,?,1)').run(projectId, visitor, prompt.slice(0, 24), Date.now());
                p = this.own(projectId, visitor);
            }
            else
                throw new Problem(404, 'NOT_FOUND');
            const requestHash = hash(JSON.stringify({ prompt, sourceVersionId: sourceVersionId ?? null }));
            const old = this.db.prepare('SELECT * FROM tasks WHERE project_id=? AND request_key=?').get(projectId, key) as any;
            if (old) {
                if (old.request_hash !== requestHash)
                    throw new Problem(409, 'KEY_REUSED');
                return old;
            }
            if (sourceVersionId && sourceVersionId !== p.current_version_id)
                throw new Problem(409, 'PREVIEW_VERSION_CHANGED');
            if (this.db.prepare("SELECT id FROM tasks WHERE project_id=? AND status IN ('Pending','Running','Validating')").get(projectId))
                throw new Problem(409, 'PROJECT_BUSY');
            const queued = (this.db.prepare("SELECT count(*) n FROM tasks WHERE status='Pending'").get() as any).n;
            if (queued >= 20)
                throw new Problem(429, 'QUEUE_FULL');
            const id = uuid();
            const base = p.current_version_id ? this.version(p.current_version_id) : null;
            const state = { dialogueArchiveVersion: 1, prompt, projectKind: base?.kind ?? 'react-vite', baseVersionId: p.current_version_id, snapshotSchema: 2, baseRevision: p.revision, files: base?.files ?? {}, criteria: [], plan: [], calls: 0, tools: 0, executionMs: 0, repairs: 0 };
            this.db.prepare('INSERT INTO tasks VALUES(?,?,\'Pending\',NULL,?,?,?,?)').run(id, projectId, JSON.stringify(state), Date.now(), key, requestHash);
            this.message(projectId, 'user', prompt,id);
            this.event(id, 'task.created', {});
            return this.task(id);
        });
    }
    version(id: string) { const v = this.db.prepare('SELECT * FROM versions WHERE id=?').get(id) as any; if (!v)
        throw new Problem(404, 'NOT_FOUND'); let snapshot: Snapshot; try {
        snapshot = normalizeSnapshot(JSON.parse(v.body_json));
    }
    catch {
        throw new Problem(422, 'VERSION_FORMAT_UNSUPPORTED');
    } return { ...snapshot, id: v.id, projectId: v.project_id, createdAt: v.created_at, isPinned: !!v.is_pinned, changes: v.changes_json ? JSON.parse(v.changes_json) : null }; }
    cancel(id: string) { return this.transaction(() => { const t = this.task(id); if (t.status === 'Cancelled')
        return t; if (!['Pending', 'Running', 'Validating'].includes(t.status))
        throw new Problem(409, 'TERMINAL'); const state = JSON.parse(t.state_json); state.progress = { phase: 'cancelled', message: '任务已取消，原有效应用保持不变', updatedAt: Date.now() }; state.finishedAt = Date.now(); this.update(id, 'Cancelled', null, state); this.event(id, 'task.cancelled', {}); return this.task(id); }); }
    saveGeneratedSnapshot(id: string, snapshot: Snapshot, summary: string) { return this.transaction(() => { const t = this.executing(id), state = JSON.parse(t.state_json), p = this.db.prepare('SELECT * FROM projects WHERE id=?').get(t.project_id) as any; if (state.projectKind !== snapshot.kind)
        throw new Problem(409, 'FORMAT_CHANGED'); if (p.revision !== state.baseRevision)
        throw new Problem(409, 'STALE_BASE'); const versionId = uuid(); this.db.prepare('INSERT INTO versions(id,project_id,body_json,created_at,restore_key,request_hash) VALUES(?,?,?,?,NULL,NULL)').run(versionId, p.id, JSON.stringify(snapshot), Date.now()); this.db.prepare('UPDATE versions SET changes_json=? WHERE id=?').run(JSON.stringify(fileChanges(state.files||{},snapshot.files)),versionId); this.db.prepare('UPDATE projects SET current_version_id=?,revision=revision+1,updated_at=? WHERE id=?').run(versionId, Date.now(), p.id); state.progress = { phase: 'completed', message: '代码已保存，可启动项目预览', updatedAt: Date.now() }; state.finishedAt = Date.now(); this.update(id, 'Succeeded', null, state); this.event(id, 'task.succeeded', { versionId, kind: snapshot.kind }); this.message(p.id, 'assistant', summary + '\n代码已保存。'); this.pruneVersions(p.id); return versionId; }); }
    commit(id: string) {
        return this.transaction(() => {
            const t = this.executing(id), s = JSON.parse(t.state_json), p = this.db.prepare('SELECT * FROM projects WHERE id=?').get(t.project_id) as any;
            if (p.revision !== s.baseRevision)
                throw new Problem(409, 'STALE_BASE');
            if (!s.report?.passed || s.report.hash !== hash(s.bundle) || s.report.criteriaHash !== hash(JSON.stringify(s.criteria)))
                throw new Problem(409, 'NOT_VALIDATED');
            const vid = uuid();
            this.db.prepare('INSERT INTO versions(id,project_id,body_json,created_at,restore_key,request_hash) VALUES(?,?,?,?,NULL,NULL)').run(vid, p.id, JSON.stringify({ files: s.files, bundle: s.bundle, criteria: s.criteria, report: s.report }), Date.now());
            this.db.prepare('UPDATE projects SET current_version_id=?,revision=revision+1,updated_at=? WHERE id=?').run(vid, Date.now(), p.id);
            this.update(id, 'Succeeded', null, s);
            this.event(id, 'task.succeeded', { versionId: vid });
            this.message(p.id, 'assistant', '应用已就绪');
            this.pruneVersions(p.id);
            return vid;
        });
    }
}
