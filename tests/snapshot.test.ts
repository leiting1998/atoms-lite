import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canonicalizeReact, normalizeSnapshot } from '../server/project-validation.js';
import { toSandpack } from '../src/sandpack-adapter.js';
import { scaffold } from '../shared/project-profile.js';
const candidate = { 'src/App.jsx': "import React from 'react'; export default function App(){return <h1>Hello React</h1>}", 'src/styles.css': 'body{color:black}' };
test('complete Vite project and preview graph separate build config', () => { const s = canonicalizeReact(candidate); assert.equal(s.files['vite.config.js'], scaffold['vite.config.js']); const p = toSandpack(s); assert.ok(!('/vite.config.js' in p.files)); assert.equal(p.customSetup.entry, '/src/main.jsx'); assert.deepEqual(normalizeSnapshot(s), s); });
test('reject candidate build imports, missing modules, scaffold edits and paths', () => { for (const source of ["import 'vite'", "import '../vite.config.js'", "import './missing.jsx'"]) {
    assert.throws(() => canonicalizeReact({ ...candidate, 'src/App.jsx': source }));
} assert.throws(() => canonicalizeReact({ ...candidate, 'vite.config.js': 'bad' })); assert.throws(() => canonicalizeReact({ ...candidate, '../bad.js': 'bad' })); const s = canonicalizeReact(candidate); s.files['src/main.jsx'] = 'bad'; assert.throws(() => normalizeSnapshot(s)); });
test('legacy format is preserved and unsupported/conflicting formats rejected', () => { assert.equal(normalizeSnapshot({ bundle: '<html>Hello</html>' }).kind, 'legacy-html'); assert.throws(() => normalizeSnapshot({ bundle: 'a', files: { 'index.html': 'b' } })); assert.throws(() => normalizeSnapshot({ schemaVersion: 5 })); });
