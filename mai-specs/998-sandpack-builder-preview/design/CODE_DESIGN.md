# 核心代码设计

[返回方案](TECH_DESIGN.md)

以下为拟议 TypeScript 骨架/伪代码，未实施、编译或运行；省略 HTTP/SDK 样板，核心规则显式展开。固定 profile 的实际版本值由 T01 兼容验证确定。

## shared/project-snapshot.ts：类型与兼容读取

```typescript
type Files = Record<string, string>;
type Manifest = { projectProfile: 'react-vite-js-v1';
  entry: 'src/main.jsx'; dependencies: Record<string,string>;
  scripts: {dev:string; build:string; preview:string} };
type ReactSnapshot = {schemaVersion:2; kind:'react-vite'; files:Files;
  manifest:Manifest; summary:string;
  report:{verification:'not-automatically-tested'}};
type LegacySnapshot = {schemaVersion:2; kind:'legacy-html'; files:Files;
  bundle:string; report:unknown};
type Snapshot = ReactSnapshot | LegacySnapshot;
function decodeSnapshot(raw: unknown): Snapshot {
  const x = parsePlainObject(raw);
  if (x.schemaVersion === 2) {
    if (x.kind === 'react-vite') return validateCanonicalReact(x);
    if (x.kind === 'legacy-html') return validateLegacy(x);
    throw formatError();
  }
  if (x.schemaVersion !== undefined || x.kind !== undefined) throw formatError();
  const html = typeof x.files?.['index.html'] === 'string' ? x.files['index.html'] : null;
  const bundle = typeof x.bundle === 'string' ? x.bundle : null;
  if ((!html && !bundle) || (html !== null && bundle !== null && html !== bundle))
    throw formatError();
  return {schemaVersion:2, kind:'legacy-html',
    files:{'index.html': html ?? bundle!}, bundle:html ?? bundle!, report:x.report};
}
```

读取归一化不写数据库；API id/projectId/createdAt 只从数据库行组装。React validateCanonicalReact 校验 manifest 与 profile 完全相同，不能通过记录内 package 声称合法依赖。

## server/project-validation.ts：模型输入到规范工程

```typescript
function canonicalizeReact(candidate: Files): ReactSnapshot {
  const keys = Object.keys(candidate);
  if (!keys.includes('src/App.jsx') || !keys.includes('src/styles.css'))
    throw candidateError('MISSING_REQUIRED_FILES');
  const seen = new Set<string>();
  for (const path of keys) {
    if (!/^src\/(components\/[A-Za-z0-9_-]+\.jsx|lib\/[A-Za-z0-9_-]+\.js|App\.jsx|styles\.css)$/.test(path))
      throw candidateError('UNSUPPORTED_PATH');
    if (seen.has(path.toLowerCase())) throw candidateError('PATH_COLLISION');
    seen.add(path.toLowerCase());
    if (typeof candidate[path] !== 'string' || candidate[path].includes('\0') ||
        byteLength(candidate[path]) > 128*1024) throw candidateError('INVALID_FILE');
  }
  const files = {...PROFILE.scaffold, ...candidate};
  if (Object.keys(files).length > 32 || byteLength(JSON.stringify(files)) > 512*1024)
    throw candidateError('PROJECT_TOO_LARGE');
  assertTrustedScaffold(files, PROFILE.scaffold);
  validateRuntimeModuleGraph(files, {
    entry:'src/main.jsx', candidates:Object.keys(candidate),
    runtimePaths:new Set(['src/main.jsx', ...Object.keys(candidate)]),
    allowedImports:new Set(['react','react-dom/client'])
  });
  return {schemaVersion:2,kind:'react-vite',files,manifest:PROFILE.manifest,
    summary:'',report:{verification:'not-automatically-tested'}};
}
```

validateRuntimeModuleGraph 只对可信入口和所有候选 js/jsx/css 进行 AST 解析（包括未被入口引用文件）。相对引用先按目录规范化、解析扩展名，再要求命中 runtimePaths；即使文件在 files 中存在，只要不在 runtimePaths 就拒绝。bare specifier 只能是 react、react-dom/client；URL、dynamic import、require、Worker 均拒绝，CSS 外部资源通过 CSS parser 校验。vite.config.js/package.json 仅按可信 scaffold 固定内容校验，不进入模型代码导入白名单。

```typescript
function assertTrustedScaffold(files:Files, scaffold:Files) {
  for (const [path,expected] of Object.entries(scaffold)) {
    if (files[path] !== expected) throw candidateError('SCAFFOLD_CHANGED');
  }
}
function assertResolvedRuntimeImport(from:string,specifier:string,files:Files,runtimePaths:Set<string>) {
  if (!specifier.startsWith('.')) {
    if (!['react','react-dom/client'].includes(specifier))
      throw candidateError('UNSUPPORTED_RUNTIME_IMPORT');
    return;
  }
  const target = resolvePosixModule(from,specifier,files); // .js/.jsx/.css，拒绝越界
  if (!target || !runtimePaths.has(target)) throw candidateError('BUILD_FILE_IMPORT');
}
```

PROFILE 的 Vite 配置可 import vite，模型源码不能。平台不执行这些文件。AST 无法彻底阻断动态构造的外联，实际沙箱权限按主文 T01 验证，不将解析器当沙箱。

## server/store.ts：统一保存不变量

