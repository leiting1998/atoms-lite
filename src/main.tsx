import {ChatComposer} from './components/ChatComposer.js';
import {ChatTimeline} from './components/ChatTimeline.js';
import { BuilderWorkspace } from './components/BuilderWorkspace.js';
import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';
async function api(path: string, body?: unknown) { const r = await fetch('/api' + path, { method: body ? 'POST' : 'GET', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined }); const data = await r.json(); if (!r.ok)
    throw Error(({RATE_LIMIT:'请求过于频繁，请稍后重试。',QUEUE_FULL:'当前生成队列已满，请稍后重试。',PROJECT_BUSY:'当前项目正在生成，请等待完成或先取消任务。'} as Record<string,string>)[data.code] || data.message || data.code); return data; }
function App() {
    const [route, setRoute] = useState(location.hash.slice(1) || 'home'), [projects, setProjects] = useState<any[]>([]), [project, setProject] = useState<any>(null), [prompt, setPrompt] = useState(''), [error, setError] = useState(''), [tab, setTab] = useState('preview'), [query, setQuery] = useState(''), [health, setHealth] = useState<any>({});
    const [settings, setSettings] = useState(false), [model, setModel] = useState('deepseek-flash'), [apiKey, setApiKey] = useState(''), [configured, setConfigured] = useState(false), [settingStatus, setSettingStatus] = useState(''), [saving, setSaving] = useState(false);
    const [sessionReady,setSessionReady]=useState(false);
    const [managed,setManaged]=useState(false);
    const [repairVersion, setRepairVersion] = useState<string | undefined>();
    const id = route.split('/')[1];
    const go = (r: string) => location.hash = r;
    const refresh = async () => { setProjects(await api('/projects')); if (id) {
        const detail = await api('/projects/' + id);
        if (location.hash.slice(1) !== 'builder/' + id)
            return;
        setProject(detail);
    } };
    useEffect(() => { const f = () => { setRoute(location.hash.slice(1) || 'home'); setError(''); setProject(null); setRepairVersion(undefined); }; window.addEventListener('hashchange', f); api('/session').then(() => {setSessionReady(true);return api('/health')}).then(setHealth).catch(e => setError(e.message)); return () => window.removeEventListener('hashchange', f); }, []);
    const [pollEpoch,setPollEpoch]=useState(0);
    useEffect(()=>{if(!sessionReady)return;let alive=true,timer:ReturnType<typeof setTimeout>|undefined;const controller=new AbortController();
      const poll=async()=>{try{if(!id){await refresh();return}const r=await fetch('/api/projects/'+encodeURIComponent(id),{signal:controller.signal});const detail=await r.json();if(!r.ok)throw Error(detail.message||detail.code);if(!alive)return;setProject(detail);if(detail.active)timer=setTimeout(poll,document.hidden?10000:2000)}catch(e){if(alive){setError((e as Error).message);timer=setTimeout(poll,5000)}}};
      void poll();const resume=()=>{setPollEpoch(n=>n+1)};window.addEventListener('online',resume);document.addEventListener('visibilitychange',resume);
      return()=>{alive=false;controller.abort();if(timer)clearTimeout(timer);window.removeEventListener('online',resume);document.removeEventListener('visibilitychange',resume)}},[id,pollEpoch,sessionReady]);

    async function send(e: React.FormEvent) { e.preventDefault(); if (!prompt.trim())
        return; try {
        const key = crypto.randomUUID();
        const result = await api(id ? '/projects/' + id + '/tasks' : '/projects', { id: crypto.randomUUID(), prompt, idempotencyKey: key, sourceVersionId: repairVersion });
        setPrompt('');
        setRepairVersion(undefined);
        go('builder/' + result.project_id);
        await refresh();setPollEpoch(n=>n+1);
    }
    catch (e) {
        setError((e as Error).message);
    } }
    async function openSettings() { try {
        const c = await api('/model-config');
        setManaged(!!c.managed);
        setModel(c.model);
        setConfigured(c.configured);
        setApiKey('');
        setSettingStatus(c.managed?'由部署配置管理':'');
        setSettings(true);
    }
    catch (e) {
        setError((e as Error).message);
    } }
    async function saveModel(test = false, clear = false) { if(managed){setSettingStatus("由部署配置管理");return;} setSaving(true); setSettingStatus(''); try {
        const c = await api('/model-config', { model, apiKey, clear });
        setApiKey('');
        setConfigured(c.configured);
        setHealth(await api('/health'));
        if (test) {
            await api('/model-config/test', {});
            setSettingStatus('连接成功，DeepSeek 已返回真实响应');
        }
        else
            setSettingStatus(clear ? '密钥已清除' : '模型配置已保存');
    }
    catch (e) {
        setSettingStatus((e as Error).message);
    }
    finally {
        setSaving(false);
    } }
    return <><header><a className="brand" href="#home">✳ AtomsLite</a><div className="top-links"><a href="#projects">我的项目</a><button onClick={openSettings}>模型设置</button></div></header>{settings && <div className="modal-backdrop" onKeyDown={e => { if (e.key === 'Escape' && !saving) {
        setSettings(false);
        setApiKey('');
    } }}><section className="model-dialog" role="dialog" aria-modal="true" aria-labelledby="model-title"><h2 id="model-title">模型设置</h2><p>{managed?'由部署配置管理 · DeepSeek':'本地开发 · DeepSeek'}</p><label htmlFor="model-id">模型名称</label><input id="model-id" disabled={managed} value={model} onChange={e => setModel(e.target.value)} list="deepseek-models"/><datalist id="deepseek-models"><option value="deepseek-flash"/><option value="deepseek-v4-pro"/></datalist><label htmlFor="api-key">API Key · {configured ? '已配置' : '尚未配置'}</label><input id="api-key" type="password" autoComplete="off" disabled={managed} value={apiKey} onChange={e => setApiKey(e.target.value)} placeholder={configured ? '留空保留现有密钥' : '输入 DeepSeek API Key'}/><p className="muted">{managed?"模型密钥由部署者在服务端环境变量中管理。":"密钥仅保存到本机服务端 data/model-config.json，不会返回浏览器或写入 localStorage。连接测试会产生模型调用费用。"}</p><p role="status">{settingStatus}</p><div className="dialog-actions"><button disabled={saving||managed} onClick={() => saveModel()}>保存</button><button disabled={managed || saving || (!configured && !apiKey.trim())} onClick={() => saveModel(true)}>保存并测试连接</button><button disabled={managed || saving || !configured} onClick={() => saveModel(false, true)}>清除密钥</button><button disabled={saving} onClick={() => { setSettings(false); setApiKey(''); }}>关闭</button></div></section></div>}{error && <div role="alert" className="error">{error}<button onClick={() => setError('')}>关闭</button></div>}{route === 'home' ? <main className="home"><h1>输入想法，创造应用。</h1><p>与 Builder Agent 对话，把想法变成可运行的作品。</p><form className="home-prompt" onSubmit={send}><textarea aria-label="应用需求" maxLength={4000} value={prompt} onChange={e=>setPrompt(e.target.value)} placeholder="描述你的想法，让我们一起把它做出来…" onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();if(prompt.trim()&&health.ready)e.currentTarget.form?.requestSubmit()}}}/><div className="home-prompt-toolbar"><span className="home-prompt-hint"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m12 3 2.3 6.7L21 12l-6.7 2.3L12 21l-2.3-6.7L3 12l6.7-2.3Z"/></svg>从一句想法开始</span><div className="home-prompt-actions"><span>构建应用</span><button className="home-prompt-send" disabled={!prompt.trim()||!health.ready} aria-label="开始构建" title="开始构建"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 20V4m-7 7 7-7 7 7"/></svg></button></div></div></form><div className="samples">{['任务管理应用', '个人记账工具', '数据看板'].map(x => <button key={x} onClick={() => setPrompt('创建一个' + x)}>{x}</button>)}</div>{!health.ready && <p className="muted">生成服务尚未就绪：{health.reason || '正在检查配置'}</p>}</main> : route === 'projects' ? <div className="layout"><aside><button onClick={() => go('home')}>＋ 新建项目</button><p>我的项目</p><span className="muted">匿名访客工作区</span></aside><main className="listing"><h1>我的项目</h1><p>管理你的应用，继续上次的构建。</p><input aria-label="搜索项目" placeholder="搜索项目…" value={query} onChange={e => setQuery(e.target.value)}/><div className="grid">{projects.filter(p => p.name.includes(query)).map(p => <button className="card" key={p.id} onClick={() => go('builder/' + p.id)}><div className="thumb">✳<br /> {p.current_version_id ? '应用已就绪' : '等待构建'}</div><h2>{p.name}</h2><p>{new Date(p.updated_at).toLocaleString()}</p></button>)}</div>{!projects.length && <p>还没有项目，从你的第一个想法开始。</p>}</main></div> : <div className="builder"><section className="conversation"><button onClick={() => go('projects')}>← 我的项目</button><h2>{project?.name || '加载项目…'}</h2><ChatTimeline project={project}/><ChatComposer value={prompt} onChange={setPrompt} onSubmit={send} active={!!project?.active} ready={!!health.ready} onCancel={()=>api('/tasks/'+project.task.id+'/cancel',{}).then(refresh).catch(e=>setError(e.message))}/></section><BuilderWorkspace revision={project?.revision??0} historyPolicy={project?.history_policy} onRefresh={refresh} key={id} versions={project?.id === id ? project.versions || [] : []} projectId={id} versionId={project?.id === id ? project?.current_version_id : null} active={project?.active} coding={project?.active?project?.state?.progress:undefined} onRepair={(versionId, message) => { setPrompt('请修复当前项目预览错误：' + message); setRepairVersion(versionId); }}/></div>}</>;
}
createRoot(document.getElementById('root')!).render(<App />);

import "./light-theme.css";
