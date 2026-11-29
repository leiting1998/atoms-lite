import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve} from 'node:path';
import {chromium} from 'playwright';
import {Store,hash} from '../server/store.js';
import {canonicalizeReact} from '../server/project-validation.js';
test('History UI pins, restores and downloads complete current source',async()=>{
 const dir=mkdtempSync(resolve(tmpdir(),'atoms-history-'));const store=new Store(resolve(dir,'atoms.sqlite'));
 store.db.prepare('INSERT INTO visitors VALUES(?,?)').run('visitor',hash('history-token'));
 const save=(key:string)=>{const t=store.create('visitor','p','history',key,true);store.update(t.id,'Running',null,JSON.parse(t.state_json));return store.saveGeneratedSnapshot(t.id,canonicalizeReact({'src/App.jsx':`import React from 'react';export default function App(){return <h1>${key}</h1>}`,'src/styles.css':'body {color:blue}'}),'saved')};
 const first=save('first');store.pinVersion('p',first,'visitor');const second=save('second');const latest=store.db.prepare('SELECT * FROM tasks ORDER BY rowid DESC LIMIT 1').get() as any;const ls=JSON.parse(latest.state_json);ls.planMode={phase:'saved',todos:[{step:1,text:'更新页面标题展示内容',completed:true}]};store.update(latest.id,'Succeeded',null,ls);store.event(latest.id,'execution.progress',{message:'已检查并保存修改'});store.db.close();
 const child=spawn(process.execPath,['--import','tsx','server/index.ts'],{env:{...process.env,PORT:'13109',APP_ORIGIN:'http://localhost:13109',DATA_DIR:dir},stdio:'pipe'});
 let browser;
 try{
  for(let i=0;i<80;i++){try{const r=await fetch('http://localhost:13109/api/health');if(r.ok)break}catch{}await new Promise(r=>setTimeout(r,100))}
  browser=await chromium.launch({headless:true,...(existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')?{channel:'chrome'}:{})});const context=await browser.newContext({acceptDownloads:true});await context.addCookies([{name:'atoms_session',value:'history-token',domain:'localhost',path:'/'}]);const page=await context.newPage();page.on('pageerror',e=>console.error('BROWSER ERROR',e.message));
  await page.goto('http://localhost:13109/#builder/p');await page.getByText('任务清单 · 已完成',{exact:true}).waitFor();await page.locator('.plan-todo>summary').click();await page.getByText('更新页面标题展示内容',{exact:true}).waitFor();assert.equal(await page.getByText('过程记录',{exact:true}).count(),0);assert.equal(await page.getByText('执行记录',{exact:true}).count(),1);await page.getByRole('group',{name:'版本操作'}).getByRole('button',{name:'Snapshot'}).click();await page.getByText('版本快照已保存',{exact:true}).waitFor();
  await page.getByRole('tab',{name:'History',exact:true}).click();assert.equal(await page.getByText('已固定快照',{exact:true}).count(),2);await page.reload();await page.getByRole('tab',{name:'History',exact:true}).click();await page.getByText('快照 '+second.slice(0,8),{exact:true}).waitFor();
  page.on('dialog',d=>d.accept());const row=page.locator('.history-item').filter({hasText:'快照 '+first.slice(0,8)});await row.getByRole('button',{name:'恢复',exact:true}).click();await page.getByRole('dialog',{name:'恢复此快照？'}).getByRole('button',{name:'恢复快照',exact:true}).click();await page.getByText('已恢复快照，对话记录已保留',{exact:true}).waitFor();
  const downloadEvent=page.waitForEvent('download');await page.getByRole('button',{name:'Download'}).click();const download=await downloadEvent;const zip=resolve(dir,'project.zip');await download.saveAs(zip);
  const names=execFileSync('python3',['-c','import zipfile,sys; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; assert "first" in z.read("src/App.jsx").decode(); print("\\n".join(z.namelist()))',zip],{encoding:'utf8'});assert.match(names,/package.json/);assert.match(names,/src\/main.jsx/);
  const detail=await page.evaluate(async()=>await(await fetch('/api/projects/p')).json());assert.equal(detail.current_version_id,first);assert.equal(detail.versions.length,2);assert.ok(detail.messages.some((m:any)=>m.role==='user'));
  await page.getByRole('button',{name:'Changes',exact:true}).click();await page.locator('.file-diffs').waitFor();assert.ok(await page.locator('.diff-added').count()>0);await page.getByRole('tab',{name:'Code',exact:true}).click();await page.locator('.file-browser').waitFor();await page.setViewportSize({width:390,height:844});await page.getByRole('tab',{name:'History',exact:true}).click();await page.screenshot({path:'/tmp/feature997-history.png',fullPage:true});
 }finally{await browser?.close();child.kill();await new Promise<void>(r=>{if(child.exitCode!==null)r();else child.once('exit',()=>r())});rmSync(dir,{recursive:true,force:true})}
});
