import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Store,hash} from '../server/store.js';
import {canonicalizeReact} from '../server/project-validation.js';
const snapshot=()=>canonicalizeReact({'src/App.jsx':"import React from 'react';export default function App(){return <h1>Hi</h1>}",'src/styles.css':''});
function fixture(){const s=new Store(':memory:');s.db.prepare('INSERT INTO visitors VALUES(?,?)').run('v',hash('x'));return s}
function save(s:Store,key:string){const t=s.create('v','p','change',key,true);s.update(t.id,'Running','editing',JSON.parse(t.state_json));const id=s.saveGeneratedSnapshot(t.id,snapshot(),'saved');return {t,id}}
test('retention, pin, restore, concurrency and restored generation base',()=>{const s=fixture();try{
const a=save(s,'a');s.pinVersion('p',a.id,'v');s.pinVersion('p',a.id,'v');const b=save(s,'b');const before=s.db.prepare('SELECT * FROM messages ORDER BY rowid').all();
assert.equal((s.db.prepare('SELECT count(*) n FROM versions').get() as any).n,2);
assert.throws(()=>s.restoreVersion('p',a.id,'v',0),/STALE_BASE/);
const r=s.restoreVersion('p',a.id,'v',2);assert.equal(r.revision,3);assert.equal(s.restoreVersion('p',a.id,'v',2).revision,3);assert.throws(()=>s.version(b.id));assert.deepEqual(s.db.prepare('SELECT * FROM messages ORDER BY rowid').all(),before);
const next=s.create('v','p','next','c');assert.equal(JSON.parse(next.state_json).baseVersionId,a.id);assert.throws(()=>s.restoreVersion('p',a.id,'v',3),/PROJECT_BUSY/);s.cancel(next.id);assert.throws(()=>s.saveGeneratedSnapshot(next.id,snapshot(),'late'));
assert.ok(!('files' in JSON.parse(s.task(a.t.id).state_json)));
}finally{s.db.close()}});
test('legacy projects never prune and assistant text is updated without duplicates',()=>{const s=fixture();try{
s.db.prepare('INSERT INTO projects(id,visitor_id,name,updated_at) VALUES(?,?,?,?)').run('p','v','old',0);
const a=save(s,'a');s.pinVersion('p',a.id,'v');save(s,'b');s.restoreVersion('p',a.id,'v',2);assert.equal((s.db.prepare('SELECT count(*) n FROM versions').get() as any).n,2);
s.archiveAssistant(a.t.id,0,'partial');s.archiveAssistant(a.t.id,0,'complete');s.archiveAssistant(a.t.id,1,'second');assert.deepEqual(s.db.prepare("SELECT content FROM messages WHERE task_id=? AND role='assistant' ORDER BY assistant_seq").all(a.t.id).map((x:any)=>x.content),['complete','second']);
const t=s.create('v','p','cancel','c');s.update(t.id,'Running',null,JSON.parse(t.state_json));s.archiveAssistant(t.id,0,'visible');s.cancel(t.id);s.archiveAssistant(t.id,0,'late');assert.equal((s.db.prepare('SELECT content FROM messages WHERE task_id=? AND assistant_seq IS NOT NULL').get(t.id) as any).content,'visible');
assert.throws(()=>s.pinVersion('p',a.id,'other'),/NOT_FOUND/);
}finally{s.db.close()}});
test('migration persists policy and does not erase existing messages',()=>{const s=fixture();try{s.db.prepare('INSERT INTO projects(id,visitor_id,name,updated_at) VALUES(?,?,?,?)').run('p','v','old',0);s.message('p','user','original');s.migrateHistory();s.migrateHistory();assert.equal(s.own('p','v').history_policy,0);assert.equal((s.db.prepare('SELECT content FROM messages').get() as any).content,'original')}finally{s.db.close()}});
