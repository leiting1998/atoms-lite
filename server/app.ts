import Fastify from 'fastify';
import staticFiles from '@fastify/static';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { Store, Problem, hash, uuid } from './store.js';
import { ModelConfig } from './model-config.js';
import { Generator } from './generate.js';
export async function createApp(schedule: (job: Promise<void>) => void = job => { void job.catch(() => console.error('Task execution unavailable')); }, remaining: () => number = () => Infinity, providedStore?: Store) {
    const production = process.env.NODE_ENV === 'production';
    const deploymentHost = process.env.VERCEL_ENV === 'preview' ? process.env.VERCEL_URL : process.env.VERCEL_PROJECT_PRODUCTION_URL;
    const origin = process.env.APP_ORIGIN || (deploymentHost ? 'https://' + deploymentHost : production ? '' : 'http://localhost:5173');
    if (!origin)
        throw Error('APP_ORIGIN is required in production');
    const store = providedStore ?? new Store(process.env.DATABASE_URL || '');
    const data = resolve(process.env.VERCEL ? '/tmp/atoms' : process.env.DATA_DIR || 'data');
    mkdirSync(data, { recursive: true });
    const config = new ModelConfig(data), generator = new Generator(store, config, data);
    const app = Fastify({ bodyLimit: 600000 });
    app.setErrorHandler((error, req, reply) => { const e = error as any; if (!(e instanceof Problem)) console.error('API failure', {code:e.code, name:e.name, message:String(e.message).split(process.env.DATABASE_URL||'__unset__').join('[redacted]').slice(0,200)}); const status = e instanceof Problem ? e.status : e.statusCode >= 400 && e.statusCode < 500 ? e.statusCode : 500; reply.status(status).send({ code: e instanceof Problem ? e.code : status === 500 ? 'INTERNAL' : 'INVALID_REQUEST', message: e instanceof Problem ? e.message : '服务暂时不可用' }); });
    async function visitor(req: any) { const token = req.headers.cookie?.split(';').map((x: string) => x.trim()).find((x: string) => x.startsWith('atoms_session='))?.slice(14); const id = await store.visitor(hash(token || '')); if (!id)
        throw new Problem(401, 'SESSION_REQUIRED'); return id; }
    app.addHook('preHandler', async (req, reply) => { if (!req.url.startsWith('/api/'))
        return; reply.header('Cache-Control', 'no-store'); if (req.method === 'POST' && (req.headers.origin !== origin || !req.headers['content-type']?.startsWith('application/json')))
        throw new Problem(403, 'INVALID_ORIGIN'); if (!['/api/health', '/api/session'].includes(req.url.split('?')[0]))
        await visitor(req); });
    app.get('/api/session', async (req, reply) => { try {
        return { id: await visitor(req) };
    }
    catch (e) {
        if (!(e instanceof Problem))
            throw e;
        const token = randomBytes(32).toString('hex'), id = uuid();
        await store.addVisitor(id, hash(token));
        reply.header('Set-Cookie', `atoms_session=${token}; HttpOnly; SameSite=Lax; Path=/${production ? '; Secure' : ''}`);
        return { id };
    } });
    app.get('/api/health', async () => { await store.transaction(tx => tx.query('SELECT id FROM atoms.visitors LIMIT 1')); return { ready: config.status().configured, planningProtocol: 'pi-plan-mode-v1', mode: production ? 'production' : 'development', modelConfigured: config.status().configured, reason: config.status().configured ? '' : '请配置服务端模型密钥' }; });
    app.get('/api/model-config', async () => config.status());
    app.post('/api/model-config', async (req) => config.save(req.body as any));
    app.post('/api/model-config/test', async () => { if (production)
        throw new Problem(403, 'CONFIG_MANAGED_BY_DEPLOYMENT'); return config.test(); });
    app.get('/api/projects', async (req) => store.list(await visitor(req), String((req.query as any).q || '')));
    app.get('/api/projects/:id', async (req) => store.detail((req.params as any).id, await visitor(req)));
    app.get('/api/projects/:id/versions/:vid', async (req) => { const { id, vid } = req.params as any; await store.own(id, await visitor(req)); const v = await store.version(vid); if (v.projectId !== id)
        throw new Problem(404, 'NOT_FOUND'); return v; });
    app.post('/api/projects/:id/versions/:vid/pin', async (req) => { const { id, vid } = req.params as any; return store.pinVersion(id, vid, await visitor(req)); });
    app.post('/api/projects/:id/versions/:vid/restore', async (req) => { const { id, vid } = req.params as any; return store.restoreVersion(id, vid, await visitor(req), (req.body as any)?.expectedRevision); });
    async function create(req: any, fresh: boolean) { if (!config.status().configured)
        throw new Problem(503, 'MODEL_KEY_REQUIRED'); const b = req.body || {}; const task = await store.create(await visitor(req), fresh ? b.id : req.params.id, b.prompt, b.idempotencyKey, fresh, b.sourceVersionId); schedule(generator.runTask(task.id, remaining())); return { id: task.id, project_id: task.project_id, status: task.status, created_at: task.created_at }; }
    app.post('/api/projects', req => create(req, true));
    app.post('/api/projects/:id/tasks', req => create(req, false));
    app.post('/api/tasks/:id/cancel', async (req) => { const id = (req.params as any).id; await store.own((await store.task(id)).project_id, await visitor(req)); const t = await store.cancel(id); generator.cancel(id); return { id: t.id, status: t.status }; });
    if (!process.env.VERCEL && existsSync(resolve('dist')))
        await app.register(staticFiles, { root: resolve('dist') });
    app.setNotFoundHandler((req, reply) => { if (!process.env.VERCEL && !req.url.startsWith('/api/') && existsSync(resolve('dist/index.html')))
        return reply.sendFile('index.html'); return reply.status(404).send({ code: 'NOT_FOUND' }); });
    if (!providedStore)
        app.addHook('onClose', () => store.db.close());
    return app;
}
