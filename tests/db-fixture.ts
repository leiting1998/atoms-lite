import {test as nodeTest} from 'node:test';
import {Store,hash,uuid} from '../server/store.js';
import {readFileSync} from 'node:fs';
import pg from 'pg';
import {canonicalizeReact} from '../server/project-validation.js';
export const test:typeof nodeTest=((name:any,fn:any)=>nodeTest(name,{skip:!process.env.TEST_DATABASE_URL},fn)) as any;
export const snapshot=(text='Before')=>canonicalizeReact({'src/App.jsx':`import React from 'react';export default function App(){return <h1>${text}</h1>}`,'src/styles.css':''});
export async function fixture(){
 const url=process.env.TEST_DATABASE_URL;if(!url)throw Error('TEST_DATABASE_URL required');
 const store=new Store(url),schema='test_'+uuid().replaceAll('-','');
 // Each fixture owns an isolated schema; production SQL and real PostgreSQL locks remain in use.
 const pool=store.db.pool;pool.options.max=4;const connect=pool.connect.bind(pool);
 const setup=await connect();try{await setup.query(readFileSync('supabase/migrations/001_initial.sql','utf8').replaceAll('atoms',schema))}finally{setup.release()}
 (pool as any).connect=async()=>{const client=await connect();const query=client.query.bind(client);(client as any).query=(text:any,values?:any)=>query(typeof text==='string'?text.replaceAll('atoms.',schema+'.'):text,values);const release=client.release.bind(client);client.release=(error?:Error|boolean)=>{client.query=query;release(error)};return client};
 await store.addVisitor('v',hash('test-token'));
 return {s:store,async close(){await store.transaction(async tx=>{await tx.query('DROP SCHEMA '+schema+' CASCADE')});await store.db.close()}};
}
export async function save(s:Store,key:string,text='Before'){const t=await s.create('v','p','change',key,true);const token=await s.claim(t.id);if(!token)throw Error('claim failed');const id=await s.finishSuccess(t.id,token,snapshot(text),true,{phase:'checking',todos:[{completed:true}]});return {t,id,token}}
