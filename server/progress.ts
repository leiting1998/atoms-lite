import { Store } from './store.js';
/** Persist only public lifecycle summaries; never reasoning or arbitrary tool arguments; only generated HTML is previewed as text. */
export function progress(store: Store, id: string, phase: string, message: string, extra: Record<string, unknown> = {}) { store.transaction(() => { const task = store.task(id); if (!['Running', 'Validating'].includes(task.status))
    return; const state = JSON.parse(task.state_json); const changed = state.progress?.message !== message; state.progress = { phase, message, updatedAt: Date.now(), ...extra }; if (!state.startedAt)
    state.startedAt = Date.now(); store.update(id, task.status, phase, state); if (changed)
    store.event(id, 'execution.progress', { phase, message, updatedAt: state.progress.updatedAt }); }); }
export function publicPiProgress(event: any): {
    phase: string;
    message: string;
    characters?: number;
    code?: string;
    text?:string;
} | null {
    if (event.type === 'message_start' && event.message?.role === 'assistant')
        return { phase: 'connecting', message: '请求已发送，等待模型输出…' };
    if (event.type === 'tool_execution_start')
        return { phase: 'saving', message: '正在保存应用文件' };
    if (event.type === 'tool_execution_end' && event.isError)
        return { phase: 'generating', message: '保存未成功，模型正在处理工具反馈' };
    if (event.type === 'message_update') {
        const e = event.assistantMessageEvent;
        if (e?.type === 'toolcall_delta') {
            const call = e.partial?.content?.find((x: any) => x.type === 'toolCall' && ['save_application', 'save_react_project'].includes(x.name));
            const files = call?.name === 'save_react_project' ? call.arguments?.files : null;
            const entry = files && typeof files === 'object' ? Object.entries(files).filter(([, v]) => typeof v === 'string').at(-1) : null;
            const code = (typeof entry?.[1] === 'string' ? entry[1] : typeof call?.arguments?.html === 'string' ? call.arguments.html : '').slice(0, 524288);
            return { phase: 'generating', message: '生成 ' + (entry?.[0] || 'index.html'), characters: code.length, code };
        }
        if (e?.type === 'text_delta')
            return { phase: 'responding', message: '正在接收模型响应', text:(e.partial?.content||[]).filter((x:any)=>x.type==='text').map((x:any)=>x.text).join('').slice(0,32000) }; 
    }
    return null;
}
