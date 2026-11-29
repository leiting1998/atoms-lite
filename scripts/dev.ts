import { spawn } from 'node:child_process';
const children = [spawn(process.execPath, ['--import', 'tsx', '--watch', 'server/index.ts'], { stdio: 'inherit', env: { ...process.env, NODE_ENV: 'development' } }), spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', 'localhost'], { stdio: 'inherit', env: { ...process.env, NODE_ENV: 'development' } })];
let stopping = false;
function stop(code: number) { if (stopping)
    return; stopping = true; for (const c of children)
    c.kill('SIGTERM'); process.exitCode = code; }
for (const c of children) {
    c.on('error', () => stop(1));
    c.on('exit', code => stop(code ?? 1));
}
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
