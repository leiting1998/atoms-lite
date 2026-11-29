import { waitUntil, getDeadline } from '@vercel/functions';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApp } from '../server/app.js';
process.env.NODE_ENV = 'production';
const ready = createApp(job => waitUntil(job.catch(() => console.error('Task dispatch failed'))), () => { const deadline = getDeadline(); return deadline ? deadline.getTime() - Date.now() : 0; }).then(async (app) => { await app.ready(); return app; });
export default async function handler(req: IncomingMessage, res: ServerResponse) { const app = await ready; app.server.emit('request', req, res); }
