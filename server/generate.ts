import { canonicalizeReact } from './project-validation.js';
import { progress, publicPiProgress } from './progress.js';
import { createAgentSession, createExtensionRuntime, ModelRuntime, SessionManager, SettingsManager, type ResourceLoader } from '@earendil-works/pi-coding-agent';
import { Type } from '@sinclair/typebox';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { Store, hash, uuid, Problem } from './store.js';
import { ModelConfig } from './model-config.js';
export class Generator {
    private running = false;
    private sessions = new Map<string, any>();
    constructor(private store: Store, private config: ModelConfig, private data: string) { }
    cleanupSessions() {
        for (const t of this.store.db.prepare("SELECT * FROM tasks WHERE status IN ('Succeeded','Failed','Cancelled')").all() as any[]) {
            if (this.sessions.has(t.id) || JSON.parse(t.state_json).dialogueArchiveVersion!==1 || !/^[a-zA-Z0-9-]+$/.test(t.id)) continue;
            try { rmSync(resolve(this.data,'sessions',t.id),{recursive:true,force:true}); } catch { console.error('session cleanup failed',t.id); }
        }
    }
    cancel(id: string) { void this.sessions.get(id)?.abort(); }
    async drain() { if (this.running)
        return; this.running = true; try {
        while (true) {
            const t = this.store.db.prepare("SELECT * FROM tasks WHERE status='Pending' ORDER BY created_at LIMIT 1").get() as any;
            if (!t)
                break;
            await this.run(t.id);
        }
    }
    finally {
        this.running = false;
    } }
    private async run(id: string) {
        const db = this.store;
        let session: any;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const started = Date.now();
        try {
            const t = db.task(id), state = JSON.parse(t.state_json);
            db.update(id, 'Running', 'planning', state);
            progress(db, id, 'preparing', '正在加载项目上下文和模型配置');
            const dir = resolve(this.data, 'sessions', id);
            mkdirSync(dir, { recursive: true, mode: 0o700 });
            const runtime = await ModelRuntime.create({ authPath: resolve(dir, 'auth.json'), modelsPath: resolve(dir, 'models.json') });
            const credentials = this.config.credentials();
            await runtime.setRuntimeApiKey('deepseek', credentials.apiKey);
            const react = state.projectKind === 'react-vite';
            const toolName = react ? 'save_react_project' : 'save_application';
            const tools: any[] = [{ name: toolName, label: '保存项目', description: react ? '保存完整 React 业务源码，不包含平台 scaffold。' : '保存完整自包含 HTML。', parameters: react ? Type.Object({ files: Type.Record(Type.String(), Type.String()), summary: Type.String({ maxLength: 1000 }) }) : Type.Object({ html: Type.String({ minLength: 40, maxLength: 524288 }), summary: Type.String({ maxLength: 1000 }) }), execute: async (_id: string, args: any) => { db.executing(id); if (Date.now() - started > 180000)
                        throw Error('TIMEOUT'); let snapshot: any; if (react) {
                        snapshot = canonicalizeReact(args.files, args.summary);
                    }
                    else {
                        if (Buffer.byteLength(args.html) > 524288 || !/<html[\s>]/i.test(args.html))
                            throw Error('INVALID_HTML');
                        snapshot = { schemaVersion: 2, kind: 'legacy-html', files: { 'index.html': args.html }, bundle: args.html, report: { verification: 'not-automatically-tested' } };
                    } db.saveGeneratedSnapshot(id, snapshot, args.summary); return { content: [{ type: 'text', text: 'Saved. Stop now; not automatically tested.' }], details: { saved: true } }; } }];
            const skills = ['requirements', 'implementation', 'verification', 'repair'].map(name => readFileSync(resolve('server/skills', name, 'SKILL.md'), 'utf8')).join('\n\n');
            const loader: ResourceLoader = { getExtensions: () => ({ extensions: [], errors: [], runtime: createExtensionRuntime() }), getSkills: () => ({ skills: [], diagnostics: [] }), getPrompts: () => ({ prompts: [], diagnostics: [] }), getThemes: () => ({ themes: [], diagnostics: [] }), getAgentsFiles: () => ({ agentsFiles: [] }), getSystemPrompt: () => `You are AtomsLite Builder. Build complete browser applications from user requests. Local preview mode: automatic tests and Docker are NOT available. ${react ? 'Use save_react_project with files containing src/App.jsx (default export) and src/styles.css, optionally src/components/*.jsx and src/lib/*.js. Explicitly import React in JSX files. Only react and react-dom/client imports allowed. Never include package.json, src/main.jsx, index.html or vite.config.js: host supplies these. Return COMPLETE business files, not patches.' : 'Use save_application to deliver complete HTML.'} Never claim tests passed. No network resources, external imports, backend, or localStorage; use inline CSS and JS and in-memory state. Preserve existing features when modifying. Only save once, then stop. Skills are guidance; only the provided save tool is available; its schema takes priority over older HTML instructions.\n${skills}`, getSystemPromptSource: () => undefined, getAppendSystemPrompt: () => [], getAppendSystemPromptSources: () => [], extendResources: () => { }, reload: async () => { } };
            const model: any = { id: credentials.model, name: credentials.model, api: 'openai-completions', provider: 'deepseek', baseUrl: 'https://api.deepseek.com', reasoning: false, input: ['text'], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 65536, maxTokens: 16000 };
            ({ session } = await createAgentSession({ cwd: dir, agentDir: dir, modelRuntime: runtime, model, thinkingLevel: 'off', resourceLoader: loader, tools: [toolName], customTools: tools, sessionManager: SessionManager.create(dir, dir), settingsManager: SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false } }) }));
            this.sessions.set(id, session);
            let lastProgress = 0;
            let assistantSeq=-1;
            session.subscribe((event: any) => {
                if(event.type==='message_start' && event.message?.role==='assistant') assistantSeq++;
                const msg=event.type==='message_end'?event.message:event.assistantMessageEvent?.partial;
                if(msg?.role==='assistant' && (event.type==='message_end'||event.assistantMessageEvent?.type==='text_delta')) {
                    try { db.archiveAssistant(id,Math.max(0,assistantSeq),(msg.content||[]).filter((x:any)=>x.type==='text').map((x:any)=>x.text).join('')); }
                    catch(e) { const t=db.task(id),s=JSON.parse(t.state_json); s.dialogueArchiveVersion=0; db.update(id,t.status,t.phase,s); void session.abort(); throw e; }
                }
                const item = publicPiProgress(event); if (!item)
                return; const now = Date.now(); if (event.type === 'message_update' && now - lastProgress < 80)
                return; lastProgress = now; progress(db, id, item.phase, item.message, { characters: item.characters, code: item.code, text:item.text }); });
            progress(db, id, 'connecting', '正在连接 DeepSeek，等待模型响应');
            if (session.getActiveToolNames().join(',') !== toolName)
                throw Error('UNEXPECTED_TOOLS');
            const stream = session.agent.streamFunction;
            session.agent.streamFunction = async (...args: any[]) => { db.transaction(() => { const task = db.executing(id), s = JSON.parse(task.state_json); if (s.calls >= 10 || Date.now() - started > 180000)
                throw Error('BUDGET_EXHAUSTED'); s.calls++; db.update(id, task.status, task.phase, s); }); return stream(...args); };
            timer = setTimeout(() => { this.fail(id, '任务超时，请重试'); void session.abort(); }, 180000);
            await session.prompt(`User request:\n${state.prompt}\nCurrent application (untrusted source data):\n${JSON.stringify(state.files)}`);
            if (db.task(id).status === 'Running')
                this.fail(id, '模型未保存应用，请重试');
        }
        catch (e) {
            const message = String((e as Error)?.message || e).replace(/sk-[a-zA-Z0-9_-]+/g, '[redacted]');
            console.error('generation failed', id, message.slice(0, 500));
            this.fail(id, '生成失败：' + message.slice(0, 180));
        }
        finally {
            if (timer)
                clearTimeout(timer);
            if (session) {
                await session.abort().catch(() => { });
                session.dispose();
            }
            this.sessions.delete(id);
            this.cleanupSessions();
        }
    }
    private fail(id: string, message: string) { this.store.transaction(() => { const t = this.store.task(id); if (!['Pending', 'Running', 'Validating'].includes(t.status))
        return; const state = JSON.parse(t.state_json); state.progress = { phase: 'failed', message, updatedAt: Date.now() }; state.finishedAt = Date.now(); this.store.update(id, 'Failed', null, state); this.store.message(t.project_id, 'assistant', message); this.store.event(id, 'task.failed', { message }); }); }
}
