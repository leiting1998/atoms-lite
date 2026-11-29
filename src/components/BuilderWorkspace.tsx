import {FileDiff} from './FileDiff.js';
import type {FileChange} from '../../shared/file-changes.js';
import {projectZip} from '../download-project.js';
import {ConfirmDialog} from './ConfirmDialog.js';
import {stylePreviewHtml} from '../preview-style.js';
import {Icon} from './Icon.js';
import {CodeEditor} from './CodeEditor.js';
import { previewEvent } from '../preview-events.js';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { SandpackProvider, useSandpackClient } from '@codesandbox/sandpack-react';
import type { Snapshot } from '../../shared/project-snapshot.js';
import { toSandpack } from '../sandpack-adapter.js';
function Highlight({ source }: {
    source: string;
}) { return <>{source.split(/("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\b(?:import|from|export|default|const|let|return|function|if|else|new|true|false|null)\b)/g).map((part, i) => <span key={i} className={/^['"]/.test(part) ? 'syntax-string' : /^(import|from|export|default|const|let|return|function|if|else|new|true|false|null)$/.test(part) ? 'syntax-keyword' : undefined}>{part}</span>)}</>; }
function Files({files,live}:{files:Record<string,string>;live?:{code:string;message:string}}){const paths=Object.keys(files).sort();const[selected,setSelected]=useState(paths.includes('src/App.jsx')?'src/App.jsx':paths[0]||'src/App.jsx');const[drafts,setDrafts]=useState<Record<string,string>>({});const[showLive,setShowLive]=useState(!!live);useEffect(()=>{if(live)setShowLive(true)},[!!live]);const tree=(prefix:string)=>{const names=[...new Set(paths.filter(p=>p.startsWith(prefix)).map(p=>p.slice(prefix.length).split('/')[0]))];return names.map(name=>{const full=prefix+name;return paths.includes(full)?<button key={full} className={full===selected&&!showLive?'selected':''} onClick={()=>{setSelected(full);setShowLive(false)}}>{name}</button>:<details key={full} open><summary>{name}</summary>{tree(full+'/')}</details>})};const isLive=!!live&&showLive;const code=isLive&&live?live.code:(drafts[selected]??files[selected]??'');return <div className="file-browser"><nav aria-label="项目文件">{live&&<button onClick={()=>setShowLive(true)}>● Coding…</button>}{tree('')}</nav><div className="file-content"><div className="file-path">{showLive&&live?live.message:selected} · {isLive?'生成中 · 只读':'可编辑 · 本地草稿，不自动保存'}{!isLive&&<button className="icon-button" aria-label="还原文件" title="还原文件" onClick={()=>{const copy={...drafts};delete copy[selected];setDrafts(copy)}}><Icon name="restore"/></button>}</div><DraftEditor key={isLive?'live:'+live?.message:selected} code={code} path={isLive?(live?.message.replace(/^生成\s*/, '')||'src/App.jsx'):selected} readOnly={isLive} onChange={value=>setDrafts(d=>({...d,[selected]:value}))}/></div></div>}
function DraftEditor(props:{code:string;path:string;readOnly:boolean;onChange:(value:string)=>void}){return <CodeEditor {...props}/>}
function ControlledPreview({ onStatus }: {
    onStatus: (status: string, error?: string) => void;
}) {
    const { iframe, listen } = useSandpackClient();
    const cb = useRef(onStatus);
    cb.current = onStatus;
    useEffect(() => { cb.current('starting'); let failed = false; const timer = setTimeout(() => { failed = true; cb.current('error', '无法加载预览，请检查网络后重试。'); }, 30000); const unlisten = listen((m: any) => { const event = previewEvent(m); if (!event)
        return; if (event.status === 'error') {
        failed = true;
        clearTimeout(timer);
        cb.current('error', event.message);
    }
    else if (!failed) {
        clearTimeout(timer);
        cb.current('ready');
    } }); return () => { clearTimeout(timer); unlisten(); }; }, []);
    return <iframe ref={iframe} title="React 应用预览" sandbox="allow-scripts allow-same-origin" allow="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'" referrerPolicy="no-referrer"/>;
}
export function BuilderWorkspace({ projectId, versionId: currentVersionId, versions, active, coding, onRepair, revision, historyPolicy, onRefresh }: {
    projectId: string;
    versions: {id:string;created_at:number;isPinned?:boolean}[];
    revision: number;
    historyPolicy?: number;
    onRefresh: () => Promise<void>;
    versionId?: string | null;
    active: boolean;
    coding?: {code:string;message:string};
    onRepair: (version: string, message: string) => void;
}) {
    const [historicalId,setHistoricalId]=useState<string|null>(null);
    const versionId=historicalId||currentVersionId;
    const historical=!!historicalId&&historicalId!==currentVersionId;
    useEffect(()=>{setHistoricalId(null)},[projectId,currentVersionId]);
    const [showChanges,setShowChanges]=useState(true);
    const [tab, setTab] = useState('preview'), [loaded, setLoaded] = useState<{
        id: string;
        projectId: string;
        snapshot: Snapshot & {changes?:FileChange[]|null};
    } | null>(null), [loadError, setLoadError] = useState('');
    const [consent, setConsent] = useState(() => sessionStorage.getItem('atoms-sandpack-consent-v1') === 'yes');
    const [nonce, setNonce] = useState(0);
    const [confirmReload,setConfirmReload]=useState(false);
    const [restoreTarget,setRestoreTarget]=useState<string|null>(null);
    const [status, setStatus] = useState('idle'), [error, setError] = useState('');
    useEffect(() => { let alive = true; setLoaded(null); setLoadError(''); setStatus('idle'); setError(''); if (versionId)
        fetch(`/api/projects/${encodeURIComponent(projectId)}/versions/${encodeURIComponent(versionId)}`).then(async (r) => { const d = await r.json(); if (!r.ok)
            throw Error(d.message || '无法读取项目文件'); return d; }).then(d => { if (alive)
            setLoaded({ id: versionId, projectId, snapshot: d }); }).catch(e => { if (alive)
            setLoadError(e.message); }); return () => { alive = false; }; }, [projectId, versionId]);
    const snapshot = loaded && loaded.id === versionId && loaded.projectId === projectId ? loaded.snapshot : null;
    const adapted = useMemo(() => snapshot?.kind === 'react-vite' ? toSandpack(snapshot) : null, [snapshot]);
    useEffect(()=>{if(active&&!historical&&coding?.code)setTab('code')},[active,historical,!!coding?.code]);
    const observedVersion=useRef<{projectId:string;versionId:string|null|undefined}>({projectId,versionId});
    const pendingPreview=useRef<string|null>(null);
    useEffect(()=>{
      const previous=observedVersion.current;
      if(previous.projectId!==projectId){pendingPreview.current=null;setTab('preview')}
      else if(versionId&&versionId!==previous.versionId)pendingPreview.current=versionId;
      observedVersion.current={projectId,versionId};
    },[projectId,versionId]);
    useEffect(()=>{
      if(!active&&snapshot&&loaded?.id===pendingPreview.current){
        setTab('preview');pendingPreview.current=null;
      }
    },[active,snapshot,loaded?.id]);
    const [action,setAction]=useState(''),[notice,setNotice]=useState('');
    const mounted=useRef(true);
    useEffect(()=>()=>{mounted.current=false},[]);
    async function versionAction(vid:string,kind:'pin'|'restore') {
        setAction(kind+vid);setNotice('');
        try {
            const r=await fetch(`/api/projects/${encodeURIComponent(projectId)}/versions/${encodeURIComponent(vid)}/${kind}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(kind==='restore'?{expectedRevision:revision}:{})});
            const d=await r.json();if(!r.ok)throw Error(({PROJECT_BUSY:'请等待生成完成后恢复',STALE_BASE:'当前版本已更新，请刷新后重试',NOT_FOUND:'版本已更新，请刷新后重试'} as Record<string,string>)[d.code]||d.message||'操作失败');
            await onRefresh();if(!mounted.current)return;
            if(kind==='restore'){setHistoricalId(null);setTab('preview')} else {setTab('history')}
            setNotice(kind==='pin'?'版本快照已保存':'已恢复快照，对话记录已保留');
        } catch(e){if(mounted.current)setNotice((e as Error).message);await onRefresh().catch(()=>{})}
        finally{if(mounted.current)setAction('')}
    }
    async function downloadCurrent(){
        if(!currentVersionId)return;setAction('download');setNotice('');
        try{
            const r=await fetch(`/api/projects/${encodeURIComponent(projectId)}/versions/${encodeURIComponent(currentVersionId)}`),d=await r.json();if(!r.ok)throw Error('当前版本已更新，请重试下载');
            if(!mounted.current)return;
            const url=URL.createObjectURL(projectZip(d.files)),a=document.createElement('a');a.href=url;a.download=`project-${projectId.slice(0,8)}-${currentVersionId.slice(0,8)}.zip`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
        }catch(e){if(mounted.current)setNotice((e as Error).message)}finally{if(mounted.current)setAction('')}
    }
    function reload(){setConfirmReload(true)}
    return <section className="workspace">{restoreTarget&&<ConfirmDialog title="恢复此快照？" description="当前未固定的代码将被替换，对话记录会保留。如需保留当前代码，请先创建快照。" confirmLabel="恢复快照" icon="restore" onCancel={()=>setRestoreTarget(null)} onConfirm={()=>{const target=restoreTarget;setRestoreTarget(null);void versionAction(target,'restore')}}/>}{confirmReload&&<ConfirmDialog onCancel={()=>setConfirmReload(false)} onConfirm={()=>{setConfirmReload(false);setStatus('starting');setError('');setNonce(n=>n+1)}}/>}<nav role="tablist" aria-label="Workspace"><button role="tab" onClick={() => setTab('preview')} aria-selected={tab === 'preview'} aria-label="Preview" title="Preview"><Icon name="preview"/><span>Preview</span></button><button role="tab" onClick={() => {setTab('code');setShowChanges(false)}} aria-selected={tab === 'code'&&!showChanges} aria-label="Code" title="Code"><Icon name="code"/><span>Code</span></button><button role="tab" onClick={()=>setTab('history')} aria-selected={tab==='history'} aria-label="History" title="History"><Icon name="history"/><span>History</span></button><button className="workspace-view-action" aria-pressed={tab==='code'&&showChanges} title="查看此版本的代码变更" onClick={()=>{setTab('code');setShowChanges(true)}}><Icon name="changes"/><span>Changes</span></button><div className="version-toolbar workspace-actions" role="group" aria-label="版本操作"><button disabled={!currentVersionId||!!action||!!versions.find(v=>v.id===currentVersionId)?.isPinned} title="创建版本快照" onClick={()=>versionAction(currentVersionId!,'pin')}><Icon name="snapshot"/><span>Snapshot</span></button><button disabled={!currentVersionId||!!action} title="下载当前版本" onClick={downloadCurrent}><Icon name="download"/><span>Download</span></button></div>{snapshot && tab!=='history' && <button className="icon-button reload-button" aria-label="重新加载预览" title="重新加载预览" onClick={reload}><Icon name="reload"/></button>}</nav>{notice&&<p role="status" className="version-notice">{notice}</p>}{tab==='history'&&<section className="history-panel" aria-label="历史版本"><h3>版本历史</h3><p className="muted">保留最新代码与固定快照，可查看并恢复。下载内容为已保存代码，不包含本地编辑草稿。</p>{historyPolicy===0&&<p className="muted">历史保留模式，尚未迁移；旧版本暂不自动清理。</p>}{!versions.some(v=>v.id===currentVersionId||v.isPinned)&&<p className="muted">尚无已保存版本</p>}<div className="history-list">{[...versions.filter(v=>v.id===currentVersionId).map(v=>({...v,currentRow:true})),...versions.filter(v=>v.isPinned).sort((a,b)=>b.created_at-a.created_at).map(v=>({...v,currentRow:false}))].map(v=><div key={(v.currentRow?'current:':'snapshot:')+v.id} className="history-item"><Icon name="history"/><span className="history-description"><strong>{v.currentRow?'最新版本':'快照'} {v.id.slice(0,8)}</strong><small>{new Date(v.created_at).toLocaleString()}</small></span>{v.currentRow&&<span className="history-badge">当前版本</span>}{!v.currentRow&&<span className="history-badge">已固定快照</span>}<div className="history-actions">{v.currentRow?<button disabled={!!action||!!v.isPinned} title={v.isPinned?'当前版本已保存为快照':'创建版本快照'} onClick={()=>versionAction(v.id,'pin')}><Icon name="snapshot"/><span>Snapshot</span></button>:<><button onClick={()=>{setHistoricalId(v.id);setTab('preview')}}><Icon name="preview"/><span>View</span></button><button disabled={active||!!action} onClick={()=>setRestoreTarget(v.id)}><Icon name="restore"/><span>恢复</span></button></>}</div></div>)}</div></section>}{historical&&tab!=='history'&&<div className="version-toolbar"><span>正在查看版本 {versionId?.slice(0,8)}</span><button onClick={()=>{setHistoricalId(null);setTab('preview')}}>返回当前版本</button></div>}{historical&&tab!=='history'&&<p className="version-notice" role="status">正在查看历史版本；对话修改仍基于当前版本。切换版本会丢弃本地代码草稿。</p>}{tab!=='history' && active && !historical && snapshot && <p className="muted">正在生成新版本，当前显示上一个已保存版本。</p>}{tab!=='history' && loadError && <p role="alert">{loadError}</p>}{!snapshot && coding?.code && tab==='code'&&<Files files={{}} live={coding}/>}
{tab!=='history' && !snapshot && !coding?.code && !loadError && <div className="empty">{versionId ? '正在读取项目文件…' : '生成应用后，可在这里预览项目。'}</div>}{snapshot && <><div hidden={tab !== 'code'} className="source-pane">{showChanges&&!active?<FileDiff changes={snapshot.changes}/>:<Files key={versionId} files={snapshot.files} live={active&&!historical?coding:undefined}/>}</div>{snapshot.kind === 'legacy-html' ? <div hidden={tab !== 'preview'} className="preview-pane"><p className="muted">HTML 项目</p><iframe key={versionId + ':' + nonce} title="HTML 应用预览" sandbox="allow-scripts" srcDoc={'<meta http-equiv="Content-Security-Policy" content="default-src &apos;none&apos;; script-src &apos;unsafe-inline&apos;; style-src &apos;unsafe-inline&apos;; img-src data:; connect-src &apos;none&apos;; form-action &apos;none&apos;; base-uri &apos;none&apos;">' + stylePreviewHtml(snapshot.bundle)}/></div> : <div hidden={tab !== 'preview'} className="preview-pane">{!consent ? <div className="empty"><p>预览需要联网，项目源码将交由 CodeSandbox 官方 Sandpack 编译服务处理。生成应用也可联网。</p><p>不发送平台密钥或对话记录。不接受可继续查看代码。</p><button onClick={() => { sessionStorage.setItem('atoms-sandpack-consent-v1', 'yes'); setConsent(true); }}>同意并启动预览</button></div> : <><p className="muted" role="status">{status === 'ready' ? '预览可用' : status === 'error' ? '预览出现错误' : '正在准备预览…'}</p>{error && <div role="alert" className="preview-error"><pre>{error}</pre><button disabled={historical} title={historical?'请先返回当前版本再修复':undefined} onClick={() => onRepair(versionId!, error)}>描述问题让 Builder 修复</button></div>}<SandpackProvider key={projectId + ':' + versionId + ':' + nonce} files={adapted!.files} customSetup={adapted!.customSetup} theme="light" options={{ autorun: true, autoReload: false }}><ControlledPreview onStatus={(s, e) => { setStatus(s); if (e)
        setError(e); }}/></SandpackProvider></>}</div>}</>}</section>;
}
