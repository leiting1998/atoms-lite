import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { Store, hash } from '../server/store.js';
test('version API enforces both ownership and project binding; detail hides internal context', async () => { const dir = mkdtempSync(resolve(tmpdir(), 'atoms-api-')); const store = new Store(resolve(dir, 'atoms.sqlite')); store.db.prepare('INSERT INTO visitors VALUES(?,?)').run('owner', hash('test-token')); const t = store.create('owner', 'p', 'private prompt', 'k', true); store.cancel(t.id); store.db.prepare('INSERT INTO projects(id,visitor_id,name,current_version_id,revision,updated_at) VALUES(?,?,?,NULL,0,?)').run('q', 'owner', 'other', Date.now()); store.db.prepare('INSERT INTO versions(id,project_id,body_json,created_at,restore_key,request_hash) VALUES(?,?,?,?,NULL,NULL)').run('v1', 'p', JSON.stringify({ bundle: '<html>legacy</html>' }), Date.now()); store.db.prepare('UPDATE projects SET current_version_id=? WHERE id=?').run('v1', 'p'); store.db.close(); const child = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { env: { ...process.env, PORT: '13098', APP_ORIGIN: 'http://localhost:13098', DATA_DIR: dir }, stdio: 'ignore' }); try {
    let ready = false;
    for (let i = 0; i < 100; i++) {
        try {
            const r = await fetch('http://localhost:13098/api/health');
            if (r.ok) {
                ready = true;
                break;
            }
        }
        catch { }
        await new Promise(r => setTimeout(r, 50));
    }
    assert.ok(ready, 'API started');
    const headers = { cookie: 'atoms_session=test-token' };
    let r = await fetch('http://localhost:13098/api/projects/p/versions/v1', { headers });
    assert.equal(r.status, 200);
    assert.equal((await r.json() as any).kind, 'legacy-html');
    r = await fetch('http://localhost:13098/api/projects/q/versions/v1', { headers });
    assert.equal(r.status, 404);
    const detail = await (await fetch('http://localhost:13098/api/projects/p', { headers })).json() as any;
    assert.deepEqual(detail.versions.map((v:any)=>v.id), ['v1']);
    assert.ok(!('body_json' in detail.versions[0]));
    assert.ok(!('state_json' in detail.task));
    assert.ok(!('files' in detail.state));
    assert.ok(!('prompt' in detail.state));const stream=await fetch('http://localhost:13098/api/projects/p/stream',{headers});assert.match(stream.headers.get('content-type')||'',/text\/event-stream/);const reader=stream.body!.getReader();const first=await reader.read();assert.match(new TextDecoder().decode(first.value),/event: snapshot/);await reader.cancel();
    const guest = await fetch('http://localhost:13098/api/session');
    const cookie = guest.headers.get('set-cookie')!.split(';')[0];
    r = await fetch('http://localhost:13098/api/projects/p/versions/v1', { headers: { cookie } });
    assert.equal(r.status, 404);
    r = await fetch('http://localhost:13098/api/projects/p', { headers: { cookie } });
    assert.equal(r.status, 404);
}
finally {
    child.kill('SIGTERM');
    await new Promise<void>(r => { if (child.exitCode !== null)
        r();
    else
        child.once('exit', () => r()); });
    rmSync(dir, { recursive: true, force: true });
} });
