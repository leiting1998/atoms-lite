// Offline SDK probe; no production modules, credentials, network, or user project data.
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve,relative} from 'node:path';
import {ModelRuntime,createAgentSession,DefaultResourceLoader,SessionManager,SettingsManager,createReadToolDefinition,createEditToolDefinition,createWriteToolDefinition} from '@earendil-works/pi-coding-agent';
import {Store,hash} from '../../server/store.ts';
import {canonicalizeReact} from '../../server/project-validation.ts';
const {extractTodoItems,markCompletedSteps}=await import('../../node_modules/@earendil-works/pi-coding-agent/examples/extensions/plan-mode/utils.ts');
const dir=mkdtempSync(resolve(tmpdir(),'pi-plan-probe-'));const base={'src/App.jsx':"import React from 'react';export default function App(){return <h1>Before</h1>}",'src/styles.css':'body { color: blue; }'};const files=new Map(Object.entries(base));let mode='plan',todos=[],blocked=0;const events=[];
function pathOf(p){const path=relative(dir,p);if(path.startsWith('..')||path.startsWith('/')||!files.has(path))throw Error('PROJECT_PATH_DENIED');return path}
const read=async p=>Buffer.from(files.get(pathOf(p)));const access=async p=>{pathOf(p)};const write=async(p,content)=>{if(mode!=='execute')throw Error('PLAN_READ_ONLY');files.set(pathOf(p),typeof content==='string'?content:content.toString())};
const settings=SettingsManager.inMemory({extensions:[],skills:[],retry:{enabled:false},compaction:{enabled:false}});
// Adapt the shipped extension's Plan extraction / turn_end DONE tracking / agent_end transition.
const extension=pi=>{
 pi.on('session_start',()=>{pi.setActiveTools(['read'])});
 pi.on('tool_call',event=>{if(mode==='plan'&&['edit','write'].includes(event.toolName)){blocked++;return {block:true,reason:'PLAN_READ_ONLY'}}});
 pi.on('turn_end',event=>{if(mode==='execute'){markCompletedSteps((event.message.content||[]).filter(x=>x.type==='text').map(x=>x.text).join('\n'),todos);events.push('todo-update')}});
 pi.on('agent_end',event=>{if(mode!=='plan')return;const msg=[...event.messages].reverse().find(m=>m.role==='assistant');todos=extractTodoItems((msg?.content||[]).filter(x=>x.type==='text').map(x=>x.text).join('\n'));if(!todos.length)return;pi.appendEntry('plan-mode',{todos,executing:true});mode='execute';pi.setActiveTools(['read','edit','write']);events.push('automatic-execution');pi.sendMessage({customType:'plan-mode-execute',content:'执行需求计划，使用 edit 修改标题，完成后输出 [DONE:1]。',display:false},{triggerTurn:true,deliverAs:'followUp'})});
};
let session;const store=new Store(process.env.DATABASE_URL||'');
try{
 const loader=new DefaultResourceLoader({cwd:dir,agentDir:dir,settingsManager:settings,noExtensions:true,noSkills:true,noThemes:true,noPromptTemplates:true,extensionFactories:[extension],systemPromptOverride:()=> 'Offline scripted probe.'});await loader.reload();
 const ops={readFile:read,access};const tools=[createReadToolDefinition(dir,{operations:ops}),createEditToolDefinition(dir,{operations:{...ops,writeFile:write}}),createWriteToolDefinition(dir,{operations:{writeFile:write,mkdir:async p=>{if(relative(dir,p).startsWith('..'))throw Error('PROJECT_PATH_DENIED')}}})];
 const runtime=await ModelRuntime.create({authPath:resolve(dir,'auth.json'),modelsPath:resolve(dir,'models.json')});await runtime.setRuntimeApiKey('deepseek','offline-placeholder-not-a-secret');
 ({session}=await createAgentSession({modelRuntime:runtime,cwd:dir,agentDir:dir,model:{id:'offline',name:'offline',api:'openai-completions',provider:'deepseek',baseUrl:'http://invalid',reasoning:false,input:['text'],contextWindow:32000,maxTokens:1000,cost:{input:0,output:0,cacheRead:0,cacheWrite:0}},resourceLoader:loader,tools:['read','edit','write'],customTools:tools,sessionManager:SessionManager.inMemory(dir),settingsManager:settings}));await session.bindExtensions({});session.subscribe(e=>{if(e.type==='tool_execution_end'&&e.isError){if(mode==='plan')blocked++;else throw Error(JSON.stringify(e.result));}});
 let calls=0;
 session.agent.streamFunction=()=>{
  const n=++calls;let content;
  if(n===1)content=[{type:'toolCall',id:'blocked',name:'edit',arguments:{path:'src/App.jsx',edits:[{oldText:'Before',newText:'Forbidden'}]}}];
  else if(n===2)content=[{type:'text',text:'Plan:\n1. 更新页面标题展示内容'}];
  else if(n===3)content=[{type:'toolCall',id:'read',name:'read',arguments:{path:'src/App.jsx'}}];
  else if(n===4)content=[{type:'toolCall',id:'edit',name:'edit',arguments:{path:'src/App.jsx',edits:[{oldText:'Before',newText:'After'}]}}];
  else content=[{type:'text',text:'标题已更新。[DONE:1]'}];
  if(n>5)throw Error('UNEXPECTED_EXTRA_CALL');
  const msg={role:'assistant',content,api:'openai-completions',provider:'deepseek',model:'offline',usage:{input:0,output:0,cacheRead:0,cacheWrite:0,totalTokens:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}},stopReason:content.some(x=>x.type==='toolCall')?'toolUse':'stop',timestamp:Date.now()};
  return {[Symbol.asyncIterator]:async function*(){yield {type:'start',partial:msg};yield {type:'done',reason:msg.stopReason,message:msg}},result:async()=>msg};
 };
 await session.prompt('修改页面标题');
 assert.equal(calls,5);assert.ok(blocked>=1,'planning write must be denied');assert.equal(mode,'execute');assert.equal(todos[0]?.completed,true);assert.match(files.get('src/App.jsx'),/After/);assert.equal(files.get('src/styles.css'),base['src/styles.css']);assert.ok(!session.getActiveToolNames().includes('bash'));await assert.rejects(()=>read(resolve(dir,'../secret')),/PROJECT_PATH_DENIED/);
 await store.addVisitor('probe-'+Date.now(),hash('offline-'+Date.now()));
 const visitor='probe-'+Date.now();await store.addVisitor(visitor,hash(visitor));const project='probe-'+Date.now();const task=await store.create(visitor,project,'probe','k',true);const token=await store.claim(task.id);const snapshot=canonicalizeReact(Object.fromEntries(files));const vid=await store.finishSuccess(task.id,token,snapshot,true,{todos:[{completed:true}]});assert.match((await store.version(vid)).files['src/App.jsx'],/After/);
 const broken={...Object.fromEntries(files),'src/App.jsx':"import Missing from './missing';export default Missing"};assert.throws(()=>canonicalizeReact(broken));assert.equal((await store.own(project,visitor)).current_version_id,vid);
 const cancelled=await store.create(visitor,project,'cancel test','cancel');const cancelToken=await store.claim(cancelled.id);await store.cancel(cancelled.id);await assert.rejects(store.finishSuccess(cancelled.id,cancelToken,snapshot,true,{todos:[{completed:true}]}));assert.equal((await store.own(project,visitor)).current_version_id,vid);
 console.log(JSON.stringify({passed:true,planningWriteBlocked:blocked>=1,cancelledSaveBlocked:true,realPiSession:true,model:'scripted offline, no network',calls,mode,todos,events,unchangedFilePreserved:true,pathEscapeBlocked:true,invalidSnapshotNotSaved:true,versionSaved:true},null,2));
}finally{session?.dispose();await store.db.close();rmSync(dir,{recursive:true,force:true})}
