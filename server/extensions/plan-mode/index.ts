import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { extractTodoItems, markCompletedSteps, type TodoItem } from './utils.js';
export type WebPlan = {
    phase: 'planning' | 'executing' | 'checking' | 'saved' | 'failed' | 'cancelled';
    todos: TodoItem[];
};
export const completionText = (m: any) => (m?.content || []).map((c: any) => c.type === 'text' ? c.text : c.type === 'thinking' ? c.thinking || '' : '').join('\n');
export const visibleText = (m: any) => (m?.content || []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('\n');
/** Headless adaptation of Pi 1.7.0 plan-mode: reuse Plan/DONE parsing and extension event flow. */
export function webPlanMode(state: WebPlan, guard: () => void, publish: () => void, guardAsync: () => Promise<void> = async () => guard()) {
    return (pi: ExtensionAPI) => {
        // Pi snapshots callable tools per agent run. Keep the registry stable; enforce read-only below.
        pi.on('session_start', () => { pi.setActiveTools(['read', 'edit', 'write']); });
        let lastPreview = 0;
        pi.on('message_update', e => { guard(); if (state.phase !== 'planning' || e.assistantMessageEvent.type !== 'text_delta')
            return; const text = visibleText(e.message); const end = text.lastIndexOf('\n'); if (end < 0)
            return; const todos = extractTodoItems(text.slice(0, end + 1)); if (!todos.length || Date.now() - lastPreview < 100)
            return; if (JSON.stringify(todos) !== JSON.stringify(state.todos)) {
            lastPreview = Date.now();
            state.todos = todos;
            publish();
        } });
        pi.on('message_update', e => { guard(); if (state.phase !== 'executing' || !['text_delta', 'thinking_delta'].includes(e.assistantMessageEvent.type))
            return; const text = completionText(e.message); if (markCompletedSteps(text.replace(/\[DONE[^\]]*$/i, ''), state.todos) > 0) {
            pi.appendEntry('plan-mode', { ...state });
            publish();
        } });
        pi.on('message_end', e => { guard(); if (state.phase !== 'planning' || !(e.message as any).content?.some((c: any) => c.type === 'toolCall'))
            return; const todos = extractTodoItems(visibleText(e.message)); if (!todos.length)
            return; state.todos = todos; state.phase = 'executing'; pi.appendEntry('plan-mode', { ...state }); publish(); });
        pi.on('context', e => { if (state.phase !== 'executing')
            return; const remaining = state.todos.filter(t => !t.completed); return { messages: [...e.messages, { role: 'user' as const, content: [{ type: 'text' as const, text: '[Pi plan-mode 执行状态] 继续完成剩余需求，不要重复规划。每完成一项，立即在本轮输出 [DONE:n]（n为原清单序号），然后再继续其他项。不要等全部文件写完才集中标记。尚未实现的项目不得标记完成。\n' + remaining.map(t => `${t.step}. ${t.text}`).join('\n') }], timestamp: Date.now() }] }; });
        pi.on('tool_call', async (e) => { try {
            await guardAsync();
        }
        catch {
            return { block: true, reason: 'TASK_NOT_EXECUTING' };
        } guard(); if (state.phase === 'planning' && e.toolName !== 'read')
            return { block: true, reason: 'PLAN_READ_ONLY' }; });
        pi.on('turn_end', e => { guard(); if (state.phase === 'executing') {
            markCompletedSteps(completionText(e.message), state.todos);
            pi.appendEntry('plan-mode', { ...state });
            publish();
        } });
        pi.on('agent_end', async (e) => { await guardAsync(); guard(); if (state.phase !== 'planning')
            return; const m = [...e.messages].reverse().find((m: any) => m.role === 'assistant'); const todos = extractTodoItems(visibleText(m)); if (!todos.length)
            return; state.todos = todos; state.phase = 'executing'; pi.appendEntry('plan-mode', { ...state }); pi.setActiveTools(['read', 'edit', 'write']); publish(); pi.sendMessage({ customType: 'plan-mode-execute', content: '按上述需求清单自动执行。使用read按需读取，edit精确修改，write创建文件；不修改平台scaffold。每完成一项立即输出对应 [DONE:n]，不要等所有项目完成才集中输出；无需额外逐步播报。全部完成后停止，由平台检查保存。', display: false }, { triggerTurn: true, deliverAs: 'followUp' }); });
    };
}
