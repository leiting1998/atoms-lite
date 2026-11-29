import {runPiBuilder} from './pi-builder.js';
import {rmSync} from 'node:fs';
import {resolve} from 'node:path';
import {Store} from './store.js';
import {ModelConfig} from './model-config.js';
export class Generator {
    private running = false;
    private sessions = new Map<string, any>();
    constructor(private store: Store, private config: ModelConfig, private data: string) { }
    cleanupSessions() {
        for (const t of this.store.db.prepare("SELECT * FROM tasks WHERE status IN ('Succeeded','Failed','Cancelled')").all() as any[]) {
            if (this.sessions.has(t.id) || JSON.parse(t.state_json).dialogueArchiveVersion!==1 || !/^[a-zA-Z0-9-]+$/.test(t.id)) continue;
            try { rmSync(resolve(this.data,'sessions',t.id),{recursive:true,force:true}); } catch { console.error('session cleanup failed',t.id); }
        }
    }
    cancel(id: string) { void this.sessions.get(id)?.abort(); }
    async drain() { if (this.running)
        return; this.running = true; try {
        while (true) {
            const t = this.store.db.prepare("SELECT * FROM tasks WHERE status='Pending' ORDER BY created_at LIMIT 1").get() as any;
            if (!t)
                break;
            await runPiBuilder(this.store,this.config,this.data,t.id,this.sessions);
        }
    }
    finally {
        this.running = false;
    } }
}
