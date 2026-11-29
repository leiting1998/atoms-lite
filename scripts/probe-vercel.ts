const base = process.env.PROBE_BASE_URL;
if (!base?.startsWith('https://'))
    throw Error('PROBE_BASE_URL must be the HTTPS preview deployment');
const headers: Record<string, string> = {};
if (process.env.VERCEL_AUTOMATION_BYPASS_SECRET)
    headers['x-vercel-protection-bypass'] = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
for (const path of ['/', '/api/health', '/api/session']) {
    const response = await fetch(new URL(path, base), { headers, redirect: 'manual' });
    if (!response.ok)
        throw Error('Probe failed at ' + path + ': ' + response.status);
    if (path === '/api/health') {
        const body = await response.json() as any;
        if (body.mode !== 'production')
            throw Error('Production mode not active');
        console.log('Database connection ready; model configured:', !!body.modelConfigured);
    }
    if (path === '/api/session' && !response.headers.get('set-cookie')?.includes('Secure'))
        throw Error('Missing secure session cookie');
    console.log('PASS', path);
}
console.log('NOT VERIFIED: long task, disconnect, function termination and redeployment persistence. Run acceptance workflow before release.');
export {};
