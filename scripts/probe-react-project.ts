import { Store, hash, uuid } from '../server/store.js';
import { ModelConfig } from '../server/model-config.js';
import { Generator } from '../server/generate.js';
import { resolve } from 'node:path';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
const db = new Store('data/atoms.sqlite');
const visitor = uuid();
db.db.prepare('INSERT INTO visitors VALUES(?,?)').run(visitor, hash(uuid()));
const task = db.create(visitor, uuid(), '创建简洁的 React Todo 应用，支持新增、删除和完成状态。', uuid(), true);
console.log('React task', task.id);
await new Generator(db, new ModelConfig(resolve('data')), resolve('data')).drain();
const result = db.task(task.id);
console.log('result', result.status);
if (result.status === 'Succeeded') {
    const p = db.own(task.project_id, visitor), v = db.version(p.current_version_id);
    const dir = mkdtempSync(resolve(tmpdir(), 'atoms-react-build-'));
    for (const [path, content] of Object.entries(v.files)) {
        const target = resolve(dir, path);
        mkdirSync(resolve(target, '..'), { recursive: true });
        writeFileSync(target, content);
    }
    writeFileSync('/tmp/atoms-react-probe-location.json', JSON.stringify({ dir, projectId: task.project_id, versionId: v.id, visitor }));
    console.log('standalone project', dir);
}
else
    process.exitCode = 1;
db.db.close();