```typescript
function saveGeneratedSnapshot(taskId:string, snapshot:Snapshot) {
  return store.transaction(() => {
    const task = store.executing(taskId);
    const state = parseTaskState(task.state_json);
    if (state.projectKind !== snapshot.kind) throw conflict('FORMAT_CHANGED');
    const project = loadProject(task.project_id);
    if (project.revision !== state.baseRevision) throw conflict('STALE_BASE');
    const id = uuid();
    insertVersion({id,projectId:project.id,body:snapshot});
    updateCurrentVersion(project.id,id,project.revision+1);
    store.update(taskId,'Succeeded',null,{...state,finishedAt:Date.now()});
    store.event(taskId,'task.succeeded',{versionId:id,kind:snapshot.kind,
      verification:'not-automatically-tested'});
    store.message(project.id,'assistant','代码已保存，正在准备预览。未自动测试。');
    return id;
  });
}
```

React 工具先 canonicalize 再调用保存，legacy 工具先校验 HTML 再调用。插入、指针、终态和事件同事务，取消先提交则 executing 拒绝。存储报错整笔回滚，不清空前一个版本。浏览器 Sandpack 错误不能改写任务终态。

## src/sandpack-adapter.ts：单向映射

```typescript
function toSandpackFiles(snapshot:ReactSnapshot) {
  const files = Object.fromEntries(Object.entries(snapshot.files)
    .filter(([path]) => path.startsWith('src/'))
    .map(([path,code]) => ['/'+path,{code,readOnly:true}]));
  // 仅替换可信 scaffold；不是在任意模型 HTML 上正则移除脚本。
  files['/index.html'] = {code:PROFILE.previewHtml,readOnly:true};
  files['/package.json'] = {code:JSON.stringify({
    name:'generated-app',private:true,dependencies:snapshot.manifest.dependencies
  }),readOnly:true};
  return {files,setup:{environment:'react',entry:'/src/main.jsx',
    dependencies:snapshot.manifest.dependencies}};
}
```

规范 package 保留给文件树和独立构建；预览 package 只是运行适配。ReactWorkspace 在 consent 之前不创建 Sandpack client。实际 Provider props 以锁版类型为准，以下是结构示意而非已验证 API。

```tsx
function ReactWorkspace({projectId,versionId,snapshot,consented,tab}) {
  const [nonce,setNonce] = useState(0);
  const adapted = useMemo(()=>toSandpackFiles(snapshot),[versionId]);
  if (!consented) return <LocalReadOnlyFiles files={snapshot.files} />;
  return <SandpackProvider key={`${projectId}:${versionId}:${nonce}`}
    files={adapted.files} customSetup={adapted.setup}>
    <div hidden={tab !== 'preview'}>
      <BoundPreview projectId={projectId} versionId={versionId}
        nonce={nonce} showOpenInCodeSandbox={false} showOpenNewtab={false}
        showRefreshButton={false} showRestartButton={false}/>
    </div>
    <div hidden={tab !== 'code'}>
      <FileBrowser files={snapshot.files}/>
      <ReadOnlyCodePane canonicalFiles={snapshot.files}/>
    </div>
  </SandpackProvider>;
}
```

ReadOnlyCodePane 查看规范文件，不能显示适配 package 当原文件；SandpackCodeViewer 使用只读文件内容，查看 scaffold 时必要以独立本地 viewer 展示，不能为选中文件调用 updateFile 改变运行文件。code/preview 使用 CSS hidden 保留 Provider；点击重载先确认临时数据丢失，再 setNonce(n=>n+1)。代码复制为文本，禁止插入 HTML。

## 运行事件状态与旧请求保护

```typescript
type PreviewBinding={projectId:string;versionId:string;attemptId:string};
type PreviewState={binding:PreviewBinding;status:'idle'|'starting'|'ready'|'error';
  error?:{message:string;file?:string;line?:number}};
function reducePreview(current:PreviewState,event) {
  if (!sameBinding(current.binding,event.binding)) return current;
  if (event.type==='start') return {...current,status:'starting',error:undefined};
  if (event.type==='ready' && current.status==='starting')
    return {...current,status:'ready',error:undefined};
  if (['compileError','runtimeError','timeout'].includes(event.type))
    return {...current,status:'error',error:sanitizeError(event.error)};
  return current;
}
```

SDK adapter 只处理本 client 的真实事件，卸载时移除监听和 watchdog。error 后的迟到 ready 不覆盖错误，重载创建新 attempt；当前 ready 后出现 runtimeError 必须变 error。异步详情/快照响应同样比对当前 routeProjectId/requestToken；查询 version 时使用 projectId+versionId join，而非仅凭 versionId。

## 审查与未验证项

当前 scope 不写业务源码。需核对 SDK custom environment 的入口/依赖、React 19 宿主兼容、iframe 权限与禁用按钮是否可支持；T01 失败回传方案调整，不能以这些骨架当编译通过证据。主文列出的文件限制、网络与 consent 是共同契约；不复制成提示词里的另一套可变规则。

## 统一预览重载（DR-02）

```tsx
async function requestPreviewReload() {
  const confirmed = await confirmAction(
    '重新加载会清空预览中的临时数据，已保存的项目代码不受影响。');
  if (!confirmed) return;
  setNonce(n => n + 1); // 仅重建当前预览，不提交生成任务或变更版本
}
```

BoundPreview 显式向 SDK 转发关闭 refresh/restart 的 props，并检查错误态浮层是否另有 reload 入口；如有则隐藏或改为统一 requestPreviewReload。代码区仍从规范 snapshot.files 显示 Vite/package 内容，而实际沙箱适配集合只含 src/ 加可信预览 index.html 与运行 package.json。完整工程与运行图的差异由该映射一处维护。
