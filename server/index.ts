import { Generator } from './generate.js';
import { ModelConfig } from './model-config.js';
import Fastify from 'fastify';
import staticFiles from '@fastify/static';
import { mkdirSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { Store, Problem, hash, uuid } from './store.js';
const data = resolve(process.env.DATA_DIR || 'data');
mkdirSync(data, { recursive: true });
const store = new Store(resolve(data, 'atoms.sqlite'));
const app = Fastify({ bodyLimit: 600000 });
const modelConfig = new ModelConfig(data);
const generator = new Generator(store, modelConfig, data);
for (const t of store.db.prepare("SELECT * FROM tasks WHERE status IN ('Running','Validating')").all() as any[]) { const state=JSON.parse(t.state_json); state.finishedAt=Date.now(); store.update(t.id,'Failed',null,state); }
generator.cleanupSessions();
const origin = process.env.APP_ORIGIN || 'http://localhost:3000';
app.setErrorHandler((error, req, reply) => { const e = error as any; reply.status(e.status || e.statusCode || 500).send({ code: e.code || 'INTERNAL', message: e.status ? e.message : '服务暂时不可用' }); });
app.addHook('preHandler', async (req, reply) => { if (!req.url.startsWith('/api/'))
    return; reply.header('Cache-Control', 'no-store'); if (req.method === 'POST' && (req.headers.origin !== origin || !req.headers['content-type']?.startsWith('application/json')))
    throw new Problem(403, 'INVALID_ORIGIN'); if (req.url === '/api/health' || req.url === '/api/session')
    return; visitor(req); });
function visitor(req: any) { const token = req.headers.cookie?.split(';').map((x: string) => x.trim()).find((x: string) => x.startsWith('atoms_session='))?.slice(14); const v = store.db.prepare('SELECT id FROM visitors WHERE token_hash=?').get(hash(token || '')) as any; if (!v)
    throw new Problem(401, 'SESSION_REQUIRED'); return v.id as string; }
app.get('/api/session', async (req, reply) => { try {
    return { id: visitor(req) };
}
catch {
    const token = randomBytes(32).toString('hex'), id = uuid();
    store.db.prepare('INSERT INTO visitors VALUES(?,?)').run(id, hash(token));
    reply.header('Set-Cookie', `atoms_session=${token}; HttpOnly; SameSite=Lax; Path=/${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
    return { id };
} });
app.get('/api/health', async () => ({ ready: modelConfig.status().configured, planningProtocol:'pi-plan-mode-v1', mode: 'local-preview-unverified', modelConfigured: modelConfig.status().configured, reason: modelConfig.status().configured ? '本地沙箱预览模式' : '请在顶部“模型设置”配置 DeepSeek 密钥' }));
// Local-only shared machine configuration. No endpoint returns the secret.
app.get('/api/model-config', async () => modelConfig.status());
app.post('/api/model-config', async (req) => modelConfig.save(req.body as any));
app.post('/api/model-config/test', async () => modelConfig.test());
app.get('/api/projects', async (req) => { const q = String((req.query as any).q || ''); return store.db.prepare('SELECT * FROM projects WHERE visitor_id=? AND name LIKE ? ORDER BY updated_at DESC,id LIMIT 100').all(visitor(req), '%' + q + '%'); });
function projectDetail(id:string,visitorId:string){const p = store.own(id, visitorId); const task = store.db.prepare('SELECT * FROM tasks WHERE project_id=? ORDER BY created_at DESC LIMIT 1').get(id) as any; const events = task ? store.db.prepare('SELECT seq,type,payload FROM events WHERE task_id=? ORDER BY seq DESC LIMIT 60').all(task.id).reverse().map((e: any) => ({ ...e, payload: JSON.parse(e.payload) })) : []; const state = task ? JSON.parse(task.state_json) : null; return { ...p, runs: store.db.prepare('SELECT id,status,state_json FROM tasks WHERE project_id=? ORDER BY rowid').all(id).map((t:any)=>({id:t.id,status:t.status,plan:JSON.parse(t.state_json).planMode,events:store.db.prepare('SELECT seq,payload FROM events WHERE task_id=? ORDER BY seq').all(t.id).map((e:any)=>({seq:e.seq,...JSON.parse(e.payload)})).filter((e:any)=>e.message)})).filter((r:any)=>r.plan), versions: store.db.prepare('SELECT id,created_at,is_pinned AS isPinned FROM versions WHERE project_id=? ORDER BY created_at,id').all(id), events, messages: store.db.prepare('SELECT * FROM messages WHERE project_id=? ORDER BY rowid').all(id), task: task ? { id: task.id, status: task.status, created_at: task.created_at } : null, state: state ? { progress: state.progress, plan: state.plan, calls: state.calls, startedAt: state.startedAt } : null, active: task && ['Pending', 'Running', 'Validating'].includes(task.status) };}
app.get('/api/projects/:id',async req=>projectDetail((req.params as any).id,visitor(req)));
app.get('/api/projects/:id/stream',async(req,reply)=>{
 const id=(req.params as any).id,owner=visitor(req);projectDetail(id,owner);
 reply.hijack();reply.raw.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-cache, no-transform','Connection':'keep-alive','X-Accel-Buffering':'no'});
 let previous='',closed=false;const send=()=>{if(closed||reply.raw.writableLength>1048576)return;try{const detail=projectDetail(id,owner),serialized=JSON.stringify(detail);if(serialized!==previous){previous=serialized;reply.raw.write('event: snapshot\ndata: '+serialized+'\n\n')}}catch{close()}};
 const timer=setInterval(send,100),heartbeat=setInterval(()=>{if(!closed)reply.raw.write(': heartbeat\n\n')},15000);
 function close(){if(closed)return;closed=true;clearInterval(timer);clearInterval(heartbeat);reply.raw.end()}
 reply.raw.on('close',close);send();
});
app.get('/api/projects/:id/versions/:vid', async (req) => { const { id, vid } = req.params as any; store.own(id, visitor(req)); const row = store.db.prepare('SELECT id FROM versions WHERE id=? AND project_id=?').get(vid, id); if (!row)
    throw new Problem(404, 'NOT_FOUND'); return store.version(vid); });
app.post('/api/projects/:id/versions/:vid/pin', async req => { const {id,vid}=req.params as any; return store.pinVersion(id,vid,visitor(req)); });
app.post('/api/projects/:id/versions/:vid/restore', async req => { const {id,vid}=req.params as any; return store.restoreVersion(id,vid,visitor(req),(req.body as any)?.expectedRevision); });
function requireGeneration() { if (!modelConfig.status().configured)
    throw new Problem(503, '请先配置 DeepSeek 密钥'); }
app.post('/api/projects', async (req) => { requireGeneration(); const b = req.body as any; const t = store.create(visitor(req), b.id, b.prompt, b.idempotencyKey, true); void generator.drain(); return t; });
app.post('/api/projects/:id/tasks', async (req) => { requireGeneration(); const b = req.body as any; const t = store.create(visitor(req), (req.params as any).id, b.prompt, b.idempotencyKey, false, b.sourceVersionId); void generator.drain(); return t; });
app.post('/api/tasks/:id/cancel', async (req) => { const id = (req.params as any).id; store.own(store.task(id).project_id, visitor(req)); const result = store.cancel(id); generator.cancel(id); return result; });
if (existsSync(resolve('dist')))
    await app.register(staticFiles, { root: resolve('dist') });
app.setNotFoundHandler((req, reply) => { if (!req.url.startsWith('/api/') && existsSync(resolve('dist/index.html')))
    return reply.sendFile('index.html'); return reply.status(404).send({ code: 'NOT_FOUND' }); });
app.addHook('onClose', async () => { store.db.close(); });
await app.listen({ port: Number(process.env.PORT || 3000), host: '127.0.0.1' });
