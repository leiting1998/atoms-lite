import { PROFILE } from './project-profile.js';
export type Files = Record<string, string>;
export type Snapshot = {
    schemaVersion: 2;
    kind: 'react-vite';
    files: Files;
    manifest: {
        projectProfile: string;
        entry: string;
        dependencies: Record<string, string>;
        scripts: Record<string, string>;
    };
    summary: string;
    report: {
        verification: 'not-automatically-tested';
    };
} | {
    schemaVersion: 2;
    kind: 'legacy-html';
    files: Files;
    bundle: string;
    report: unknown;
};
export function decodeSnapshot(raw: unknown): Snapshot {
    const x = raw as any;
    if (!x || typeof x !== 'object')
        throw Error('VERSION_FORMAT_UNSUPPORTED');
    if (x.schemaVersion === 2) {
        if (x.kind === 'react-vite' && x.manifest?.projectProfile === PROFILE.id && x.files && typeof x.files === 'object')
            return x;
        if (x.kind === 'legacy-html' && typeof x.bundle === 'string' && x.files?.['index.html'] === x.bundle)
            return x;
        throw Error('VERSION_FORMAT_UNSUPPORTED');
    }
    if (x.schemaVersion !== undefined || x.kind !== undefined)
        throw Error('VERSION_FORMAT_UNSUPPORTED');
    const a = x.files?.['index.html'], b = x.bundle;
    if ((typeof a !== 'string' && typeof b !== 'string') || (typeof a === 'string' && typeof b === 'string' && a !== b))
        throw Error('VERSION_FORMAT_UNSUPPORTED');
    const bundle = typeof a === 'string' ? a : b;
    return { schemaVersion: 2, kind: 'legacy-html', files: { 'index.html': bundle }, bundle, report: x.report };
}
