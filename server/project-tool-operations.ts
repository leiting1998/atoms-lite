import { relative, resolve } from 'node:path';
import { createReadToolDefinition, createEditToolDefinition, createWriteToolDefinition } from '@earendil-works/pi-coding-agent';
import { scaffold } from '../shared/project-profile.js';
import { canonicalizeReact } from './project-validation.js';
import { Store, Problem } from './store.js';
import type { Snapshot } from '../shared/project-snapshot.js';
export function projectOperations(store: Store, id: string, root: string, base: Record<string, string>, kind: string, canWrite: () => boolean, token: string, guardLocal: () => void = () => { }) {
    const baseline = kind === 'react-vite' ? { ...base, ...scaffold } : base;
    const files = new Map(Object.entries(baseline));
    let frozen = false;
    function guard() { guardLocal(); if (frozen)
        throw new Problem(409, 'WORKSPACE_CLOSED'); }
    function path(p: string, write = false) { guard(); const key = relative(root, resolve(root, p)); if ((!key && write) || key.startsWith('..') || key.startsWith('/') || key.includes('\\') || key.includes('\0'))
        throw new Problem(400, 'PROJECT_PATH_DENIED'); if (!write && (!key || [...files.keys()].some(p => p.startsWith(key + '/'))))
        return key; const allowed = kind === 'legacy-html' ? key === 'index.html' : /^src\/(App\.jsx|styles\.css|components\/[A-Za-z0-9_-]+\.jsx|lib\/[A-Za-z0-9_-]+\.js)$/.test(key) || (!write && Object.hasOwn(scaffold, key)); if (!allowed)
        throw new Problem(400, 'PROJECT_PATH_DENIED'); return key; }
    const readFile = async (p: string) => { await store.executing(id, token); const key = path(p); if (!key || (!files.has(key) && [...files.keys()].some(p => p.startsWith(key + '/'))))
        return Buffer.from(JSON.stringify({ files: [...files.keys()].filter(p => !key || p.startsWith(key + '/')), note: '仅使用上述相对文件路径读取源码；空项目请直接规划创建，不要继续读取目录。' })); if (!files.has(key))
        throw new Problem(404, 'FILE_NOT_FOUND: ' + key + ' 尚未创建；执行阶段请使用 write 新建，不要重复读取。'); return Buffer.from(files.get(key)!); };
    const access = async (p: string) => { await readFile(p); };
    const writeFile = async (p: string, content: string) => { await store.executing(id, token); const key = path(p, true); if (!canWrite())
        throw new Problem(409, 'PLAN_READ_ONLY'); if (typeof content !== 'string' || content.includes('\0') || Buffer.byteLength(content) > (kind === 'legacy-html' ? 524288 : 131072))
        throw new Problem(400, 'FILE_TOO_LARGE'); const next = new Map(files); next.set(key, content); if (next.size > 32 || Buffer.byteLength(JSON.stringify(Object.fromEntries(next))) > 524288)
        throw new Problem(400, 'PROJECT_TOO_LARGE'); files.set(key, content); };
    return { files, freeze: () => { frozen = true; }, list: () => [...files].map(([path, s]) => ({ path, bytes: Buffer.byteLength(s), readOnly: kind === 'react-vite' && Object.hasOwn(scaffold, path) })), changed: () => [...new Set([...Object.keys(baseline), ...files.keys()])].filter(p => baseline[p] !== files.get(p)), snapshot: (summary = ''): Snapshot => { if (kind === 'legacy-html') {
            const html = files.get('index.html') || '';
            if (!/<html[\s>]/i.test(html))
                throw new Problem(422, 'INVALID_HTML');
            return { schemaVersion: 2, kind: 'legacy-html', files: { 'index.html': html }, bundle: html, report: { verification: 'not-automatically-tested' } };
        } return canonicalizeReact(Object.fromEntries([...files].filter(([p]) => !Object.hasOwn(scaffold, p))), summary); }, tools: [createReadToolDefinition(root, { operations: { readFile, access } }), createEditToolDefinition(root, { operations: { readFile, access, writeFile } }), createWriteToolDefinition(root, { operations: { writeFile, mkdir: async (p: string) => { await store.executing(id, token); guard(); if (!canWrite())
                        throw new Problem(409, 'PLAN_READ_ONLY'); const key = relative(root, resolve(root, p)); if (key !== '' && !['src', 'src/components', 'src/lib'].includes(key))
                        throw new Problem(400, 'PROJECT_PATH_DENIED'); } } })] };
}
