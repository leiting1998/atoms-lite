import { projectDisplayPath, codeProgressMessage } from './project-progress.js';
import { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } from '@earendil-works/pi-coding-agent';
import { mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { Store } from './store.js';
import { ModelConfig } from './model-config.js';
import { projectOperations } from './project-tool-operations.js';
import { webPlanMode, visibleText, type WebPlan } from './extensions/plan-mode/index.js';
export async function runPiBuilder(db: Store, config: ModelConfig, data: string, id: string, sessions: Map<string, any>, offlineStream?: any, runToken?: string) {
    const token = runToken ?? await db.claim(id);
    if (!token)
        return;
    const task = await db.executing(id, token), initial = JSON.parse(task.state_json);
    const plan: WebPlan = { phase: 'planning', todos: [] };
    let session: any, timer: any;
    const start = Date.now();
    const dir = resolve(data, 'sessions', id, token);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    let stopped = false, closed = false, firstError: unknown, tail = Promise.resolve();
    const guardLocal = () => { if (stopped || closed)
        throw Error('TASK_NOT_EXECUTING'); };
    const guardAsync = async () => { guardLocal(); await db.executing(id, token); guardLocal(); };
    const enqueue = (job: () => Promise<void>) => { if (stopped || closed)
        return; tail = tail.then(async () => { if (!stopped)
        await job(); }).catch(e => { firstError ??= e; stopped = true; work.freeze(); void session?.abort().catch(() => { }); }); };
    const flush = async () => { await tail; if (firstError)
        throw firstError; guardLocal(); };
    const publish = (message?: string) => { const snapshot = structuredClone(plan); enqueue(() => db.progress(id, token, { planMode: snapshot, ...(message ? { progress: { message, updatedAt: Date.now() } } : {}) }, snapshot.phase, message ? { type: 'execution.progress', payload: { message, updatedAt: Date.now() } } : undefined)); };
    const work = projectOperations(db, id, dir, initial.files || {}, initial.projectKind, () => plan.phase === 'executing', token, guardLocal);
    let checking = false;
    const cancelTimer = setInterval(() => { if (checking || closed || stopped)
        return; checking = true; void guardAsync().catch(() => { stopped = true; work.freeze(); void session?.abort().catch(() => { }); }).finally(() => { checking = false; }); }, 1000);
    try {
        publish('正在分析需求…');
        const c = config.credentials(), runtime = await ModelRuntime.create({ authPath: resolve(dir, 'auth.json'), modelsPath: resolve(dir, 'models.json') });
        await runtime.setRuntimeApiKey('deepseek', c.apiKey);
        const settings = SettingsManager.inMemory({ extensions: [], skills: [], retry: { enabled: false }, compaction: { enabled: false } });
        const loader = new DefaultResourceLoader({ cwd: dir, agentDir: dir, settingsManager: settings, noExtensions: true, noSkills: true, noThemes: true, noPromptTemplates: true, extensionFactories: [webPlanMode(plan, guardLocal, () => publish(plan.phase === 'planning' ? undefined : '正在实现需求…'), guardAsync)], systemPromptOverride: () => `你是 Builder，使用简体中文。用户输入已提供完整项目目录清单；不要读取当前工作目录或会话目录。目录为空就直接制定新建计划，不要读取不存在文件。只用清单中的相对文件路径读取代码。先只读分析，输出 Plan: 后的编号需求清单，每项描述用户目标，不写文件路径。不要编造新需求。规划完成后系统自动执行，无需用户确认。React允许业务路径src/App.jsx、src/styles.css、src/components/NAME.jsx、src/lib/NAME.js；scaffold由平台提供，不得创建或编辑package.json、index.html、src/main.jsx、vite.config.js。JSX显式import React，仅支持react与react-dom/client外部依赖。HTML项目仅index.html。使用read按需查看，edit局部修改，write新增或大幅重写。新项目目录中只有平台只读基础文件，业务src/App.jsx与src/styles.css尚不存在时直接创建，不要先读取它们。目录清单标记readOnly的文件可读取但不可修改。每完成一个清单项目立即输出其[DONE:n]标记，再继续下一项，不能等全部完成才集中标记。不要输出内部推理或逐步播报，不宣称自动业务测试通过。` });
        await loader.reload();
        const model: any = { id: c.model, name: c.model, api: 'openai-completions', provider: 'deepseek', baseUrl: 'https://api.deepseek.com', reasoning: false, input: ['text'], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 65536, maxTokens: 16000 };
        ({ session } = await createAgentSession({ cwd: dir, agentDir: dir, modelRuntime: runtime, model, thinkingLevel: 'off', resourceLoader: loader, customTools: work.tools as any[], tools: ['read', 'edit', 'write'], sessionManager: SessionManager.create(dir, dir), settingsManager: settings }));
        await session.bindExtensions({});
        sessions.set(id, session);
        let seq = -1, lastCode = 0, lastAssistantAt = 0, lastAssistantSeq = -1;
        const toolCalls = new Map<string, {
            name: string;
            path: string;
        }>();
        session.subscribe((e: any) => { try {
            if (e.type === 'message_start' && e.message?.role === 'assistant')
                seq++;
            if (['message_update', 'message_end'].includes(e.type)) {
                const m = e.message || e.assistantMessageEvent?.partial;
                if (m?.role === 'assistant') {
                    const text = visibleText(m).replace(/\[(?:DONE|已完成)\s*[:：]?\s*\d+\]/gi, '').trim();
                    {
                        const assistantSeq = Math.max(0, seq);
                        if (e.type === 'message_end' || assistantSeq !== lastAssistantSeq || Date.now() - lastAssistantAt >= 1000) {
                            lastAssistantAt = Date.now(); lastAssistantSeq = assistantSeq;
                            enqueue(() => db.archiveAssistant(id, token, assistantSeq, text));
                        }
                    }
                }
                if (e.assistantMessageEvent?.type === 'toolcall_delta' && Date.now() - lastCode > 1000) {
                    const call = m?.content?.filter((x: any) => x.type === 'toolCall').at(-1);
                    const a = call?.arguments;
                    const code = call?.name === 'write' ? a?.content : call?.name === 'edit' ? a?.edits?.map((x: any) => x.newText || '').join('\n') : undefined;
                    if (typeof code === 'string') {
                        lastCode = Date.now();
                        const progress = { code: code.slice(0, 524288), message: codeProgressMessage(a?.path, dir), updatedAt: Date.now() };
                        enqueue(() => db.progress(id, token, { progress }));
                    }
                }
            }
            if (e.type === 'tool_execution_start') {
                const action = ({ read: '读取', edit: '修改', write: '写入' } as Record<string, string>)[e.toolName] || '处理';
                const path = projectDisplayPath(e.args?.path, dir);
                toolCalls.set(e.toolCallId, { name: action, path });
                publish(action + ' ' + path + '…');
            }
            if (e.type === 'tool_execution_end') {
                const call = toolCalls.get(e.toolCallId);
                const reason = e.isError ? String(e.result?.content?.find((c: any) => c.type === 'text')?.text || '工具执行失败').replace(/sk-[\w-]+/g, '[redacted]').split(dir).join('项目目录').slice(0, 240) : '';
                const log = (e.isError ? '失败：' : '完成：') + (call ? call.name + ' ' + call.path : '需求步骤') + (reason ? '；' + reason : '');
                publish(e.isError ? '正在处理文件访问问题…' : '正在继续执行需求…');
                enqueue(() => db.progress(id, token, {}, undefined, { type: 'execution.tool', payload: { message: log, updatedAt: Date.now() } }));
                toolCalls.delete(e.toolCallId);
            }
        }
        catch {
            void session.abort();
        } });
        if (offlineStream)
            session.agent.streamFunction = offlineStream;
        const stream = session.agent.streamFunction;
        session.agent.streamFunction = async (...args: any[]) => { await flush(); if(Date.now()-start>=180000)throw Error('EXECUTION_BUDGET_EXCEEDED');
            await db.reserveCall(id, token); guardLocal(); const options = args[2] || {}; args[2] = { ...options, onPayload: (p: any) => ({ ...p, thinking: { type: 'disabled' } }) }; return stream(...args); };
        timer = setTimeout(() => { stopped = true; work.freeze(); void session.abort(); }, Math.max(1, 180000 - (Date.now() - start)));
        await session.prompt(JSON.stringify({ request: initial.prompt, kind: initial.projectKind, files: work.list() }));
        work.freeze();
        await guardAsync();
        if (plan.phase !== 'executing' || !plan.todos.length || !plan.todos.every(x => x.completed))
            throw Error('需求清单尚未全部完成，未保存修改');
        plan.phase = 'checking';
        publish('正在检查修改结果…');
        const snapshot = work.snapshot('需求已完成');
        publish('项目语法与引用检查通过，正在保存…');
        await flush();
        closed = true;
        clearInterval(cancelTimer);
        await db.finishSuccess(id, token, snapshot, work.changed().length > 0, plan);
    }
    catch (e) {
        const error=e as any; const key=config.credentials().apiKey; console.error('Generation failed',{code:error?.code,name:error?.name,message:String(error?.message||error).split(key||'__unset__').join('[redacted]').split(process.env.DATABASE_URL||'__unset__').join('[redacted]').slice(0,300)});
        stopped = true;
        work.freeze();
        await tail;
        await db.failExecution(id, token, '生成未完成，请重新发送需求').catch(() => { console.error('Task failure persistence unavailable'); });
    }
    finally {
        closed = true;
        clearInterval(cancelTimer);
        work.freeze();
        clearTimeout(timer);
        if (session) {
            await session.abort().catch(() => { });
            session.dispose();
        }
        sessions.delete(id);
        try {
            rmSync(dir, { recursive: true, force: true });
        }
        catch { }
    }
}
