import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store, hash } from '../server/store.js';
import { canonicalizeReact } from '../server/project-validation.js';
const snapshot = () => canonicalizeReact({ 'src/App.jsx': "import React from 'react';export default function App(){return <h1>Test</h1>}", 'src/styles.css': '' });
test('React save, version restore read and cancellation protection', () => { const s = new Store(':memory:'); try {
    s.db.prepare('INSERT INTO visitors VALUES(?,?)').run('v', hash('x'));
    const t = s.create('v', 'p', 'test', 'k', true);
    s.update(t.id, 'Running', 'editing', JSON.parse(t.state_json));
    const id = s.saveGeneratedSnapshot(t.id, snapshot(), 'done');
    assert.equal(s.version(id).kind, 'react-vite');
    const next = s.create('v', 'p', 'change', 'k2');
    assert.equal(JSON.parse(next.state_json).projectKind, 'react-vite');
    s.cancel(next.id);
    assert.throws(() => s.saveGeneratedSnapshot(next.id, snapshot(), 'late'));
    assert.equal(s.own('p', 'v').current_version_id, id);
}
finally {
    s.db.close();
} });
test('legacy projects retain HTML format during iteration', () => { const s = new Store(':memory:'); try {
    s.db.prepare('INSERT INTO visitors VALUES(?,?)').run('v', hash('x'));
    s.db.prepare('INSERT INTO projects(id,visitor_id,name,current_version_id,revision,updated_at) VALUES(?,?,?,NULL,0,?)').run('old', 'v', 'Legacy', Date.now());
    s.db.prepare('INSERT INTO versions(id,project_id,body_json,created_at,restore_key,request_hash) VALUES(?,?,?,?,NULL,NULL)').run('old-version', 'old', JSON.stringify({ files: { 'index.html': '<html>old</html>' }, bundle: '<html>old</html>', report: {} }), Date.now());
    s.db.prepare('UPDATE projects SET current_version_id=? WHERE id=?').run('old-version', 'old');
    const t = s.create('v', 'old', 'change old HTML', 'k');
    assert.equal(JSON.parse(t.state_json).projectKind, 'legacy-html');
    s.update(t.id, 'Running', 'editing', JSON.parse(t.state_json));
    assert.throws(() => s.saveGeneratedSnapshot(t.id, snapshot(), 'wrong format'));
    const id = s.saveGeneratedSnapshot(t.id, { schemaVersion: 2, kind: 'legacy-html', files: { 'index.html': '<html>new</html>' }, bundle: '<html>new</html>', report: {} }, 'updated');
    assert.equal(s.version(id).kind, 'legacy-html');
}
finally {
    s.db.close();
} });
