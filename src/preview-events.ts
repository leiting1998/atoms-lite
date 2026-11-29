/** Only client-scoped public runtime events, never arbitrary window messages. */
export function previewEvent(message: any): {
    status: 'ready' | 'error';
    message?: string;
} | null {
    if ((message.type === 'action' && message.action === 'show-error') || message.type === 'error' || (message.type === 'done' && message.compilatonError))
        return { status: 'error', message: String(message.message || message.title || '项目编译或运行失败').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, 2000) };
    if (message.type === 'success' || message.type === 'done')
        return { status: 'ready' };
    return null;
}
