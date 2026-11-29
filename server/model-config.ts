import { readFileSync, writeFileSync, existsSync, chmodSync } from 'node:fs';
import { resolve } from 'node:path';
import { Problem } from './store.js';
export const DEEPSEEK_BASE_URL = 'https://api.deepseek.com';
export class ModelConfig {
    private path: string;
    constructor(dataDir: string) { this.path = resolve(dataDir, 'model-config.json'); }
    private read(): {
        apiKey: string;
        model: string;
    } { if (process.env.NODE_ENV !== 'production' && existsSync(this.path)) {
        const c = JSON.parse(readFileSync(this.path, 'utf8'));
        return { apiKey: c.apiKey || '', model: c.model || 'deepseek-flash' };
    } return { apiKey: process.env.DEEPSEEK_API_KEY || process.env.MODEL_API_KEY || '', model: process.env.MODEL_ID || 'deepseek-flash' }; }
    status() { const c = this.read(); return { provider: 'deepseek', baseUrl: DEEPSEEK_BASE_URL, model: c.model, configured: !!c.apiKey, managed: process.env.NODE_ENV === 'production' }; }
    credentials() { return this.read(); }
    save(input: {
        apiKey?: string;
        model?: string;
        clear?: boolean;
    }) { if (process.env.NODE_ENV === 'production')
        throw new Problem(403, 'CONFIG_MANAGED_BY_DEPLOYMENT'); const old = this.read(); const model = input.model?.trim() || old.model; if (!/^[a-zA-Z0-9._-]{1,100}$/.test(model))
        throw new Problem(400, 'INVALID_MODEL'); const key = input.clear ? '' : input.apiKey?.trim() || old.apiKey; if (key.length > 512 || /[\r\n\s]/.test(key))
        throw new Problem(400, 'INVALID_KEY'); writeFileSync(this.path, JSON.stringify({ apiKey: key, model }), { mode: 0o600 }); chmodSync(this.path, 0o600); return this.status(); }
    async test() { const c = this.read(); if (!c.apiKey)
        throw new Problem(400, 'MODEL_KEY_REQUIRED'); try {
        const res = await fetch(DEEPSEEK_BASE_URL + '/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + c.apiKey }, body: JSON.stringify({ model: c.model, messages: [{ role: 'user', content: 'Reply with OK.' }], max_tokens: 8, stream: false }), signal: AbortSignal.timeout(30000) });
        if (!res.ok) {
            if (res.status === 401)
                throw new Problem(400, 'DeepSeek 密钥无效，请检查后重试');
            if (res.status === 402)
                throw new Problem(400, 'DeepSeek 账户余额不足');
            throw new Problem(502, 'DeepSeek 请求失败（HTTP ' + res.status + '）');
        }
        const body = await res.json() as any;
        if (!body.choices?.length)
            throw new Problem(502, 'DeepSeek 未返回有效响应');
        return { ok: true, model: c.model };
    }
    catch (e) {
        if (e instanceof Problem)
            throw e;
        throw new Problem(502, '无法连接 DeepSeek，请检查网络后重试');
    } }
}
