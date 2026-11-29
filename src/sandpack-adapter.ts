import {stylePreviewHtml} from './preview-style.js';
import { PROFILE } from '../shared/project-profile.js';
import type { Snapshot } from '../shared/project-snapshot.js';
export function toSandpack(snapshot: Extract<Snapshot, {
    kind: 'react-vite';
}>) { const files: Record<string, {
    code: string;
    readOnly: boolean;
}> = Object.fromEntries(Object.entries(snapshot.files).filter(([p]) => p.startsWith('src/')).map(([p, c]) => ['/' + p, { code: c, readOnly: true }])); files['/index.html'] = { code: stylePreviewHtml(PROFILE.previewHtml), readOnly: true }; files['/package.json'] = { code: JSON.stringify({ name: 'generated-app', main: '/src/main.jsx', dependencies: snapshot.manifest.dependencies }), readOnly: true }; return { files, customSetup: { environment: 'create-react-app' as const, entry: '/src/main.jsx', dependencies: snapshot.manifest.dependencies } }; }
