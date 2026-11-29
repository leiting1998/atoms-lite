import { parse } from '@babel/parser';
import postcss from 'postcss';
import { posix } from 'node:path';
import { PROFILE, scaffold } from '../shared/project-profile.js';
import { decodeSnapshot, type Files, type Snapshot } from '../shared/project-snapshot.js';
const allowed = /^src\/(App\.jsx|styles\.css|components\/[A-Za-z0-9_-]+\.jsx|lib\/[A-Za-z0-9_-]+\.js)$/;
export function canonicalizeReact(candidate: Files, summary = ''): Extract<Snapshot, {
    kind: 'react-vite';
}> {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate) || !Object.hasOwn(candidate, 'src/App.jsx') || !Object.hasOwn(candidate, 'src/styles.css'))
        throw Error('MISSING_REQUIRED_FILES');
    for (const [path, content] of Object.entries(candidate))
        if (!allowed.test(path) || typeof content !== 'string' || content.includes('\0') || Buffer.byteLength(content) > 131072)
            throw Error('UNSUPPORTED_FILE: ' + path);
    const files = { ...scaffold, ...candidate };
    if (Object.keys(files).length > 32 || Buffer.byteLength(JSON.stringify(files)) > 524288)
        throw Error('PROJECT_TOO_LARGE');
    const runtime = new Set(['src/main.jsx', ...Object.keys(candidate)]);
    const check = (from: string, spec: string) => { if (!spec.startsWith('.')) {
        if (!['react', 'react-dom/client'].includes(spec))
            throw Error('UNSUPPORTED_RUNTIME_IMPORT: ' + spec);
        return;
    } const target = posix.normalize(posix.join(posix.dirname(from), spec)); const found = [target, target + '.js', target + '.jsx', target + '.css'].find(x => Object.hasOwn(files, x)); if (!found || !runtime.has(found))
        throw Error('BUILD_FILE_OR_MISSING_IMPORT: ' + spec); };
    for (const file of runtime) {
        const source = files[file];
        if (file.endsWith('.css')) {
            const root = postcss.parse(source);
            root.walkAtRules('import', () => { throw Error('CSS_IMPORT_NOT_SUPPORTED'); });
            root.walkDecls(d => { if (/url\s*\(/i.test(d.value) && !/^.*url\(\s*['"]?data:/i.test(d.value))
                throw Error('EXTERNAL_CSS_RESOURCE'); });
            continue;
        }
        const ast = parse(source, { sourceType: 'module', plugins: ['jsx'] });
        const walk = (node: any) => { if (!node || typeof node !== 'object')
            return; if (node.type === 'ImportDeclaration' || node.type === 'ExportNamedDeclaration' || node.type === 'ExportAllDeclaration') {
            if (node.source)
                check(file, node.source.value);
        } if (node.type === 'ImportExpression' || (node.type === 'CallExpression' && (node.callee?.type === 'Import' || node.callee?.name === 'require')) || (node.type === 'NewExpression' && ['Worker', 'SharedWorker'].includes(node.callee?.name)))
            throw Error('DYNAMIC_IMPORT_NOT_SUPPORTED'); for (const [key, value] of Object.entries(node)) {
            if (['loc', 'start', 'end', 'extra', 'tokens', 'comments'].includes(key))
                continue;
            if (Array.isArray(value))
                value.forEach(walk);
            else if (value && typeof value === 'object')
                walk(value);
        } };
        walk(ast);
    }
    return { schemaVersion: 2, kind: 'react-vite', files, manifest: { projectProfile: PROFILE.id, entry: 'src/main.jsx', dependencies: { ...PROFILE.dependencies }, scripts: { ...PROFILE.scripts } }, summary, report: { verification: 'not-automatically-tested' } };
}
export function normalizeSnapshot(raw: unknown): Snapshot { const s = decodeSnapshot(raw); if (s.kind === 'legacy-html')
    return s; for (const [p, c] of Object.entries(scaffold))
    if (s.files[p] !== c)
        throw Error('SCAFFOLD_CHANGED'); const candidate = Object.fromEntries(Object.entries(s.files).filter(([p]) => !Object.hasOwn(scaffold, p))); const expected = canonicalizeReact(candidate, s.summary); if (JSON.stringify(expected.manifest) !== JSON.stringify(s.manifest))
    throw Error('MANIFEST_CHANGED'); return expected; }
